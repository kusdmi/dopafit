# DopaFit

Фитнес-приложение для клиентов и тренеров с тренировками, антропометрией, аналитикой и работой без сети. Клиент — Expo (iOS, Android, Web/PWA) в `mobile/`; API — `backend/`.

## Быстрый старт

Нужны Docker, make и Node.js 24 с pnpm 10.17.1 (инструментарий Expo работает на хосте, см. [mobile/README.md](mobile/README.md)):

```sh
make deps          # установка зависимостей (один раз и после смены зависимостей)
make up            # postgres, minio, API
make be-migrate    # применить миграции
make be-seed       # каталог упражнений + демо-аккаунты
make mobile-check  # типы, архитектура, API-типы и контрактные тесты Expo
```

| Сервис | URL |
|---|---|
| API | <http://localhost:8000/api/v1> |
| MinIO console | <http://localhost:9001> |

Клиент Expo запускается из `mobile/` (`pnpm --filter dopafit-mobile web`); браузерные проверки — `make mobile-stack-up && make mobile-test-web` на одноразовом API.

Контракт API — `contracts/openapi.json` (генерируется из кода, руками не правится).

Демо-аккаунты (`make be-seed`, только вне production): клиент `client@dopafit.dev`,
тренер `trainer@dopafit.dev`, пароль `Dopafit1Demo`. Код подтверждения в dev — `000000`.

## Документация

- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) — правила разработки (git-процесс, контракты, DoD). **Читать первым.**
- [mobile/DESIGN.md](mobile/DESIGN.md) — актуальная дизайн-система Expo из OpenPencil.
- [docs/expo.md](docs/expo.md) — целевая архитектура Expo Universal и ограничения платформ.
- [docs/architecture.md](docs/architecture.md) — архитектура клиента и backend.
- [docs/TESTING.md](docs/TESTING.md) — уровни тестов, изолированные контуры и фикстуры.
- [docs/expo-production-cutover.md](docs/expo-production-cutover.md) — план и статус перехода на Expo в production.
- [docs/techdebt.md](docs/techdebt.md) — техдолг backend и отложенные этапы.
- [docs/deploy.md](docs/deploy.md) — развёртывание стенда.
- [docs/prompts/](docs/prompts/) — ролевой промпт backend-разработчика.
- [docs/product-ui/](docs/product-ui/README.md), [docs/e2e-spec.md](docs/e2e-spec.md) — исторический каталог интерфейса и браузерных проверок удалённого легаси-клиента; не действующие требования.

## Структура

```text
contracts/openapi.json   # контракт API — источник правды
backend/                 # Hono + Drizzle + TypeScript
mobile/                  # клиент Expo (iOS, Android, Web/PWA) и его браузерные тесты
docs/                    # документация и спецификация
deploy/                  # прод-стек: Caddy + один образ приложения
```
