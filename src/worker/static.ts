import { STATIC } from "./static.gen";

/** Sert le front React embarqué ; toute route inconnue renvoie index.html (SPA). */
export function serveStatic(request: Request): Response {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method Not Allowed", { status: 405 });
  const { pathname } = new URL(request.url);
  const file = STATIC[pathname];
  const isAsset = pathname.startsWith("/assets/");
  if (!file && isAsset) return new Response("Not found", { status: 404 });
  const { type, body } = file ?? STATIC["/index.html"];
  return new Response(request.method === "HEAD" ? null : body, {
    headers: {
      "Content-Type": type,
      // Les fichiers de /assets/ ont un hash dans leur nom : cache long.
      "Cache-Control": isAsset ? "public, max-age=31536000, immutable" : "no-cache",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "same-origin",
    },
  });
}
