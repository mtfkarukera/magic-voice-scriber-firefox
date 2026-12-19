#!/usr/bin/env bash
#
# Magic Voice Scriber for Firefox — Packaging reproductible du XPI (Firefox MV3)
# ══════════════════════════════════════════════════════════════════════════════
# Produit  dist/magic-voice-scriber-firefox-<VERSION>.xpi
# + lien   dist/magic-voice-scriber-firefox.xpi  → la dernière version
#
# Garde-fous de sécurité (user_global §6, §9, §12) :
#   1. Interrompt la compilation si DEBUG = true est détecté dans le code source.
#   2. Exclut strictement AGENTS.md, task.md et tout document interne.
#
# Usage :  bash build.sh   (ou : npm run build)

set -euo pipefail
cd "$(dirname "$0")"

NAME="magic-voice-scriber-firefox"
OUT_DIR="dist"

# ── 1. Lecture de la version depuis manifest.json (source unique de vérité) ──
VERSION=$(grep -m1 '"version"' manifest.json | sed -E 's/.*"version"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/')
if [ -z "${VERSION}" ]; then
  echo "❌ Impossible de lire la version dans manifest.json" >&2
  exit 1
fi
XPI="${OUT_DIR}/${NAME}-${VERSION}.xpi"

# ── 2. Fichiers runtime embarqués dans le XPI ───────────────────────────────
FILES=(
  manifest.json
  background.js
  mvs-providers.js
  content
  options
  popup
  setup
  icons
  icon.png
  LICENSE
  _locales
)

# ── 3. Garde-fou Anti-Leak : interdire DEBUG = true en production ───────────
JS_RUNTIME=(
  background.js
  mvs-providers.js
  options/options.js
  popup/popup.js
  setup/setup.js
  content/content-injected.js
)
# Vérifie la présence de tous les scripts runtime avant analyse (pas de stderr masqué)
for f in "${JS_RUNTIME[@]}"; do
  if [ ! -f "$f" ]; then
    echo "❌ ABANDON : fichier runtime manquant : $f" >&2
    exit 1
  fi
done
# Détecte toute constante DEBUG activée à la valeur booléenne vraie (hors lignes de commentaire)
DEBUG_HITS=$(grep -HnE '(^|[^a-zA-Z0-9_$])DEBUG[[:space:]]*[:=][[:space:]]*true([^a-zA-Z0-9_$]|$)' "${JS_RUNTIME[@]}" | grep -vE '^[^:]+:[0-9]+:[[:space:]]*(//|\*|/\*)' || true)
if [ -n "${DEBUG_HITS}" ]; then
  echo "❌ ABANDON : DEBUG = true détecté dans le code source. Repasser à false avant de packager." >&2
  echo "${DEBUG_HITS}" >&2
  exit 1
fi

# ── 4. Construction de l'archive .xpi dans dist/ ────────────────────────────
mkdir -p "${OUT_DIR}"
rm -f "${XPI}"
zip -r -FS "${XPI}" "${FILES[@]}" -x '*.DS_Store' 'AGENTS.md' 'task.md' 'tasks.md' 'submission_kit.md' >/dev/null
ln -sf "$(basename "${XPI}")" "${OUT_DIR}/${NAME}.xpi"

# ── 5. Récapitulatif ────────────────────────────────────────────────────────
echo "✅ Construit : ${XPI}"
echo "   Lien      : ${OUT_DIR}/${NAME}.xpi"
echo "   Contenu :"
unzip -l "${XPI}" | sed 's/^/     /'
