#!/usr/bin/env bash
# One command: ./start.sh
# Writes .env (random secrets, kept on later runs), starts Rakazo + Paperclip + the model endpoint,
# creates the accounts, makes a Rakazo Space per brand and installs the always-on GTM team in each.
# Safe to run again. Settings (asked on the first run, or pass them as env vars):
#   MODEL_API_KEY  DeepSeek key (empty = demo mode: scripted answers, to watch the pipeline)
#   BRANDS         comma-separated brand names, e.g. "Mayava,Plexit"
#   KANDOO_HOST    the address you open in the browser (default localhost)
set -euo pipefail
# Git Bash on Windows rewrites arguments that look like Unix paths (/opt/... -> C:/Program Files/Git/opt/...)
# before they reach docker. These turn that off; elsewhere they do nothing.
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'
cd "$(dirname "$0")"
touch .env
hex() { openssl rand -hex "$1" 2>/dev/null || head -c "$1" /dev/urandom | od -An -tx1 | tr -d ' \n'; }
get() { sed -n "s/^$1=//p" .env | tail -1; }
has() { grep -q "^$1=." .env; }
put() { has "$1" || { grep -v "^$1=" .env > .env.tmp || true; mv .env.tmp .env; echo "$1=$2" >> .env; }; }
ask() { # ask VAR "question" default
  local v="${!1:-}"
  if [ -z "$v" ] && ! has "$1" && [ -t 0 ]; then read -r -p "$2 [$3]: " v; fi
  if [ -n "$v" ]; then grep -v "^$1=" .env > .env.tmp || true; mv .env.tmp .env; echo "$1=$v" >> .env; else put "$1" "$3"; fi
}
dc() { docker compose "$@"; }
command -v docker >/dev/null || { echo "Docker is not installed: https://docs.docker.com/get-docker/"; exit 1; }

echo "== settings"
ask KANDOO_HOST "Address you open in the browser" localhost
ask BRANDS "Brands (comma-separated)" Mayava
if ! has MODEL_API_KEY && [ -z "${MODEL_API_KEY:-}" ] && [ -t 0 ]; then
  read -r -p "DeepSeek API key (empty = demo mode): " MODEL_API_KEY || true
fi
MODEL_API_KEY=$(printf '%s' "${MODEL_API_KEY:-}" | tr -d '\r\n ')
[ -n "${MODEL_API_KEY:-}" ] && { grep -v "^MODEL_API_KEY=" .env > .env.tmp || true; mv .env.tmp .env; echo "MODEL_API_KEY=$MODEL_API_KEY" >> .env; }
grep -q "^MODEL_API_KEY=" .env || echo "MODEL_API_KEY=" >> .env
host=$(get KANDOO_HOST)
bind=127.0.0.1; [ "$host" != localhost ] && [ "$host" != 127.0.0.1 ] && bind=0.0.0.0

# Rakazo
put RAKAZO_IMAGE_TAG v0.12.0
put RAKAZO_COMPUTER_IMAGE_TAG v0.12.0
put RAKAZO_HOST "$host"
put RAKAZO_WEB_BIND "$bind"
put API_URL "http://$host:5173"
put BETTER_AUTH_URL "http://$host:5173"
put WEB_ORIGIN "http://$host:5173"
put POSTGRES_PASSWORD "$(hex 16)"
put POSTGRES_APP_PASSWORD "$(hex 16)"
put BETTER_AUTH_SECRET "$(hex 32)"
put ENCRYPTION_KEY "$(hex 32)"
put SCREEN_PROXY_SECRET "$(hex 32)"
put SANDBOX_SUPERVISOR_TOKEN "$(hex 32)"
put SIGNUPS_ENABLED false
put KANDOO_MODEL_ID deepseek-chat
put PI_DEFAULT_PROVIDER local
put PI_DEFAULT_MODEL "$(get KANDOO_MODEL_ID)"
put RAKAZO_LOCAL_MODELS "$(get KANDOO_MODEL_ID)"
put RAKAZO_LOCAL_MODELS_URL http://model:8080/v1
put RAKAZO_LOCAL_MODELS_API_KEY kandoo-local-model
put RAKAZO_LOCAL_PROMPT_CACHE off
put RAKAZO_OPENAI_COMPAT_PRIVATE_HOSTS model
put MCP_ALLOW_PRIVATE_ENDPOINT true
put RAKAZO_OWNER_EMAIL owner@kandoo.local
put RAKAZO_OWNER_PASSWORD "$(hex 12)"
# Paperclip
put PAPERCLIP_AUTH_SECRET "$(hex 32)"
put PAPERCLIP_TOOL_ACTION_SIGNING_SECRET "$(hex 32)"
put PAPERCLIP_DB_PASSWORD "$(hex 16)"
put PAPERCLIP_PORT 3200
put PAPERCLIP_BIND "$bind"
put PAPERCLIP_PUBLIC_URL "http://$host:3200"
put PAPERCLIP_ADMIN_EMAIL "$(get RAKAZO_OWNER_EMAIL)"
put PAPERCLIP_ADMIN_PASSWORD "$(hex 12)"
put PAPERCLIP_DISABLE_SIGN_UP false

