import { useEffect, useState, type ReactNode } from "react";
import { CircleCheck, CircleDot, CircleMinus, CircleX, GitPullRequest, GitPullRequestDraft, ListChecks, LoaderCircle, Rocket, Tag, type LucideIcon } from "lucide-react";
import { api, type CiState, type GithubStatus, type Task } from "../api";
import { samePr } from "./TaskPrs";

const REFRESH_MS = 15_000;
const SHOWN = 5;

const CI: Record<CiState, [LucideIcon, string]> = {
  success: [CircleCheck, "CI réussie"],
  failure: [CircleX, "CI en échec"],
  running: [LoaderCircle, "CI en cours"],
  neutral: [CircleMinus, "CI ignorée ou annulée"],
};

export function CiIcon({ state }: { state: CiState }) {
  const [Icon, label] = CI[state];
  return <span className={`ci ${state}`} title={label} role="img" aria-label={label}><Icon size={15} aria-hidden /></span>;
}

const rtf = new Intl.RelativeTimeFormat("fr", { numeric: "auto", style: "short" });
function ago(iso: string) {
  const min = Math.round((Date.parse(iso) - Date.now()) / 60_000);
  if (min > -1) return "à l'instant";
  if (min > -60) return rtf.format(min, "minute");
  if (min > -1440) return rtf.format(Math.round(min / 60), "hour");
  return rtf.format(Math.round(min / 1440), "day");
}

export const isGithubRepo = (url: string | null | undefined) => !!url && /^https:\/\/github\.com\/[^/]+\/[^/]+/i.test(url);

export type GithubState = { data: GithubStatus | null; error: string | null };

/** Suivi du repo lié : se met à jour tout seul tant que l'onglet est visible. Inactif si repoUrl n'est pas sur GitHub. */
export function useGithub(projectId: string, repoUrl: string | null | undefined): GithubState {
  const [data, setData] = useState<GithubStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    setError(null);
    if (!isGithubRepo(repoUrl)) return;
    let stopped = false;
    let busy = false;
    const refresh = async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const d = await api.github(projectId);
        if (!stopped) { setData(d); setError(null); }
      } catch (e) {
        if (!stopped) setError((e as Error).message);
      } finally {
        busy = false;
      }
    };
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => { stopped = true; clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [projectId, repoUrl]);

  return { data, error };
}

/** Dernière version du repo : la dernière release, sinon la dernière préversion, sinon le tag au plus grand numéro. */
export function LatestVersion({ data }: { data: GithubStatus | null }) {
  const versions = data?.versions ?? [];
  const latest =
    versions.find((v) => v.kind === "release") ??
    versions.find((v) => v.kind === "prerelease") ??
    [...versions].sort((a, b) => b.tag.localeCompare(a.tag, undefined, { numeric: true }))[0];
  if (!latest) return null;
  return (
    <a className="tag version-tag" href={latest.url} target="_blank" rel="noreferrer" title={`Dernière version : ${latest.name}${latest.at ? ` (${ago(latest.at)})` : ""}`}>
      <Tag size={12} aria-hidden /> {latest.tag}
    </a>
  );
}

/** Issues, PR, CI et versions du repo lié, en lecture seule. */
export function GithubPanel({ data, error, tasks, onOpenTask }: GithubState & { tasks: Task[]; onOpenTask: (t: Task) => void }) {
  return (
    <section className="github" aria-label="GitHub">
      <div className="github-head">
        <h3>GitHub</h3>
        {data && !error && <span className="live"><i aria-hidden /> En direct</span>}
      </div>
      {error && <p className={data ? "error small-text" : "muted small-text"} role="status">{error}{data && " Les infos ci-dessous datent un peu."}</p>}
      {data?.warnings.map((w) => <p key={w} className="muted small-text">{w}</p>)}
      {!data && !error && <p className="muted small-text">Chargement…</p>}
      {data && (
        <div className="github-cols">
          {data.issues && (
            <Column title="Issues" more={data.moreIssues} href={`${data.url}/issues`} empty="Aucune issue ouverte" rows={data.issues.map((i) => (
              <Row key={i.number} href={i.url} icon={<CircleDot className="gh-open" size={15} aria-hidden />} title={i.title}
                sub={[`#${i.number}`, ago(i.updatedAt), ...i.labels].join(" · ")} />
            ))} />
          )}
          {data.pulls && (
            <Column title="Pull requests" more={data.morePulls} href={`${data.url}/pulls`} empty="Aucune PR ouverte" rows={data.pulls.map((p) => (
              <Row key={p.number} href={p.url}
                icon={p.draft ? <GitPullRequestDraft className="muted" size={15} aria-hidden /> : <GitPullRequest className="gh-open" size={15} aria-hidden />}
                title={p.title} sub={`#${p.number} · ${p.head} → ${p.base}${p.draft ? " · brouillon" : ""} · ${p.author} · ${ago(p.updatedAt)}`}
                end={p.ci && <CiIcon state={p.ci} />}
                below={tasks.filter((t) => t.prs.some((pr) => samePr(pr.url, p.url))).map((t) => (
                  <button key={t.id} className="gh-task" title="Ouvrir la tâche" onClick={() => onOpenTask(t)}><ListChecks size={12} aria-hidden /> <span>{t.title}</span></button>
                ))} />
            ))} />
          )}
          {(data.ci || data.versions) && (
            <div className="github-stack">
              {data.ci && (
                <Column title={`CI sur ${data.defaultBranch}`} href={`${data.url}/actions`} empty="Aucune exécution GitHub Actions" rows={data.ci.map((r) => (
                  <Row key={r.url} href={r.url} icon={<CiIcon state={r.state} />} title={r.name} sub={ago(r.at)} />
                ))} />
              )}
              {data.versions && (
                <Column title="Versions" href={`${data.url}/releases`} empty="Aucune release ni tag" rows={data.versions.map((v) => (
                  <Row key={v.tag} href={v.url} title={v.name}
                    icon={v.kind === "tag" ? <Tag className="muted" size={15} aria-hidden /> : <Rocket className={v.kind === "release" ? "gh-open" : "muted"} size={15} aria-hidden />}
                    sub={[v.name !== v.tag && v.tag, { release: "release", prerelease: "préversion", tag: "tag" }[v.kind], v.at && ago(v.at)].filter(Boolean).join(" · ")} />
                ))} />
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Column({ title, rows, more, href, empty }: { title: string; rows: ReactNode[]; more?: boolean; href: string; empty: string }) {
  const [all, setAll] = useState(false);
  return (
    <div className="github-col">
      <h4><a href={href} target="_blank" rel="noreferrer">{title}</a> <span className="count">{rows.length}{more && "+"}</span></h4>
      {rows.length ? <ul>{all ? rows : rows.slice(0, SHOWN)}</ul> : <p className="muted small-text">{empty}</p>}
      {rows.length > SHOWN && (
        <button className="ghost small" onClick={() => setAll(!all)}>{all ? "Réduire" : `Voir les ${rows.length - SHOWN} autres`}</button>
      )}
    </div>
  );
}

function Row({ href, icon, title, sub, end, below }: { href: string; icon: ReactNode; title: string; sub: string; end?: ReactNode; below?: ReactNode }) {
  return (
    <li>
      <a href={href} target="_blank" rel="noreferrer">
        {icon}
        <span className="gh-text"><span>{title}</span><span className="muted">{sub}</span></span>
        {end}
      </a>
      {below}
    </li>
  );
}
