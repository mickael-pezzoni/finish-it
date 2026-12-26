import { and, eq, inArray, isNotNull, isNull, ne, notExists, or } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { DataError, parseGithubRepo, prColumns } from "./data";
import type { Db } from "./db";
import { taskPrs, tasks, type TaskPr } from "./schema";

/** Suivi GitHub en lecture seule : issues, PR et CI (GitHub Actions) d'un repo. Aucun appel d'écriture ici. */

export type CiState = "success" | "failure" | "running" | "neutral";
export type CiRun = { name: string; state: CiState; url: string; at: string };
export type GithubItem = { number: number; title: string; url: string; author: string; updatedAt: string };
export type GithubPull = GithubItem & { draft: boolean; ci: CiState | null; head: string; base: string };
/** Une release GitHub, ou un simple tag sans release (alors sans date : GitHub ne la donne pas dans la liste). */
export type GithubVersion = { tag: string; name: string; url: string; kind: "release" | "prerelease" | "tag"; at: string | null };
export type GithubStatus = {
  repo: string;
  url: string;
  defaultBranch: string;
  /** null : partie inaccessible (la raison est dans warnings). */
  issues: (GithubItem & { labels: string[] })[] | null;
  pulls: GithubPull[] | null;
  /** Dernière exécution de chaque workflow sur la branche par défaut. */
  ci: CiRun[] | null;
  /** Releases, de la plus récente à la plus ancienne, puis tags sans release. */
  versions: GithubVersion[] | null;
  /** Vrai quand la liste est tronquée : il y en a davantage sur GitHub. */
  moreIssues: boolean;
  morePulls: boolean;
  warnings: string[];
  fetchedAt: string;
};

const API = "https://api.github.com";
const CACHE_MS = 10_000;
const ISSUES_MAX = 50;
const PULLS_MAX = 20;
const VERSIONS_MAX = 30;

/** Échec de l'appel à GitHub, avec un message à afficher tel quel. */
export class GithubError extends DataError {
  constructor(message: string, public status = 0) {
    super(message);
  }
}

async function gh<T>(token: string, path: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(API + path, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "finish-it",
      },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new GithubError("GitHub ne répond pas pour le moment.");
  }
  if (res.ok) return res.json();
  await res.body?.cancel();
  if (res.status === 401) throw new GithubError("Le jeton GitHub est invalide ou expiré.", 401);
  if (res.status === 429 || res.headers.get("x-ratelimit-remaining") === "0" || res.headers.has("retry-after"))
    throw new GithubError("Limite d'appels GitHub atteinte, réessaie un peu plus tard.", 429);
  throw new GithubError(`GitHub a répondu ${res.status}.`, res.status);
}

type RawItem = {
  number: number; title: string; html_url: string; updated_at: string;
  user: { login: string } | null; labels: { name: string }[]; pull_request?: unknown;
};
type RawPull = RawItem & { draft: boolean; head: { sha: string; ref: string }; base: { ref: string } };
type RawRelease = { tag_name: string; name: string | null; html_url: string; draft: boolean; prerelease: boolean; published_at: string | null };
type RawRun = {
  name: string | null; workflow_id: number; event: string; head_sha: string;
  status: string; conclusion: string | null; html_url: string; updated_at: string;
};

const item = (i: RawItem): GithubItem => ({
  number: i.number, title: i.title, url: i.html_url, author: i.user?.login ?? "ghost", updatedAt: i.updated_at,
});

function runState(r: RawRun): CiState {
  if (r.status !== "completed") return "running";
  if (r.conclusion === "success") return "success";
  return r.conclusion === "skipped" || r.conclusion === "neutral" || r.conclusion === "cancelled" ? "neutral" : "failure";
}

/** GitHub renvoie les exécutions de la plus récente à la plus ancienne : on garde la première de chaque workflow. */
const latestRuns = (runs: RawRun[]) => runs.filter((r, i) => runs.findIndex((o) => o.workflow_id === r.workflow_id) === i);

/** Statut global : un échec l'emporte, puis une exécution en cours, puis un succès. */
function combine(states: CiState[]): CiState | null {
  return (["failure", "running", "success", "neutral"] as const).find((s) => states.includes(s)) ?? null;
}

