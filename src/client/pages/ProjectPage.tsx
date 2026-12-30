import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import {
  Archive, ArchiveRestore, ArrowRight, ChevronDown, ChevronRight, Columns3, CornerDownRight, GripVertical, ImagePlus,
  List, Pencil, Plus, StickyNote, Target, Trash2, X,
} from "lucide-react";
import { api, type GithubStatus, type ProjectDetail, type ProjectLink, type Task, type TaskPatch, type TaskStatus } from "../api";
import { Progress } from "../components/Progress";
import { GithubPanel, isGithubRepo, LatestVersion, useGithub } from "../components/GithubPanel";
import { RepoLink } from "../components/RepoLink";
import { Logo } from "../components/Logo";
import { Links, LinksEditor } from "../components/LinksEditor";
import { NEXT_STATUS, STATUS_LABEL, STATUSES, StatusButton, StatusIcon } from "../components/Status";
import { PrChips } from "../components/TaskPrs";
import { AddSubtask, TaskDialog } from "../components/TaskDialog";
import { navigate } from "../router";

type Filter = "all" | "open" | TaskStatus;
const FILTERS: [Filter, string][] = [
  ["open", "Restantes"],
  ["all", "Toutes"],
  ["todo", "À faire"],
  ["doing", "En cours"],
  ["done", "Faites"],
];

/** Une couleur par tâche parente, pour repérer ses sous-tâches d'un coup d'œil (liste et Kanban). */
const PARENT_COLORS = ["#6366f1", "#0ea5e9", "#ec4899", "#14b8a6", "#8b5cf6", "#f97316", "#84cc16", "#ef4444"];
function parentColors(tasks: Task[]) {
  const ids = new Set(tasks.map((t) => t.parentId));
  // Triées par date de création (puis id, car un lot créé par le MCP partage la même seconde) : réordonner la liste ne change pas les couleurs.
  const parents = tasks.filter((t) => ids.has(t.id)).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  return new Map(parents.map((p, i) => [p.id, PARENT_COLORS[i % PARENT_COLORS.length]]));
}
const colorVar = (color: string | undefined) => (color ? ({ "--parent": color } as CSSProperties) : undefined);

