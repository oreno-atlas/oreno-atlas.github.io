#!/usr/bin/env bash
set -euo pipefail

git ls-files -z | while IFS= read -r -d '' FILE; do
  case "$FILE" in
    local-data/*|*/local-data/*|private/*|*/private/*|\
    data/*|*/data/*|uploads/*|*/uploads/*|\
    backups/*|*/backups/*|exports/*|*/exports/*|\
    .env|.env.*|*/.env|*/.env.*)
      echo "BLOCKED: private data or configuration"
      exit 1
      ;;
  esac

  case "$FILE" in
    .gitignore|.githooks/*|scripts/e2e-atlas.py|\
    atlas-icon-192.png|atlas-icon-512.png|atlas-icon-maskable-512.png|\
    *.js|*.mjs|*.cjs|*.ts|*.tsx|*.jsx|\
    *.html|*.css|*.svg|*.ico|\
    *.json|*.md|*.sh|*.yml|*.yaml|*.toml)
      ;;
    *)
      echo "BLOCKED: unapproved file type"
      exit 1
      ;;
  esac
done

echo "[ATLAS] Tracked file check: OK"
