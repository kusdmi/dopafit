#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
name=dopafit-mobile-finish
minio='ghcr.io/coollabsio/minio:RELEASE.2025-10-15T17-29-55Z@sha256:69b55a1c1c5dc285ce04db96689f5b2102317fc77a50680a1874ca6efd1c87f9'
mounts=(-v "$root:/app:ro" -v dopafit_node_modules:/app/node_modules:ro -v dopafit_backend_modules:/app/backend/node_modules:ro)

cleanup() {
  docker rm -f "$name-api" >/dev/null 2>&1 || true
  docker stop "$name-db" "$name-minio" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null 2>&1 || true
}

wait_api() {
  for _ in {1..30}; do
    if curl -fs http://127.0.0.1:8114/api/v1/health >/dev/null; then
      echo 'Isolated workout API: http://127.0.0.1:8114'
      return 0
    fi
    sleep 1
  done
  echo 'Workout test API did not become healthy' >&2
  return 1
}

case "${1:-}" in
  down) cleanup ;;
  api-off) docker stop "$name-api" >/dev/null ;;
  api-on) docker start "$name-api" >/dev/null && wait_api ;;
  up)
    # Reuse only the dependency install from `make deps`, never the existing dev/e2e data.
    docker image inspect dopafit-workspace >/dev/null
    docker volume inspect dopafit_node_modules dopafit_backend_modules >/dev/null
    # Only this disposable stack knows these values. Do not reuse dev credentials.
    db_password=$(openssl rand -hex 24)
    minio_password=$(openssl rand -hex 24)
    jwt_secret=$(openssl rand -hex 32)
    database="postgresql://dopafit:$db_password@postgres:5432/dopafit_mobile_e2e"
    docker network create "$name" >/dev/null
    trap cleanup ERR
    docker run --rm -d --name "$name-db" --network "$name" --network-alias postgres \
      -e POSTGRES_USER=dopafit -e "POSTGRES_PASSWORD=$db_password" -e POSTGRES_DB=dopafit postgres:18 >/dev/null
    docker run --rm -d --name "$name-minio" --network "$name" --network-alias minio \
      -e MINIO_ROOT_USER=dopafit -e "MINIO_ROOT_PASSWORD=$minio_password" "$minio" server /data >/dev/null
    for _ in {1..30}; do
      docker exec "$name-db" pg_isready -q -h 127.0.0.1 -U dopafit && break
      sleep 1
    done
    docker exec "$name-db" pg_isready -q -h 127.0.0.1 -U dopafit
    docker run --rm --network "$name" "${mounts[@]}" \
      -e DOPAFIT_ENVIRONMENT=test -e "DOPAFIT_DATABASE_URL=$database" -e "DOPAFIT_JWT_SECRET=$jwt_secret" \
      dopafit-workspace pnpm --filter dopafit-backend e2e:reset
    # Keep this container across api-off/api-on so we can simulate a hard
    # outage before any refresh request can reach the server (unlike pause).
    captcha=()
    if [[ ${WORKOUT_TEST_REQUIRE_CAPTCHA:-0} == 1 ]]; then
      # Exercise fail-closed behavior, not provider acceptance. These are not usable keys.
      captcha=(-e DOPAFIT_SMARTCAPTCHA_SECRET_KEY=disposable-test-only -e DOPAFIT_SMARTCAPTCHA_SITE_KEY=disposable-test-only)
    fi
    # Like the browser E2E stack: many independent test users share a single IP.
    # Keep the real per-contact cooldown and limits; only raise the disposable suite's IP budget.
    docker run -d --name "$name-api" --network "$name" -p 127.0.0.1:8114:8000 "${mounts[@]}" ${captcha[@]+"${captcha[@]}"} \
      -e DOPAFIT_ENVIRONMENT=dev -e "DOPAFIT_DATABASE_URL=$database" -e "DOPAFIT_JWT_SECRET=$jwt_secret" \
      -e "DOPAFIT_CODE_SEND_MAX_PER_IP_HOUR=${WORKOUT_TEST_CODE_SEND_MAX_PER_IP_HOUR:-1000}" \
      -e DOPAFIT_S3_ACCESS_KEY=dopafit -e "DOPAFIT_S3_SECRET_KEY=$minio_password" \
      -e 'DOPAFIT_CORS_ORIGINS=["http://localhost:4191","http://localhost:4193"]' dopafit-workspace >/dev/null
    wait_api
    ;;
  *) echo 'Usage: bash mobile/scripts/workout-test-stack.sh up|down|api-off|api-on' >&2; exit 2 ;;
esac