export function ProjectPage({ id }: { id: string }) {
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("open");
  const [editing, setEditing] = useState(false);
  const [taskError, setTaskError] = useState<string | null>(null);
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const [view, setView] = useState<"list" | "board">(() => (localStorage.getItem("finish-it-view") === "board" ? "board" : "list"));
  const chooseView = (v: "list" | "board") => {
    setView(v);
    localStorage.setItem("finish-it-view", v);
  };

  const load = useCallback(() => api.project(id).then(setProject, (e) => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  const github = useGithub(id, project?.repoUrl);
  // Reporte sur les tâches l'état des PR lu à chaque rafraîchissement, sans toucher aux rattachements.
  // Une PR qui vient d'être mergée peut avoir fini des tâches côté serveur : on recharge alors le projet.
  useEffect(() => {
    const fresh = new Map(github.data?.taskPrs.map((pr) => [pr.url, pr]));
    if (project?.tasks.some((t) => t.prs.some((pr) => pr.state === "open" && fresh.get(pr.url)?.state === "merged"))) load();
    else if (fresh.size)
      setProject((p) => p && { ...p, tasks: p.tasks.map((t) => (t.prs.length ? { ...t, prs: t.prs.map((pr) => fresh.get(pr.url) ?? pr) } : t)) });
  }, [github.data]);

  if (error) return <p className="error">{error}</p>;
  if (!project) return <p className="muted">Chargement…</p>;

  const tasks = project.tasks;
  const setTasks = (fn: (t: Task[]) => Task[]) => setProject((p) => (p ? { ...p, tasks: fn(p.tasks) } : p));
  // En cas de refus, on affiche l'erreur et on recharge pour revenir à l'état réel du serveur.
  const run = (p: Promise<unknown>) => {
    setTaskError(null);
    return p.catch((e) => { setTaskError(e.message); load(); });
  };

  const updateTask = (task: Task, patch: TaskPatch) => {
    setTasks((ts) => ts.map((t) => (t.id === task.id ? { ...t, ...patch } : t)));
    run(api.updateTask(task.id, patch));
  };
  const addTask = async (title: string, parentId: string | null = null) => {
    await run(api.addTask(project.id, { title, parentId }).then((t) => setTasks((ts) => [...ts, t])));
  };
  const changePrs = async (task: Task, change: { addPrs?: string[]; removePrs?: string[] }) => {
    const { prs } = await api.updateTaskPrs(task.id, change);
    setTasks((ts) => ts.map((t) => (t.id === task.id ? { ...t, prs } : t)));
  };
  const removeTask = (task: Task) => {
    const n = tasks.filter((t) => t.parentId === task.id).length;
    const kept = n ? ` Ses ${n} sous-tâche${n > 1 ? "s" : ""} seront gardées comme tâches indépendantes.` : "";
    if (!confirm(`Supprimer « ${task.title} » ?${kept}`)) return;
    setOpenTaskId(null);
    setTasks((ts) => ts.filter((t) => t.id !== task.id).map((t) => (t.parentId === task.id ? { ...t, parentId: null } : t)));
    run(api.deleteTask(task.id));
  };
  /** Dépose une tâche sur une autre : elle prend sa place, et rejoint son groupe si besoin. */
  const move = (dragId: string, overId: string) => {
    const drag = tasks.find((t) => t.id === dragId);
    let over = tasks.find((t) => t.id === overId);
    if (!drag || !over) return;
    // Une tâche parente se déplace avec son groupe : elle vise la tâche racine, jamais une sous-tâche.
    const isParent = tasks.some((t) => t.parentId === drag.id);
    if (isParent && over.parentId) over = tasks.find((t) => t.id === over!.parentId);
    if (!over || over.id === drag.id) return;
    const ids = tasks.map((t) => t.id);
    const to = ids.indexOf(over.id);
    ids.splice(ids.indexOf(dragId), 1);
    ids.splice(to, 0, dragId);
    const parentId = over.parentId;
    setTasks((ts) => ids.map((i) => ts.find((t) => t.id === i)!).map((t) => (t.id === dragId ? { ...t, parentId } : t)));
    run(
      (parentId !== drag.parentId ? api.updateTask(dragId, { parentId }) : Promise.resolve()).then(() => api.reorder(project.id, ids)),
    );
  };

  const matches = (t: Task) => (filter === "all" ? true : filter === "open" ? t.status !== "done" : t.status === filter);
  // Une tâche parente reste affichée dès qu'une de ses sous-tâches correspond au filtre.
  const groups = tasks
    .filter((t) => !t.parentId)
    .map((task) => {
      const all = tasks.filter((s) => s.parentId === task.id);
      return { task, all, shown: all.filter(matches) };
    })
    .filter((g) => matches(g.task) || g.shown.length > 0);
  const colors = parentColors(tasks);
  const openTask = tasks.find((t) => t.id === openTaskId);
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
                <h1>{project.name} <LatestVersion data={github.data} /></h1>
                <div className="meta">
                  {project.repoUrl ? <RepoLink url={project.repoUrl} /> : <span className="muted small-text">Sans repo</span>}
                  {project.archived && <span className="tag">Archivé</span>}
                </div>
              </div>
            </div>
            <div className="row">
              <div className="seg" role="group" aria-label="Affichage">
                <button className={view === "list" ? "on" : ""} onClick={() => chooseView("list")}><List size={15} aria-hidden /> Liste</button>
                <button className={view === "board" ? "on" : ""} onClick={() => chooseView("board")}><Columns3 size={15} aria-hidden /> Kanban</button>
              </div>
              <button className="ghost small" onClick={() => setEditing(true)}><Pencil size={14} aria-hidden /> Modifier</button>
            </div>
          </div>

          <div className="overview">
            <div className="tiles">
              <div className="tile"><b>{todo}</b><span><StatusIcon status="todo" size={14} /> À faire</span></div>
              <div className="tile doing"><b>{doing}</b><span><StatusIcon status="doing" size={14} /> En cours</span></div>
              <div className="tile done"><b>{done}</b><span><StatusIcon status="done" size={14} /> Faites</span></div>
            </div>
            <div className="overview-main">
              {project.description && <p className="desc">{project.description}</p>}
              <Progress done={done} doing={doing} total={tasks.length} />
            </div>
          </div>
          <Links links={project.links} />
          {isGithubRepo(project.repoUrl) && <GithubPanel key={project.id} {...github} tasks={tasks} onOpenTask={(t) => setOpenTaskId(t.id)} />}
        </>
      )}

      <NewTask onAdd={(title) => addTask(title)} />
      {taskError && <p className="error" role="alert">{taskError}</p>}

      {view === "board" ? (
        <Board tasks={tasks} github={github.data} colors={colors} onStatus={(t, status) => updateTask(t, { status })} onOpen={(t) => setOpenTaskId(t.id)} />
      ) : (
        <>
          <div className="filters">
            {FILTERS.map(([f, label]) => (
              <button key={f} className={`chip${filter === f ? " on" : ""}`} onClick={() => setFilter(f)}>
                {label}
              </button>
            ))}
          </div>
          {groups.length === 0 ? (
            <p className="muted empty-tasks">{tasks.length === 0 ? "Aucune tâche. Ajoute la première ci-dessus." : "Rien ici."}</p>
          ) : (
            <ul className="tasks">
              {groups.map((g) => (
                <TaskGroup
                  key={g.task.id}
                  {...g}
                  color={colors.get(g.task.id)}
                  github={github.data}
                  onUpdate={updateTask}
                  onOpen={(t) => setOpenTaskId(t.id)}
                  onMove={move}
                  onAddSubtask={(title) => addTask(title, g.task.id)}
                />
              ))}
            </ul>
          )}
        </>
      )}

      {openTask && (
        <TaskDialog
          key={openTask.id}
          task={openTask}
          tasks={tasks}
          github={github.data}
          onUpdate={updateTask}
          onPrs={changePrs}
          onRemove={removeTask}
          onAddSubtask={(parent, title) => addTask(title, parent.id)}
          onOpen={(t) => setOpenTaskId(t.id)}
          onClose={() => setOpenTaskId(null)}
        />
      )}
    </div>
  );
}

