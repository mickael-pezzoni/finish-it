import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { z, ZodError } from "zod";
import { getDb, type Db } from "./db";
import * as data from "./data";
import { getProjectGithub, syncTaskPrs } from "./github";
import { LogoError, removeLogo, storeLogoFromBase64, storeLogoFromUrl } from "./logo";
import { projects, TASK_STATUSES } from "./schema";

const status = z.enum(TASK_STATUSES).describe("todo = à faire, doing = en cours, done = fait");

const newTask = {
  title: z.string(),
  notes: z.string().optional(),
  status: status.optional(),
  prs: z.array(z.string()).max(20).optional().describe("PR GitHub à rattacher : #12 (repo du projet), owner/repo#12 ou URL"),
};

const ok = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] });
const fail = (message: string) => ({ content: [{ type: "text" as const, text: message }], isError: true });

/** Retrouve un projet par id ou par nom exact (insensible à la casse). */
async function resolveProject(db: Db, ref: string) {
  const byId = await data.getProject(db, ref);
  if (byId) return byId;
  const all = await db.select({ id: projects.id, name: projects.name }).from(projects);
  const match = all.filter((p) => p.name.toLowerCase() === ref.trim().toLowerCase());
  return match.length === 1 ? data.getProject(db, match[0].id) : null;
}

