# DopaFit — правила разработки

Главный документ для всех участников. Изменения проходят через PR в `main`.
Клиент — [Expo в mobile/](../mobile/README.md) (iOS, Android, Web/PWA); его UI следует
[дизайн-системе OpenPencil](../mobile/DESIGN.md), команды инструментария — `mobile/README.md`.
Исторический каталог удалённого легаси-клиента Vite/Capacitor (`docs/product-ui/`,
`docs/e2e-spec.md`) не является действующими требованиями.

Стек: backend — Node.js + Hono + TypeScript + Drizzle; клиент — React Native + Expo + Expo Router.
Репозиторий — один pnpm workspace с единым lock-файлом в корне.

## 1. Принципы

- **Контракт — источник правды.** API описан в `contracts/openapi.json`. Клиент и backend разрабатываются параллельно против контракта, а не друг против друга.
- **Связанные изменения идут вместе.** Backend, клиент, контракт, документация и конфиги
  одной задачи могут изменяться в одном PR. При параллельной работе явно назначаем владельцев файлов.
- **Backend — через Docker.** Для backend на хосте нужны лишь Docker и `make`, без `node`/`pnpm`.
  Инструментарий Expo (Metro, Playwright, экспорт) работает на хосте по `mobile/README.md`.
- **Этапность.** Работаем итерациями: сначала база, затем надстройки. Итерация закрыта, когда клиент работает против реального API.
- **Offline-first.** Максимум функций работает без сети с синхронизацией при подключении; пользователь всегда видит офлайн-статус и какие действия недоступны (механика — в `docs/architecture.md`, раздел «Офлайн-режим»).

## 2. Структура репозитория и зоны ответственности

| Папка | Кто меняет | Как |
|---|---|---|
| `mobile/` | клиентский разработчик | короткая ветка от `main` |
| `backend/` | BE-разработчик | та же ветка, если изменение связано с клиентом |
| `contracts/` | оба | генерация в том же PR; проверка обеих сторон контракта |
| `mobile/tests/` | оба | браузерные и контрактные тесты в том же PR, что изменение пользовательского поведения |
| `docs/`, корневые конфиги (`docker-compose*`, `Makefile`, CI) | оба | вместе с относящимися к ним изменениями |

## 3. Git-процесс

- `main` — интеграционная ветка, всегда зелёная (CI обязателен).
- Короткие feature/refactor-ветки создаются от `main` и вливаются обратно через PR.
  Долгоживущие ветки для новых задач не используются.
