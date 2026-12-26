import { DataError } from "./data";

/** Suivi GitHub en lecture seule : issues, PR et CI (GitHub Actions) d'un repo. Aucun appel d'écriture ici. */

export type CiState = "success" | "failure" | "running" | "neutral";
export type CiRun = { name: string; state: CiState; url: string; at: string };
export type GithubItem = { number: number; title: string; url: string; author: string; updatedAt: string };
export type GithubStatus = {
  repo: string;
  url: string;
  defaultBranch: string;
  /** null : partie inaccessible (la raison est dans warnings). */
  issues: (GithubItem & { labels: string[] })[] | null;
  pulls: (GithubItem & { draft: boolean; ci: CiState | null })[] | null;
  /** Dernière exécution de chaque workflow sur la branche par défaut. */
  ci: CiRun[] | null;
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

/** Échec de l'appel à GitHub, avec un message à afficher tel quel. */
export class GithubError extends DataError {
  constructor(message: string, public status = 0) {
    super(message);
  }
}

/** Extrait owner/repo d'un lien github.com, null pour tout autre lien. */
export function parseGithubRepo(repoUrl: string | null): string | null {
  const m = repoUrl?.match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)/i);
  if (!m || [m[1], m[2]].some((s) => s === "." || s === "..")) return null;
  return `${m[1]}/${m[2].replace(/\.git$/, "")}`;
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
type RawPull = RawItem & { draft: boolean; head: { sha: string } };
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
  const part = async <T>(label: string, path: string): Promise<T | null> => {
    try {
      return await gh<T>(token, `/repos/${repo}${path}`);
    } catch (e) {
      if (!(e instanceof GithubError) || e.status === 401 || e.status === 429) throw e;
      if (e.status === 410) return null; // issues désactivées sur ce repo
      warnings.push(e.status === 403 || e.status === 404 ? `${label} : le jeton GitHub n'a pas accès.` : `${label} : ${e.message}`);
      return null;
    }
  };

  const [info, rawIssues, rawPulls] = await Promise.all([
    gh<{ full_name: string; html_url: string; default_branch: string }>(token, `/repos/${repo}`).catch((e) => {
      if (e instanceof GithubError && (e.status === 404 || e.status === 403))
        throw new GithubError(`Repo ${repo} introuvable, ou non autorisé pour le jeton GitHub.`, e.status);
      throw e;
    }),
    part<RawItem[]>("Issues", `/issues?state=open&sort=updated&per_page=${ISSUES_MAX}`),
    part<RawPull[]>("PR", `/pulls?state=open&sort=updated&direction=desc&per_page=${PULLS_MAX}`),
  ]);
  const branch = encodeURIComponent(info.default_branch);
  const [mainRuns, prRuns] = await Promise.all([
    part<{ workflow_runs: RawRun[] }>("CI", `/actions/runs?branch=${branch}&per_page=20`),
    // La même erreur est déjà signalée par l'appel précédent.
    rawPulls?.length
      ? gh<{ workflow_runs: RawRun[] }>(token, `/repos/${repo}/actions/runs?per_page=40`).catch(() => null)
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
      ci: combine(latestRuns((prRuns?.workflow_runs ?? []).filter((r) => r.head_sha === p.head.sha)).map(runState)),
    })) ?? null,
    // Une PR venue d'un fork peut avoir une branche du même nom que la branche par défaut.
    ci: mainRuns
      ? latestRuns(mainRuns.workflow_runs.filter((r) => !r.event.startsWith("pull_request"))).map((r) => ({
          name: r.name ?? "Workflow", state: runState(r), url: r.html_url, at: r.updated_at,
        }))
      : null,
    moreIssues: rawIssues?.length === ISSUES_MAX,
    morePulls: rawPulls?.length === PULLS_MAX,
    warnings,
    fetchedAt: new Date().toISOString(),
  };
}

/** Petit cache en mémoire : évite de rappeler GitHub si plusieurs onglets (ou Claude) demandent le même repo. */
const cache = new Map<string, { at: number; value: GithubStatus }>();

export async function getGithubStatus(env: Env, repoUrl: string | null): Promise<GithubStatus> {
  const repo = parseGithubRepo(repoUrl);
  if (!repo) throw new GithubError("Ce projet n'est pas lié à un repo GitHub.");
  const token = (env as { GITHUB_TOKEN?: string }).GITHUB_TOKEN;
  if (!token) throw new GithubError("GitHub n'est pas encore connecté : ajoute le secret GITHUB_TOKEN sur le Worker.");
  const key = repo.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = await load(token, repo);
  cache.set(key, { at: Date.now(), value });
  return value;
}
