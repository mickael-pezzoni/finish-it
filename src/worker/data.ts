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
export const taskInput = z.object({
  title: z.string().trim().min(1).max(300),
  notes: z.string().trim().max(10000).optional().default(""),
  status: z.enum(TASK_STATUSES).optional().default("todo"),
});
export const taskPatch = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  notes: z.string().trim().max(10000).optional(),
  status: z.enum(TASK_STATUSES).optional(),
  position: z.number().int().optional(),
});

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

export async function addTask(db: Db, projectId: string, input: z.input<typeof taskInput>) {
  const data = taskInput.parse(input);
  const [project] = await db.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId));
  if (!project) return null;
  const [{ max }] = await db
    .select({ max: sql<number>`coalesce(max(${tasks.position}), 0)` })
    .from(tasks)
    .where(eq(tasks.projectId, projectId));
  const [row] = await db
    .insert(tasks)
    .values({
      id: crypto.randomUUID(),
      projectId,
      ...data,
      position: max + 1,
      completedAt: data.status === "done" ? new Date() : null,
    })
    .returning();
  await touch(db, projectId);
  return row;
}

export async function updateTask(db: Db, id: string, patch: z.input<typeof taskPatch>) {
  const data = taskPatch.parse(patch);
  const [current] = await db.select().from(tasks).where(eq(tasks.id, id));
  if (!current) return null;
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

/** Réordonne les tâches d'un projet selon la liste d'ids fournie. */
export async function reorderTasks(db: Db, projectId: string, ids: string[]) {
  if (ids.length === 0) return;
  await db.batch(
    ids.map((id, i) =>
      db.update(tasks).set({ position: i + 1 }).where(and(eq(tasks.id, id), eq(tasks.projectId, projectId))),
    ) as [any, ...any[]],
  );
}
