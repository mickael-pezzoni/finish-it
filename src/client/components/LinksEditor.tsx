import type { ProjectLink } from "../api";

/** Édite une liste de liens (libellé + URL). Le libellé est facultatif. */
export function LinksEditor({ value, onChange }: { value: ProjectLink[]; onChange: (links: ProjectLink[]) => void }) {
  const set = (i: number, patch: Partial<ProjectLink>) =>
    onChange(value.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const add = () => onChange([...value, { label: "", url: "" }]);
  const remove = (i: number) => onChange(value.filter((_, j) => j !== i));

  return (
    <div className="links-editor">
      <span className="field-label">Liens <span className="muted">(prod, preview, démo… facultatif)</span></span>
      {value.map((l, i) => (
        <div className="link-row" key={i}>
          <input
            className="link-label"
            placeholder="Libellé"
            value={l.label}
            maxLength={60}
            onChange={(e) => set(i, { label: e.target.value })}
          />
          <input
            className="link-url"
            placeholder="https://…"
            value={l.url}
            inputMode="url"
            onChange={(e) => set(i, { url: e.target.value })}
          />
          <button type="button" className="ghost small" title="Retirer" onClick={() => remove(i)}>✕</button>
        </div>
      ))}
      <button type="button" className="ghost small add-link" onClick={add}>+ Ajouter un lien</button>
    </div>
  );
}

const globe = (
  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18" />
  </svg>
);

/** Affiche les liens d'un projet comme des pastilles cliquables. */
function host(url: string) {
  try { return new URL(url).host.replace(/^www\./, ""); } catch { return url; }
}

export function Links({ links, compact }: { links: ProjectLink[]; compact?: boolean }) {
  if (!links?.length) return null;
  if (compact) {
    return <span className="links-count">{globe}{links.length} lien{links.length > 1 ? "s" : ""}</span>;
  }
  return (
    <section className="links-section">
      <h3>Liens</h3>
      <ul>
        {links.map((l, i) => (
          <li key={i}>
            <a href={l.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
              {globe}
              <span className="ll">{l.label}</span>
              <span className="lh">{host(l.url)}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
