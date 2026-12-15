#!/bin/sh
# Prints a one-time invite link that makes you the first admin of this Paperclip instance.
#   ./bootstrap-admin.sh            (from the kandoo/ folder, with the stack up)
# Sign up at the Paperclip URL first, then open the printed link while signed in.
set -e
cd "$(dirname "$0")"
URL="${PAPERCLIP_PUBLIC_URL:-http://localhost:${PAPERCLIP_PORT:-3200}}"
docker compose exec -T -u node -e KANDOO_URL="$URL" paperclip sh -c '
node -e "require(\"fs\").writeFileSync(\"/tmp/kandoo-bootstrap.json\", JSON.stringify({
  \$meta: { version: 1, updatedAt: new Date().toISOString(), source: \"configure\" },
  database: { mode: \"postgres\", connectionString: process.env.DATABASE_URL },
  logging: { mode: \"file\" },
  server: { deploymentMode: \"authenticated\", exposure: \"private\" },
  auth: { baseUrlMode: \"explicit\", publicBaseUrl: process.env.KANDOO_URL },
}))"
cd /app && node server/node_modules/tsx/dist/cli.mjs cli/src/index.ts auth bootstrap-ceo -c /tmp/kandoo-bootstrap.json --base-url "$KANDOO_URL"'
