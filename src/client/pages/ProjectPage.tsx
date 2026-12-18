import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, type ProjectDetail, type Task, type TaskStatus } from "../api";
import { Progress } from "../components/Progress";
import { RepoLink } from "../components/RepoLink";
import { Logo } from "../components/Logo";
import { Links, LinksEditor } from "../components/LinksEditor";
import type { ProjectLink } from "../api";
import { linkProps, navigate } from "../router";

const STATUS_LABEL: Record<TaskStatus, string> = { todo: "À faire", doing: "En cours", done: "Fait" };
const NEXT_STATUS: Record<TaskStatus, TaskStatus> = { todo: "doing", doing: "done", done: "todo" };
type Filter = "all" | "open" | TaskStatus;
const FILTERS: [Filter, string][] = [
  ["open", "Restantes"],
  ["all", "Toutes"],
  ["todo", "À faire"],
  ["doing", "En cours"],
  ["done", "Faites"],
];

export function ProjectPage({ id }: { id: string }) {
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("open");
  const [editing, setEditing] = useState(false);
  const [view, setView] = useState<"list" | "board">(() => (localStorage.getItem("finish-it-view") === "board" ? "board" : "list"));
  const chooseView = (v: "list" | "board") => {
    setView(v);
    localStorage.setItem("finish-it-view", v);
  };

  useEffect(() => {
    api.project(id).then(setProject, (e) => setError(e.message));
  }, [id]);

  if (error) return <p className="error">{error}</p>;
  if (!project) return <p className="muted">Chargement…</p>;

  const tasks = project.tasks;
  const setTasks = (fn: (t: Task[]) => Task[]) => setProject((p) => (p ? { ...p, tasks: fn(p.tasks) } : p));
  const run = (p: Promise<unknown>) => p.catch((e) => setError(e.message));

  const updateTask = (task: Task, patch: Partial<Task>) => {
    setTasks((ts) => ts.map((t) => (t.id === task.id ? { ...t, ...patch } : t)));
    run(api.updateTask(task.id, patch));
  };
  const removeTask = (task: Task) => {
    setTasks((ts) => ts.filter((t) => t.id !== task.id));
    run(api.deleteTask(task.id));
  };
  const move = (dragId: string, overId: string) => {
    if (dragId === overId) return;
    const ids = tasks.map((t) => t.id);
    const to = ids.indexOf(overId);
    ids.splice(ids.indexOf(dragId), 1);
    ids.splice(to, 0, dragId);
    setTasks((ts) => ids.map((i) => ts.find((t) => t.id === i)!));
    run(api.reorder(project.id, ids));
  };

  const visible = tasks.filter((t) => (filter === "all" ? true : filter === "open" ? t.status !== "done" : t.status === filter));
  const done = tasks.filter((t) => t.status === "done").length;
  const doing = tasks.filter((t) => t.status === "doing").length;

  const todo = tasks.length - done - doing;

  return (
    <div className="project-page">
      {editing ? (
        <EditProject project={project} onClose={(p) => { if (p) setProject({ ...project, ...p }); setEditing(false); }} />
      ) : (
        <>
          <div className="project-top">
            <div className="project-id-row">
              <Logo project={project} size={56} />
              <div className="project-id">
                <h1>{project.name}</h1>
                <div className="meta">
                  {project.repoUrl ? <RepoLink url={project.repoUrl} /> : <span className="muted small-text">Sans repo</span>}
                  {project.archived && <span className="tag">Archivé</span>}
                </div>
              </div>
            </div>
            <div className="row">
              <div className="seg" role="group" aria-label="Affichage">
                <button className={view === "list" ? "on" : ""} onClick={() => chooseView("list")}>Liste</button>
                <button className={view === "board" ? "on" : ""} onClick={() => chooseView("board")}>Kanban</button>
              </div>
              <button className="ghost small" onClick={() => setEditing(true)}>Modifier</button>
            </div>
          </div>

          <div className="overview">
            <div className="tiles">
              <div className="tile"><b>{todo}</b><span>À faire</span></div>
              <div className="tile doing"><b>{doing}</b><span>En cours</span></div>
              <div className="tile done"><b>{done}</b><span>Faites</span></div>
            </div>
            <div className="overview-main">
              {project.description && <p className="desc">{project.description}</p>}
              <Progress done={done} doing={doing} total={tasks.length} />
            </div>
          </div>
          <Links links={project.links} />
        </>
      )}

      <NewTask
        onAdd={async (title) => {
          const t = await api.addTask(project.id, { title });
          setTasks((ts) => [...ts, t]);
        }}
      />

      {view === "board" ? (
        <Board tasks={tasks} onStatus={(t, status) => updateTask(t, { status })} />
      ) : (
        <>
          <div className="filters">
            {FILTERS.map(([f, label]) => (
              <button key={f} className={`chip${filter === f ? " on" : ""}`} onClick={() => setFilter(f)}>
                {label}
              </button>
            ))}
          </div>
          {visible.length === 0 ? (
            <p className="muted empty-tasks">{tasks.length === 0 ? "Aucune tâche. Ajoute la première ci-dessus." : "Rien ici."}</p>
          ) : (
            <ul className="tasks">
              {visible.map((t) => (
                <TaskRow key={t.id} task={t} onUpdate={updateTask} onRemove={removeTask} onMove={move} />
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

const COLUMNS: TaskStatus[] = ["todo", "doing", "done"];

/** Kanban simple : une colonne par statut, on glisse une carte pour changer son statut. */
function Board({ tasks, onStatus }: { tasks: Task[]; onStatus: (t: Task, status: TaskStatus) => void }) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [overCol, setOverCol] = useState<TaskStatus | null>(null);
  return (
    <div className="board">
      {COLUMNS.map((col) => {
        const items = tasks.filter((t) => t.status === col);
        return (
          <section
            key={col}
            className={`column ${col}${overCol === col ? " over" : ""}`}
            onDragOver={(e) => { e.preventDefault(); setOverCol(col); }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOverCol(null); }}
            onDrop={() => {
              const t = tasks.find((x) => x.id === dragId);
              if (t && t.status !== col) onStatus(t, col);
              setDragId(null);
              setOverCol(null);
            }}
          >
            <h3>{STATUS_LABEL[col]} <span className="count">{items.length}</span></h3>
            <div className="cards">
              {items.map((t) => (
                <div
                  key={t.id}
                  className={`kcard${dragId === t.id ? " dragging" : ""}`}
                  draggable
                  onDragStart={() => setDragId(t.id)}
                  onDragEnd={() => { setDragId(null); setOverCol(null); }}
                >
                  <span>{t.title}</span>
                  {col !== "done" && (
                    <button className="ghost small" title={`Passer en « ${STATUS_LABEL[NEXT_STATUS[col]]} »`} onClick={() => onStatus(t, NEXT_STATUS[col])}>→</button>
                  )}
                </div>
              ))}
              {items.length === 0 && <p className="muted small-text empty-col">Rien ici</p>}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function NewTask({ onAdd }: { onAdd: (title: string) => Promise<void> }) {
  const [title, setTitle] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const v = title.trim();
    if (!v) return;
    setTitle("");
    await onAdd(v);
  };
  return (
    <form className="new-task" onSubmit={submit}>
      <input placeholder="Ajouter une tâche… (Entrée)" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} />
      <button className="primary" disabled={!title.trim()}>Ajouter</button>
    </form>
  );
}

let dragging: string | null = null;

function TaskRow({
  task,
  onUpdate,
  onRemove,
  onMove,
}: {
  task: Task;
  onUpdate: (t: Task, patch: Partial<Task>) => void;
  onRemove: (t: Task) => void;
  onMove: (dragId: string, overId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(task.title);
  const [notes, setNotes] = useState(task.notes);
  const [over, setOver] = useState(false);
  useEffect(() => { setTitle(task.title); setNotes(task.notes); }, [task.title, task.notes]);

  const save = () => {
    const patch: Partial<Task> = {};
    if (title.trim() && title.trim() !== task.title) patch.title = title.trim();
    if (notes !== task.notes) patch.notes = notes;
    if (Object.keys(patch).length) onUpdate(task, patch);
  };

  return (
    <li
      className={`task ${task.status}${over ? " over" : ""}`}
      draggable={!open}
      onDragStart={() => (dragging = task.id)}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={() => { setOver(false); if (dragging) onMove(dragging, task.id); dragging = null; }}
    >
      <div className="task-main">
        <span className="grip" aria-hidden>⋮⋮</span>
        <button
          className={`status ${task.status}`}
          title={`${STATUS_LABEL[task.status]} → ${STATUS_LABEL[NEXT_STATUS[task.status]]}`}
          onClick={() => onUpdate(task, { status: NEXT_STATUS[task.status] })}
        >
          {task.status === "done" ? "✓" : task.status === "doing" ? "◐" : ""}
        </button>
        <button className="task-title" onClick={() => setOpen((o) => !o)}>
          {task.title}
          {task.notes && !open && <span className="has-notes" title="Notes">¶</span>}
        </button>
        <span className={`pill ${task.status}`}>{STATUS_LABEL[task.status]}</span>
      </div>
      {open && (
        <div className="task-edit">
          <input value={title} onChange={(e) => setTitle(e.target.value)} onBlur={save} maxLength={300} />
          <textarea rows={3} placeholder="Notes…" value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={save} />
          <div className="row-between">
            <select value={task.status} onChange={(e) => onUpdate(task, { status: e.target.value as TaskStatus })}>
              {(Object.keys(STATUS_LABEL) as TaskStatus[]).map((s) => (
                <option key={s} value={s}>{STATUS_LABEL[s]}</option>
              ))}
            </select>
            <button className="danger small" onClick={() => onRemove(task)}>Supprimer</button>
          </div>
        </div>
      )}
    </li>
  );
}

function EditProject({ project, onClose }: { project: ProjectDetail; onClose: (p?: Partial<ProjectDetail>) => void }) {
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description);
  const [repo, setRepo] = useState(project.repoUrl ?? "");
  const [links, setLinks] = useState<ProjectLink[]>(project.links ?? []);
  const [error, setError] = useState<string | null>(null);
  const [logoKey, setLogoKey] = useState(project.logoKey);
  const [uploading, setUploading] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => nameRef.current?.focus(), []);

  const pickLogo = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      setLogoKey((await api.uploadLogo(project.id, file)).logoKey);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
    }
  };
  const dropLogo = async () => {
    setLogoKey((await api.removeLogo(project.id)).logoKey);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const p = await api.updateProject(project.id, {
        name,
        description,
        repoUrl: repo.trim() || null,
        links: links.filter((l) => l.url.trim()),
      });
      onClose({ ...p, logoKey });
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const toggleArchive = async () => onClose(await api.updateProject(project.id, { archived: !project.archived }));
  const remove = async () => {
    if (!confirm(`Supprimer définitivement « ${project.name} » et ses ${project.tasks.length} tâches ?`)) return;
    await api.deleteProject(project.id);
    navigate("/", true);
  };

  return (
    <form className="card edit-project" onSubmit={submit}>
      <div className="logo-edit">
        <Logo project={{ ...project, logoKey }} size={64} />
        <div className="logo-actions">
          <label className="file-btn">
            {uploading ? "Envoi…" : logoKey ? "Changer le logo" : "Ajouter un logo"}
            <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden disabled={uploading} onChange={(e) => { pickLogo(e.target.files?.[0]); e.target.value = ""; }} />
          </label>
          {logoKey && <button type="button" className="ghost small" onClick={dropLogo}>Retirer</button>}
          <span className="muted small-text">PNG, JPEG, WebP ou GIF</span>
        </div>
      </div>
      <label>Nom<input ref={nameRef} value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} /></label>
      <label>Description<textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
      <label>
        Repo GitHub <span className="muted">(vide = sans repo)</span>
        <input value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="owner/repo" />
      </label>
      <LinksEditor value={links} onChange={setLinks} />
      {error && <p className="error">{error}</p>}
      <div className="row-between">
        <div className="row">
          <button type="button" className="ghost small" onClick={toggleArchive}>{project.archived ? "Désarchiver" : "Archiver"}</button>
          <button type="button" className="danger small" onClick={remove}>Supprimer</button>
        </div>
        <div className="row">
          <button type="button" className="ghost" onClick={() => onClose()}>Annuler</button>
          <button className="primary">Enregistrer</button>
        </div>
      </div>
    </form>
  );
}
