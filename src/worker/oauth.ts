import { AuthorizationError, CimdFetchError, type ConsentDescription, type OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { getSessionUser, readSessionCookie } from "./auth";
import { getDb } from "./db";

export const SCOPES = ["finish-it", "offline_access"];

type OAuthEnv = Env & { OAUTH_PROVIDER: OAuthHelpers };

const escape = (value: string) => value.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

const page = (title: string, body: string) => `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
  body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#f6f5f2;color:#1c1b19;display:grid;place-items:center;min-height:100vh;margin:0}
  main{background:#fff;border:1px solid #e4e2dc;border-radius:14px;padding:32px;max-width:440px;width:calc(100% - 32px);box-sizing:border-box}
  h1{font-size:20px;margin:0 0 12px}p{line-height:1.5;color:#45433e}
  .warn{background:#fff4e5;border:1px solid #f3c98b;border-radius:8px;padding:10px 12px;color:#7a4a00}
  .row{display:flex;gap:10px;margin-top:24px}
  button{flex:1;font:inherit;padding:10px 14px;border-radius:8px;border:1px solid #d6d3cb;background:#fff;cursor:pointer}
  button.primary{background:#1c1b19;color:#fff;border-color:#1c1b19}
</style></head><body><main>${body}</main></body></html>`;

function consentPage(details: ConsentDescription, handle: string, username: string) {
  const name = escape(details.clientName || "Une application");
  const origin = details.clientDomain
    ? `Publiée par <strong>${escape(details.clientDomain)}</strong>.`
    : "Cette application s'est enregistrée elle-même : son nom n'est pas vérifié.";
  return page(
    `Autoriser ${name}`,
    `<h1>Autoriser ${name} à accéder à Finish it ?</h1>
<p>Connecté en tant que <strong>${escape(username)}</strong>. ${origin}</p>
<p>L'accès sera envoyé à <strong>${escape(details.redirectHost)}</strong>. L'application pourra lire et modifier tes projets et tes tâches.</p>
${details.redirectIsLoopback ? '<p class="warn">Cet accès part vers une application de ton ordinateur. Continue seulement si tu viens de lancer la connexion depuis elle.</p>' : ""}
<form method="post">
  <input type="hidden" name="handle" value="${escape(handle)}">
  <div class="row"><button name="decision" value="deny">Refuser</button><button class="primary" name="decision" value="approve">Autoriser</button></div>
</form>`,
  );
}

const html = (body: string, status = 400) =>
  new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });

/** Page /authorize : l'utilisateur doit être connecté à l'app, puis il accorde l'accès au client OAuth (Claude). */
export async function handleAuthorize(request: Request, env: OAuthEnv): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const user = await getSessionUser(getDb(env.DB), readSessionCookie(request));
  try {
    if (request.method === "GET") {
      const authRequest = await oauth.parseAuthRequest(request);
      if (!user) {
        const url = new URL(request.url);
        const next = url.pathname + url.search;
        return Response.redirect(new URL(`/login?next=${encodeURIComponent(next)}`, url).toString(), 302);
      }
      const details = await oauth.describeConsent(authRequest);
      const consent = await oauth.beginConsent(authRequest);
      consent.headers.set("Content-Type", "text/html; charset=utf-8");
      return new Response(consentPage(details, consent.handle, user.username), { headers: consent.headers });
    }

    if (request.method === "POST") {
      if (!user) return html(page("Session expirée", "<h1>Session expirée</h1><p>Reconnecte-toi puis relance la connexion depuis Claude.</p>"), 401);
      const form = await request.formData();
      const handle = String(form.get("handle") ?? "");
      if (form.get("decision") !== "approve") {
        const denied = await oauth.denyConsent(request, handle);
        return new Response(null, { status: 302, headers: denied.headers });
      }
      const approved = await oauth.approveConsent(request, handle);
      // On accorde les scopes demandés par le client, limités à ceux qu'on connaît.
      const scope = approved.request.scope.filter((s) => SCOPES.includes(s));
      const { redirectTo } = await oauth.completeAuthorization({
        request: approved.request,
        userId: String(user.id),
        metadata: { label: user.username },
        scope: scope.length ? scope : ["finish-it"],
        props: { userId: user.id, username: user.username },
      });
      approved.headers.set("Location", redirectTo);
      return new Response(null, { status: 302, headers: approved.headers });
    }
    return new Response("Method Not Allowed", { status: 405 });
  } catch (error) {
    if (error instanceof AuthorizationError && error.redirectTo) return Response.redirect(error.redirectTo, 302);
    if (error instanceof AuthorizationError || error instanceof CimdFetchError) {
      const message = error instanceof AuthorizationError ? error.description : "Cette application n'a pas pu être vérifiée.";
      return html(page("Erreur", `<h1>Connexion impossible</h1><p>${escape(message ?? "Requête invalide.")}</p>`));
    }
    throw error;
  }
}