async function load(token: string, repo: string): Promise<GithubStatus> {
  const warnings: string[] = [];
  /** Une partie inaccessible (droit manquant sur le jeton...) n'empêche pas d'afficher les autres. */
  const part = async <T>(label: string, permission: string, path: string): Promise<T | null> => {
    try {
      return await gh<T>(token, `/repos/${repo}${path}`);
    } catch (e) {
      if (!(e instanceof GithubError) || e.status === 401 || e.status === 429) throw e;
      if (e.status === 410) return null; // issues désactivées sur ce repo
      warnings.push(e.status === 403 || e.status === 404 ? `${label} : le jeton GitHub n'a pas la permission « ${permission} » (Read-only).` : `${label} : ${e.message}`);
      return null;
    }
  };

  const [info, rawIssues, rawPulls, rawReleases] = await Promise.all([
    gh<{ full_name: string; html_url: string; default_branch: string }>(token, `/repos/${repo}`).catch((e) => {
      if (e instanceof GithubError && (e.status === 404 || e.status === 403))
        throw new GithubError(`Repo ${repo} introuvable, ou non autorisé pour le jeton GitHub.`, e.status);
      throw e;
    }),
    part<RawItem[]>("Issues", "Issues", `/issues?state=open&sort=updated&per_page=${ISSUES_MAX}`),
    part<RawPull[]>("PR", "Pull requests", `/pulls?state=open&sort=updated&direction=desc&per_page=${PULLS_MAX}`),
    part<RawRelease[]>("Versions", "Contents", `/releases?per_page=${VERSIONS_MAX}`),
  ]);
  const branch = encodeURIComponent(info.default_branch);
  const [mainRuns, prRuns, rawTags] = await Promise.all([
    part<{ workflow_runs: RawRun[] }>("CI", "Actions", `/actions/runs?branch=${branch}&per_page=20`),
    // La même erreur est déjà signalée par l'appel précédent.
    rawPulls?.length
      ? gh<{ workflow_runs: RawRun[] }>(token, `/repos/${repo}/actions/runs?per_page=40`).catch(() => null)
      : null,
    // Liste de releases tronquée : on ne saurait plus dire quels tags n'en ont pas.
    rawReleases && rawReleases.length < VERSIONS_MAX
      ? part<{ name: string }[]>("Tags", "Contents", `/tags?per_page=${VERSIONS_MAX}`)
      : null,
  ]);

  return {
    repo: info.full_name,
    url: info.html_url,
    defaultBranch: info.default_branch,
    // L'API GitHub mélange les PR aux issues.
    issues: rawIssues?.filter((i) => !i.pull_request).map((i) => ({ ...item(i), labels: i.labels.map((l) => l.name) })) ?? null,
    pulls: rawPulls?.map((p) => ({
      ...item(p),
      draft: p.draft,
      head: p.head.ref,
      base: p.base.ref,
      ci: combine(latestRuns((prRuns?.workflow_runs ?? []).filter((r) => r.head_sha === p.head.sha)).map(runState)),
    })) ?? null,
    // Une PR venue d'un fork peut avoir une branche du même nom que la branche par défaut.
    ci: mainRuns
      ? latestRuns(mainRuns.workflow_runs.filter((r) => !r.event.startsWith("pull_request"))).map((r) => ({
          name: r.name ?? "Workflow", state: runState(r), url: r.html_url, at: r.updated_at,
        }))
      : null,
    versions: rawReleases && [
      ...rawReleases.filter((r) => !r.draft).map((r): GithubVersion => ({
        tag: r.tag_name, name: r.name || r.tag_name, url: r.html_url, kind: r.prerelease ? "prerelease" : "release", at: r.published_at,
      })),
      ...(rawTags ?? []).filter((t) => !rawReleases.some((r) => !r.draft && r.tag_name === t.name)).map((t): GithubVersion => ({
        tag: t.name, name: t.name, url: `${info.html_url}/releases/tag/${encodeURIComponent(t.name)}`, kind: "tag", at: null,
      })),
    ],
    moreIssues: rawIssues?.length === ISSUES_MAX,
    morePulls: rawPulls?.length === PULLS_MAX,
    warnings,
    fetchedAt: new Date().toISOString(),
  };
}

const getToken = (env: Env) => (env as { GITHUB_TOKEN?: string }).GITHUB_TOKEN;

/** Petit cache en mémoire : évite de rappeler GitHub si plusieurs onglets (ou Claude) demandent le même repo. */
const cache = new Map<string, { at: number; value: GithubStatus }>();

export async function getGithubStatus(env: Env, repoUrl: string | null): Promise<GithubStatus> {
  const repo = parseGithubRepo(repoUrl);
  if (!repo) throw new GithubError("Ce projet n'est pas lié à un repo GitHub.");
  const token = getToken(env);
  if (!token) throw new GithubError("GitHub n'est pas encore connecté : ajoute le secret GITHUB_TOKEN sur le Worker.");
  const key = repo.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = await load(token, repo);
  cache.set(key, { at: Date.now(), value });
  return value;
}

