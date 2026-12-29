# Dopamine Fitness — сайт

Сайт фитнес-приложения: главная, журнал и статья. Адрес: https://dopafit.ru

React 18, Vite 6, Tailwind CSS 4, React Router 7.

## Запуск

Нужны Node.js 22 и pnpm 10.

```bash
pnpm install
pnpm dev       # разработка: http://localhost:8443
pnpm build     # готовый сайт в папке dist
pnpm preview   # просмотр собранного сайта: http://localhost:8443
```

## Где что лежит

| Что | Где |
|---|---|
| Страницы | `src/app/pages` |
| Тексты главной | `src/app/pages/home-content.ts` |
| Шапка, подвал, карточки, карусель | `src/app/components` |
| Цвета и стили | `src/styles/dopafit.css` |
| Обложки статей | `src/app/article-covers.ts`, файлы в `src/assets/journal` |
| Заголовки, описания, разметка для поиска, домен | `src/app/seo.ts` |
| Значок сайта и картинка для ссылок | `public` |

Папка `.figma` нужна для сборки, её нельзя удалять.

## Новая страница

1. Добавить маршрут в `src/app/App.tsx`.
2. Добавить адрес, заголовок и описание в `pages` в `src/app/seo.ts`.

Каждая страница из `pages` при сборке сохраняется готовым HTML и попадает в `sitemap.xml`.

## Адреса кнопок

Все переменные необязательные, задаются в `.env` до сборки. Файл `.env` в git не попадает.

| Переменная | Что задаёт |
|---|---|
| `VITE_DOPAFIT_RUSTORE_URL` | «Скачать приложение» |
| `VITE_DOPAFIT_SIGNUP_URL` | «Начать» и «Попробовать бесплатно» |
| `VITE_DOPAFIT_REFERRAL_URL` | реферальная программа |
| `VITE_DOPAFIT_PRIVACY_URL` | политика конфиденциальности |
| `VITE_DOPAFIT_TERMS_URL` | условия использования |
| `VITE_DOPAFIT_SITE_URL` | адрес сайта, если он не `https://dopafit.ru` |

Без адреса кнопки «Скачать», «Начать» и «Попробовать» ведут к блоку «Скачать» в подвале.

## Публикация

1. Открыть сайт для поиска: `robots.index: true` в `.figma/make/site.json`. Сейчас он закрыт.
2. Выполнить `pnpm build` и загрузить на сервер содержимое `dist`.
3. Настроить сервер так, чтобы по несуществующим адресам он отдавал `404.html` с кодом 404.
