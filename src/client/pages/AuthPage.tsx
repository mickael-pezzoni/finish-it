import { useEffect, useState, type FormEvent } from "react";
import { api } from "../api";

/** Connexion sans mot de passe : on reçoit un code à 6 chiffres par mail. */
export function AuthPage({ mode, onDone }: { mode: "setup" | "login"; onDone: () => void }) {
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState(() => localStorage.getItem("finish-it-email") ?? "");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const setup = mode === "setup";

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const sendCode = (e?: FormEvent) => {
    e?.preventDefault();
    return run(async () => {
      await api.sendCode(email);
      localStorage.setItem("finish-it-email", email.trim().toLowerCase());
      setStep("code");
      setCode("");
      setCooldown(60);
      setInfo(`Si cette adresse est la bonne, un code vient d'y être envoyé.`);
    });
  };

  const verify = (e: FormEvent) => {
    e.preventDefault();
    return run(async () => {
      await api.verify(email, code);
      onDone();
    });
  };

  return (
    <div className="auth">
      {step === "email" ? (
        <form className="card auth-card" onSubmit={sendCode}>
          <div className="brand big"><span aria-hidden>🏁</span> Finish it</div>
          <h1>{setup ? "Créer ton compte" : "Connexion"}</h1>
          <p className="muted">
            {setup
              ? "Premier lancement : cette adresse sera celle de l'unique compte. L'inscription sera ensuite fermée."
              : "Tu vas recevoir un code de connexion par mail."}
          </p>
          <label>
            Adresse mail
            <input type="email" autoFocus autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          {error && <p className="error">{error}</p>}
          <button className="primary" disabled={busy}>{busy ? "Envoi…" : "Recevoir un code"}</button>
        </form>
      ) : (
        <form className="card auth-card" onSubmit={verify}>
          <div className="brand big"><span aria-hidden>🏁</span> Finish it</div>
          <h1>Entre le code</h1>
          {info && <p className="muted">{info} <strong>{email}</strong></p>}
          <label>
            Code à 6 chiffres
            <input
              className="otp"
              autoFocus
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              required
            />
          </label>
          {error && <p className="error">{error}</p>}
          <button className="primary" disabled={busy || code.length !== 6}>
            {busy ? "Vérification…" : setup ? "Créer mon compte" : "Se connecter"}
          </button>
          <div className="row-between small-text">
            <button type="button" className="ghost small" onClick={() => { setStep("email"); setError(null); }}>
              Changer d'adresse
            </button>
            <button type="button" className="ghost small" disabled={busy || cooldown > 0} onClick={() => sendCode()}>
              {cooldown > 0 ? `Renvoyer (${cooldown} s)` : "Renvoyer un code"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
