export type TaskStatus = "todo" | "doing" | "done";
export type Task = {
  id: string;
  projectId: string;
  title: string;
  notes: string;
  status: TaskStatus;
  position: number;
  completedAt: string | null;
};
export type Project = {
  id: string;
  name: string;
  description: string;
  repoUrl: string | null;
  archived: boolean;
  updatedAt: string;
};
export type ProjectSummary = Project & { taskCount: number; doneCount: number; doingCount: number };
export type ProjectDetail = Project & { tasks: Task[] };
export type AppState = { setupDone: boolean; user: { id: number; username: string } | null; mcpUrl: string };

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
  setup: (username: string, password: string) => request("POST", "/setup", { username, password }),
  login: (username: string, password: string) => request("POST", "/login", { username, password }),
  logout: () => request("POST", "/logout"),
  projects: (archived = false) => request<ProjectSummary[]>("GET", `/projects${archived ? "?archived=1" : ""}`),
  project: (id: string) => request<ProjectDetail>("GET", `/projects/${id}`),
  createProject: (p: { name: string; description?: string; repoUrl?: string | null }) =>
    request<Project>("POST", "/projects", p),
  updateProject: (id: string, p: Partial<Pick<Project, "name" | "description" | "repoUrl" | "archived">>) =>
    request<Project>("PATCH", `/projects/${id}`, p),
  deleteProject: (id: string) => request("DELETE", `/projects/${id}`),
  addTask: (projectId: string, t: { title: string; notes?: string; status?: TaskStatus }) =>
    request<Task>("POST", `/projects/${projectId}/tasks`, t),
  updateTask: (id: string, t: Partial<Pick<Task, "title" | "notes" | "status">>) => request<Task>("PATCH", `/tasks/${id}`, t),
  deleteTask: (id: string) => request("DELETE", `/tasks/${id}`),
  reorder: (projectId: string, ids: string[]) => request("PUT", `/projects/${projectId}/order`, { ids }),
};
