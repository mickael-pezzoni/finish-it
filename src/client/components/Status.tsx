import { Circle, CircleCheck, CircleDot, type LucideIcon } from "lucide-react";
import type { TaskStatus } from "../api";

export const STATUSES: TaskStatus[] = ["todo", "doing", "done"];
export const STATUS_LABEL: Record<TaskStatus, string> = { todo: "À faire", doing: "En cours", done: "Fait" };
export const NEXT_STATUS: Record<TaskStatus, TaskStatus> = { todo: "doing", doing: "done", done: "todo" };
const ICON: Record<TaskStatus, LucideIcon> = { todo: Circle, doing: CircleDot, done: CircleCheck };

export function StatusIcon({ status, size = 18 }: { status: TaskStatus; size?: number }) {
  const Icon = ICON[status];
  return <Icon className={`status-icon ${status}`} size={size} aria-hidden />;
}

/** Bouton rond qui fait passer la tâche au statut suivant. */
export function StatusButton({ status, onChange }: { status: TaskStatus; onChange: (s: TaskStatus) => void }) {
  const label = `${STATUS_LABEL[status]} → ${STATUS_LABEL[NEXT_STATUS[status]]}`;
  return (
    <button type="button" className="icon-btn" title={label} aria-label={label} onClick={() => onChange(NEXT_STATUS[status])}>
      <StatusIcon status={status} size={20} />
    </button>
  );
}
