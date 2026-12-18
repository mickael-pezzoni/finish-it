# 🏁 Finish it

Suivi de projets perso : des projets (liés ou non à un repo GitHub), chacun avec sa liste de tâches.
Un seul compte, créé au premier lancement. Claude s'y connecte via un serveur MCP protégé par OAuth.

**Prod :** https://finish-it.pezzoni-mickael.workers.dev · **MCP :** `https://finish-it.pezzoni-mickael.workers.dev/mcp`

## Stack

- Cloudflare Worker unique : API [Hono](https://hono.dev), front React (Vite), serveur MCP
- D1 + [Drizzle](https://orm.drizzle.team) pour les données, KV (`OAUTH_KV`) pour les jetons OAuth
- MCP : `agents/mcp` (`createMcpHandler`) + `@cloudflare/workers-oauth-provider` (DCR et CIMD)

## Structure

```
src/worker/   index.ts (routage + OAuthProvider), api.ts (REST), mcp.ts (outils MCP),
              oauth.ts (page /authorize), auth.ts (compte unique, sessions), data.ts, schema.ts
src/client/   app React (pages projets, projet, connexion, « Connecter Claude »)
drizzle/      migrations SQL générées
scripts/      embed-assets.mjs : embarque le front construit dans le Worker
```

## Développement

```sh
npm install
cp .dev.vars.example .dev.vars
npm run db:migrate:local
npm run dev          # Worker sur :8787, Vite sur :5173
```

Après un changement de `src/worker/schema.ts` : `npm run db:generate`, puis `npm run db:migrate:local` / `db:migrate:remote`.

## Déploiement

```sh
npm run deploy
```

## Compte unique

`POST /api/setup` ne fonctionne que tant qu'aucun compte n'existe (la ligne `users` a l'id forcé à 1).
Pour réinitialiser le mot de passe : supprimer la ligne dans D1 (`DELETE FROM users;`) puis recréer le compte depuis l'app.

## Outils MCP

`list_projects`, `get_project`, `create_project`, `update_project`, `delete_project`, `add_tasks`, `update_task`, `delete_task`.
Un projet se désigne par son id ou son nom exact.