- Коммиты делим на проверяемые логические части. Общий PR должен проходить интеграционные проверки.
- **Точка синка этапа:** совместная интеграционная проверка — клиент прогоняется против реального одноразового API (`make mobile-stack-up && make mobile-test-web`).
- Коммиты — [Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`, `refactor:`, `test:`, `docs:`, `chore:`. Область — `feat(measurements): ...`.
- **Разовая настройка после клона:** `git config blame.ignoreRevsFile .git-blame-ignore-revs` —
  чтобы `git blame` не упирался в коммиты сплошного переформатирования. GitHub учитывает этот
  файл сам; локальному git его нужно указать явно.

## 4. Процесс изменения контракта

1. Инициатор меняет Zod-схемы и объявления эндпоинтов в `backend/src/modules/<модуль>/http/`
   (общий словарь объявления — `backend/src/endpoint.ts`). Пересборка контракта и типов —
   одной командой `make contracts` (Zod → `contracts/openapi.json` → типы клиента в `mobile/src/data/api/schema.d.ts`).
2. Контракт и сгенерированные типы включаются в тот же PR, что backend/клиент изменения.
   Контракт и типы вручную не редактируются.
3. Проверяем реализацию обеих сторон, обновляем моки и запускаем проверку отсутствия дрейфа.
4. Изменения пользовательского поведения предварительно описываем как «было → станет».

CI автоматически запускает lint, типы, backend-тесты, audit зависимостей, проверку контракта
и deploy-конфигурации для затронутых частей проекта. На push в `main` сборка, публикация
и выкат release-образа разрешены только при `DOPAFIT_ENABLE_PRODUCTION_RELEASE=true`
(см. [CI/CD](deploy.md#cicd-основной-путь)). Браузерный набор на одноразовом API, проверка
CAPTCHA и HTTPS-smoke не являются автоматическими джобами или условиями деплоя. Их можно
запустить через **Actions → Tests and builds (manual) → Run workflow** с параметрами
`mobile` и/или `smoke`. Локальный Definition of Done ниже остаётся обязательным.

CI проверяет, что `contracts/openapi.json` соответствует коду бэкенда (повторный экспорт не даёт diff).

## 5. Definition of Done (для любой задачи)

- [ ] Код соответствует архитектуре (`docs/architecture.md`) и code style.
- [ ] Тесты написаны и проходят (`make be-test` / `make mobile-check` и затронутые спецификации `mobile/tests`).
- [ ] Линтеры и типы зелёные (`make be-lint` / `make mobile-check`).
- [ ] Контракт актуален (если менялся — через процесс из п. 4).
- [ ] Для клиента: экран проверен против реального одноразового API, а не только моков (`make mobile-test-web args='<спецификация>'`).
- [ ] Для клиента: определено офлайн-поведение экрана — чтение доступных данных; запись через outbox (для офлайн-способных модулей по `docs/architecture.md`, раздел «Офлайн-режим»); online-only действия задизейблены с пояснением; смена владельца и потеря сессии не раскрывают чужие данные.
- [ ] Для клиента: экран корректен в светлой и тёмной теме и при системном переключении (только токены `theme.ts`, без хардкод-цветов).
- [ ] Для BE: эндпоинт покрыт интеграционным тестом через `app.request()` (Hono); права доступа (клиент/тренер) проверены тестом.
- [ ] Для BE (офлайн-способные модули): create идемпотентен по клиентскому UUID, в ответах есть `updated_at`.
- [ ] Если менялось пользовательское поведение: сквозной путь покрыт спецификацией `mobile/tests/web` и зелёный на одноразовом API (правила — `docs/TESTING.md`). Пропущенный интеграционный тест не считается пройденным.
- [ ] CI на PR зелёный.

## 6. Code style

### Общее
- Язык кода, комментариев, коммитов — **английский**. Язык UI-текстов — **русский**.
- Комментарии — только там, где код не может выразить ограничение сам.

### Backend
- Слои: `http → modules/<домен>/application → infrastructure (repository) → domain`. Роутер не содержит бизнес-логики; сервис не знает про HTTP; репозиторий — единственное место с запросами к БД.
- Zod-схемы (DTO) отделены от Drizzle-таблиц; наружу никогда не отдаются строки ORM как есть.
- Типизация обязательна (`tsc --noEmit`, strict). Линт — eslint (`make be-lint` = eslint + tsc, `make be-format` = eslint --fix).
- Ошибки — доменные исключения сервисного слоя, маппятся в единый формат `{code, message, details}` middleware'ом.
- Миграции: одна логическая миграция на изменение схемы; drizzle-kit выводит её из схемы (`make be-makemigration`) + ручная проверка сгенерированного SQL перед коммитом.

### Клиент Expo
- Слои `app → features → data/sync → domain`, платформенные адаптеры в `platform/`; направление импортов проверяет `pnpm --filter dopafit-mobile check:architecture`. Тестовый harness (`mobile/tests/harness/`) не входит в продуктовый граф маршрутов.
- Маршруты — Expo Router; типы API — только сгенерированные (`make contracts`), руками типы ответов не пишем.
- Бизнес-логика, хранилище и транспорт платформонезависимы; обращения к `window`, `Platform` и нативным модулям — только в `platform/` и на стороне представления.
- **Темы (светлая/тёмная/системная).** Каждый компонент обязан корректно выглядеть во всех трёх режимах. Цвета — только через токены `theme.ts` (`usePalette()`); хардкод-литералы в компонентах запрещены. Тема аккаунта применяется через `AccountThemeContext`, системная — через `useThemeMode()`; не обращаться к `Appearance`/`matchMedia` напрямую из компонентов. DoD экрана включает проверку в светлой и тёмной теме.
- Продуктовые тексты — русские, технические подписи («подключено к API», диагностика) в продукте недопустимы.

## 7. Команды

Backend — через Docker; клиент Expo — host-инструментарий (`mobile/README.md`).

```
make up            # поднять окружение (postgres, minio, backend :8000)
make down          # остановить
make logs          # логи всех сервисов
make ps            # статус контейнеров

make be-check      # весь DoD бэкенда: lint + test + build + контракт без дрейфа
make be-lint       # prettier --check + eslint + tsc --noEmit
make be-format     # prettier --write + eslint --fix
make be-test       # vitest (поднимает postgres)
make be-build      # tsc -p tsconfig.build.json
make be-migrate    # drizzle: применить миграции
make be-makemigration          # drizzle-kit generate (миграция выводится из схемы)
make be-seed       # каталог упражнений + демо-аккаунты (вне production)

make contracts     # Zod → contracts/openapi.json → типы клиента (одна команда)
make deps          # переустановить зависимости workspace (алиас: be-deps)

make mobile-check          # типы, архитектура, API-типы и контрактные тесты Expo
make mobile-stack-up       # одноразовый API, база и S3 для браузерных проверок
make mobile-stack-down
make mobile-test-web       # весь Chromium-набор на одноразовом API и release-экспорте (args='--grep …')

make expo-cutover-build    # release-образ (backend + Expo Web/PWA) без публикации
make expo-cutover-smoke    # образ за временным Caddy/Hono на https://localhost (ничего не публикует)
make deploy        # обёртка над deploy/deploy.sh (см. §12)
```

Backend build очищает `dist`, удаляет комментарии из JS и не выпускает sourcemap-файлы.
Release-образ собирает Expo Web `single`-документ и offline shell (`mobile/scripts/prepare-pwa.mjs`)
и проверяет отсутствие диагностик (`check-release-artifacts.mjs`).

Разовые команды внутри контейнера — через escape hatch:
`make be-command ARGS='pnpm why zod'`. Отдельные тесты — `make be-test args='auth-http'`,
`make mobile-test-web args='--grep "download, cold offline"'`.

URL'ы в dev: клиент `http://localhost:8081` (`pnpm --filter dopafit-mobile web`), API `http://localhost:8000`, MinIO console `http://localhost:9001`.
MinIO для dev использует готовую [сборку Coolify](https://github.com/coollabsio/minio)
с закреплёнными релизом и digest: официальный готовый образ больше недоступен.
Отдельного Swagger-UI нет: контракт — это `contracts/openapi.json`, который генерирует `make contracts`.

**Демо-аккаунты после `make be-seed`** (создаются только вне production):
`client@dopafit.dev` и `trainer@dopafit.dev`, пароль `Dopafit1Demo`.

> После изменения `package.json` обнови lock и запусти `make deps`: workspace один,
> lock-файл один (корневой `pnpm-lock.yaml`). Контейнеры держат `node_modules` в
> именованных volume'ах, поэтому обычного `make up` после новой зависимости недостаточно.
> Зависимости Expo переустанавливаются на хосте: `pnpm install --frozen-lockfile`.

## 8. Тестирование

Правила, фикстуры, изолированные контуры — **[docs/TESTING.md](TESTING.md)**. Ниже — только устройство уровней.

- **Backend:** vitest; HTTP-слой проверяется через `app.request()` (Hono, без сети). Тесты идут против
  **реального PostgreSQL**, а не моков: `createTestDatabase()` (`backend/tests-ts/database.ts`) на каждый
  тест-файл создаёт отдельную базу со случайным именем, прогоняет в ней drizzle-миграции и дропает её
  в конце. Поэтому `make be-test` сначала поднимает сервис `postgres`, а файлы гоняются последовательно
  (`fileParallelism: false`). Внешние сервисы (почта, платежи, S3) — за интерфейсами (`ports.ts`), в тестах фейки.
- **Клиент, контрактные тесты** (`make mobile-check` → `mobile/tests/web/*.spec.ts` без сервера): доменные правила,
  сессия и ротация, классификация ответов транспорта, очереди уведомлений — на фиктивных портах, без IndexedDB.
- **Клиент, браузерный набор** (`make mobile-test-web`): Playwright/Chromium на хосте против **одноразового API**
  (`mobile/scripts/workout-test-stack.sh`: свои база, S3 и backend с одноразовыми секретами, `127.0.0.1:8114`),
  dev-preview тестового harness и release-экспорт. Service worker и offline cold start — только против
  release-экспорта (`WORKOUT_VERIFY_PRODUCTION=1`). Раздача через Caddy/Hono проверяется отдельно:
  `make expo-cutover-smoke` против локально собранного образа. Ручных прогонов нет.
- Минимум на этап: happy-path + ключевые ошибки валидации/доступа.
- Текущий объём: backend — 420 тестов, клиент — 40 контрактных и ~160 браузерных.

## 9. Безопасность и доступы

- JWT: access 15 мин, refresh 30 дней с ротацией. httpOnly-cookie не используются. На iOS/Android
  refresh лежит в SecureStore (Keychain/Keystore) с привязкой к владельцу, на Web токены — только в памяти
  вкладки (`mobile/README.md`, «Сессия и offline cold start»). Ротация и отзыв при logout/смене пароля
  ограничивают цену компрометации.
- Любой эндпоинт, читающий чужие данные (тренер → клиент), проверяет связь `trainer_clients` со статусом `active` на сервисном слое + тест на запрет доступа.
- Секреты — только через env (`.env` не коммитится, есть `.env.example`).
- **Как переменные попадают в бэкенд.** Приложение само `.env`-файлы **не читает**:
  ни `dotenv`, ни `--env-file` — `backend/src/config.ts` берёт только `process.env`.
  Положить `backend/.env` недостаточно, его никто не прочитает. Источники:
  - **dev** — `docker-compose.yml`, якорь `&env` на сервисах `workspace`/`backend`;
  - **prod** — `~/dopafit/.env.prod` на VPS (`env_file` в `deploy/docker-compose.prod.yml`),
    шаблон `deploy/.env.prod.example`;
  - `~/dopafit/.env` (шаблон `deploy/.env.example`) читает **сам compose** для
    интерполяции (домен, теги образа) — в контейнер приложения он не передаётся.

  Полный список переменных с дефолтами — `backend/.env.example` (справочник, все
  строки закомментированы). Клиент устроен иначе: `EXPO_PUBLIC_*` инлайнятся в бандл при
  экспорте (`EXPO_PUBLIC_API_ORIGIN` для native, `EXPO_PUBLIC_VAPID_PUBLIC_KEY` build-arg образа),
  поэтому секреты в них помещать нельзя.
- **Сертификат БД.** TLS к Postgres включается непустым `DOPAFIT_DATABASE_SSL_ROOT_CERT`
  с путём **внутри контейнера** (`/certs/pg-root.crt`; том `./certs:/certs:ro` в
  prod-compose). Проверка строгая. Переменная libpq `PGSSLROOTCERT` драйвером `pg`
  не читается — значение берётся только из `DOPAFIT_*`.
- Auth-эндпоинты не раскрывают существование аккаунта (одинаковый ответ для известного/неизвестного контакта).
- Security-заголовки — `secureHeaders()` из Hono в `backend/src/http/app.ts`; HSTS включается только при `DOPAFIT_ENVIRONMENT=prod`.
- Лимит размера тела запроса (`DOPAFIT_MAX_REQUEST_BODY_BYTES`, по умолч. 2 МБ; медиа — `DOPAFIT_MAX_MEDIA_UPLOAD_BYTES`, 50 МБ) — middleware бэкенда; на проде дублируется в Caddy (`request_body max_size`).
- CI прогоняет `pnpm audit --prod --audit-level high` на каждом PR (backend).

### Чек-лист перед production-деплоем

Валидатор в `backend/src/config.ts` при `DOPAFIT_ENVIRONMENT=prod` **не даёт приложению
стартовать** с dev-дефолтами. Основные проверки:

- [ ] `DOPAFIT_JWT_SECRET` задан, не равен dev-дефолту и ≥32 символов (`openssl rand -hex 32`).
- [ ] `DOPAFIT_DATABASE_URL` задан явно (дефолт на dev-postgres в проде запрещён).
- [ ] `DOPAFIT_S3_SECRET_KEY` задан и не равен dev-значению `dopafit-minio`.
- [ ] `DOPAFIT_DEV_VERIFICATION_CODE` пуст, либо фиксированный код **осознанно** разрешён
  через `DOPAFIT_ALLOW_FIXED_VERIFICATION_CODE=true`. Тестовый стенд включает код `000000`
  этой парой переменных; при SMTP код должен быть пустым независимо от флага разрешения,
  и коды генерируются случайно, отправляются письмом и не логируются.
- [ ] `DOPAFIT_NOTIFICATION_PROVIDER=smtp`, host, порт 587/465, логин и пароль ящика заданы.
  `DOPAFIT_ALLOW_UNDELIVERED_NOTIFICATIONS=false`; true оставлен только для старого закрытого стенда.
- [ ] SmartCaptcha: серверный ключ, публичный ключ той же капчи и разрешённый домен заданы.
  Домен разрешён и в Яндексе; сервер проверяет `host` ответа. Подробнее — `docs/deploy.md`.

Остальное валидатор не проверяет — следим руками:

- [ ] `DOPAFIT_S3_ENDPOINT` / `DOPAFIT_S3_PUBLIC_ENDPOINT` / `DOPAFIT_S3_ACCESS_KEY` / `DOPAFIT_S3_BUCKET` — внешнее хранилище.
- [ ] `DOPAFIT_CORS_ORIGINS` — Web/PWA живёт на том же origin, что и API, кросс-доменных запросов нет;
  записи нужны только локальным контурам разработки (одноразовый стенд задаёт их сам).
- [ ] `DOPAFIT_TRUST_PROXY=true` — иначе per-IP лимиты видят IP Caddy, а не клиента.
- [ ] HTTPS терминируется Caddy; лимит тела запроса (`request_body max_size`) выставлен.
- [ ] Шаблон полного набора переменных — `deploy/.env.prod.example`.

## 10. Нативные сборки Expo

Продукт поставляется как Web/PWA из release-образа; публикации в App Store и Google Play — отдельная задача.
Нативные проекты генерируются Expo и не хранятся в репозитории. Идентификаторы `com.dopafit.shell` и схема
`dopafit-shell` в `mobile/app.json` — bootstrap-значения; перед публикацией нужны окончательные идентификаторы,
подпись и подтверждённый домен app links. Для внутренней раздачи без магазинов используйте
[профиль EAS `preview`](../mobile/README.md#внутренняя-раздача-без-магазинов): Android APK и iOS Ad Hoc.

- Отладочная нативная сборка на хосте с полным toolchain: `pnpm --filter dopafit-mobile exec expo run:ios`
  или `expo run:android` (см. `mobile/README.md`); для iOS нужен Xcode и Simulator, для Android — SDK и AVD.
- Адрес API: на Web клиент использует свой origin; native требует явный
  `EXPO_PUBLIC_API_ORIGIN=https://<подтверждённый-api-хост>` — публичный, инлайнятся при сборке;
  путь, credentials, query, HTTP и loopback отклоняются (`mobile/src/platform/api-origin.native.ts`).
- Нативный SmartCaptcha (`EXPO_PUBLIC_NATIVE_SMARTCAPTCHA=1`) открывает `/native-captcha.html`
  на HTTPS origin API. Раздача HTML и JS из Web-экспорта и настройка разрешённого хоста описаны в
  [runbook](deploy.md#email-и-smartcaptcha). Регистрация push-токена APNs/FCM сохраняет токен, серверная
  доставка на iOS/Android пока не реализована.
- Экспорт JS-бандла (`expo export --platform ios|android`) проверяет только разрешение импортов и сборку,
  не работу на устройстве.

## 11. Запуск клиента

### 11.1. Разработка на Mac (основной режим)

```sh
make up                 # postgres + minio + backend (:8000)
make be-migrate
make be-seed
pnpm --filter dopafit-mobile web   # Metro на http://localhost:8081
```

Web-клиент обращается к `/api/v1` своего origin; plain HTTP разрешён только для loopback, поэтому для
работы против API нужен прокси того же origin или HTTPS-стенд. Одноразовый стенд проверок
(`make mobile-stack-up`) поднимает API на `127.0.0.1:8114`, а тестовый harness (`DOPAFIT_TEST_HARNESS=1`)
использует его напрямую. Проверка реального входа, ролей и офлайн-путей — через `make mobile-test-web`.

### 11.2. Телефон

Dev-сервер Expo на телефоне по LAN не подключается к API (клиент не принимает не-loopback HTTP).
Для проверки на устройстве используйте нативную отладочную сборку (§10) или HTTPS-стенд (§12).

### 11.3. Проверка PWA (service worker + установка)

```sh
pnpm --filter dopafit-mobile export:web                                  # мобильный/dist + /sw.js
pnpm --filter dopafit-mobile exec node scripts/serve-export.mjs dist 4188  # shell без API
WORKOUT_VERIFY_PRODUCTION=1 make mobile-test-web args='pwa-shell'        # установка, offline cold start, обновление
make expo-cutover-build && make expo-cutover-smoke                        # реальный ingress Caddy/Hono
```

`expo serve` не обеспечивает fallback для одиночного документа; для просмотра используйте `serve-export.mjs`.
Хост должен отдавать `/index.html` и тот же документ для HTML-навигаций, `/sw.js` и манифест с `no-cache`,
а отсутствующий ассет — 404 без HTML. Production работает только на HTTPS.

## 12. Деплой тестового стенда (этап 15.1)

Тестовый MVP живёт на **одном домене**: Caddy отдаёт и Expo Web/PWA, и `/api/v1` с одного upstream'а,
поэтому клиент и API всегда same-origin. Полная инструкция — **`docs/deploy.md`** (первичная
настройка VPS/DNS/S3, сид каталога, smoke-проверка). Шпаргалка:

- **Деплой и обновление**: `DOPAFIT_VPS=user@<vps> make deploy` (обёртка над
  `deploy/deploy.sh`) — собирает **один образ** (Hono + собранный Expo Web/PWA) локально
  (linux/amd64, теги `latest` + git-SHA), доставляет по SSH, перезапускает стек;
  миграции выполняет one-shot сервис `migrate` до старта app. Адрес API при сборке
  не нужен — Web/PWA обращается к своему origin; build-arg `EXPO_PUBLIC_VAPID_PUBLIC_KEY` должен
  совпадать с серверным `DOPAFIT_VAPID_PUBLIC_KEY`.
- **Конфигурация**: `deploy/docker-compose.prod.yml` + `deploy/Caddyfile`; секреты —
  в `~/dopafit/.env.prod` на VPS (шаблон `deploy/.env.prod.example`, в git не попадает);
  домен — `DOPAFIT_APP_DOMAIN` в `~/dopafit/.env` (см. `docs/deploy.md`).
- **Фоновые задачи**: планировщик работает внутри процесса app — отдельного сервиса нет
  (`DOPAFIT_SCHEDULER_INTERVAL_SECONDS`, `DOPAFIT_SCHEDULER_STALE_RUN_HOURS`).
- **Коды входа**: реальной почты нет — на стенде фиксированный код `000000` (пара env-переменных, см. `docs/deploy.md`).
- **Premium**: существующий API активации остаётся без изменений; Expo показывает статус, но не предлагает активацию или оплату.
- **Откат**: `DOPAFIT_IMAGE_TAG=<sha> docker compose -f docker-compose.prod.yml up -d` на VPS (sha-теги остаются).
- CI проверяет `deploy/**` (compose+Caddyfile), а при изменении образа или его зависимостей собирает
  release-образ и прогоняет его HTTPS-smoke и браузерный набор. Автоматическая публикация и выкат на push в `main`
  требуют явного разрешения, как описано в §4.

SMTP, Web Push, SmartCaptcha и registry+CI/CD-доставка реализованы; настройки внешних
сервисов задаются окружением. Реальные платежи и наблюдаемость остаются отдельными работами.
