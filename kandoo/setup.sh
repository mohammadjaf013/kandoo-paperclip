#!/usr/bin/env sh
# One command to run Kandoo's Paperclip next to a running Kandoo + Rakazo stack:
#   1. adds the missing Paperclip keys to Kandoo's .env (never rotates an existing one),
#   2. starts Paperclip on Kandoo's Rakazo network,
#   3. creates the admin (first run only) and then turns public sign-up off,
#   4. builds every brand from its Rakazo Space: company, one agent per bot, a starter task.
# Safe to run again: it only adds what is missing. Usage:
#   ./setup.sh                          # Kandoo checked out at ../../kandoo
#   KANDOO_DIR=/srv/kandoo ./setup.sh
set -eu
cd "$(dirname "$0")"
KANDOO_DIR=${KANDOO_DIR:-../../kandoo}
ENV_FILE="$KANDOO_DIR/.env"
[ -f "$ENV_FILE" ] || { echo "No $ENV_FILE. Set up Kandoo first (scripts/setup-env.sh, docker compose up -d, scripts/rakazo-owner.sh)."; exit 1; }

get() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -1; }
has() { grep -q "^$1=." "$ENV_FILE"; }
put() { has "$1" || { sed -i.bak "/^$1=\$/d" "$ENV_FILE" && rm -f "$ENV_FILE.bak"; echo "$1=$2" >> "$ENV_FILE"; echo "  .env: set $1"; }; }
set_val() { sed -i.bak "/^$1=/d" "$ENV_FILE" && rm -f "$ENV_FILE.bak"; echo "$1=$2" >> "$ENV_FILE"; }
dc() { docker compose --env-file "$ENV_FILE" "$@"; }

# Kandoo's Rakazo API container and the network it is on.
rakazo_api=$(docker compose --project-directory "$KANDOO_DIR" -f "$KANDOO_DIR/docker-compose.yml" --env-file "$ENV_FILE" ps -q api 2>/dev/null || true)
[ -n "$rakazo_api" ] || { echo "Rakazo is not running. Start Kandoo first: (cd $KANDOO_DIR && docker compose up -d)"; exit 1; }
network=$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{println $k}}{{end}}' "$rakazo_api" | grep '_app$' | head -1)
[ -n "$network" ] || { echo "Could not find Rakazo's app network on container $rakazo_api"; exit 1; }
has RAKAZO_OWNER_EMAIL && has RAKAZO_OWNER_PASSWORD || { echo "RAKAZO_OWNER_EMAIL / RAKAZO_OWNER_PASSWORD missing in .env (run Kandoo's scripts/setup-env.sh)"; exit 1; }

echo "Paperclip settings"
host=$(get RAKAZO_HOST); host=${host:-localhost}
put PAPERCLIP_AUTH_SECRET "$(openssl rand -hex 32)"
put PAPERCLIP_TOOL_ACTION_SIGNING_SECRET "$(openssl rand -hex 32)"
put PAPERCLIP_DB_PASSWORD "$(openssl rand -hex 16)"
put PAPERCLIP_PORT 3200
put PAPERCLIP_PUBLIC_URL "http://$host:$(get PAPERCLIP_PORT)"
put PAPERCLIP_ADMIN_EMAIL "$(get RAKAZO_OWNER_EMAIL)"
put PAPERCLIP_ADMIN_PASSWORD "$(openssl rand -hex 12)"
put PAPERCLIP_DISABLE_SIGN_UP false
set_val KANDOO_RAKAZO_NETWORK "$network"

URL=$(get PAPERCLIP_PUBLIC_URL)
LOCAL="http://127.0.0.1:$(get PAPERCLIP_PORT)"
EMAIL=$(get PAPERCLIP_ADMIN_EMAIL)
PASSWORD=$(get PAPERCLIP_ADMIN_PASSWORD)

wait_healthy() {
  printf "waiting for Paperclip"
  for _ in $(seq 1 120); do
    if curl -fsS "$LOCAL/api/health" >/dev/null 2>&1; then echo " ok"; return 0; fi
    printf "."; sleep 3
  done
  echo; echo "Paperclip did not come up. Logs: docker compose --env-file $ENV_FILE logs paperclip"; exit 1
}

echo "Starting Paperclip"
dc up -d
wait_healthy

if ! curl -fsS "$LOCAL/api/health" | grep -q '"bootstrapStatus":"ready"'; then
  echo "Creating admin $EMAIL"
  jar=$(mktemp)
  post() { curl -sS -o /dev/null -w "%{http_code}" -c "$jar" -b "$jar" -H "Content-Type: application/json" -H "Origin: $URL" -X POST "$LOCAL$1" --data "$2"; }
  code=$(post /api/auth/sign-up/email "{\"name\":\"Admin\",\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}")
  case "$code" in 2*) ;; *) code=$(post /api/auth/sign-in/email "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}");; esac
  case "$code" in 2*) ;; *) echo "Could not sign up or sign in $EMAIL (HTTP $code)"; exit 1;; esac
  invite=$(dc exec -T -u node -e KANDOO_URL="$URL" paperclip sh -c '
node -e "require(\"fs\").writeFileSync(\"/tmp/kandoo-bootstrap.json\", JSON.stringify({
  \$meta: { version: 1, updatedAt: new Date().toISOString(), source: \"configure\" },
  database: { mode: \"postgres\", connectionString: process.env.DATABASE_URL },
  logging: { mode: \"file\" },
  server: { deploymentMode: \"authenticated\", exposure: \"private\" },
  auth: { baseUrlMode: \"explicit\", publicBaseUrl: process.env.KANDOO_URL },
}))"
cd /app && node server/node_modules/tsx/dist/cli.mjs cli/src/index.ts auth bootstrap-ceo -c /tmp/kandoo-bootstrap.json --base-url "$KANDOO_URL"' 2>&1 | grep -o 'pcp_bootstrap_[A-Za-z0-9]*' | head -1)
  [ -n "$invite" ] || { echo "Could not create the bootstrap invite"; exit 1; }
  code=$(post "/api/invites/$invite/accept" '{"requestType":"human"}')
  case "$code" in 2*) echo "  admin ready";; *) echo "Bootstrap invite was refused (HTTP $code)"; exit 1;; esac
  rm -f "$jar"
fi

if [ "$(get PAPERCLIP_DISABLE_SIGN_UP)" != "true" ]; then
  echo "Turning public sign-up off"
  set_val PAPERCLIP_DISABLE_SIGN_UP true
  dc up -d
  wait_healthy
fi

echo "Building brands from Rakazo Spaces"
dc exec -T paperclip node /opt/kandoo/brands.mjs "$@"

cat <<DONE

Paperclip is ready: $URL
  sign in: $EMAIL  (password: PAPERCLIP_ADMIN_PASSWORD in $ENV_FILE)
  GTM team (9 agents) for a brand:  docker compose --env-file $ENV_FILE exec paperclip node /opt/kandoo/teams.mjs gtm <Brand>
  new bots or brands in Rakazo later:  ./setup.sh  (or: docker compose --env-file $ENV_FILE exec paperclip node /opt/kandoo/brands.mjs)
DONE
