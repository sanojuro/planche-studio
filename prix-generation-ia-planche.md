---
title: "Prix de génération IA — serveur MCP Planche (reseller Kie.ai)"
date: "2026-09-14"
sources:
  - "lib/models.js (catalogue et formules de coût du MCP Planche)"
  - "https://kie.ai/pricing (grille officielle, vérifiée en direct le 14/09/2026)"
  - "https://docs.kie.ai (schémas d'API par modèle)"
  - "https://www.xe.com (taux de change USD→EUR, 14/09/2026)"
---

# Prix de génération IA — serveur MCP Planche

> **Pour Claude** : utilise ce fichier pour estimer le coût d'une génération AVANT de la lancer. Les prix en crédits sont ceux réellement calculés par le code du MCP (`lib/models.js`), recoupés avec la grille kie.ai. Quand une ligne est marquée **à vérifier**, ne présente pas le chiffre donné comme certain.

## Taux de conversion

- **1 crédit kie.ai = $0,005 USD** — taux constant vérifié sur des dizaines de lignes de la grille officielle (kie.ai/pricing), pas une estimation.
- **1 USD ≈ 0,867 EUR** (taux de change interbancaire, xe.com, 14/09/2026 — fluctue légèrement au fil du temps).
- Donc **1 crédit ≈ $0,005 ≈ €0,00433**.
- Formule rapide : `€ ≈ crédits × 0,00433`.

---

## 🖼️ Images

| Modèle (identifiant) | Nom | Prix (crédits) | € (≈) | Limites | Statut |
|---|---|---|---|---|---|
| `gpt-image-2-5-flare-text-to-image` | GPT Image 2.5 | 1K: 6 · 2K: 10 · 4K: 16 | 0,026 – 0,069 | ratios variés, réf. jusqu'à 16 images | ❓ |
| `gpt-image-2-5-sunburst-text-to-image` | GPT Image 2.5 Pro | 1K: 6 · 2K: 10 · 4K: 16 (identique à Flare — corrigé le 14/09, était estimé à 9/15/24) | 0,026 – 0,069 | idem Flare | ❓ |
| `gpt-image-2-text-to-image` | GPT Image 2 | 1K: 6 · 2K: 10 · 4K: 16 | 0,026 – 0,069 | réf. jusqu'à 16 images | ✅ testé en réel (6 crédits/1K confirmé) |
| `nano-banana-pro` | Nano Banana Pro | 1K/2K: 18 · 4K: 24 | 0,078 / 0,104 | réf. jusqu'à 14 images | ❓ |
| `nano-banana-2` | Nano Banana 2 | 1K: 8 · 2K: 12 · 4K: 18 | 0,035 – 0,078 | réf. jusqu'à 14 images | ❓ |
| `nano-banana-2-lite` | Nano Banana 2 Lite | 1K seul : 4 | 0,017 | réf. jusqu'à 10 images | ❓ |
| `google/nano-banana` | Nano Banana | 4 (flat) | 0,017 | réf. jusqu'à 10 images | ❓ |
| `seedream/5-pro-text-to-image` | Seedream 5.0 Pro | 1K: 7 · 2K: 14 | 0,030 / 0,061 | réf. jusqu'à 10 images | ❓ |
| `seedream/5-lite-text-to-image` | Seedream 5.0 Lite | 5,5 (flat, 2K/3K/4K) | 0,024 | réf. jusqu'à 14 images | ❓ |
| `seedream/4.5-text-to-image` | Seedream 4.5 | 6,5 (flat) | 0,028 | réf. jusqu'à 14 images | ❓ |
| `flux-2/pro-text-to-image` | Flux 2 Pro | 1K: 5 · 2K: 7 | 0,022 / 0,030 | réf. jusqu'à 8 images | ❓ |
| `flux-2/flex-text-to-image` | Flux 2 Flex | 1K: 14 · 2K: 24 (**à vérifier** — introuvable sur la grille kie.ai en date du 14/09) | 0,061 / 0,104 | réf. jusqu'à 8 images | ❓ |
| `gpt-image/1.5-text-to-image` | GPT Image 1.5 | Medium: 4 · High: 22 | 0,017 / 0,095 | réf. jusqu'à 16 images | ❓ |
| `qwen3/text-to-image` | Qwen Image 3.0 | 4,8 (flat) | 0,021 | réf. jusqu'à 3 images | ❓ |
| `qwen3/pro-text-to-image` | Qwen Image 3.0 Pro | 1K: 6,4 · 2K: 12 | 0,028 / 0,052 | réf. jusqu'à 3 images | ❓ |
| `ideogram/v3-text-to-image` | Ideogram V3 | Turbo: 3,5 · Balanced: 7 · Quality: 10 | 0,015 – 0,043 | pas de réf. | ❓ |
| `google/imagen4` | Imagen 4 | 8 (flat — corrigé le 14/09, était estimé à 6) | 0,035 | pas de réf. | ❓ |
| `google/imagen4-fast` | Imagen 4 Fast | 4 (flat) | 0,017 | pas de réf. | ❓ |
| `google/imagen4-ultra` | Imagen 4 Ultra | 12 (flat) | 0,052 | pas de réf. | ❓ |
| `wan/2-7-image` | Wan 2.7 Image | 4,8 (flat) | 0,021 | réf. jusqu'à 9 images | ❓ |
| `wan/2-7-image-pro` | Wan 2.7 Image Pro | 12 (flat) | 0,052 | réf. jusqu'à 9 images | ❓ |
| `grok-imagine-image-2-0/text-to-image` | Grok Imagine Image 2.0 | 4 (flat, t2i et édition) | 0,017 | réf. jusqu'à 5 images | ✅ confirmé (4 crédits), mais capacité kie.ai instable — a échoué plusieurs fois le 14/09 ("No available user account") |
| `grok-imagine/text-to-image` | Grok Imagine | Speed: 4 · Quality: 5 (corrigé le 14/09, était flat à 4) | 0,017 / 0,022 | réf. 1 image | ⚠️ timeout signalé une fois le 14/09 |
| `z-image` | Z-Image | 0,8 (flat) | 0,003 | pas de réf. — **le moins cher du catalogue** | ❓ |

