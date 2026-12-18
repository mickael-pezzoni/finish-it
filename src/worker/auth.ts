import { and, eq, gt, lt } from "drizzle-orm";
import type { Db } from "./db";
import { sessions, users } from "./schema";

const PBKDF2_ITERATIONS = 100_000; // maximum accepté par Workers
const SESSION_DAYS = 30;
export const SESSION_COOKIE = "__Host-finish-it-session";
export const SESSION_MAX_AGE = SESSION_DAYS * 24 * 3600;

const enc = new TextEncoder();
const toB64 = (buf: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(buf as ArrayBuffer)));
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function pbkdf2(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${toB64(salt)}$${toB64(hash)}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algo, iter, salt, hash] = stored.split("$");
  if (algo !== "pbkdf2") return false;
  const actual = new Uint8Array(await pbkdf2(password, fromB64(salt), Number(iter)));
  const expected = fromB64(hash);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
  return diff === 0;
}

async function sha256(value: string) {
  return toB64(await crypto.subtle.digest("SHA-256", enc.encode(value)));
}

export async function isSetupDone(db: Db) {
  const row = await db.select({ id: users.id }).from(users).limit(1);
  return row.length > 0;
}

/** Crée l'unique compte. Renvoie false si un compte existe déjà (id forcé à 1 : une 2e insertion échoue). */
export async function createOwner(db: Db, username: string, password: string) {
  const passwordHash = await hashPassword(password);
  const res = await db
    .insert(users)
    .values({ id: 1, username, passwordHash })
    .onConflictDoNothing()
    .returning({ id: users.id });
  return res.length === 1;
}

export async function checkCredentials(db: Db, username: string, password: string) {
  const [user] = await db.select().from(users).where(eq(users.id, 1));
  // On vérifie toujours un hash pour ne pas révéler l'existence du compte par le temps de réponse.
  const ok = await verifyPassword(password, user?.passwordHash ?? "pbkdf2$100000$AAAAAAAAAAAAAAAAAAAAAA==$AAAA");
  return ok && user && user.username === username ? user : null;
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
    .select({ id: users.id, username: users.username })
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
