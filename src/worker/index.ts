import { OAuthProvider, type OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { env } from "cloudflare:workers";
import { api } from "./api";
import { mcpApiHandler } from "./mcp";
import { handleAuthorize, SCOPES } from "./oauth";
import { serveStatic } from "./static";

const defaultHandler = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const { pathname } = new URL(request.url);
    if (pathname === "/authorize") return handleAuthorize(request, env as Env & { OAUTH_PROVIDER: OAuthHelpers });
    if (pathname.startsWith("/api/")) return api.fetch(request, env, ctx);
    if (pathname.startsWith("/.well-known/") || pathname.startsWith("/oauth/")) return new Response("Not found", { status: 404 });
    return serveStatic(request);
  },
};

export default new OAuthProvider<Env>({
  apiRoute: "/mcp",
  apiHandler: mcpApiHandler,
  defaultHandler,
  authorizeEndpoint: "/authorize",
  tokenEndpoint: "/oauth/token",
  clientRegistrationEndpoint: "/oauth/register",
  clientIdMetadataDocumentEnabled: true,
  scopesSupported: SCOPES,
  requiredScopes: ["finish-it"],
  resourceMetadata: { resource: env.MCP_RESOURCE },
  refreshTokenIdleTTL: 60 * 60 * 24 * 60, // l'accès de Claude reste valide tant qu'il sert (60 j d'inactivité max)
});