---

## 🎬 Vidéos

| Modèle (identifiant) | Nom | Prix (crédits) | Limites | Statut |
|---|---|---|---|---|
| `gemini-omni-video` | Gemini Omni | 21 + 10,5 × durée(s) → 4 s: 63 · 6 s: 84 · 8 s: 105 · 10 s: 126 (corrigé le 14/09, n'était pas flat à 126 comme cru avant vérification) | 16:9/9:16, 720p/1080p, pas d'audio natif, réf. jusqu'à 7 images | ❓ |
| `kling-3.0/video` | Kling 3.0 | par seconde — 720p : 14 (muet) / 20 (son) · 1080p : 18 (muet) / 27 (son) · 4K : 67 (les deux) | 3-15 s, 16:9/9:16/1:1, audio natif, réf. 1 image | ✅ confirmé (~80 crédits pour un clip son testé) |
| `kling/v3-turbo-text-to-video` | Kling 3.0 Turbo | par seconde — 720p : 18 · 1080p : 22,5 | 3-15 s, pas d'audio, réf. 1 image | ✅ confirmé (~90 crédits testé) |
| `kling-2.6/text-to-video` | Kling 2.6 | par clip — 5 s : 55 (muet) / 110 (son) · 10 s : 110 (muet) / 220 (son) | 16:9/9:16/1:1, audio natif, réf. 1 image | ❓ |
| `bytedance/seedance-2` | Seedance 2.0 | par seconde — 480p : 19 (**à vérifier**) · 720p : 41 · 1080p : 102 · 4K : 208 | jusqu'à 4K, 4-15 s, audio natif, réf. 1 image | ❓ |
| `bytedance/seedance-2-fast` | Seedance 2.0 Fast | par seconde — 480p : 11,7 · 720p : 24,8 (corrigé le 14/09, était 15,5/33) | 4-15 s, audio natif, réf. 1 image | ❓ |
| `bytedance/seedance-2-mini` | Seedance 2.0 Mini | par seconde — 480p : 3,8 · 720p : 8,2 (corrigé le 14/09, était 9,5/20,5) | 4-15 s, audio natif, réf. 1 image | ❓ |
| `bytedance/seedance-1.5-pro` | Seedance 1.5 Pro | par seconde — muet : 480p 1,75 / 720p 3,5 / 1080p 7,5 · son : 480p 3,5 / 720p 7 / 1080p 15 | 4-12 s, audio natif, réf. jusqu'à 2 images | ❓ |
| `minimax-h3/text-to-video` | MiniMax H3 | par seconde — 768p : 8 · 2K : 13 (corrigé le 14/09, était 22,5/36,5 — environ 3× trop élevé) | 4-15 s, pas d'audio, réf. 1 image | ❓ |
| `wan/2-7-text-to-video` | Wan 2.7 | par seconde — 720p : 16 · 1080p : 24 | 2-15 s, pas d'audio, réf. 1 image | ❓ |
| `wan/2-6-text-to-video` | Wan 2.6 | par clip — 720p : 5 s 70 / 10 s 140 / 15 s 210 · 1080p : 5 s 104,5 / 10 s 209,5 / 15 s 315 | 5/10/15 s, pas d'audio, réf. 1 image | ❓ |
| `grok-imagine/text-to-video` | Grok Imagine Video | par seconde — 480p : 2,4 · 720p : 4,5 · 1080p : 8 | 6-30 s, pas d'audio, réf. jusqu'à 7 images | ❓ |
| `grok-imagine-video-1-5-preview` | Grok Imagine 1.5 | par seconde — 480p : 2,4 · 720p : 4,5 · 1080p : 9 (**à vérifier**, tarif preview non publié) | 1-15 s, pas d'audio, réf. jusqu'à 7 images | ✅ confirmé fonctionnel le 14/09 (720p, image de départ, 9:16) après le correctif `check_task` |
| `happyhorse-1-1/text-to-video` | HappyHorse 1.1 | par seconde — 720p : 22,5 · 1080p : 29 | 3-15 s, pas d'audio, réf. 1 image | ❓ |
| `pixverse-v6/text-to-video` | PixVerse V6 | par seconde — muet : 360p 4 / 540p 5,6 / 720p 7,2 / 1080p 14,4 · son : 360p 5,6 / 540p 7,2 / 720p 9,6 / 1080p 18,4 (corrigé le 14/09 : dépend du son, ce n'était pas modélisé avant) | 1-15 s, audio natif, réf. jusqu'à 2 images | ❓ |

---

## 🎙️ Voix (Text-to-Speech)

| Modèle (identifiant) | Nom | Prix | € (≈, pour 500 caractères) | Limites | Statut |
|---|---|---|---|---|---|
| `elevenlabs/text-to-speech-multilingual-v2` | ElevenLabs Multilingue | 12 crédits / 1 000 caractères | 0,026 | 67 voix, pas de langue forcée (auto-détectée) | ⚠️ "Internal Error" systématique constaté le 14/09 (≈8 essais, 0 réussite) |
| `elevenlabs/text-to-speech-turbo-2-5` | ElevenLabs Turbo | 6 crédits / 1 000 caractères — **le moins cher des voix** | 0,013 | 67 voix, langue forçable (fr, en, es…) | ⚠️ idem |
| `elevenlabs/text-to-dialogue-v3` | ElevenLabs V3 | 14 crédits / 1 000 caractères | 0,030 | dialogue multi-voix, tags [rires]/[chuchote], langue forçable | ⚠️ idem |
| `google/gemini-3-1-flash-tts` | Gemini 3.1 Flash TTS | Facturé au token côté kie.ai (2 800 crédits/M tokens sortie, 140/M entrée) — estimation recalibrée le 14/09 sur un point réel (≈500 car. → 4,38 crédits, soit ≈8,76 crédits/1 000 caractères) | 0,019 | 30 voix, 70+ langues, tags expressifs | ✅ confirmé fonctionnel le 14/09 |
| `google/gemini-2-5-pro-tts` | Gemini 2.5 Pro TTS | Même grille que Flash TTS ci-dessus (≈8,76 crédits/1 000 caractères, estimation) | 0,019 | 30 voix, rendu studio | ❓ |

---

## 🎵 Musique

| Modèle (identifiant) | Nom | Prix | € (≈) | Pistes / génération | Limites | Statut |
|---|---|---|---|---|---|---|
| `ai-music-api/generate` | Suno V6 | 12 crédits, fixe (indépendant du style, de la durée ou d'instrumental oui/non) | 0,052 | Suno en rend généralement **2** par appel | paroles chantées telles quelles si non instrumental (`prompt` = paroles, pas juste un thème) — pas de champ langue dédié (ajoutée au style) | ✅ confirmé fonctionnel le 14/09, après le correctif de `check_task` (kie.ai renvoie la réponse Suno native, `data[].audio_url`, pas le schéma générique `resultUrls`) |

---

## ✂️ Retouches

| Clé | Nom | Prix (crédits) | € (≈) | Détail | Statut |
|---|---|---|---|---|---|
| `upscale` (`topaz/image-upscale`) | Agrandir | 2× : 10 · 4× : 20 | 0,043 / 0,087 | facteur au choix | ❓ |
| `removebg` (`recraft/remove-background`) | Détourer | 1 | 0,004 | — | ❓ |
| `erase` (`ideogram/v3-edit`, mode TURBO) | Gomme magique | 3,5 | 0,015 | inpainting par masque | ❓ |

---

## 💰 Coût type d'une pub vidéo IA de 30 s

**Composition** : 10 images de scènes + 10 vidéos de 5 s + 1 voix off (~500 caractères) + 1 musique.

### Combo 1 — Le moins cher (prix plancher théorique, tous modèles confondus)

| Élément | Modèle | Calcul | Crédits |
|---|---|---|---|
| 10 images | Z-Image (0,8 crédit/image) | 10 × 0,8 | **8** |
| 10 vidéos 5 s | Grok Imagine Video, 480p, muet (2,4 crédits/s) | 10 × 5 × 2,4 | **120** |
| 1 voix off ~500 car. | ElevenLabs Turbo (6 crédits/1 000 car.) | 500 × 0,006 | **3** |
| 1 musique | Suno V6 (12 crédits, fixe) | — | **12** |
| **Total** | | | **143 crédits ≈ $0,72 ≈ €0,62** |

⚠️ Ce combo utilise ElevenLabs Turbo, actuellement en échec systématique ("Internal Error") — prix plancher théorique pour la voix, pas garanti exécutable tant que ce n'est pas résolu côté kie.ai. Le reste (Z-Image, Grok Imagine Video, Suno) fonctionne.

### Combo 2 — Meilleur rapport qualité/prix (modèles confirmés fonctionnels le 14/09/2026)

| Élément | Modèle | Calcul | Crédits |
|---|---|---|---|
| 10 images | GPT Image 2, 1K (6 crédits/image) | 10 × 6 | **60** |
| 10 vidéos 5 s | Grok Imagine 1.5, 720p, muet (4,5 crédits/s) | 10 × 5 × 4,5 | **225** |
| 1 voix off ~500 car. | Gemini 3.1 Flash TTS (≈4,4 crédits pour 500 car.) | — | **4,4** |
| 1 musique | Suno V6 (12 crédits, fixe — seul modèle musique disponible) | — | **12** |
| **Total** | | | **≈301 crédits ≈ $1,51 ≈ €1,31** |

✅ Les 4 modèles de ce combo sont confirmés fonctionnels au 14/09/2026.

---

## 🏆 Top 3 les moins chers par catégorie

**Images** (par génération) :
1. Z-Image — 0,8 crédit
2. Nano Banana / Nano Banana 2 Lite / Imagen 4 Fast / Grok Imagine Image 2.0 (Speed) — 4 crédits (ex æquo)
3. GPT Image 1.5 (medium) / Qwen Image 3.0 — 4 crédits (ex æquo, variante) / 4,8 crédit

**Vidéos** (par seconde, résolution la plus basse) :
1. Grok Imagine Video / Grok Imagine 1.5 — 2,4 crédits/s (480p)
2. Seedance 2.0 Mini — 3,8 crédits/s (480p)
3. Seedance 1.5 Pro — 1,75 crédit/s (480p, muet) *(le moins cher dans l'absolu, mais résolution/formule différentes des deux premiers)*

**Voix** (par 1 000 caractères) :
1. ElevenLabs Turbo — 6 crédits
2. Gemini 3.1 Flash TTS / Gemini 2.5 Pro TTS — ≈8,76 crédits (estimation)
3. ElevenLabs Multilingue — 12 crédits

---

## 📌 Statuts connus au 14/09/2026 (pour info, hors grille de prix)

- **✅ Fonctionnent** : GPT Image 2, Grok Imagine Image 2.0 (par intermittence — capacité kie.ai instable), Kling 3.0, Kling 3.0 Turbo, Grok Imagine 1.5 (vidéo, depuis le correctif `check_task`), Gemini 3.1 Flash TTS, Suno V6 (depuis le correctif du 14/09 — kie.ai renvoie sa réponse native `data[].audio_url`, pas le schéma générique attendu au départ).
- **⚠️ Bugs connus** : les 3 modèles ElevenLabs (`multilingual-v2`, `turbo-2-5`, `text-to-dialogue-v3`) échouent systématiquement en "Internal Error, Please try again later." — reproduit sur un payload minimal, format confirmé correct par ailleurs (voir plus haut) : signalé au support kie.ai le 14/09 (taskId `f631f06b9a7288edbfd1a0458c69d0eb`), en attente de réponse. Grok Imagine Image 2.0 a connu des échecs "No available user account" (capacité kie.ai).
- **❓ Jamais testés en conditions réelles** dans cette conversation : tous les autres modèles listés ci-dessus.

---

## Sources

- Formules de coût : [`lib/models.js`](lib/models.js) — catalogue du MCP Planche.
- Grille officielle : [kie.ai/pricing](https://kie.ai/pricing) — vérifiée en direct le 14/09/2026 (recherche par modèle).
- Schémas d'API : [docs.kie.ai](https://docs.kie.ai) — notamment `docs.kie.ai/market/common/get-task-detail` pour le format des réponses.
- Taux de change : [xe.com](https://www.xe.com) — 1 USD = 0,866791 EUR au 14/09/2026, 13:21 UTC.
- Retours d'usage réels : rapports de bugs et confirmations transmis dans cette conversation le 14/09/2026.

**8 corrections apportées à `lib/models.js` le 14/09/2026** suite à cette vérification (détail dans les commentaires du code à chaque ligne concernée) : GPT Image 2.5 Pro, Imagen 4, Grok Imagine (mode Quality), Seedance 2.0 Fast, Seedance 2.0 Mini, MiniMax H3, PixVerse V6, Gemini Omni Video.
