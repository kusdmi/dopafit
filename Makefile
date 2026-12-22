COMPOSE = docker compose

.PHONY: up down logs ps deps be-deps be-command \
	be-check be-lint be-format be-test be-build be-migrate be-makemigration be-seed \
	push-keys push-test contracts \
	mobile-check mobile-stack-up mobile-stack-down mobile-test-web deploy \
	expo-cutover-build expo-cutover-smoke

up:
	$(COMPOSE) up -d postgres minio backend

down:
	$(COMPOSE) down

logs:
	$(COMPOSE) logs -f --tail=100

ps:
	$(COMPOSE) ps

# One install for the whole pnpm workspace. Run after changing dependencies on
# the backend; the Expo client installs its own dependencies on the host.
deps:
	$(COMPOSE) build workspace
	$(COMPOSE) run --rm --no-deps workspace pnpm install --no-frozen-lockfile

be-deps: deps

# Escape hatch for one-off commands inside the container:
# `make be-command ARGS='pnpm why zod'`
be-command:
	$(COMPOSE) run --rm --no-deps -w /app/backend workspace $(ARGS)

# ---- Backend ----

# The full backend Definition of Done in one command (docs/DEVELOPMENT.md §5), including
# the contract drift check that CI runs. Use it before calling a change finished.
be-check: be-lint be-test be-build contracts
	git diff --exit-code contracts/ mobile/src/data/api/schema.d.ts

be-lint:
	$(COMPOSE) run --rm --no-deps workspace pnpm --filter dopafit-backend lint

be-format:
	$(COMPOSE) run --rm --no-deps workspace pnpm --filter dopafit-backend format

be-test:
	$(COMPOSE) up -d postgres
	$(COMPOSE) run --rm --no-deps workspace pnpm --filter dopafit-backend test $(args)

be-build:
	$(COMPOSE) run --rm --no-deps workspace pnpm --filter dopafit-backend build

be-migrate:
	$(COMPOSE) up -d postgres
	$(COMPOSE) run --rm --no-deps workspace pnpm --filter dopafit-backend db:migrate

# Drizzle derives the migration from the schema; `m` is unused but accepted so the
# old `make be-makemigration m="..."` habit keeps working.
be-makemigration:
	$(COMPOSE) run --rm --no-deps workspace pnpm --filter dopafit-backend db:generate

be-seed:
	$(COMPOSE) up -d postgres
	$(COMPOSE) run --rm --no-deps workspace pnpm --filter dopafit-backend db:seed

# Prints a fresh VAPID key pair for Web Push and writes nothing — copy the public
# key into the image build (EXPO_PUBLIC_VAPID_PUBLIC_KEY) and both keys into the
# backend environment. See deploy/.env.prod.example for where each one goes.
push-keys:
	$(COMPOSE) run --rm --no-deps workspace pnpm --filter dopafit-backend push:keys

# Sends one real push to a user's registered devices, through the same delivery
# path the app uses. Needs VAPID keys in the backend environment.
# Usage: make push-test EMAIL=user@example.com
push-test:
	$(COMPOSE) up -d postgres
	$(COMPOSE) run --rm --no-deps workspace pnpm --filter dopafit-backend push:test $(EMAIL)

# ---- Contract ----
# Zod route schemas -> contracts/openapi.json (in Docker) -> Expo types (host
# toolchain, like every other Expo command), in one step. Never edit the contract
# or the generated types by hand.
contracts:
	$(COMPOSE) run --rm --no-deps workspace pnpm --filter dopafit-backend export-openapi
	pnpm --filter dopafit-mobile codegen

# ---- Expo client (host toolchain; see mobile/README.md) ----
mobile-check:
	pnpm --filter dopafit-mobile typecheck
	pnpm --filter dopafit-mobile check:architecture
	pnpm --filter dopafit-mobile codegen --check
	pnpm --filter dopafit-mobile test:unit

# Disposable API, database and S3 for the browser suite. Never points at a
# deployed environment (mobile/scripts/workout-test-stack.sh).
mobile-stack-up:
	bash mobile/scripts/workout-test-stack.sh up

mobile-stack-down:
	bash mobile/scripts/workout-test-stack.sh down

# The whole Chromium suite against the disposable API and the release export.
# Usage: make mobile-test-web args='--grep workout-mvp'
mobile-test-web:
	WORKOUT_TEST_PASSWORD="$${WORKOUT_TEST_PASSWORD:-$$(awk -F'"' '/export const demoPassword/ {print $$2}' backend/src/platform/db/seed.ts)}" \
		WORKOUT_API_INTEGRATION=1 WORKOUT_VERIFY_PRODUCTION=1 pnpm --filter dopafit-mobile test:storage:web $(args)

# ---- Release (host-side, see docs/deploy.md) ----
# Thin wrapper over deploy.sh, which validates DOPAFIT_VPS itself.
# Usage: DOPAFIT_VPS=user@host make deploy
deploy:
	./deploy/deploy.sh

# ---- Cutover rehearsal (local only; never publishes) ----
# `prod` is the Expo image. `expo-cutover-smoke` serves it behind a temporary
# Caddy/Hono stack; set CUTOVER_LEGACY_IMAGE to a previously deployed image tag to also
# exercise the installed-PWA worker handoff and rollback.
expo-cutover-build:
	docker build --target prod --build-arg EXPO_PUBLIC_VAPID_PUBLIC_KEY -t dopafit-expo-cutover:local .

expo-cutover-smoke:
	bash deploy/expo-cutover-smoke.sh
