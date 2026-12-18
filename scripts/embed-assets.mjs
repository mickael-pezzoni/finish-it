// Embarque le front construit (dist/) dans le Worker.
// Pourquoi : l'upload des "static assets" Wrangler passe par un jeton temporaire que le proxy
// de l'environnement Claude remplace, ce qui fait échouer le déploiement. Le front est petit,
// on le sert donc directement depuis le code du Worker.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, extname } from "node:path";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
};
const root = "dist";
const files = {};
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else {
      const type = TYPES[extname(p)];
      if (!type) throw new Error(`Type de fichier non géré : ${p}`);
      files["/" + relative(root, p).split("\\").join("/")] = { type, body: readFileSync(p, "utf8") };
    }
  }
};
walk(root);
writeFileSync(
  "src/worker/static.gen.ts",
  `// Fichier généré par scripts/embed-assets.mjs : ne pas modifier.\nexport const STATIC: Record<string, { type: string; body: string }> = ${JSON.stringify(files)};\n`,
);
console.log(`Front embarqué : ${Object.keys(files).length} fichiers`);