const PR_LOOKUPS_MAX = 10;

/**
 * Passe en « fait » les tâches dont une PR vient d'être mergée, sauf s'il reste une autre PR ouverte (ou non lue)
 * ou une sous-tâche à finir. Les sous-tâches d'abord : leur parente peut alors être finie à son tour.
 */
function completeTasks(db: Db, mergedUrls: string[]) {
  const child = alias(tasks, "child");
  const complete = (onlySubtasks: boolean) =>
    db
      .update(tasks)
      .set({ status: "done", completedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          ne(tasks.status, "done"),
          onlySubtasks ? isNotNull(tasks.parentId) : undefined,
          inArray(tasks.id, db.select({ id: taskPrs.taskId }).from(taskPrs).where(inArray(taskPrs.url, mergedUrls))),
          notExists(
            db.select({ id: taskPrs.taskId }).from(taskPrs)
              .where(and(eq(taskPrs.taskId, tasks.id), or(isNull(taskPrs.state), eq(taskPrs.state, "open")))),
          ),
          notExists(db.select({ id: child.id }).from(child).where(and(eq(child.parentId, tasks.id), ne(child.status, "done")))),
        ),
      );
  return [complete(true), complete(false)];
}

/**
 * Met à jour le titre, l'état et les branches des PR rattachées aux tâches d'un projet, puis les renvoie toutes.
 * Une PR mergée ne change plus : elle n'est pas relue. Une PR fermée n'est relue que si elle réapparaît dans openPulls.
 * Quand une PR passe d'ouverte à mergée, ses tâches sont finies (voir completeTasks) ; rattacher une PR déjà mergée ne change rien.
 * Sans jeton, ou si GitHub échoue, les valeurs enregistrées restent telles quelles.
 */
export async function syncTaskPrs(env: Env, db: Db, projectId: string, openPulls: GithubPull[] = []): Promise<TaskPr[]> {
  const inProject = eq(tasks.projectId, projectId);
  const select = () =>
    db
      .selectDistinct(prColumns)
      .from(taskPrs)
      .innerJoin(tasks, eq(tasks.id, taskPrs.taskId));
  const token = getToken(env);
  if (token) {
    const pending = await select().where(and(inProject, or(isNull(taskPrs.state), ne(taskPrs.state, "merged"))));
    const open = new Map(openPulls.map((p) => [p.url.toLowerCase(), p]));
    const updates: TaskPr[] = [];
    const lookups: string[] = [];
    // Les PR ouvertes d'abord : une PR introuvable (état null) ne doit pas prendre leur place.
    for (const pr of pending.sort((a, b) => Number(b.state === "open") - Number(a.state === "open"))) {
      const now = open.get(pr.url);
      if (now) {
        if (pr.state !== "open" || pr.title !== now.title || pr.base !== now.base || pr.head !== now.head)
          updates.push({ url: pr.url, title: now.title, state: "open", head: now.head, base: now.base });
      } else if (pr.state !== "closed") lookups.push(pr.url);
    }
    await Promise.all(
      [...new Set(lookups)].slice(0, PR_LOOKUPS_MAX).map(async (url) => {
        try {
          const path = url.replace("https://github.com/", "/repos/").replace("/pull/", "/pulls/");
          const pr = await gh<RawPull & { state: "open" | "closed"; merged_at: string | null }>(token, path);
          updates.push({ url, title: pr.title, state: pr.merged_at ? "merged" : pr.state, head: pr.head.ref, base: pr.base.ref });
        } catch (e) {
          if (!(e instanceof GithubError)) throw e;
        }
      }),
    );
    const wasOpen = new Set(pending.filter((p) => p.state === "open").map((p) => p.url));
    const merged = updates.filter((u) => u.state === "merged" && wasOpen.has(u.url)).map((u) => u.url);
    if (updates.length)
      await db.batch([
        ...updates.map(({ url, ...set }) => db.update(taskPrs).set(set).where(eq(taskPrs.url, url))),
        ...(merged.length ? completeTasks(db, merged) : []),
      ] as unknown as [any, ...any[]]);
  }
  return select().where(inProject);
}

/** État GitHub du repo d'un projet, avec l'état à jour des PR rattachées à ses tâches. */
export async function getProjectGithub(env: Env, db: Db, project: { id: string; repoUrl: string | null }) {
  const status = await getGithubStatus(env, project.repoUrl);
  return { ...status, taskPrs: await syncTaskPrs(env, db, project.id, status.pulls ?? []) };
}
