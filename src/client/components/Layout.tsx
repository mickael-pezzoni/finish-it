import type { ReactNode } from "react";
import { linkProps, useLocation } from "../router";

export function Layout({ email, onLogout, children }: { email: string; onLogout: () => void; children: ReactNode }) {
  const { path } = useLocation();
  return (
    <div className="shell">
      <header className="topbar">
        <a className="brand" {...linkProps("/")}>
          <span className="flag" aria-hidden>🏁</span> Finish it
        </a>
        <nav>
          <a className={path === "/" || path.startsWith("/p/") ? "active" : ""} {...linkProps("/")}>Projets</a>
          <a className={path === "/claude" ? "active" : ""} {...linkProps("/claude")}>Connecter Claude</a>
        </nav>
        <div className="who">
          <span className="muted">{email}</span>
          <button className="ghost small" onClick={onLogout}>Déconnexion</button>
        </div>
      </header>
      <main className="content">{children}</main>
    </div>
  );
}
