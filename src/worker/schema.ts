import { sqliteTable, text, integer, index, primaryKey, type AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

const now = sql`(unixepoch() * 1000)`;

/** Un seul compte possible : la clé primaire est forcée à 1. */
export const users = sqliteTable("users", {
  id: integer("id").primaryKey(),
  email: text("email").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(now),
});

/** Codes de connexion à usage unique envoyés par mail (stockés hachés). */
export const loginCodes = sqliteTable("login_codes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  email: text("email").notNull(),
  codeHash: text("code_hash").notNull(),
  attempts: integer("attempts").notNull().default(0),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(now),
});

export const sessions = sqliteTable("sessions", {
  tokenHash: text("token_hash").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
});

export const projects = sqliteTable("projects", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  repoUrl: text("repo_url"),
  /** Clé de l'objet R2 du logo (ex. logos/<projet>/<aléa>.png), null si pas de logo. */
  logoKey: text("logo_key"),
  /** Liens du projet (prod, preview, etc.), stockés en JSON. */
  links: text("links", { mode: "json" }).$type<ProjectLink[]>().notNull().default([]),
  archived: integer("archived", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(now),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(now),
});

export const TASK_STATUSES = ["todo", "doing", "done"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const tasks = sqliteTable(
  "tasks",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    /** Tâche parente (un seul niveau). Si elle est supprimée, ses sous-tâches redeviennent indépendantes. */
    parentId: text("parent_id").references((): AnySQLiteColumn => tasks.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    notes: text("notes").notNull().default(""),
    status: text("status", { enum: TASK_STATUSES }).notNull().default("todo"),
    position: integer("position").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(now),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(now),
    completedAt: integer("completed_at", { mode: "timestamp_ms" }),
  },
  (t) => [index("tasks_project_idx").on(t.projectId, t.position), index("tasks_parent_idx").on(t.parentId)],
);

export const PR_STATES = ["open", "merged", "closed"] as const;

/** PR GitHub rattachées à une tâche. Titre, état et branches sont une copie de GitHub (null : pas encore lus). */
export const taskPrs = sqliteTable(
  "task_prs",
  {
    taskId: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
    /** https://github.com/owner/repo/pull/12, owner/repo en minuscules. */
    url: text("url").notNull(),
    title: text("title"),
    state: text("state", { enum: PR_STATES }),
    /** Branche de départ et branche cible (celle où la PR est, ou sera, mergée). */
    head: text("head"),
    base: text("base"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(now),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.url] }), index("task_prs_url_idx").on(t.url)],
);

export type TaskPr = { url: string; title: string | null; state: (typeof PR_STATES)[number] | null; head: string | null; base: string | null };
export type ProjectLink = { label: string; url: string };
export type Project = typeof projects.$inferSelect;
export type Task = typeof tasks.$inferSelect;
