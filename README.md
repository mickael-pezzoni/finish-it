# 🏁 Finish it

Suivi de projets perso : des projets (liés ou non à un repo GitHub), chacun avec sa liste de tâches.
Une tâche peut avoir des sous-tâches (un seul niveau), par exemple un objectif « Mise en production » et les tâches qui y mènent.
Un seul compte, créé au premier lancement, connexion sans mot de passe par code reçu par mail (Resend). Claude s'y connecte via un serveur MCP protégé par OAuth.
## Stack

- Cloudflare Worker unique : API [Hono](https://hono.dev), front React (Vite), serveur MCP
- D1 + [Drizzle](https://orm.drizzle.team) pour les données, KV (`OAUTH_KV`) pour les jetons OAuth, R2 (`LOGOS`, bucket privé `finish-it`) pour les logos de projets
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

## Logos

Un logo de démo est dans `assets/finish-it-logo.png` (damier façon ligne d'arrivée).

Le bucket R2 est privé : les logos passent par `GET /api/projects/:id/logo` (session requise).
`PUT` (PNG/JPEG/WebP/GIF, 1 Mo max) remplace le logo et supprime l'ancien objet ; `DELETE` le retire.
La clé de l'objet est stockée dans `projects.logo_key`. Le navigateur réduit l'image à 256 px (WebP) avant l'envoi.
Côté MCP, l'outil `set_project_logo` prend une **URL d'image publique** : le Worker la télécharge et la range (même limites).

## Compte unique et connexion par code

- `POST /api/code {email}` envoie un code à 6 chiffres via Resend (10 min de validité, 5 essais, 1 envoi/min, 5/heure).
- `POST /api/verify {email, code}` ouvre la session. Au premier lancement, il crée l'unique compte (`users.id` forcé à 1).
- Ensuite seul le mail du compte reçoit un code (la réponse est identique pour les autres adresses).
- Secret à définir sur le Worker : `RESEND_API_KEY` (`npx wrangler secret put RESEND_API_KEY` ou tableau de bord Cloudflare).
  `MAIL_FROM` (wrangler.jsonc) doit être une adresse du domaine vérifié chez Resend (`mail.destinny.org`).
- En local sans clé, le code s'affiche dans la console de `wrangler dev`.
- Pour changer d'adresse : `DELETE FROM users;` dans D1, puis recréer le compte depuis l'app.

## Suivi GitHub (lecture seule)

La page d'un projet lié à un repo github.com affiche ses issues ouvertes, ses PR ouvertes (avec leur CI) et la dernière
exécution de chaque workflow GitHub Actions sur la branche par défaut, ainsi que ses releases et ses tags. Le tout tient sur une ligne de pastilles, chacune ouvre sa liste au clic. L'app n'écrit jamais sur GitHub.
La page se rafraîchit toutes les 15 s tant que l'onglet est visible (les versions, toutes les 5 min). Seule la CI GitHub Actions est lue, pas les CI externes.

Une ou plusieurs PR peuvent être rattachées à une tâche (table `task_prs`), depuis la fenêtre de la tâche ou via le MCP
(`prs` dans `add_tasks`, `add_prs` / `remove_prs` dans `update_task`) : `#12`, `owner/repo#12` ou l'URL. Leur titre, leurs branches
(départ et cible) et leur état (ouverte, mergée, fermée) sont recopiés de GitHub. Quand une PR ouverte est mergée, la tâche passe en « Fait » quelle que soit la branche cible, sauf s'il lui reste une
autre PR ouverte ou une sous-tâche à finir. L'app s'en aperçoit quand la page du projet est ouverte ou quand Claude lit le projet.
Rattacher une PR déjà mergée ne change pas le statut, et une tâche rouverte à la main le reste.

Secret à définir sur le Worker : `GITHUB_TOKEN` (`npx wrangler secret put GITHUB_TOKEN` ou tableau de bord Cloudflare).
Un jeton *fine-grained* suffit, avec accès aux repos suivis et les permissions **Issues**, **Pull requests**, **Actions** et **Contents** (releases et tags) en
**Read-only** (Metadata est ajoutée d'office). Sans ce secret, l'app marche normalement et la section indique que GitHub n'est pas connecté.

## Outils MCP

`list_projects`, `get_project`, `create_project`, `update_project`, `delete_project`, `add_tasks`, `update_task`, `reorder_tasks`, `delete_task`,
`set_project_logo`, `remove_project_logo`, `get_github_status`.
Un projet se désigne par son id ou son nom exact.

Sous-tâches : `add_tasks` accepte `subtasks` (créer un objectif et ses tâches d'un coup) ou `parent_id` (rattacher à une tâche existante),
`update_task` accepte `parent_id` (`null` pour détacher) et `get_project` renvoie les tâches en arbre (`subtasks`).
Supprimer une tâche parente ne supprime pas ses sous-tâches : elles redeviennent indépendantes.