/** Kanban simple : une colonne par statut, on glisse une carte pour changer son statut. */
function Board({
  tasks,
  github,
  colors,
  onStatus,
  onOpen,
}: {
  tasks: Task[];
  github: GithubStatus | null;
  colors: Map<string, string>;
  onStatus: (t: Task, status: TaskStatus) => void;
  onOpen: (t: Task) => void;
}) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [overCol, setOverCol] = useState<TaskStatus | null>(null);
  return (
    <div className="board">
      {STATUSES.map((col) => {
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
            <h3><span className="col-name"><StatusIcon status={col} size={16} /> {STATUS_LABEL[col]}</span> <span className="count">{items.length}</span></h3>
            <div className="cards">
              {items.map((t) => {
                const parent = t.parentId ? tasks.find((p) => p.id === t.parentId) : undefined;
                const children = tasks.filter((c) => c.parentId === t.id);
                return (
                  <div
                    key={t.id}
                    className={`kcard${dragId === t.id ? " dragging" : ""}${children.length ? " is-parent" : ""}${parent ? " is-sub" : ""}`}
                    style={colorVar(colors.get(parent?.id ?? t.id))}
                    draggable
                    onDragStart={() => setDragId(t.id)}
                    onDragEnd={() => { setDragId(null); setOverCol(null); }}
                  >
                    {parent && (
                      <button className="parent-tag" title={`Sous-tâche de « ${parent.title} »`} onClick={() => onOpen(parent)}>
                        <CornerDownRight size={12} aria-hidden /> <span>{parent.title}</span>
                      </button>
                    )}
                    <div className="kcard-main">
                      <button className="task-title" title="Modifier" onClick={() => onOpen(t)}>
                        {children.length > 0 && <Target className="parent-icon" size={16} aria-label="Tâche parente" />}
                        <span className="title-text">{t.title}</span>
                        {t.notes && <StickyNote className="has-notes" size={13} aria-label="Notes" />}
                      </button>
                      {col !== "done" && (
                        <button className="icon-btn" title={`Passer en « ${STATUS_LABEL[NEXT_STATUS[col]]} »`} aria-label={`Passer en « ${STATUS_LABEL[NEXT_STATUS[col]]} »`} onClick={() => onStatus(t, NEXT_STATUS[col])}><ArrowRight size={16} /></button>
                      )}
                    </div>
                    {t.prs.length > 0 && <div className="pr-chips"><PrChips prs={t.prs} github={github} /></div>}
                    {children.length > 0 && <SubProgress tasks={children} />}
                  </div>
                );
              })}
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
      <button className="primary" disabled={!title.trim()}><Plus size={16} aria-hidden /> Ajouter</button>
    </form>
  );
}

/** Avancement des sous-tâches d'une tâche parente. */
function SubProgress({ tasks }: { tasks: Task[] }) {
  const done = tasks.filter((t) => t.status === "done").length;
  const doing = tasks.filter((t) => t.status === "doing").length;
  return (
    <span className="sub-progress" title={`${done} sous-tâche${done > 1 ? "s" : ""} sur ${tasks.length} faite${done > 1 ? "s" : ""}`}>
      <Progress done={done} doing={doing} total={tasks.length} />
      <span>{done}/{tasks.length}</span>
    </span>
  );
}

let dragging: string | null = null;

/** Une tâche racine et, si elle en a, ses sous-tâches repliables en dessous. */
function TaskGroup({
  task,
  all,
  shown,
  color,
  github,
  onUpdate,
  onOpen,
  onMove,
  onAddSubtask,
}: {
  task: Task;
  all: Task[];
  shown: Task[];
  color: string | undefined;
  github: GithubStatus | null;
  onUpdate: (t: Task, patch: TaskPatch) => void;
  onOpen: (t: Task) => void;
  onMove: (dragId: string, overId: string) => void;
  onAddSubtask: (title: string) => Promise<void>;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [adding, setAdding] = useState(false);
  const row = { github, onUpdate, onOpen, onMove };
  return (
    <li className={`task-group${all.length ? " is-parent" : ""}`} style={colorVar(color)}>
      <TaskRow
        {...row}
        task={task}
        subtasks={all}
        collapsed={collapsed}
        onToggle={() => setCollapsed((c) => !c)}
        onAdd={() => { setAdding(true); setCollapsed(false); }}
      />
      {!collapsed && (shown.length > 0 || adding) && (
        <div className="subtasks">
          {shown.length > 0 && (
            <ul>
              {shown.map((t) => <li key={t.id}><TaskRow {...row} task={t} /></li>)}
            </ul>
          )}
          {adding && <AddSubtask onAdd={onAddSubtask} onCancel={() => setAdding(false)} />}
        </div>
      )}
    </li>
  );
}

function TaskRow({
  task,
  subtasks = [],
  collapsed,
  github,
  onToggle,
  onAdd,
  onUpdate,
  onOpen,
  onMove,
}: {
  task: Task;
  subtasks?: Task[];
  collapsed?: boolean;
  github: GithubStatus | null;
  onToggle?: () => void;
  /** Absent pour une sous-tâche : un seul niveau. */
  onAdd?: () => void;
  onUpdate: (t: Task, patch: TaskPatch) => void;
  onOpen: (t: Task) => void;
  onMove: (dragId: string, overId: string) => void;
}) {
  const [over, setOver] = useState(false);
  const isParent = subtasks.length > 0;
  return (
    <div
      className={`task ${task.status}${over ? " over" : ""}`}
      draggable
      onDragStart={() => (dragging = task.id)}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={() => { setOver(false); if (dragging) onMove(dragging, task.id); dragging = null; }}
    >
      <GripVertical className="grip" size={16} aria-hidden />
      <StatusButton status={task.status} onChange={(status) => onUpdate(task, { status })} />
      <button className="task-title" title="Modifier" onClick={() => onOpen(task)}>
        {isParent && <Target className="parent-icon" size={17} aria-label="Tâche parente" />}
        <span className="title-text">{task.title}</span>
        {task.notes && <StickyNote className="has-notes" size={14} aria-label="Notes" />}
      </button>
      {task.prs.length > 0 && <span className="pr-chips"><PrChips prs={task.prs} github={github} /></span>}
      {isParent && <SubProgress tasks={subtasks} />}
      <span className={`pill ${task.status}`}>{STATUS_LABEL[task.status]}</span>
      <div className="task-actions">
        {onAdd && <button className="icon-btn" title="Ajouter une sous-tâche" aria-label="Ajouter une sous-tâche" onClick={onAdd}><Plus size={16} /></button>}
        <button className="icon-btn" title="Modifier" aria-label={`Modifier « ${task.title} »`} onClick={() => onOpen(task)}><Pencil size={15} /></button>
        {isParent && (
          <button className="icon-btn" title={collapsed ? "Déplier" : "Replier"} aria-label={collapsed ? "Déplier" : "Replier"} aria-expanded={!collapsed} onClick={onToggle}>
            {collapsed ? <ChevronRight size={17} /> : <ChevronDown size={17} />}
          </button>
        )}
      </div>
    </div>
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
            <ImagePlus size={15} aria-hidden /> {uploading ? "Envoi…" : logoKey ? "Changer le logo" : "Ajouter un logo"}
            <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden disabled={uploading} onChange={(e) => { pickLogo(e.target.files?.[0]); e.target.value = ""; }} />
          </label>
          {logoKey && <button type="button" className="ghost small" onClick={dropLogo}><X size={14} aria-hidden /> Retirer</button>}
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
          <button type="button" className="ghost small" onClick={toggleArchive}>{project.archived ? <ArchiveRestore size={14} aria-hidden /> : <Archive size={14} aria-hidden />} {project.archived ? "Désarchiver" : "Archiver"}</button>
          <button type="button" className="danger small" onClick={remove}><Trash2 size={14} aria-hidden /> Supprimer</button>
        </div>
        <div className="row">
          <button type="button" className="ghost" onClick={() => onClose()}>Annuler</button>
          <button className="primary">Enregistrer</button>
        </div>
      </div>
    </form>
  );
}
