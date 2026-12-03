#!/bin/sh
# Sert l'application sur le faux Supabase du manuel (données fictives, aucun appel réseau). Usage : sh servir.sh <port> <dossier>
set -eu
cd "$(dirname "$0")/../.."
T="$2"; mkdir -p "$T"
cp index.html favicon.svg "$T/" && cp -r manuel "$T/"
cp scripts/manuel/faux-supabase.js scripts/manuel/donnees-exemple.js "$T/"
echo "window.ANAYAH_CONFIG = { supabaseUrl: 'https://demo.invalid', supabaseAnonKey: 'demo' };" > "$T/config.js"
sed -i 's#<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@[^"]*"></script>#<script src="donnees-exemple.js"></script><script src="faux-supabase.js"></script>#' "$T/index.html"
cd "$T" && exec python3 -m http.server "$1" --bind 127.0.0.1
