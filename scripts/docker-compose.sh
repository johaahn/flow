#!/usr/bin/env bash
# Compose le serveur Flow avec Docker : build de l'image et démarrage de la
# stack (service `flow` + mise à jour automatique `updater`).
#
# Variables d'environnement utiles (ou fichier .env à la racine) :
#   FLASK_SECRET_KEY   (obligatoire) clé de session Flask
#   FLOW_PORT          port hôte publié (défaut 5000)
#   FLOW_DEMO_RESET=1  écrase la base avec la variante démo à chaque mise à jour
#   FLOW_DEMO_EMAIL / FLOW_DEMO_PASSWORD  compte de démonstration
#
# Usage : scripts/docker-compose.sh [commande compose supplémentaire]
#   ex. : scripts/docker-compose.sh            -> build + up -d
#         scripts/docker-compose.sh logs -f flow
#         scripts/docker-compose.sh down -v      -> arrête et supprime les volumes (DONNÉES PERDUES)
set -euo pipefail

cd "$(dirname "$0")/.."

if ! command -v docker >/dev/null 2>&1; then
  echo "docker n'est pas installé ou n'est pas dans le PATH" >&2
  exit 1
fi

if [ $# -eq 0 ]; then
  set -- up -d --build
fi

if [ "${1:-}" = "up" ] && [ -z "${FLASK_SECRET_KEY:-}" ] && ! grep -q "^FLASK_SECRET_KEY=" .env 2>/dev/null; then
  echo "FLASK_SECRET_KEY est obligatoire : définissez-la dans l'environnement ou dans un fichier .env" >&2
  exit 1
fi

# Amorçage optionnel de la base de démonstration au premier démarrage.
if [ "${1:-}" = "up" ] && [ "${FLOW_DEMO_RESET:-0}" = "1" ]; then
  docker compose -p flow up -d --build flow
  docker compose -p flow exec -T flow python tools/build_demo_db.py --data-dir /data --reset
  exec docker compose -p flow "$@"
fi

exec docker compose -p flow "$@"
