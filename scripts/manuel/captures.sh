#!/bin/sh
# Régénère les captures du manuel (manuel/img/*.webp) et le PDF, sur de vrais écrans de l'application
# alimentés par un faux Supabase local (agence fictive, aucune donnée réelle, aucun appel réseau).
# Prérequis : node avec playwright, python3, ImageMagick (convert).   Usage : sh scripts/manuel/captures.sh
set -eu
cd "$(dirname "$0")/../.."
T=$(mktemp -d); PORT=${PORT:-8766}; export PORT
trap 'kill $SRV 2>/dev/null; rm -rf "$T"' EXIT
cp index.html favicon.svg "$T/" && cp -r manuel "$T/"
cp scripts/manuel/faux-supabase.js scripts/manuel/donnees-exemple.js "$T/"
echo "window.ANAYAH_CONFIG = { supabaseUrl: 'https://demo.invalid', supabaseAnonKey: 'demo' };" > "$T/config.js"
sed -i 's#<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@[^"]*"></script>#<script src="donnees-exemple.js"></script><script src="faux-supabase.js"></script>#' "$T/index.html"
(cd "$T" && exec python3 -m http.server "$PORT" --bind 127.0.0.1 >/dev/null 2>&1) & SRV=$!
sleep 1; mkdir "$T/png"
node scripts/manuel/captures.cjs "$T/png"
for f in "$T"/png/*.png; do n=$(basename "$f" .png); [ "$n" = 24-aide ] && continue; convert "$f" -quality 82 "manuel/img/$n.webp"; done
cp manuel/img/*.webp "$T/manuel/img/"
node scripts/manuel/pdf.cjs manuel/manuel-anayah-gestim.pdf
echo "captures et PDF à jour"
