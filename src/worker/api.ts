import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { csrf } from "hono/csrf";
import { z, ZodError } from "zod";
import {
  consumeLoginCode,
  createOwner,
  getOwner,
  issueLoginCode,
  createSession,
  deleteSession,
  getSessionUser,
  isSetupDone,
  SESSION_COOKIE,
  SESSION_MAX_AGE,
} from "./auth";
import { getDb, type Db } from "./db";
import { sendLoginCode } from "./mail";
import * as data from "./data";
import { getProjectGithub, GithubError, syncTaskPrs } from "./github";
import { projects } from "./schema";
import { eq } from "drizzle-orm";
import { LogoError, LOGO_MAX_BYTES, removeLogo, storeLogo } from "./logo";

type Vars = { db: Db; user: { id: number; email: string } };
export const api = new Hono<{ Bindings: Env; Variables: Vars }>().basePath("/api");

const emailBody = z.object({ email: z.string().trim().toLowerCase().email("Adresse mail invalide.").max(254) });
const verifyBody = emailBody.extend({ code: z.string().trim().regex(/^\d{6}$/, "Le code fait 6 chiffres.") });

api.use(csrf());
// Refuse toute requête d'écriture venant d'une autre origine (en plus du blocage CORS du navigateur).
api.use(async (c, next) => {
  const origin = c.req.header("Origin");
  if (c.req.method !== "GET" && origin && origin !== new URL(c.req.url).origin) return c.json({ error: "Origine refusée" }, 403);
  await next();
});
api.use(async (c, next) => {
  c.set("db", getDb(c.env.DB));
  await next();
});

api.onError((err, c) => {
  if (err instanceof ZodError) return c.json({ error: err.issues.map((i) => i.message).join(" ") }, 400);
  if (err instanceof GithubError) return c.json({ error: err.message }, 502);
  if (err instanceof data.DataError) return c.json({ error: err.message }, 400);
  console.error(err);
  return c.json({ error: "Erreur serveur" }, 500);
});

const startSession = async (c: any, userId: number) => {
  const token = await createSession(c.get("db"), userId);
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
};

api.get("/state", async (c) => {
  const db = c.get("db");
  const user = await getSessionUser(db, getCookie(c, SESSION_COOKIE));
  return c.json({ setupDone: await isSetupDone(db), user, mcpUrl: new URL("/mcp", c.req.url).toString() });
});

/** Envoie un code. Au premier lancement (aucun compte), n'importe quelle adresse peut le demander ;
 *  ensuite seul le mail du compte en reçoit un (la réponse est la même dans tous les cas). */
api.post("/code", async (c) => {
  const db = c.get("db");
  const { email } = emailBody.parse(await c.req.json());
  const owner = await getOwner(db);
  if (owner && owner.email !== email) return c.json({ ok: true });
  const issued = await issueLoginCode(db, email);
  if (!issued.ok) return c.json({ error: issued.error }, 429);
  try {
    await sendLoginCode(c.env, email, issued.code);
  } catch (e) {
    console.error(e);
    return c.json({ error: "Impossible d'envoyer le mail pour le moment." }, 502);
  }
  return c.json({ ok: true });
});

/** Vérifie le code. Au premier lancement, crée l'unique compte avec cette adresse. */
api.post("/verify", async (c) => {
  const db = c.get("db");
  const { email, code } = verifyBody.parse(await c.req.json());
  if (!(await consumeLoginCode(db, email, code))) return c.json({ error: "Code incorrect ou expiré." }, 401);
  const owner = await getOwner(db);
  if (!owner && !(await createOwner(db, email))) return c.json({ error: "Le compte existe déjà." }, 403);
  if (owner && owner.email !== email) return c.json({ error: "Code incorrect ou expiré." }, 401);
  await startSession(c, 1);
  return c.json({ ok: true });
});

api.post("/logout", async (c) => {
  await deleteSession(c.get("db"), getCookie(c, SESSION_COOKIE));
  deleteCookie(c, SESSION_COOKIE, { path: "/", secure: true });
  return c.json({ ok: true });
});

// Tout ce qui suit exige d'être connecté.
api.use(async (c, next) => {
  const user = await getSessionUser(c.get("db"), getCookie(c, SESSION_COOKIE));
  if (!user) return c.json({ error: "Non connecté" }, 401);
  c.set("user", user);
  await next();
});

