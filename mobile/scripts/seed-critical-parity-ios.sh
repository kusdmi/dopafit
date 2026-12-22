#!/usr/bin/env bash
set -euo pipefail

: "${WORKOUT_TEST_PASSWORD:?Set the disposable demo password}"
here=$(cd "$(dirname "$0")" && pwd)
tag=${1:?Pass a fresh fixture tag}
bash "$here/seed-trainer-client-test.sh" "$tag"
api=http://127.0.0.1:8114/api/v1
login() {
  jq -nc --arg email "$1-$tag@dopafit.dev" '{contact:$email,password:env.WORKOUT_TEST_PASSWORD}' |
    curl -fsS "$api/auth/login" -H 'Content-Type: application/json' -d @- | jq -er .tokens.access_token
}
coach=$(login coach)
athlete=$(login athlete)
post() { curl -fsS -X POST "$api/$2" -H "Authorization: Bearer $1" -H 'Content-Type: application/json' --data "$3"; }
invite=$(post "$coach" link-requests "$(jq -nc --arg email "athlete-$tag@dopafit.dev" '{query:$email}')" | jq -er .id)
post "$athlete" "link-requests/$invite/accept" '{}' >/dev/null
card=$(curl -fsS "$api/clients/my-trainer" -H "Authorization: Bearer $athlete" | jq -er .trainer.card_id)
day=$(date -u +%F)
booking=$(post "$coach" calendar/events "$(jq -nc --arg day "$day" --arg id "$card" '{date:$day,time:"19:25",client_ids:[$id]}')" | jq -er .id)
plan=$(post "$athlete" programs '{"name":"Parity plan","days":[{"name":"Parity day","position":0,"slots":[{"position":0,"exercises":[{"custom_name":"Parity press","variant_order":0,"sets":1,"reps":8}]}]}]}')
program=$(jq -er .id <<<"$plan")
slot=$(jq -er .days[0].slots[0].id <<<"$plan")
session=$(uuidgen | tr '[:upper:]' '[:lower:]')
set_id=$(uuidgen | tr '[:upper:]' '[:lower:]')
post "$athlete" workouts/sessions/sync "$(jq -c --arg id "$session" --arg set "$set_id" --arg now "$(date -u +%FT%TZ)" --arg date "$day" '
  .days[0] as $d | $d.slots[0] as $s | $s.exercises[0] as $v |
  {id:$id,program_id:.id,day_id:$d.id,started_at:$now,finished_at:$now,local_date:$date,
    exercises:[{slot_id:$s.id,chosen_variant_id:$v.id,is_completed:true}],
    sets:[{id:$set,slot_id:$s.id,variant_id:$v.id,performed_at:$now,weight:54,reps:8}]}' <<<"$plan")" >/dev/null
printf 'PARITY_TAG=%s
PARITY_PROGRAM=%s
PARITY_SLOT=%s
PARITY_SESSION=%s
PARITY_EVENT=%s
PARITY_DATE=%s
' "$tag" "$program" "$slot" "$session" "$booking" "$day"