echo "== starting (first run pulls a few GB of images)"
dc up -d
dc up -d --force-recreate model >/dev/null 2>&1 || true

wait_for() { # wait_for name command...
  local name=$1; shift
  printf "waiting for %s" "$name"
  for _ in $(seq 1 200); do if "$@" >/dev/null 2>&1; then echo " ok"; return 0; fi; printf "."; sleep 3; done
  echo; echo "$name did not come up. Logs: docker compose logs $name"; exit 1
}
api_healthy() { [ "$(docker inspect -f '{{.State.Health.Status}}' "$(dc ps -q api)")" = healthy ]; }
wait_for api api_healthy

echo "== Rakazo owner"
dc exec -T -e OWNER_EMAIL="$(get RAKAZO_OWNER_EMAIL)" -e OWNER_PASSWORD="$(get RAKAZO_OWNER_PASSWORD)" api node dist/cli/bootstrap-owner.js

LOCAL="http://127.0.0.1:$(get PAPERCLIP_PORT)"
URL=$(get PAPERCLIP_PUBLIC_URL)
wait_for paperclip curl -fsS "$LOCAL/api/health"

if ! curl -fsS "$LOCAL/api/health" | grep -q '"bootstrapStatus":"ready"'; then
  echo "== Paperclip admin"
  EMAIL=$(get PAPERCLIP_ADMIN_EMAIL); PASSWORD=$(get PAPERCLIP_ADMIN_PASSWORD)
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
  [ -n "$invite" ] || { echo "Could not create the Paperclip bootstrap invite"; exit 1; }
  code=$(post "/api/invites/$invite/accept" '{"requestType":"human"}')
  case "$code" in 2*) ;; *) echo "Bootstrap invite was refused (HTTP $code)"; exit 1;; esac
  rm -f "$jar"
fi
if [ "$(get PAPERCLIP_DISABLE_SIGN_UP)" != "true" ]; then
  grep -v "^PAPERCLIP_DISABLE_SIGN_UP=" .env > .env.tmp; mv .env.tmp .env; echo "PAPERCLIP_DISABLE_SIGN_UP=true" >> .env
  dc up -d paperclip >/dev/null 2>&1
  sleep 5; wait_for paperclip curl -fsS "$LOCAL/api/health"
fi

echo "== brands and the GTM team"
dc exec -T paperclip node /opt/kandoo/init-rakazo.mjs
IFS=',' read -ra list <<< "$(get BRANDS)"
for b in "${list[@]}"; do
  b=$(echo "$b" | xargs); [ -n "$b" ] || continue
  dc exec -T paperclip node /opt/kandoo/teams.mjs gtm "$b"
done

mode="real model ($(get KANDOO_MODEL_ID))"; [ -z "$(get MODEL_API_KEY)" ] && mode="DEMO (no MODEL_API_KEY: bots do not think; rerun bash start.sh and enter the DeepSeek key)"
if [ -n "$(get MODEL_API_KEY)" ]; then
  printf "checking the model key... "
  dc exec -T model node -e "fetch('http://127.0.0.1:8080/v1/chat/completions',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({model:'x',messages:[{role:'user',content:'say ok'}],max_tokens:5})}).then(async r=>{const t=await r.text();console.log(r.ok?'ok':'FAILED '+r.status+': '+t.slice(0,200));process.exit(r.ok?0:1)}).catch(e=>{console.log('FAILED: '+e.message);process.exit(1)})" || mode="$mode -- KEY CHECK FAILED, see above"
fi
cat <<DONE

Kandoo GTM is running, always on. Model: $mode
  Panel (Paperclip): $URL
  sign in: $(get PAPERCLIP_ADMIN_EMAIL)   password: $(get PAPERCLIP_ADMIN_PASSWORD)
  Rakazo (the bots): http://$host:5173   same email, password: $(get RAKAZO_OWNER_PASSWORD)
Real model later: put MODEL_API_KEY=... in .env, then: docker compose up -d model
Stop: docker compose down     (data is kept; ./start.sh brings it back)
DONE
