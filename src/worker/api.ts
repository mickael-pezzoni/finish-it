import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { csrf } from "hono/csrf";
import { z, ZodError } from "zod";
import {
  checkCredentials,
  createOwner,
  createSession,
  deleteSession,
  getSessionUser,
  isSetupDone,
  SESSION_COOKIE,
  SESSION_MAX_AGE,
} from "./auth";
import { getDb, type Db } from "./db";
import * as data from "./data";

type Vars = { db: Db; user: { id: number; username: string } };
export const api = new Hono<{ Bindings: Env; Variables: Vars }>().basePath("/api");

const credentials = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(10, "Le mot de passe doit faire au moins 10 caractères.").max(200),
});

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

api.post("/setup", async (c) => {
  const db = c.get("db");
  const { username, password } = credentials.parse(await c.req.json());
  if (!(await createOwner(db, username, password))) return c.json({ error: "Le compte existe déjà." }, 403);
  await startSession(c, 1);
  return c.json({ ok: true });
});

api.post("/login", async (c) => {
  const db = c.get("db");
  const { username, password } = z.object({ username: z.string(), password: z.string() }).parse(await c.req.json());
  const user = await checkCredentials(db, username.trim(), password);
  if (!user) {
    await new Promise((r) => setTimeout(r, 800)); // ralentit les essais en série
    return c.json({ error: "Identifiants incorrects." }, 401);
  }
  await startSession(c, user.id);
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
api.delete("/projects/:id", async (c) =>
  (await data.deleteProject(c.get("db"), c.req.param("id"))) ? c.json({ ok: true }) : c.json({ error: "Projet introuvable" }, 404),
);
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
  const task = await data.updateTask(c.get("db"), c.req.param("id"), await c.req.json());
  return task ? c.json(task) : c.json({ error: "Tâche introuvable" }, 404);
});
api.delete("/tasks/:id", async (c) =>
  (await data.deleteTask(c.get("db"), c.req.param("id"))) ? c.json({ ok: true }) : c.json({ error: "Tâche introuvable" }, 404),
);
