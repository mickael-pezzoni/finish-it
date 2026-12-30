import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, CircleCheck, CircleDot, CircleMinus, CircleX, GitPullRequest, GitPullRequestDraft, ListChecks, LoaderCircle, Rocket, Tag, type LucideIcon } from "lucide-react";
import { api, type CiState, type GithubStatus, type Task } from "../api";
import { samePr } from "./TaskPrs";

const REFRESH_MS = 15_000;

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

/** Dernière version du repo, en petit tag à côté du nom du projet. */
export function LatestVersion({ data }: { data: GithubStatus | null }) {
  const latest = data?.latestVersion;
  if (!latest) return null;
  return (
    <a className="tag version-tag" href={latest.url} target="_blank" rel="noreferrer" title={`Dernière version : ${latest.name}${latest.at ? ` (${ago(latest.at)})` : ""}`}>
      <Tag size={12} aria-hidden /> {latest.tag}
    </a>
  );
}

/** Un seul état pour toute la CI : le plus urgent l'emporte. */
const worstCi = (states: CiState[]) => (["failure", "running", "success", "neutral"] as const).find((s) => states.includes(s));

type Section = {
  id: string;
  title: string;
  href: string;
  empty: string;
  rows: ReactNode[];
  more?: boolean;
  /** Contenu de la pastille. */
  pill: ReactNode;
};

/** Issues, PR, CI et versions du repo lié, en lecture seule : une ligne de pastilles, chacune ouvre sa liste par-dessus la page. */
export function GithubPanel({ data, error, tasks, onOpenTask }: GithubState & { tasks: Task[]; onOpenTask: (t: Task) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const openPill = () => bar.current?.querySelector<HTMLElement>("[aria-expanded=true]");

  // Garde le volet sous sa pastille : à chaque rendu (un rafraîchissement peut changer les largeurs) et quand la page change de taille.
  const place = () => pop.current?.style.setProperty("--x", `${openPill()?.offsetLeft ?? 0}px`);
  useLayoutEffect(place);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => { if (!bar.current?.contains(e.target as Node)) setOpen(null); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (bar.current?.contains(document.activeElement)) openPill()?.focus();
      setOpen(null);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", place);
    return () => { window.removeEventListener("resize", place); document.removeEventListener("pointerdown", onPointer); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const sections = data ? githubSections(data, tasks, (t) => {
    openPill()?.focus(); // la fenêtre de la tâche rendra le focus à la pastille, le volet étant fermé
    setOpen(null);
    onOpenTask(t);
  }) : [];

  return (
    <section className="github" aria-label="GitHub">
      <div className="github-bar" ref={bar} onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(null); }}>
        <h3>GitHub</h3>
        {sections.map((s) => (
          <Fragment key={s.id}>
            <button className="gh-pill" aria-expanded={s.id === open} title={s.title} onClick={() => setOpen(s.id === open ? null : s.id)}>
              {s.pill} <ChevronDown className="gh-chevron" size={13} aria-hidden />
            </button>
            {s.id === open && (
              <div className="github-pop" ref={pop} role="region" aria-label={s.title}>
                <h4><a href={s.href} target="_blank" rel="noreferrer">{s.title}</a> <span className="count">{s.rows.length}{s.more && "+"}</span></h4>
                {s.rows.length ? <ul>{s.rows}</ul> : <p className="muted small-text">{s.empty}</p>}
              </div>
            )}
          </Fragment>
        ))}
        {data && !error && <span className="live" title="En direct"><i aria-hidden /> <span>En direct</span></span>}
        {!data && !error && <span className="muted small-text">Chargement…</span>}
      </div>
      {error && <p className={data ? "error small-text" : "muted small-text"} role="status">{error}{data && " Les infos ci-dessus datent un peu."}</p>}
      {data?.warnings.map((w) => <p key={w} className="muted small-text">{w}</p>)}
    </section>
  );
}

/** Les parties lisibles du repo ; celles à null sont expliquées par les avertissements. */
function githubSections(data: GithubStatus, tasks: Task[], onOpenTask: (t: Task) => void): Section[] {
  const sections: Section[] = [];
  if (data.issues) sections.push({
    id: "issues", title: "Issues", href: `${data.url}/issues`, empty: "Aucune issue ouverte", more: data.moreIssues,
    pill: <>Issues <b>{data.issues.length}{data.moreIssues && "+"}</b></>,
    rows: data.issues.map((i) => (
      <Row key={i.number} href={i.url} icon={<CircleDot className="gh-open" size={15} aria-hidden />} title={i.title}
        sub={[`#${i.number}`, ago(i.updatedAt), ...i.labels].join(" · ")} />
    )),
  });
  if (data.pulls) sections.push({
    id: "pulls", title: "Pull requests", href: `${data.url}/pulls`, empty: "Aucune PR ouverte", more: data.morePulls,
    pill: <>PR <b>{data.pulls.length}{data.morePulls && "+"}</b>{data.pulls.some((p) => p.ci === "failure") && <CiIcon state="failure" />}</>,
    rows: data.pulls.map((p) => (
      <Row key={p.number} href={p.url}
        icon={p.draft ? <GitPullRequestDraft className="muted" size={15} aria-hidden /> : <GitPullRequest className="gh-open" size={15} aria-hidden />}
        title={p.title} sub={`#${p.number} · ${p.head} → ${p.base}${p.draft ? " · brouillon" : ""} · ${p.author} · ${ago(p.updatedAt)}`}
        end={p.ci && <CiIcon state={p.ci} />}
        below={tasks.filter((t) => t.prs.some((pr) => samePr(pr.url, p.url))).map((t) => (
          <button key={t.id} className="gh-task" title="Ouvrir la tâche" onClick={() => onOpenTask(t)}><ListChecks size={12} aria-hidden /> <span>{t.title}</span></button>
        ))} />
    )),
  });
  if (data.ci) {
    const state = worstCi(data.ci.map((r) => r.state));
    sections.push({
      id: "ci", title: `CI sur ${data.defaultBranch}`, href: `${data.url}/actions`, empty: "Aucune exécution GitHub Actions",
      pill: <>CI {state ? <CiIcon state={state} /> : <b>0</b>}</>,
      rows: data.ci.map((r) => <Row key={r.url} href={r.url} icon={<CiIcon state={r.state} />} title={r.name} sub={ago(r.at)} />),
    });
  }
  if (data.versions) sections.push({
    id: "versions", title: "Versions", href: `${data.url}/releases`, empty: "Aucune release ni tag",
    pill: data.latestVersion ? <><Tag size={13} aria-hidden /> <b className="gh-version">{data.latestVersion.tag}</b></> : <>Versions <b>{data.versions.length}</b></>,
    rows: data.versions.map((v) => (
      <Row key={v.tag} href={v.url} title={v.name}
        icon={v.kind === "tag" ? <Tag className="muted" size={15} aria-hidden /> : <Rocket className={v.kind === "release" ? "gh-open" : "muted"} size={15} aria-hidden />}
        sub={[v.name !== v.tag && v.tag, { release: "release", prerelease: "préversion", tag: "tag" }[v.kind], v.at && ago(v.at)].filter(Boolean).join(" · ")} />
    )),
  });
  return sections;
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