/** Entoure chaque outil : erreurs de validation lisibles plutôt qu'une exception. */
function safe<A>(fn: (args: A, db: Db) => Promise<ReturnType<typeof ok>>) {
  return async (args: A) => {
    try {
      return await fn(args, getDb(env.DB));
    } catch (e) {
      if (e instanceof data.DataError) return fail(e.message);
      if (e instanceof ZodError) return fail(e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n"));
      throw e;
    }
  };
}

/** Mode d'emploi envoyé à Claude à la connexion : « utilise Finish it » dans un CLAUDE.md doit suffire. Rester sous 2 Ko, au-delà certains clients coupent. */
const INSTRUCTIONS = `Finish it est le suivi de projets perso de l'utilisateur. Un projet a des tâches (todo, doing, done) et peut être lié à un repo GitHub (repoUrl).

Quand tu travailles sur un repo et que l'utilisateur veut utiliser Finish it, suis ces étapes sans attendre qu'il les détaille :
1. Au début, trouve le projet dont repoUrl est ce repo (list_projects), puis lis ses tâches (get_project). S'il n'existe pas, propose de le créer.
2. Pour chaque sujet de travail, reprends la tâche existante qui correspond, sinon crée-la (add_tasks). Une tâche = un résultat utile à suivre, pas chaque petite étape. Passe-la en doing quand tu commences.
3. Dès que tu ouvres une PR, rattache-la à sa tâche (update_task avec add_prs, ex. « #12 »). Une PR sans tâche : crée la tâche avec prs.
4. Ne passe pas la tâche en done à l'ouverture de la PR : elle y passe seule quand toutes ses PR sont mergées et ses sous-tâches finies. Sans PR, passe-la en done quand le travail est terminé.
5. Note dans notes ce qui reste à faire ou bloque, et ajoute en todo les suites repérées en chemin.

Sous-tâches (un seul niveau) : une tâche parente pour un objectif, ex. « Mise en production », et les tâches qui y mènent dessous.
get_github_status donne les issues, les PR, la CI et les versions (releases, tags) du repo, en lecture seule. Ne supprime rien sans demande explicite.`;

function createServer() {
  const server = new McpServer({ name: "finish-it", version: "1.0.0" }, {
    instructions: INSTRUCTIONS,
  });

  server.registerTool(
    "list_projects",
    {
      description: "Liste les projets avec leur repo GitHub éventuel et l'avancement (nombre de tâches, faites, en cours).",
      inputSchema: z.object({ include_archived: z.boolean().optional().describe("Inclure les projets archivés") }),
      annotations: { readOnlyHint: true },
    },
    safe(async ({ include_archived }, db) => ok(await data.listProjects(db, { includeArchived: include_archived }))),
  );

  server.registerTool(
    "get_project",
    {
      description: "Détail d'un projet et toutes ses tâches, dans l'ordre. Les sous-tâches sont dans le champ subtasks de leur tâche parente, les PR rattachées dans prs (état, branche de départ head, branche cible base).",
      inputSchema: z.object({ project: z.string().describe("Id du projet, ou son nom exact") }),
      annotations: { readOnlyHint: true },
    },
    safe(async ({ project }, db) => {
      let p = await resolveProject(db, project);
      if (!p) return fail(`Projet introuvable : ${project}`);
      // Une PR mergée depuis la dernière lecture peut avoir fini des tâches.
      if (p.tasks.some((t) => t.prs.some((pr) => pr.state === "open"))) {
        await syncTaskPrs(env, db, p.id);
        p = (await data.getProject(db, p.id)) ?? p;
      }
      return ok({ ...p, tasks: data.taskTree(p.tasks) });
    }),
  );

  server.registerTool(
    "get_github_status",
    {
      description:
        "État GitHub du repo lié à un projet, en lecture seule : issues ouvertes, PR ouvertes avec leurs branches et leur CI, et dernière exécution " +
        "de chaque workflow GitHub Actions sur la branche par défaut, releases et tags (versions). taskPrs : état des PR rattachées aux tâches du projet.",
      inputSchema: z.object({ project: z.string().describe("Id du projet, ou son nom exact") }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    safe(async ({ project }, db) => {
      const p = await resolveProject(db, project);
      return p ? ok(await getProjectGithub(env, db, p)) : fail(`Projet introuvable : ${project}`);
    }),
  );

  server.registerTool(
    "create_project",
    {
      description: "Crée un projet, avec ou sans repo GitHub.",
      inputSchema: z.object({
        name: z.string(),
        description: z.string().optional(),
        repo: z.string().optional().describe("Repo GitHub : owner/repo ou URL"),
        links: z
          .array(z.object({ label: z.string().optional().describe("Libellé, ex. Prod ou Preview"), url: z.string().describe("URL (http/https)") }))
          .optional()
          .describe("Liens du projet (prod, preview, démo...). Remplace la liste existante"),
      }),
    },
    safe(async ({ name, description, repo, links }, db) =>
      ok(await data.createProject(db, { name, description, repoUrl: repo ?? null, links })),
    ),
  );

  server.registerTool(
    "update_project",
    {
      description: "Modifie un projet : nom, description, repo GitHub (null pour le retirer) ou archivage.",
      inputSchema: z.object({
        project: z.string().describe("Id du projet, ou son nom exact"),
        name: z.string().optional(),
        description: z.string().optional(),
        repo: z.string().nullable().optional(),
        links: z
          .array(z.object({ label: z.string().optional().describe("Libellé, ex. Prod ou Preview"), url: z.string().describe("URL (http/https)") }))
          .optional()
          .describe("Liens du projet (prod, preview, démo...). Remplace la liste existante"),
        archived: z.boolean().optional(),
      }),
      annotations: { idempotentHint: true },
    },
    safe(async ({ project, name, description, repo, links, archived }, db) => {
      const p = await resolveProject(db, project);
      if (!p) return fail(`Projet introuvable : ${project}`);
      return ok(await data.updateProject(db, p.id, { name, description, repoUrl: repo, links, archived }));
    }),
  );

  server.registerTool(
    "set_project_logo",
    {
      description:
        "Définit le logo (image illustrant le projet), PNG, JPEG, WebP ou GIF, 1 Mo max. " +
        "Donne soit image_url (URL publique, le Worker la télécharge), soit image_base64 (le fichier lui-même encodé en base64, " +
        "ou une data URL) quand l'image n'est pas accessible publiquement.",
      inputSchema: z.object({
        project: z.string().describe("Id du projet, ou son nom exact"),
        image_url: z.string().optional().describe("URL publique de l'image à utiliser comme logo"),
        image_base64: z
          .string()
          .optional()
          .describe("Contenu du fichier image encodé en base64 (ou data URL data:image/...;base64,...). Le format est détecté automatiquement."),
      }),
    },
    safe(async ({ project, image_url, image_base64 }, db) => {
      if (!image_url === !image_base64) return fail("Donne soit image_url, soit image_base64 (un seul des deux).");
      const p = await resolveProject(db, project);
      if (!p) return fail(`Projet introuvable : ${project}`);
      try {
        return ok(
          image_base64
            ? await storeLogoFromBase64(env, db, p.id, image_base64)
            : await storeLogoFromUrl(env, db, p.id, image_url!),
        );
      } catch (e) {
        if (e instanceof LogoError) return fail(e.message);
        throw e;
      }
    }),
  );

  server.registerTool(
    "remove_project_logo",
    {
      description: "Retire le logo d'un projet (le projet reprend sa pastille colorée par défaut).",
      inputSchema: z.object({ project: z.string().describe("Id du projet, ou son nom exact") }),
      annotations: { idempotentHint: true },
    },
    safe(async ({ project }, db) => {
      const p = await resolveProject(db, project);
      if (!p) return fail(`Projet introuvable : ${project}`);
      try {
        return ok(await removeLogo(env, db, p.id));
      } catch (e) {
        if (e instanceof LogoError) return fail(e.message);
        throw e;
      }
    }),
  );

  server.registerTool(
    "delete_project",
    {
      description: "Supprime définitivement un projet et toutes ses tâches. Préfère update_project avec archived=true sauf demande explicite.",
      inputSchema: z.object({ project: z.string().describe("Id du projet, ou son nom exact") }),
      annotations: { destructiveHint: true },
    },
    safe(async ({ project }, db) => {
      const p = await resolveProject(db, project);
      if (!p) return fail(`Projet introuvable : ${project}`);
      await data.deleteProject(db, p.id);
      return ok({ deleted: p.id, name: p.name });
    }),
  );

  server.registerTool(
    "add_tasks",
    {
      description: 
        "Ajoute une ou plusieurs tâches à la fin de la liste d'un projet. Pour créer un objectif et ses tâches d'un coup, " +
        "utilise subtasks ; pour rattacher à une tâche existante, utilise parent_id. Si une tâche est invalide, rien n'est créé.",
      inputSchema: z.object({
        project: z.string().describe("Id du projet, ou son nom exact"),
        tasks: z
          .array(
            z.object({
              ...newTask,
              parent_id: z.string().optional().describe("Id de la tâche parente existante, pour créer une sous-tâche"),
              subtasks: z.array(z.object(newTask)).max(100).optional().describe("Sous-tâches à créer sous cette tâche (incompatible avec parent_id)"),
            }),
          )
          .min(1)
          .max(100),
      }),
    },
    safe(async ({ project, tasks }, db) => {
      const p = await resolveProject(db, project);
      if (!p) return fail(`Projet introuvable : ${project}`);
      const added = await data.addTasks(db, p.id, tasks.map(({ parent_id, ...t }) => ({ ...t, parentId: parent_id })));
      if (!added?.some((t) => t.prs.length)) return ok(added);
      await syncTaskPrs(env, db, p.id);
      return ok(await data.withPrs(db, p.id, added));
    }),
  );

  server.registerTool(
    "update_task",
    {
      description: "Modifie une tâche : titre, notes, statut (todo, doing, done), tâche parente ou PR rattachées. Seuls les champs fournis changent.",
      inputSchema: z.object({
        task_id: z.string(),
        title: z.string().optional(),
        notes: z.string().optional(),
        status: status.optional(),
        parent_id: z.string().nullable().optional().describe("Id de la tâche parente (même projet) ; null pour la détacher"),
        add_prs: z.array(z.string()).max(20).optional().describe("PR GitHub à rattacher : #12 (repo du projet), owner/repo#12 ou URL"),
        remove_prs: z.array(z.string()).max(20).optional().describe("PR à détacher, mêmes formats"),
      }),
      annotations: { idempotentHint: true },
    },
    safe(async ({ task_id, parent_id, add_prs, remove_prs, ...patch }, db) => {
      const t = await data.updateTask(db, task_id, { ...patch, parentId: parent_id, addPrs: add_prs, removePrs: remove_prs });
      if (!t) return fail(`Tâche introuvable : ${task_id}`);
      if (!add_prs?.length) return ok(t);
      await syncTaskPrs(env, db, t.projectId);
      return ok((await data.withPrs(db, t.projectId, [t]))[0]);
    }),
  );

  server.registerTool(
    "reorder_tasks",
    {
      description:
        "Change l'ordre des tâches d'un projet : les ids fournis passent en tête, dans cet ordre, les autres suivent sans changer. " +
        "Les sous-tâches restent sous leur parente ; leurs ids règlent leur ordre entre elles.",
      inputSchema: z.object({
        project: z.string().describe("Id du projet, ou son nom exact"),
        task_ids: z.array(z.string()).min(1).max(1000),
      }),
      annotations: { idempotentHint: true },
    },
    safe(async ({ project, task_ids }, db) => {
      const p = await resolveProject(db, project);
      if (!p) return fail(`Projet introuvable : ${project}`);
      const unknown = task_ids.filter((id) => !p.tasks.some((t) => t.id === id));
      if (unknown.length) return fail(`Tâches introuvables dans ce projet : ${unknown.join(", ")}`);
      await data.reorderTasks(db, p.id, task_ids);
      return ok(data.taskTree((await data.getProject(db, p.id))!.tasks).map((t) => ({
        id: t.id,
        title: t.title,
        subtasks: t.subtasks.map((s) => ({ id: s.id, title: s.title })),
      })));
    }),
  );

  server.registerTool(
    "delete_task",
    {
      description: "Supprime une tâche. Ses éventuelles sous-tâches sont conservées et redeviennent des tâches indépendantes.",
      inputSchema: z.object({ task_id: z.string() }),
      annotations: { destructiveHint: true },
    },
    safe(async ({ task_id }, db) =>
      (await data.deleteTask(db, task_id)) ? ok({ deleted: task_id }) : fail(`Tâche introuvable : ${task_id}`),
    ),
  );

  return server;
}

const handler = createMcpHandler(createServer, { route: "/mcp" });

export const mcpApiHandler = {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    return handler(request, env, ctx);
  },
};

