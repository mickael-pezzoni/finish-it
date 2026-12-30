import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { ListTree, Plus, Trash2, X } from "lucide-react";
import type { GithubStatus, Task, TaskPatch, TaskStatus } from "../api";
import { TaskPrsEditor } from "./TaskPrs";
import { STATUS_LABEL, STATUSES, StatusButton } from "./Status";

/** Fenêtre d'édition d'une tâche : titre, notes, statut, tâche parente, sous-tâches et PR. */
export function TaskDialog({
  task,
  tasks,
  github,
  onUpdate,
  onPrs,
  onRemove,
  onAddSubtask,
  onOpen,
  onClose,
}: {
  task: Task;
  tasks: Task[];
  github: GithubStatus | null;
  onUpdate: (t: Task, patch: TaskPatch) => void;
  onPrs: (t: Task, change: { addPrs?: string[]; removePrs?: string[] }) => Promise<void>;
  onRemove: (t: Task) => void;
  onAddSubtask: (parent: Task, title: string) => Promise<void>;
  onOpen: (t: Task) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState(task.title);
  const [notes, setNotes] = useState(task.notes);
  const [status, setStatus] = useState<TaskStatus>(task.status);
  const [parentId, setParentId] = useState(task.parentId ?? "");
  // close() avant le retrait de la page : c'est lui qui rend le focus à l'élément d'où la fenêtre a été ouverte.
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  const children = tasks.filter((t) => t.parentId === task.id);
  const parents = tasks.filter((t) => !t.parentId && t.id !== task.id);

  const save = () => {
    const patch: TaskPatch = {};
    if (title.trim() && title.trim() !== task.title) patch.title = title.trim();
    if (notes.trim() !== task.notes) patch.notes = notes.trim();
    if (status !== task.status) patch.status = status;
    if ((parentId || null) !== task.parentId) patch.parentId = parentId || null;
    if (Object.keys(patch).length) onUpdate(task, patch);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save();
    onClose();
  };

  return (
    <dialog
      ref={ref}
      className="task-dialog"
      aria-label="Modifier la tâche"
      onCancel={(e) => { e.preventDefault(); onClose(); }}
    >
      <form id="task-form" onSubmit={submit}>
        <div className="row-between">
          <h2>{task.parentId ? "Modifier la sous-tâche" : "Modifier la tâche"}</h2>
          <button type="button" className="icon-btn" title="Fermer" aria-label="Fermer" onClick={onClose}><X size={18} /></button>
        </div>
        <label>Nom<input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={300} /></label>
        <label>Notes<textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={10000} /></label>
        <div className="fields">
          <label>
            Statut
            <select value={status} onChange={(e) => setStatus(e.target.value as TaskStatus)}>
              {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </select>
          </label>
          {children.length === 0 && (
            <label>
              Rattachée à
              <select value={parentId} onChange={(e) => setParentId(e.target.value)}>
                <option value="">Aucune tâche parente</option>
                {parents.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
              </select>
            </label>
          )}
        </div>
      </form>

      {!task.parentId && !parentId && (
        <section className="dialog-subs">
          <h3><ListTree size={15} aria-hidden /> Sous-tâches {children.length > 0 && <span className="count">{children.filter((c) => c.status === "done").length}/{children.length}</span>}</h3>
          {children.length > 0 && (
            <ul>
              {children.map((c) => (
                <li key={c.id}>
                  <StatusButton status={c.status} onChange={(s) => onUpdate(c, { status: s })} />
                  <button type="button" className={`task-title ${c.status}`} title="Modifier" onClick={() => { save(); onOpen(c); }}>{c.title}</button>
                </li>
              ))}
            </ul>
          )}
          <AddSubtask onAdd={(v) => onAddSubtask(task, v)} />
        </section>
      )}

      <TaskPrsEditor task={task} github={github} onChange={(change) => onPrs(task, change)} />

      <div className="row-between">
        <button type="button" className="danger small" onClick={() => onRemove(task)}><Trash2 size={15} aria-hidden /> Supprimer</button>
        <div className="row">
          <button type="button" className="ghost" onClick={onClose}>Annuler</button>
          <button className="primary" form="task-form">Enregistrer</button>
        </div>
      </div>
    </dialog>
  );
}

export function AddSubtask({ onAdd, onCancel }: { onAdd: (title: string) => Promise<void>; onCancel?: () => void }) {
  const [title, setTitle] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const v = title.trim();
    if (!v) return;
    setTitle("");
    onAdd(v);
  };
  return (
    <form className="add-subtask" onSubmit={submit}>
      <input
        autoFocus={!!onCancel}
        placeholder="Ajouter une sous-tâche…"
        aria-label="Ajouter une sous-tâche"
        value={title}
        maxLength={300}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape" && onCancel) onCancel(); }}
      />
      <button className="ghost small" title="Ajouter" aria-label="Ajouter la sous-tâche" disabled={!title.trim()}><Plus size={16} /></button>
      {onCancel && <button type="button" className="ghost small" title="Fermer" aria-label="Fermer" onClick={onCancel}><X size={16} /></button>}
    </form>
  );
}
