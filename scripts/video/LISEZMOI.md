# Vidéos de formation Anayah Gestim (une par module)

Les vidéos filment les vrais écrans d'Anayah Gestim avec le faux Supabase du manuel (`scripts/manuel/`) :
une agence fictive, aucune donnée réelle.

| Fichier | Rôle |
|---|---|
| `servir.sh` | Copie l'application avec le faux Supabase et la sert en local : `sh servir.sh 8771 <dossier temporaire>` |
| `captures.cjs` | Parcours Playwright de chaque module : `node captures.cjs http://127.0.0.1:8771 <dossier>/shots` |
| `modules.json` | Découpage en 10 modules : écrans et commentaire |
| `voix.json` | Voix et prononciations |
| `render_modules.py` | Montage : `python3 render_modules.py <dossier> [modules]` → `<dossier>/anayah-<module>.mp4` |

Avant le montage, copier `modules.json`, `voix.json` et l'icône de l'application (en `logo.png`) dans `<dossier>`.
`APERCU=1` produit seulement une image de contrôle par écran. Outils : Node 20+, Playwright avec Chromium,
Python 3 avec Pillow, ffmpeg et `edge-tts`.
