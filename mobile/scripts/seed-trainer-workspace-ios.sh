#!/usr/bin/env bash
set -euo pipefail

# Fresh tags only, scoped to the disposable API on loopback.
: "${WORKOUT_TEST_PASSWORD:?Set the disposable demo password}"
here=$(cd "$(dirname "$0")" && pwd)
pair=${1:?Pass a fresh paired tag}
other=${2:?Pass a fresh control tag}
[[ $pair != "$other" ]]
bash "$here/seed-trainer-client-test.sh" "$pair"
bash "$here/seed-trainer-client-test.sh" "$other"
api=http://127.0.0.1:8114/api/v1
login() {
  jq -nc --arg email "$1-$pair@dopafit.dev" '{contact:$email,password:env.WORKOUT_TEST_PASSWORD}' |
    curl -fsS "$api/auth/login" -H 'Content-Type: application/json' -d @- | jq -er .tokens.access_token
}
coach=$(login coach)
athlete=$(login athlete)
invite=$(jq -nc --arg email "athlete-$pair@dopafit.dev" '{query:$email}' | curl -fsS "$api/link-requests" \
  -H "Authorization: Bearer $coach" -H 'Content-Type: application/json' -d @- | jq -er .id)
curl -fsS -X POST "$api/link-requests/$invite/accept" -H "Authorization: Bearer $athlete" >/dev/null
card=$(curl -fsS "$api/clients/my-trainer" -H "Authorization: Bearer $athlete" | jq -er .trainer.card_id)
day=$(date -u +%F)
jq -nc --arg day "$day" --arg id "$card" '{date:$day,time:"19:25",client_ids:[$id]}' |
  curl -fsS "$api/calendar/events" -H "Authorization: Bearer $coach" -H 'Content-Type: application/json' -d @- >/dev/null
printf 'PAIR_TAG=%s\nOTHER_TAG=%s\nTRAINER_EVENT_DATE=%s\n' "$pair" "$other" "$day"
