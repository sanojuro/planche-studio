# Planche

Studio de génération d'images et de vidéos IA (style Higgsfield), propulsé par l'API unifiée [kie.ai](https://kie.ai).

## Modèles

**Image** — génération en batch (jusqu'à 8 en parallèle) :
- GPT Image 2 (`gpt-image-2-text-to-image` / `gpt-image-2-image-to-image` si image de référence)
- Nano Banana 2 (`nano-banana-2`)
- Nano Banana Pro (`nano-banana-pro`)

**Vidéo** :
- Kling 3.0 (`kling-3.0/video`) — durée 3–15 s, audio natif, mode std/pro
- Seedance 2.0 (`bytedance/seedance-2`) — 720p/1080p, image → vidéo via `first_frame_url`

## Démarrage

1. Récupère ta clé API sur https://kie.ai/api-key
2. Colle-la dans `.env.local` :
   ```
   KIE_API_KEY=ta_clé_ici
   ```
3. Installe et lance :
   ```
   npm install
   npm run dev
   ```
4. Ouvre http://localhost:3000

## Architecture

- `app/page.js` — UI complète (sections Image / Vidéo, batch, galerie avec polling toutes les 4 s, lightbox, historique en localStorage)
- `app/api/generate/route.js` — proxy vers `POST https://api.kie.ai/api/v1/jobs/createTask` (crée N tâches en parallèle ; la clé API reste côté serveur)
- `app/api/task/route.js` — proxy vers `GET https://api.kie.ai/api/v1/jobs/recordInfo` (statut batch)
- `lib/models.js` — catalogue des modèles et de leurs options

## Notes

- Les images de référence se passent par URL (kie.ai attend des URLs publiques). Pour uploader des fichiers locaux, il faudra ajouter l'API File Upload de kie.ai ou un bucket S3/R2.
- L'historique est stocké dans le navigateur (localStorage, 200 dernières générations).

## Variables d'environnement

Copie `.env.example` en `.env.local` et remplis les valeurs. Aucune clé n'est dans le dépôt.

- `OWNER_EMAILS` : adresses (séparées par des virgules) autorisées à ouvrir les sections en construction.

## Licence

MIT, voir `LICENSE`.
