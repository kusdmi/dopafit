#!/usr/bin/env bash
set -euo pipefail

# Only the disposable mobile stack; copy its demo password hash, never real accounts.
tag=${1:-}
[[ $tag =~ ^[a-z0-9-]{1,24}$ ]]
[[ $(docker port dopafit-mobile-finish-api 8000/tcp) == 127.0.0.1:8114 ]]
docker exec -i dopafit-mobile-finish-db psql -qX -v ON_ERROR_STOP=1 -U dopafit -d dopafit_mobile_e2e <<SQL
INSERT INTO users (email, password_hash, role, referral_code, login_method, email_verified, onboarding_completed)
SELECT v.email, demo.password_hash, v.role, substring(md5(v.email), 1, 16), 'password', true, true
FROM users AS demo CROSS JOIN (VALUES
  ('coach-$tag@dopafit.dev', 'trainer'), ('athlete-$tag@dopafit.dev', 'client'), ('other-$tag@dopafit.dev', 'client')
) AS v(email, role)
WHERE demo.email = 'client@dopafit.dev' ON CONFLICT DO NOTHING;
INSERT INTO user_profiles (user_id, full_name)
SELECT id, CASE WHEN email = 'coach-$tag@dopafit.dev' THEN 'Expo Coach $tag' ELSE 'Expo Athlete $tag' END
FROM users WHERE email IN ('coach-$tag@dopafit.dev', 'athlete-$tag@dopafit.dev')
ON CONFLICT (user_id) DO UPDATE SET full_name = EXCLUDED.full_name;
SQL
