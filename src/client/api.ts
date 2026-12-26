export type TaskStatus = "todo" | "doing" | "done";
export type Task = {
  id: string;
  projectId: string;
  /** Tâche parente, null pour une tâche de premier niveau (un seul niveau de sous-tâches). */
  parentId: string | null;
  title: string;
  notes: string;
  status: TaskStatus;
  position: number;
  createdAt: string;
  completedAt: string | null;
  prs: TaskPr[];
};
/** PR rattachée à une tâche ; état null tant qu'il n'a pas pu être lu sur GitHub. */
export type TaskPr = { url: string; title: string | null; state: "open" | "merged" | "closed" | null; head: string | null; base: string | null };
export type TaskPatch = Partial<Pick<Task, "title" | "notes" | "status" | "parentId">>;
export type ProjectLink = { label: string; url: string };
export type Project = {
  id: string;
  name: string;
  description: string;
  repoUrl: string | null;
  logoKey: string | null;
  links: ProjectLink[];
  archived: boolean;
  updatedAt: string;
};
export type ProjectSummary = Project & { taskCount: number; doneCount: number; doingCount: number };
export type ProjectDetail = Project & { tasks: Task[] };
export type CiState = "success" | "failure" | "running" | "neutral";
export type GithubItem = { number: number; title: string; url: string; author: string; updatedAt: string };
export type GithubVersion = { tag: string; name: string; url: string; kind: "release" | "prerelease" | "tag"; at: string | null };
/** Suivi du repo GitHub lié ; une partie à null est inaccessible (voir warnings). */
export type GithubStatus = {
  repo: string;
  url: string;
  defaultBranch: string;
  issues: (GithubItem & { labels: string[] })[] | null;
  pulls: (GithubItem & { draft: boolean; ci: CiState | null; head: string; base: string })[] | null;
  ci: { name: string; state: CiState; url: string; at: string }[] | null;
  versions: GithubVersion[] | null;
  latestVersion: GithubVersion | null;
  moreIssues: boolean;
  morePulls: boolean;
  warnings: string[];
  /** PR rattachées aux tâches du projet, avec leur état à jour. */
  taskPrs: TaskPr[];
  fetchedAt: string;
};
export type AppState = { setupDone: boolean; user: { id: number; email: string } | null; mcpUrl: string };

export const logoUrl = (p: { id: string; logoKey: string | null }) =>
  p.logoKey ? `/api/projects/${p.id}/logo?v=${encodeURIComponent(p.logoKey)}` : null;

/** Réduit l'image à 256 px max et la convertit en WebP : léger, et le logo reste net partout. */
export async function prepareLogo(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 256 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/webp", 0.9));
  if (!blob) throw new Error("Impossible de lire cette image.");
  return blob;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: "same-origin",
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (json as { error?: string }).error ?? `Erreur ${res.status}`);
  return json as T;
}

export const api = {
  state: () => request<AppState>("GET", "/state"),
  sendCode: (email: string) => request("POST", "/code", { email }),
  verify: (email: string, code: string) => request("POST", "/verify", { email, code }),
  logout: () => request("POST", "/logout"),
  projects: (archived = false) => request<ProjectSummary[]>("GET", `/projects${archived ? "?archived=1" : ""}`),
  project: (id: string) => request<ProjectDetail>("GET", `/projects/${id}`),
  github: (id: string) => request<GithubStatus>("GET", `/projects/${id}/github`),
  createProject: (p: { name: string; description?: string; repoUrl?: string | null; links?: ProjectLink[] }) =>
    request<Project>("POST", "/projects", p),
  updateProject: (id: string, p: Partial<Pick<Project, "name" | "description" | "repoUrl" | "links" | "archived">>) =>
    request<Project>("PATCH", `/projects/${id}`, p),
  deleteProject: (id: string) => request("DELETE", `/projects/${id}`),
  uploadLogo: async (id: string, file: File) => {
    const blob = await prepareLogo(file).catch(() => {
      throw new Error("Image illisible : utilise un PNG, JPEG, WebP ou GIF.");
    });
    const res = await fetch(`/api/projects/${id}/logo`, { method: "PUT", headers: { "Content-Type": blob.type }, body: blob });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, (json as { error?: string }).error ?? `Erreur ${res.status}`);
    return json as Project;
  },
  removeLogo: (id: string) => request<Project>("DELETE", `/projects/${id}/logo`),
  addTask: (projectId: string, t: { title: string; notes?: string; status?: TaskStatus; parentId?: string | null }) =>
    request<Task>("POST", `/projects/${projectId}/tasks`, t),
  updateTask: (id: string, t: TaskPatch) => request<Task>("PATCH", `/tasks/${id}`, t),
  updateTaskPrs: (id: string, p: { addPrs?: string[]; removePrs?: string[] }) => request<Task>("PATCH", `/tasks/${id}`, p),
  deleteTask: (id: string) => request("DELETE", `/tasks/${id}`),
  reorder: (projectId: string, ids: string[]) => request("PUT", `/projects/${projectId}/order`, { ids }),
};
