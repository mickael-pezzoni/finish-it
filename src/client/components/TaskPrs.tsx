import { useState, type FormEvent } from "react";
import { GitMerge, GitPullRequest, GitPullRequestClosed, Plus, X, type LucideIcon } from "lucide-react";
import type { GithubStatus, Task, TaskPr } from "../api";
import { CiIcon } from "./GithubPanel";

const STATE: Record<NonNullable<TaskPr["state"]> | "unknown", [LucideIcon, string]> = {
  open: [GitPullRequest, "ouverte"],
  merged: [GitMerge, "mergée"],
  closed: [GitPullRequestClosed, "fermée"],
  unknown: [GitPullRequest, "état inconnu"],
};

export const samePr = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const prNumber = (url: string) => `#${url.split("/").pop()}`;

/** Pastilles des PR d'une tâche, avec leur état et leur CI tant qu'elles sont ouvertes. */
export function PrChips({ prs, github }: { prs: TaskPr[]; github: GithubStatus | null }) {
  return prs.map((pr) => <PrChip key={pr.url} pr={pr} github={github} />);
}

function PrChip({ pr, github }: { pr: TaskPr; github: GithubStatus | null }) {
  const [Icon, label] = STATE[pr.state ?? "unknown"];
  const ci = github?.pulls?.find((p) => samePr(p.url, pr.url))?.ci;
  const where = pr.base && (pr.state === "merged" ? ` dans ${pr.base}` : ` vers ${pr.base}`);
  const text = `PR ${prNumber(pr.url)} ${label}${where ?? ""}${pr.title ? ` : ${pr.title}` : ""}`;
  return (
    <a className={`pr-chip ${pr.state ?? "unknown"}`} href={pr.url} target="_blank" rel="noreferrer" title={text} aria-label={text} draggable={false}>
      <Icon size={13} aria-hidden /> {prNumber(pr.url)}
      {pr.base && <span className="pr-base">→ {pr.base}</span>}
      {ci && <CiIcon state={ci} />}
    </a>
  );
}

/** Section « Pull requests » de la fenêtre d'une tâche : rattacher et détacher, effet immédiat. */
export function TaskPrsEditor({
  task,
  github,
  onChange,
}: {
  task: Task;
  github: GithubStatus | null;
  onChange: (change: { addPrs?: string[]; removePrs?: string[] }) => Promise<void>;
}) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (change: { addPrs?: string[]; removePrs?: string[] }) => {
    setBusy(true);
    setError(null);
    try {
      await onChange(change);
      if (change.addPrs) setValue("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (value.trim()) run({ addPrs: [value.trim()] });
  };
  const choices = github?.pulls?.filter((p) => !task.prs.some((pr) => samePr(pr.url, p.url))) ?? [];

  return (
    <section className="dialog-subs">
      <h3><GitPullRequest size={15} aria-hidden /> Pull requests</h3>
      {task.prs.length > 0 && (
        <ul>
          {task.prs.map((pr) => (
            <li key={pr.url}>
              <PrChip pr={pr} github={github} />
              <span className="pr-title">
                {pr.title ?? <span className="muted">Introuvable ou pas encore lue sur GitHub</span>}
                {pr.head && <span className="muted small-text"> · depuis {pr.head}</span>}
              </span>
              <button type="button" className="icon-btn" title="Détacher" aria-label={`Détacher la PR ${prNumber(pr.url)}`} disabled={busy} onClick={() => run({ removePrs: [pr.url] })}><X size={15} /></button>
            </li>
          ))}
        </ul>
      )}
      <form className="add-subtask" onSubmit={submit}>
        <input list="open-prs" placeholder="Rattacher une PR : #12 ou son lien" aria-label="Rattacher une PR" value={value} maxLength={300} onChange={(e) => setValue(e.target.value)} />
        <datalist id="open-prs">{choices.map((p) => <option key={p.url} value={`#${p.number}`}>{p.title}</option>)}</datalist>
        <button className="ghost small" title="Rattacher" aria-label="Rattacher la PR" disabled={busy || !value.trim()}><Plus size={16} /></button>
      </form>
      {error && <p className="error small-text" role="alert">{error}</p>}
    </section>
  );
}
