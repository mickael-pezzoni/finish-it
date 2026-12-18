# 🏁 Finish it

Suivi de projets perso : des projets (liés ou non à un repo GitHub), chacun avec sa liste de tâches.
Un seul compte, créé au premier lancement, connexion sans mot de passe par code reçu par mail (Resend). Claude s'y connecte via un serveur MCP protégé par OAuth.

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

## Compte unique et connexion par code

- `POST /api/code {email}` envoie un code à 6 chiffres via Resend (10 min de validité, 5 essais, 1 envoi/min, 5/heure).
- `POST /api/verify {email, code}` ouvre la session. Au premier lancement, il crée l'unique compte (`users.id` forcé à 1).
- Ensuite seul le mail du compte reçoit un code (la réponse est identique pour les autres adresses).
- Secret à définir sur le Worker : `RESEND_API_KEY` (`npx wrangler secret put RESEND_API_KEY` ou tableau de bord Cloudflare).
  `MAIL_FROM` (wrangler.jsonc) vaut `onboarding@resend.dev` tant qu'aucun domaine n'est vérifié chez Resend :
  dans ce cas Resend n'envoie qu'au mail du compte Resend.
- En local sans clé, le code s'affiche dans la console de `wrangler dev`.
- Pour changer d'adresse : `DELETE FROM users;` dans D1, puis recréer le compte depuis l'app.

## Outils MCP

`list_projects`, `get_project`, `create_project`, `update_project`, `delete_project`, `add_tasks`, `update_task`, `delete_task`.
Un projet se désigne par son id ou son nom exact.