api.get("/projects", async (c) =>
  c.json(await data.listProjects(c.get("db"), { includeArchived: c.req.query("archived") === "1" })),
);
api.post("/projects", async (c) => c.json(await data.createProject(c.get("db"), await c.req.json()), 201));
api.get("/projects/:id", async (c) => {
  const project = await data.getProject(c.get("db"), c.req.param("id"));
  return project ? c.json(project) : c.json({ error: "Projet introuvable" }, 404);
});
api.patch("/projects/:id", async (c) => {
  const project = await data.updateProject(c.get("db"), c.req.param("id"), await c.req.json());
  return project ? c.json(project) : c.json({ error: "Projet introuvable" }, 404);
});
api.delete("/projects/:id", async (c) => {
  const db = c.get("db");
  const id = c.req.param("id");
  const [row] = await db.select({ logoKey: projects.logoKey }).from(projects).where(eq(projects.id, id));
  if (!(await data.deleteProject(db, id))) return c.json({ error: "Projet introuvable" }, 404);
  if (row?.logoKey) await c.env.LOGOS.delete(row.logoKey);
  return c.json({ ok: true });
});

/** Issues, PR et CI du repo lié, en lecture seule (voir github.ts). */
api.get("/projects/:id/github", async (c) => {
  const [row] = await c.get("db").select({ id: projects.id, repoUrl: projects.repoUrl }).from(projects).where(eq(projects.id, c.req.param("id")));
  return row ? c.json(await getProjectGithub(c.env, c.get("db"), row)) : c.json({ error: "Projet introuvable" }, 404);
});

// Logos : stockés dans un bucket R2 privé, servis uniquement par ce Worker aux utilisateurs connectés.
const onLogoError = (c: any, e: unknown) => {
  if (e instanceof LogoError) return c.json({ error: e.message }, e.status);
  throw e;
};

api.get("/projects/:id/logo", async (c) => {
  const [row] = await c.get("db").select({ logoKey: projects.logoKey }).from(projects).where(eq(projects.id, c.req.param("id")));
  const object = row?.logoKey ? await c.env.LOGOS.get(row.logoKey) : null;
  if (!object) return c.json({ error: "Pas de logo" }, 404);
  return new Response(object.body, {
    headers: {
      "Content-Type": object.httpMetadata?.contentType ?? "application/octet-stream",
      // L'URL porte ?v=<clé> côté client : on peut mettre en cache longtemps (privé : jamais en cache partagé).
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
});

api.put("/projects/:id/logo", async (c) => {
  const declared = Number(c.req.header("Content-Length") ?? 0);
  if (declared > LOGO_MAX_BYTES) return c.json({ error: "Logo trop lourd (1 Mo maximum)." }, 413);
  try {
    const bytes = await c.req.arrayBuffer();
    return c.json(await storeLogo(c.env, c.get("db"), c.req.param("id"), bytes, c.req.header("Content-Type") ?? ""));
  } catch (e) {
    return onLogoError(c, e);
  }
});

api.delete("/projects/:id/logo", async (c) => {
  try {
    return c.json(await removeLogo(c.env, c.get("db"), c.req.param("id")));
  } catch (e) {
    return onLogoError(c, e);
  }
});
api.post("/projects/:id/tasks", async (c) => {
  const task = await data.addTask(c.get("db"), c.req.param("id"), await c.req.json());
  return task ? c.json(task, 201) : c.json({ error: "Projet introuvable" }, 404);
});
api.put("/projects/:id/order", async (c) => {
  const { ids } = z.object({ ids: z.array(z.string()).max(1000) }).parse(await c.req.json());
  await data.reorderTasks(c.get("db"), c.req.param("id"), ids);
  return c.json({ ok: true });
});
api.patch("/tasks/:id", async (c) => {
  const db = c.get("db");
  const patch = await c.req.json<Parameters<typeof data.updateTask>[2]>();
  const task = await data.updateTask(db, c.req.param("id"), patch);
  if (!task) return c.json({ error: "Tâche introuvable" }, 404);
  if (!patch.addPrs?.length) return c.json(task);
  // PR tout juste rattachée : on lit son titre et son état avant de répondre.
  await syncTaskPrs(c.env, db, task.projectId);
  return c.json((await data.withPrs(db, task.projectId, [task]))[0]);
});
api.delete("/tasks/:id", async (c) =>
  (await data.deleteTask(c.get("db"), c.req.param("id"))) ? c.json({ ok: true }) : c.json({ error: "Tâche introuvable" }, 404),
);
