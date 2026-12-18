import { and, desc, eq, gt, lt } from "drizzle-orm";
import type { Db } from "./db";
import { loginCodes, sessions, users } from "./schema";

const SESSION_DAYS = 30;
export const SESSION_COOKIE = "__Host-finish-it-session";
export const SESSION_MAX_AGE = SESSION_DAYS * 24 * 3600;

const CODE_TTL_MS = 10 * 60 * 1000; // un code vaut 10 minutes
const CODE_MAX_ATTEMPTS = 5; // essais par code
const CODE_COOLDOWN_MS = 60 * 1000; // un envoi par minute
const CODE_MAX_PER_HOUR = 5;

const enc = new TextEncoder();
const toB64 = (buf: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(buf as ArrayBuffer)));

async function sha256(value: string) {
  return toB64(await crypto.subtle.digest("SHA-256", enc.encode(value)));
}

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

export async function getOwner(db: Db) {
  const [user] = await db.select().from(users).where(eq(users.id, 1));
  return user ?? null;
}

export async function isSetupDone(db: Db) {
  return (await getOwner(db)) !== null;
}

/** Crée l'unique compte. Renvoie false si un compte existe déjà (id forcé à 1 : une 2e insertion échoue). */
export async function createOwner(db: Db, email: string) {
  const res = await db.insert(users).values({ id: 1, email }).onConflictDoNothing().returning({ id: users.id });
  return res.length === 1;
}

export type CodeRequest = { ok: true; code: string } | { ok: false; error: string };

/** Génère un code à 6 chiffres pour cet email, en limitant la fréquence des envois. */
export async function issueLoginCode(db: Db, email: string): Promise<CodeRequest> {
  const now = Date.now();
  await db.delete(loginCodes).where(lt(loginCodes.createdAt, new Date(now - 3600_000)));
  const recent = await db
    .select({ createdAt: loginCodes.createdAt })
    .from(loginCodes)
    .where(eq(loginCodes.email, email))
    .orderBy(desc(loginCodes.createdAt));
  if (recent.length >= CODE_MAX_PER_HOUR) return { ok: false, error: "Trop de codes demandés. Réessaie dans une heure." };
  if (recent[0] && now - recent[0].createdAt.getTime() < CODE_COOLDOWN_MS)
    return { ok: false, error: "Un code vient d'être envoyé. Attends une minute avant d'en redemander un." };
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
  const code = n.toString().padStart(6, "0");
  // Un seul code valide à la fois : les précédents sont invalidés (mais gardés pour le compteur).
  await db.update(loginCodes).set({ expiresAt: new Date(0) }).where(eq(loginCodes.email, email));
  await db.insert(loginCodes).values({
    email,
    codeHash: await sha256(`${email}:${code}`),
    expiresAt: new Date(now + CODE_TTL_MS),
  });
  return { ok: true, code };
}

/** Vérifie un code : 5 essais maximum, usage unique. */
export async function consumeLoginCode(db: Db, email: string, code: string) {
  const [row] = await db
    .select()
    .from(loginCodes)
    .where(and(eq(loginCodes.email, email), gt(loginCodes.expiresAt, new Date())))
    .orderBy(desc(loginCodes.createdAt))
    .limit(1);
  if (!row || row.attempts >= CODE_MAX_ATTEMPTS) return false;
  if (row.codeHash !== (await sha256(`${email}:${code.replace(/\s/g, "")}`))) {
    await db.update(loginCodes).set({ attempts: row.attempts + 1 }).where(eq(loginCodes.id, row.id));
    return false;
  }
  await db.update(loginCodes).set({ expiresAt: new Date(0) }).where(eq(loginCodes.id, row.id));
  return true;
}

export async function createSession(db: Db, userId: number) {
  const token = toB64(crypto.getRandomValues(new Uint8Array(32))).replace(/[+/=]/g, (c) => ({ "+": "-", "/": "_", "=": "" })[c]!);
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
  await db.insert(sessions).values({
    tokenHash: await sha256(token),
    userId,
    expiresAt: new Date(Date.now() + SESSION_MAX_AGE * 1000),
  });
  return token;
}

export async function getSessionUser(db: Db, token: string | undefined) {
  if (!token) return null;
  const [row] = await db
    .select({ id: users.id, email: users.email })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, await sha256(token)), gt(sessions.expiresAt, new Date())));
  return row ?? null;
}

export async function deleteSession(db: Db, token: string | undefined) {
  if (token) await db.delete(sessions).where(eq(sessions.tokenHash, await sha256(token)));
}

/** Lit le cookie de session depuis une requête brute (utilisé hors Hono, par /authorize). */
export function readSessionCookie(request: Request) {
  const cookie = request.headers.get("Cookie") ?? "";
  const match = cookie.split(/;\s*/).find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  return match?.slice(SESSION_COOKIE.length + 1);
}
