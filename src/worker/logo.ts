import { eq } from "drizzle-orm";
import type { Db } from "./db";
import * as data from "./data";
import { projects } from "./schema";

export const LOGO_TYPES: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};
export const LOGO_MAX_BYTES = 1024 * 1024;

/** Erreur « attendue » (format/poids/projet) : message destiné à l'utilisateur. */
export class LogoError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export const normalizeType = (contentType: string | null | undefined) =>
  (contentType ?? "").split(";")[0].trim().toLowerCase();

/** Range une image dans R2, la rattache au projet et supprime l'ancien logo. */
export async function storeLogo(env: Env, db: Db, projectId: string, bytes: ArrayBuffer, contentType: string) {
  const ext = LOGO_TYPES[normalizeType(contentType)];
  if (!ext) throw new LogoError("Format non géré : utilise PNG, JPEG, WebP ou GIF.", 415);
  if (bytes.byteLength === 0) throw new LogoError("Fichier vide.");
  if (bytes.byteLength > LOGO_MAX_BYTES) throw new LogoError("Logo trop lourd (1 Mo maximum).", 413);

  const [project] = await db.select({ logoKey: projects.logoKey }).from(projects).where(eq(projects.id, projectId));
  if (!project) throw new LogoError("Projet introuvable", 404);

  const key = `logos/${projectId}/${crypto.randomUUID()}.${ext}`;
  await env.LOGOS.put(key, bytes, { httpMetadata: { contentType: normalizeType(contentType) } });
  const updated = await data.updateProject(db, projectId, {}, { logoKey: key });
  if (project.logoKey) await env.LOGOS.delete(project.logoKey);
  return updated;
}

/** Télécharge une image depuis une URL publique puis la range comme logo. */
export async function storeLogoFromUrl(env: Env, db: Db, projectId: string, url: string) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new LogoError("URL d'image invalide.");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new LogoError("L'URL doit être en http(s).");

  let res: Response;
  try {
    res = await fetch(parsed, { headers: { Accept: "image/*" }, redirect: "follow" });
  } catch {
    throw new LogoError("Impossible de télécharger l'image.");
  }
  if (!res.ok) throw new LogoError(`L'image n'a pas pu être téléchargée (${res.status}).`);
  if (!LOGO_TYPES[normalizeType(res.headers.get("Content-Type"))])
    throw new LogoError("L'URL ne pointe pas vers une image PNG, JPEG, WebP ou GIF.", 415);
  const declared = Number(res.headers.get("Content-Length") ?? 0);
  if (declared > LOGO_MAX_BYTES) throw new LogoError("Image trop lourde (1 Mo maximum).", 413);
  const bytes = await res.arrayBuffer();
  return storeLogo(env, db, projectId, bytes, res.headers.get("Content-Type")!);
}

/** Devine le format d'une image d'après ses premiers octets. */
function sniffType(b: Uint8Array): string | null {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50)
    return "image/webp";
  return null;
}

/**
 * Range comme logo une image envoyée directement, encodée en base64
 * (base64 brut ou data URL « data:image/png;base64,... »). Le format est déduit du contenu.
 */
export async function storeLogoFromBase64(env: Env, db: Db, projectId: string, input: string) {
  let raw = input.trim();
  const dataUrl = /^data:([^;,]*)(;base64)?,/i.exec(raw);
  if (dataUrl) {
    if (!dataUrl[2]) throw new LogoError("La data URL doit être encodée en base64.");
    raw = raw.slice(dataUrl[0].length);
  }
  raw = raw.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  if (raw.length > Math.ceil((LOGO_MAX_BYTES * 4) / 3) + 4) throw new LogoError("Logo trop lourd (1 Mo maximum).", 413);
  let bytes: Uint8Array;
  try {
    const bin = atob(raw);
    bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    throw new LogoError("Base64 invalide.");
  }
  const type = sniffType(bytes);
  if (!type) throw new LogoError("Le fichier n'est pas une image PNG, JPEG, WebP ou GIF.", 415);
  return storeLogo(env, db, projectId, bytes.buffer as ArrayBuffer, type);
}

/** Retire le logo d'un projet et supprime l'objet R2. */
export async function removeLogo(env: Env, db: Db, projectId: string) {
  const [project] = await db.select({ logoKey: projects.logoKey }).from(projects).where(eq(projects.id, projectId));
  if (!project) throw new LogoError("Projet introuvable", 404);
  const updated = await data.updateProject(db, projectId, {}, { logoKey: null });
  if (project.logoKey) await env.LOGOS.delete(project.logoKey);
  return updated;
}
