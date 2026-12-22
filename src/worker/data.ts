import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "./db";
import { projects, tasks, TASK_STATUSES, type Project, type Task } from "./schema";

const repoUrl = z
  .string()
  .trim()
  .max(300)
  .transform((v, ctx) => {
    try {
      return normalizeRepo(v);
    } catch (e) {
      ctx.addIssue({ code: "custom", message: (e as Error).message });
      return z.NEVER;
    }
  })
  .nullable();

/** Accepte "owner/repo" ou une URL GitHub et renvoie une URL https://github.com/owner/repo. */
export function normalizeRepo(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  const short = v.match(/^([\w.-]+)\/([\w.-]+?)(?:\.git)?$/);
  if (short) return `https://github.com/${short[1]}/${short[2]}`;
  try {
    const url = new URL(v);
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error();
    url.protocol = "https:";
    return url.toString().replace(/\.git$/, "").replace(/\/$/, "");
  } catch {
    throw new Error("Lien de repo invalide : utilise owner/repo ou une URL https.");
  }
}

const linkUrl = z.string().trim().min(1).max(500).transform((v, ctx) => {
  try {
    const u = new URL(v.includes("://") ? v : `https://${v}`);
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error();
    return u.toString();
  } catch {
    ctx.addIssue({ code: "custom", message: `Lien invalide : ${v}` });
    return z.NEVER;
  }
});

/** Liste de liens du projet (prod, preview...). Libellé optionnel : à défaut, le domaine du lien. */
export const linksSchema = z
  .array(
    z.object({
      label: z.string().trim().max(60).optional().default(""),
      url: linkUrl,
    }),
  )
  .max(20)
  .transform((links) =>
    links.map((l) => ({ url: l.url, label: l.label || new URL(l.url).host.replace(/^www\./, "") })),
  );

export const projectInput = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(5000).optional().default(""),
  repoUrl: repoUrl.optional().default(null),
  links: linksSchema.optional().default([]),
});
export const projectPatch = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(5000).optional(),
  repoUrl: repoUrl.optional(),
  links: linksSchema.optional(),
  archived: z.boolean().optional(),
});
const parentId = z.string().trim().min(1).nullable();
export const taskInput = z.object({
  title: z.string().trim().min(1).max(300),
  notes: z.string().trim().max(10000).optional().default(""),
  status: z.enum(TASK_STATUSES).optional().default("todo"),
  parentId: parentId.optional().default(null),
});
/** Une tâche et, éventuellement, ses sous-tâches créées en même temps. */
export const taskTreeInput = taskInput.extend({
  subtasks: z.array(taskInput.omit({ parentId: true })).max(100).optional().default([]),
});
export const taskPatch = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  notes: z.string().trim().max(10000).optional(),
  status: z.enum(TASK_STATUSES).optional(),
  position: z.number().int().optional(),
  parentId: parentId.optional(),
});

/** Demande refusée pour une raison à afficher telle quelle (API : 400, MCP : message d'erreur). */
export class DataError extends Error {}

export type ProjectSummary = Project & { taskCount: number; doneCount: number; doingCount: number };

export async function listProjects(db: Db, opts: { includeArchived?: boolean } = {}): Promise<ProjectSummary[]> {
  const rows = await db
    .select({
      project: projects,
      taskCount: sql<number>`count(${tasks.id})`,
      doneCount: sql<number>`coalesce(sum(case when ${tasks.status} = 'done' then 1 else 0 end), 0)`,
      doingCount: sql<number>`coalesce(sum(case when ${tasks.status} = 'doing' then 1 else 0 end), 0)`,
    })
    .from(projects)
    .leftJoin(tasks, eq(tasks.projectId, projects.id))
    .where(opts.includeArchived ? undefined : eq(projects.archived, false))
    .groupBy(projects.id)
    .orderBy(asc(projects.archived), desc(projects.updatedAt));
  return rows.map((r) => ({ ...r.project, taskCount: r.taskCount, doneCount: r.doneCount, doingCount: r.doingCount }));
}

export async function getProject(db: Db, id: string): Promise<(Project & { tasks: Task[] }) | null> {
  const [project] = await db.select().from(projects).where(eq(projects.id, id));
  if (!project) return null;
  const list = await db.select().from(tasks).where(eq(tasks.projectId, id)).orderBy(asc(tasks.position), asc(tasks.createdAt));
  return { ...project, tasks: list };
}

export async function createProject(db: Db, input: z.input<typeof projectInput>) {
  const data = projectInput.parse(input);
  const [row] = await db.insert(projects).values({ id: crypto.randomUUID(), ...data }).returning();
  return row;
}

export async function updateProject(
  db: Db,
  id: string,
  patch: z.input<typeof projectPatch>,
  internal: { logoKey?: string | null } = {},
) {
  const data = projectPatch.parse(patch);
  const [row] = await db
    .update(projects)
    .set({ ...data, ...internal, updatedAt: new Date() })
    .where(eq(projects.id, id))
    .returning();
  return row ?? null;
}

