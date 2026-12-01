#!/usr/bin/env bash
#
# Täglicher Abgleich der MiniCMS-Regeln. Läuft auf dem Server, auf dem die
# Kopie des MiniCMS der D2S liegt (Cron), nicht im Hosting.
#
# Holt den neuesten Stand des MiniCMS, erzeugt daraus die Fakten-Datei
# (rules.generated.json) und öffnet einen Pull Request, wenn sich etwas
# geändert hat – z. B. weil die D2S eine Schrift oder einen Store ergänzt hat.
# Die Arbeitskopie des MiniCMS und die laufende Kopie von SDG Sites bleiben
# unberührt; gearbeitet wird in einem frischen Klon unter /tmp.
#
# Auf dem Server liegen dieses Skript und minicms-regeln.mjs als feste Kopie
# außerhalb des Repos (~/bin). So führt der Cron nie Code aus, der gerade erst
# von GitHub gekommen ist; nach einer Änderung an den Skripten die Kopien
# bewusst erneuern.
#
# Voraussetzungen: git, node, gh (angemeldet mit Schreibrecht auf das Repo).

set -euo pipefail

CMS="${MINICMS_DIR:-/srv/minicms}"
REPO="${SDG_SITES_REPO:-SDGxAI/SDG-claude-workspace}"
BRANCH="minicms-regeln"
FACTS="web/src/lib/minicms/rules.generated.json"
GEN="${MINICMS_GEN:-$(cd "$(dirname "$0")" && pwd)/minicms-regeln.mjs}"

git -c "safe.directory=$CMS" -C "$CMS" fetch -q origin

WORK="$(mktemp -d /tmp/minicms-regeln.XXXXXX)"
cleanup() {
  case "$WORK" in
    /tmp/minicms-regeln.*) rm -rf -- "$WORK" ;;
  esac
}
trap cleanup EXIT

gh repo clone "$REPO" "$WORK/repo" -- -q --depth 1
cd "$WORK/repo"
if [ ! -f "$FACTS" ]; then
  echo "$(date -Is) Das Regelwerk ist im Repository noch nicht vorhanden – nichts zu tun."
  exit 0
fi
MINICMS_OUT="$WORK/repo/$FACTS" node "$GEN" "$CMS" origin/main >/dev/null

if git diff --quiet -- "$FACTS"; then
  echo "$(date -Is) MiniCMS-Regeln unverändert."
  exit 0
fi

STAND="$(node -e 'const f = require(process.argv[1]); console.log(f.stand.commit + " vom " + f.stand.datum)' "$WORK/repo/$FACTS")"
LOGIN="$(gh api user --jq .login)"
MAIL="$(gh api user --jq '"\(.id)+\(.login)@users.noreply.github.com"')"

git checkout -q -b "$BRANCH"
git -c "user.name=$LOGIN" -c "user.email=$MAIL" commit -q -m "MiniCMS-Regeln aktualisiert (Stand $STAND)" -- "$FACTS"
git push -q -f origin "$BRANCH"

if [ "$(gh pr list --repo "$REPO" --head "$BRANCH" --state open --json number --jq length)" = "0" ]; then
  gh pr create --repo "$REPO" --head "$BRANCH" \
    --title "MiniCMS-Regeln aktualisiert (Stand $STAND)" \
    --body "Die D2S hat ihr MiniCMS geändert. Dieser Pull Request übernimmt die neuen Fakten (Stores, Schriften, Dateitypen, Twig-Sandbox) nach SDG Sites – automatisch erzeugt von \`web/scripts/minicms-regeln-sync.sh\`.

Bitte die Änderung an \`$FACTS\` ansehen und übernehmen. Erst danach prüfen KI-Editor, „Mit Claude umsetzen“ und der Export gegen den neuen Stand."
fi
echo "$(date -Is) MiniCMS-Regeln geändert (Stand $STAND) – Pull Request ist offen."
