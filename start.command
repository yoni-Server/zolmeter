#!/usr/bin/env bash
# הפעלה בלחיצה אחת (Mac – לחיצה כפולה)
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js לא מותקן. התקן מ- https://nodejs.org (גרסה 18 ומעלה) והרץ שוב."; read -r; exit 1
fi
node server.js
