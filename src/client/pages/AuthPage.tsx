import { useState, type FormEvent } from "react";
import { api } from "../api";

export function AuthPage({ mode, onDone }: { mode: "setup" | "login"; onDone: () => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const setup = mode === "setup";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (setup && password !== confirm) return setError("Les deux mots de passe ne correspondent pas.");
    setBusy(true);
    try {
      await (setup ? api.setup(username, password) : api.login(username, password));
      onDone();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="auth">
      <form className="card auth-card" onSubmit={submit}>
        <div className="brand big">
          <span aria-hidden>🏁</span> Finish it
        </div>
        <h1>{setup ? "Créer ton compte" : "Connexion"}</h1>
        {setup && <p className="muted">Premier lancement : ce sera l'unique compte. L'inscription sera ensuite fermée.</p>}
        <label>
          Identifiant
          <input autoFocus autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required />
        </label>
        <label>
          Mot de passe
          <input
            type="password"
            autoComplete={setup ? "new-password" : "current-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={setup ? 10 : undefined}
            required
          />
        </label>
        {setup && (
          <label>
            Confirmer le mot de passe
            <input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
          </label>
        )}
        {error && <p className="error">{error}</p>}
        <button className="primary" disabled={busy}>
          {busy ? "…" : setup ? "Créer mon compte" : "Se connecter"}
        </button>
      </form>
    </div>
  );
}
