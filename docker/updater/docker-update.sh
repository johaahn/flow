#!/usr/bin/env bash
# Mise à jour automatique du serveur Flow depuis le code sur GitHub.
# Scrutine la branche principale du dépôt, et à chaque nouveau commit :
#   1. (option FLOW_DEMO_RESET=1) écrase la base avec la variante démo régénérée ;
#   2. reconstruit l'image `flow` depuis le code frais et redémarre le service.
set -euo pipefail

REPO="${FLOW_REPO:-johaahn/flow}"
BRANCH="${FLOW_BRANCH:-main}"
INTERVAL="${FLOW_UPDATE_INTERVAL:-300}"
DEMO_RESET="${FLOW_DEMO_RESET:-0}"
COMPOSE_FILE="${COMPOSE_FILE:-/src/docker-compose.yml}"
SRC=/src
STATE=/var/lib/flow-updater
URL="https://github.com/${REPO}.git"

mkdir -p "$STATE"

if [ ! -d "$SRC/.git" ]; then
  echo "[updater] clone initial de ${URL} (branche ${BRANCH})"
  git clone --depth 1 --branch "$BRANCH" "$URL" "$SRC"
fi

cd "$SRC"

while true; do
  git fetch --depth 1 origin "$BRANCH"
  remote_commit="$(git rev-parse origin/"$BRANCH")"
  last_commit="$(cat "$STATE/last-commit" 2>/dev/null || true)"

  if [ -n "$last_commit" ] && [ "$remote_commit" = "$last_commit" ]; then
    echo "[updater] ${remote_commit:0:12} — à jour, prochaine vérification dans ${INTERVAL}s"
  else
    echo "[updater] nouveau commit sur ${BRANCH} : ${remote_commit:0:12} (précédent : ${last_commit:-aucun})"
    git checkout -q --depth 1 -b "deploy-$BRANCH" "origin/$BRANCH" 2>/dev/null || git checkout -q -B "deploy-$BRANCH" "origin/$BRANCH"

    if [ "$DEMO_RESET" = "1" ]; then
      echo "[updater] FLOW_DEMO_RESET=1 — écrasement de la base avec la variante démo"
      docker compose -f "$COMPOSE_FILE" -p flow exec -T flow \
        python tools/build_demo_db.py --data-dir /data --reset
    fi

    echo "[updater] reconstruction de l'image et redémarrage du service flow"
    docker compose -f "$COMPOSE_FILE" -p flow build flow
    docker compose -f "$COMPOSE_FILE" -p flow up -d flow

    echo "$remote_commit" > "$STATE/last-commit"
    echo "[updater] serveur mis à jour sur ${remote_commit:0:12}"
  fi

  sleep "$INTERVAL"
done
