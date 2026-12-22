#!/usr/bin/env bash
# Local only: the Expo image behind Caddy/Hono on one HTTPS origin, plus the
# legacy -> Expo -> legacy worker handoff when CUTOVER_LEGACY_IMAGE names a previously
# deployed image. Nothing is published.
set -euo pipefail
cd "$(dirname "$0")/.."
root=$PWD
context=$(docker context show)
case $(docker context inspect "$context" --format '{{.Endpoints.docker.Host}}') in
  unix://*|npipe://*) ;;
  *) echo 'The Expo cutover smoke requires a local Docker context.' >&2; exit 2 ;;
esac

docker_local=(docker --context "$context")
expo=dopafit-expo-cutover:local
legacy=${CUTOVER_LEGACY_IMAGE:-}
port=${CUTOVER_PORT:-4196}
[[ $port =~ ^[1-9][0-9]{3,4}$ && $port -le 65535 ]] || { echo 'Invalid loopback smoke port' >&2; exit 2; }
"${docker_local[@]}" image inspect "$expo" ${legacy:+"$legacy"} >/dev/null

umask 077
scratch=$(mktemp -d)
project="dopafit-cutover-$(openssl rand -hex 5)"
env_file="$scratch/compose.env"
compose=("${docker_local[@]}" compose --project-name "$project" --env-file "$env_file" -f "$root/deploy/docker-compose.expo-smoke.yml")
keys=$("${docker_local[@]}" run --rm --network none --entrypoint node -w /app/backend "$expo" \
  -e 'const k=require("web-push").generateVAPIDKeys(); console.log(k.publicKey+"\n"+k.privateKey)')
printf 'CUTOVER_IMAGE=%s\nCUTOVER_PORT=%s\nCUTOVER_DB_PASSWORD=%s\nCUTOVER_S3_PASSWORD=%s\nCUTOVER_JWT_SECRET=%s\nCUTOVER_VAPID_PUBLIC=%s\nCUTOVER_VAPID_PRIVATE=%s\n' \
  "${legacy:-$expo}" "$port" "$(openssl rand -hex 24)" "$(openssl rand -hex 24)" "$(openssl rand -hex 32)" \
  "${keys%%$'\n'*}" "${keys#*$'\n'}" > "$env_file"
unset keys CUTOVER_IMAGE CUTOVER_DB_PASSWORD CUTOVER_S3_PASSWORD CUTOVER_JWT_SECRET CUTOVER_VAPID_PUBLIC CUTOVER_VAPID_PRIVATE

cleanup() {
  "${compose[@]}" down --volumes --remove-orphans >/dev/null
  rm -rf "$scratch"
}
trap cleanup EXIT

"${compose[@]}" up -d --wait postgres minio
"${compose[@]}" run --rm --no-deps app node backend/dist/platform/db/migrate.js
# Only the disposable cutover_e2e database is seeded; both actual server starts are production mode.
"${compose[@]}" run --rm --no-deps -e DOPAFIT_ENVIRONMENT=dev app node backend/dist/platform/db/seed.js >/dev/null
"${compose[@]}" up -d --no-deps app caddy

origin="https://localhost:$port"
ca="$scratch/caddy-root.crt"
for _ in {1..45}; do
  if "${compose[@]}" exec -T caddy dd if=/data/caddy/pki/authorities/local/root.crt >"$ca" 2>/dev/null && \
     curl --noproxy '*' --cacert "$ca" -fsS "$origin/health/ready" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done
curl --noproxy '*' --cacert "$ca" -fsS "$origin/health/ready" >/dev/null
NODE_EXTRA_CA_CERTS="$ca" CUTOVER_ORIGIN="$origin" \
  CUTOVER_PROJECT="$project" CUTOVER_ENV_FILE="$env_file" CUTOVER_CONTEXT="$context" \
  CUTOVER_EXPO_IMAGE="$expo" CUTOVER_LEGACY_IMAGE="$legacy" \
  CUTOVER_TEST_PASSWORD="$(awk -F'"' '/export const demoPassword/ {print $2}' backend/src/platform/db/seed.ts)" \
  pnpm --filter dopafit-mobile exec playwright test --config playwright.cutover.config.ts
