import { CircleCheck, Plus } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { api, type ProjectSummary } from "../api";
import { Progress } from "../components/Progress";
import { RepoLink } from "../components/RepoLink";
import { Logo } from "../components/Logo";
import { Links, LinksEditor } from "../components/LinksEditor";
import type { ProjectLink } from "../api";
import { linkProps, navigate } from "../router";

export function ProjectsPage() {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.projects(showArchived).then(setProjects, (e) => setError(e.message));
  }, [showArchived]);

  return (
    <div>
      <div className="page-head">
        <h1>Projets</h1>
        <div className="actions">
          <label className="toggle">
            <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Archivés
          </label>
          <button className="primary" onClick={() => setCreating(true)}><Plus size={16} aria-hidden /> Nouveau projet</button>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      {creating && <NewProject onCancel={() => setCreating(false)} />}
      {projects === null ? (
        <p className="muted">Chargement…</p>
      ) : projects.length === 0 && !creating ? (
        <div className="empty card">
          <p>Aucun projet pour l'instant.</p>
          <button className="primary" onClick={() => setCreating(true)}><Plus size={16} aria-hidden /> Créer ton premier projet</button>
        </div>
      ) : (
        <div className="grid">
          {projects.map((p) => (
            <a key={p.id} className={`card project-card${p.archived ? " archived" : ""}`} {...linkProps(`/p/${p.id}`)}>
              <div className="project-card-head">
                <Logo project={p} size={36} />
                <h2>{p.name}</h2>
                {p.archived && <span className="tag">Archivé</span>}
              </div>
              {p.description && <p className="desc">{p.description}</p>}
              <div className="project-card-foot">
                {p.repoUrl ? <RepoLink url={p.repoUrl} /> : <span className="muted small-text">Sans repo</span>}
                <span className="muted small-text with-icon">
                  <CircleCheck size={14} aria-hidden /> {p.doneCount}/{p.taskCount} faites
                </span>
              </div>
              <Progress done={p.doneCount} doing={p.doingCount} total={p.taskCount} />
              <Links links={p.links} compact />
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

function NewProject({ onCancel }: { onCancel: () => void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [repo, setRepo] = useState("");
  const [logo, setLogo] = useState<File | null>(null);
  const [links, setLinks] = useState<ProjectLink[]>([]);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const p = await api.createProject({
        name,
        description,
        repoUrl: repo.trim() || null,
        links: links.filter((l) => l.url.trim()),
      });
      // Le projet existe déjà : si le logo échoue, on ne bloque pas, il pourra l'ajouter depuis « Modifier ».
      if (logo) await api.uploadLogo(p.id, logo).catch(() => {});
      navigate(`/p/${p.id}`);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <form className="card new-project" onSubmit={submit}>
      <h2>Nouveau projet</h2>
      <label>
        Nom
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
      </label>
      <label>
        Description <span className="muted">(facultatif)</span>
        <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
      </label>
      <label>
        Repo GitHub <span className="muted">(facultatif : owner/repo ou URL)</span>
        <input value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="mickael-pezzoni/finish-it" />
      </label>
      <label>
        Logo <span className="muted">(facultatif)</span>
        <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => setLogo(e.target.files?.[0] ?? null)} />
      </label>
      <LinksEditor value={links} onChange={setLinks} />
      {error && <p className="error">{error}</p>}
      <div className="row-end">
        <button type="button" className="ghost" onClick={onCancel}>Annuler</button>
        <button className="primary">Créer</button>
      </div>
    </form>
  );
}