export async function deleteProject(db: Db, id: string) {
  const res = await db.delete(projects).where(eq(projects.id, id)).returning({ id: projects.id });
  return res.length > 0;
}

const touch = (db: Db, projectId: string) =>
  db.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id, projectId));

/** Range les tâches en arbre : chaque tâche racine porte ses sous-tâches, dans l'ordre. */
export function taskTree(list: Task[]) {
  return list
    .filter((t) => !t.parentId)
    .map((t) => ({ ...t, subtasks: list.filter((s) => s.parentId === t.id) }));
}

/** Vérifie qu'une tâche peut servir de parente : même projet, et pas déjà une sous-tâche (un seul niveau). */
async function checkParent(db: Db, projectId: string, id: string) {
  const [parent] = await db.select().from(tasks).where(and(eq(tasks.id, id), eq(tasks.projectId, projectId)));
  if (!parent) throw new DataError(`Tâche parente introuvable dans ce projet : ${id}`);
  if (parent.parentId) throw new DataError(`« ${parent.title} » est déjà une sous-tâche : elle ne peut pas en avoir elle-même.`);
}

/** Ajoute des tâches (et leurs sous-tâches) à la fin du projet : toutes, ou aucune en cas d'erreur. */
export async function addTasks(db: Db, projectId: string, inputs: z.input<typeof taskTreeInput>[]) {
  const items = z.array(taskTreeInput).min(1).parse(inputs);
  const [project] = await db.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId));
  if (!project) return null;
  for (const id of new Set(items.map((t) => t.parentId))) if (id) await checkParent(db, projectId, id);
  if (items.some((t) => t.parentId && t.subtasks.length))
    throw new DataError("Une sous-tâche ne peut pas avoir elle-même de sous-tâches (un seul niveau).");

  const [{ max }] = await db
    .select({ max: sql<number>`coalesce(max(${tasks.position}), 0)` })
    .from(tasks)
    .where(eq(tasks.projectId, projectId));
  let position = max;
  const row = (t: z.output<typeof taskInput>) => ({
    id: crypto.randomUUID(),
    projectId,
    parentId: t.parentId,
    title: t.title,
    notes: t.notes,
    status: t.status,
    position: ++position,
    completedAt: t.status === "done" ? new Date() : null,
  });
  const rows = items.flatMap((t) => {
    const parent = row(t);
    return [parent, ...t.subtasks.map((s) => row({ ...s, parentId: parent.id }))];
  });
  const res = (await db.batch(rows.map((r) => db.insert(tasks).values(r).returning()) as [any, ...any[]])) as Task[][];
  await touch(db, projectId);
  return res.map(([t]) => t);
}

export async function addTask(db: Db, projectId: string, input: z.input<typeof taskInput>) {
  return (await addTasks(db, projectId, [taskInput.parse(input)]))?.[0] ?? null;
}

export async function updateTask(db: Db, id: string, patch: z.input<typeof taskPatch>) {
  const data = taskPatch.parse(patch);
  const [current] = await db.select().from(tasks).where(eq(tasks.id, id));
  if (!current) return null;
  if (data.parentId && data.parentId !== current.parentId) {
    if (data.parentId === id) throw new DataError("Une tâche ne peut pas être sa propre parente.");
    await checkParent(db, current.projectId, data.parentId);
    const [child] = await db.select({ id: tasks.id }).from(tasks).where(eq(tasks.parentId, id)).limit(1);
    if (child) throw new DataError(`« ${current.title} » a des sous-tâches : elle ne peut pas devenir une sous-tâche.`);
  }
  const completedAt =
    data.status === undefined ? current.completedAt : data.status === "done" ? (current.completedAt ?? new Date()) : null;
  const [row] = await db
    .update(tasks)
    .set({ ...data, completedAt, updatedAt: new Date() })
    .where(eq(tasks.id, id))
    .returning();
  await touch(db, current.projectId);
  return row;
}

export async function deleteTask(db: Db, id: string) {
  const res = await db.delete(tasks).where(eq(tasks.id, id)).returning({ projectId: tasks.projectId });
  if (res[0]) await touch(db, res[0].projectId);
  return res.length > 0;
}

/** Réordonne les tâches d'un projet : les ids fournis d'abord, dans cet ordre, puis les autres sans changer leur ordre. */
export async function reorderTasks(db: Db, projectId: string, ids: string[]) {
  const existing = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(eq(tasks.projectId, projectId))
    .orderBy(asc(tasks.position), asc(tasks.createdAt));
  const known = new Set(existing.map((t) => t.id));
  const order = [...new Set([...ids.filter((id) => known.has(id)), ...known])];
  if (order.length === 0) return;
  await db.batch(
    order.map((id, i) => db.update(tasks).set({ position: i + 1 }).where(eq(tasks.id, id))) as [any, ...any[]],
  );
}
