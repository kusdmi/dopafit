#!/usr/bin/env bash
set -euo pipefail

# Only use the disposable mobile stack, never dev/production accounts.
tag=${1:-}
[[ $tag =~ ^[a-z0-9-]{1,24}$ ]]
[[ $(docker port dopafit-mobile-finish-api 8000/tcp) == 127.0.0.1:8114 ]]
docker exec -i dopafit-mobile-finish-db psql -qX -v ON_ERROR_STOP=1 -U dopafit -d dopafit_mobile_e2e <<SQL
INSERT INTO users (email, password_hash, role, referral_code, login_method, email_verified, onboarding_completed)
SELECT v.email, CASE WHEN v.method = 'code' THEN NULL ELSE demo.password_hash END,
       'client', substring(md5(v.email), 1, 16), v.method, true, true
FROM users AS demo CROSS JOIN (VALUES
  ('otp-$tag@dopafit.dev', 'code'), ('resend-$tag@dopafit.dev', 'code'), ('password-$tag@dopafit.dev', 'password'),
  ('password2fa-$tag@dopafit.dev', 'two_factor'), ('otp2fa-$tag@dopafit.dev', 'two_factor')
) AS v(email, method)
WHERE demo.email = 'client@dopafit.dev'
ON CONFLICT DO NOTHING;
SQL
