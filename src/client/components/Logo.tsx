import { logoUrl } from "../api";

const COLORS = ["#6366f1", "#0ea5e9", "#10b981", "#f59e0b", "#ef4444", "#ec4899", "#8b5cf6", "#14b8a6"];
const colorFor = (id: string) => COLORS[[...id].reduce((n, ch) => n + ch.charCodeAt(0), 0) % COLORS.length];

/** Logo du projet, ou à défaut une pastille colorée avec son initiale. */
export function Logo({ project, size = 28 }: { project: { id: string; name: string; logoKey: string | null }; size?: number }) {
  const url = logoUrl(project);
  const style = { width: size, height: size, fontSize: Math.round(size * 0.46), borderRadius: Math.round(size * 0.24) };
  return url ? (
    <img className="logo" src={url} alt="" style={style} loading="lazy" />
  ) : (
    <span className="logo fallback" style={{ ...style, background: colorFor(project.id) }} aria-hidden>
      {project.name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}
