import { useState } from "react";
import { Check, Copy } from "lucide-react";

export function ClaudePage({ mcpUrl }: { mcpUrl: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(mcpUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="readable">
      <h1>Connecter Claude</h1>
      <p className="muted">Claude accède à tes projets via un serveur MCP protégé par OAuth.</p>
      <div className="card">
        <div className="copy-row">
          <code>{mcpUrl}</code>
          <button className="small" onClick={copy}>{copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />} {copied ? "Copié" : "Copier"}</button>
        </div>
        <ol className="steps">
          <li>Dans Claude, ouvre <strong>Paramètres → Connecteurs → Ajouter un connecteur personnalisé</strong>.</li>
          <li>Colle l'adresse ci-dessus et valide.</li>
          <li>Claude ouvre une page Finish it : connecte-toi si besoin puis clique sur <strong>Autoriser</strong>.</li>
        </ol>
        <p className="muted small-text">
          Outils disponibles : lister / lire / créer / modifier / supprimer des projets, ajouter, modifier, réordonner et supprimer des tâches et leurs sous-tâches.
        </p>
      </div>
    </div>
  );
}
