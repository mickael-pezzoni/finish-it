import { useEffect, useState, type ReactNode } from "react";
import { LayoutGrid, LogOut, Plug } from "lucide-react";
import { api, type ProjectSummary } from "../api";
import { linkProps, useLocation } from "../router";
import { Logo } from "./Logo";

export function Layout({ email, onLogout, children }: { email: string; onLogout: () => void; children: ReactNode }) {
  const { path } = useLocation();
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  // Recharge la liste à chaque changement de page : elle reste à jour après une création ou un archivage.
  useEffect(() => {
    api.projects().then(setProjects, () => {});
  }, [path]);

  const current = path.match(/^\/p\/([\w-]+)$/)?.[1];
  return (
    <div className="shell">
      <aside className="sidebar">
        <a className="brand" {...linkProps("/")}>
          <span className="flag" aria-hidden>🏁</span> Finish it
        </a>
        <nav className="side-nav">
          <a className={path === "/" ? "active" : ""} {...linkProps("/")}><LayoutGrid size={16} aria-hidden /> Tous les projets</a>
          <a className={path === "/claude" ? "active" : ""} {...linkProps("/claude")}><Plug size={16} aria-hidden /> Connecter Claude</a>
        </nav>
        <div className="side-projects">
          <div className="side-title">Projets</div>
          {projects.map((p) => (
            <a key={p.id} className={current === p.id ? "active" : ""} {...linkProps(`/p/${p.id}`)}>
              <Logo project={p} size={20} />
              <span className="name">{p.name}</span>
              <span className="muted small-text">{p.taskCount - p.doneCount || ""}</span>
            </a>
          ))}
        </div>
        <div className="who">
          <span className="muted" title={email}>{email}</span>
          <button className="ghost small" onClick={onLogout}><LogOut size={14} aria-hidden /> Déconnexion</button>
        </div>
      </aside>
      <main className="content">{children}</main>
    </div>
  );
}
