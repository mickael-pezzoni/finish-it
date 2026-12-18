import { useCallback, useEffect, useState } from "react";
import { api, type AppState } from "./api";
import { navigate, useLocation } from "./router";
import { AuthPage } from "./pages/AuthPage";
import { ProjectsPage } from "./pages/ProjectsPage";
import { ProjectPage } from "./pages/ProjectPage";
import { ClaudePage } from "./pages/ClaudePage";
import { Layout } from "./components/Layout";

export function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { path, search } = useLocation();

  const refresh = useCallback(() => {
    api.state().then(setState, (e) => setError(e.message));
  }, []);
  useEffect(refresh, [refresh]);

  if (error) return <div className="center muted">Impossible de joindre le serveur : {error}</div>;
  if (!state) return <div className="center muted">Chargement…</div>;

  const next = new URLSearchParams(search).get("next");
  const afterAuth = () => {
    // /authorize est servi par le Worker : navigation complète.
    if (next && next.startsWith("/") && !next.startsWith("//")) window.location.href = next;
    else {
      refresh();
      navigate("/", true);
    }
  };

  if (!state.setupDone) return <AuthPage mode="setup" onDone={afterAuth} />;
  if (!state.user) return <AuthPage mode="login" onDone={afterAuth} />;
  if (path === "/login" || path === "/setup") {
    afterAuth();
    return null;
  }

  const logout = async () => {
    await api.logout();
    setState({ ...state, user: null });
    navigate("/", true);
  };

  const projectMatch = path.match(/^\/p\/([\w-]+)$/);
  return (
    <Layout username={state.user.username} onLogout={logout}>
      {projectMatch ? (
        <ProjectPage id={projectMatch[1]} />
      ) : path === "/claude" ? (
        <ClaudePage mcpUrl={state.mcpUrl} />
      ) : (
        <ProjectsPage />
      )}
    </Layout>
  );
}
