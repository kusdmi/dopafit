import { faq } from "./pages/home-content";

// Адрес сайта без косой черты в конце. Для другого адреса задать VITE_DOPAFIT_SITE_URL в .env.
const siteUrl = (import.meta.env.VITE_DOPAFIT_SITE_URL || "https://dopafit.ru").replace(/\/+$/, "");
const siteName = "Dopamine Fitness";
const publisher = { "@type": "Organization", name: siteName, ...(siteUrl && { url: `${siteUrl}/` }) };

interface PageSeo {
  path: string;
  title: string;
  description: string;
  type: "website" | "article";
  schema: Record<string, unknown>[];
}

const homeDescription = "Единая фитнес-экосистема с синхронизацией тренера и клиента, полной историей тренировок, аналитикой прогресса и системой мотивации в реальном времени.";
const articleTitle = "Прогрессия нагрузок: как расти в силе и массе без застоя";
const articleDescription = "Что такое прогрессия нагрузок, какими способами увеличивать нагрузку, как часто это делать, как отслеживать прогресс и каких ошибок избегать.";

export const pages: PageSeo[] = [
  {
    path: "/",
    title: "Dopamine Fitness — фитнес-приложение для тренера и клиента",
    description: homeDescription,
    type: "website",
    schema: [
      { "@type": "WebSite", name: siteName, inLanguage: "ru", publisher, ...(siteUrl && { url: `${siteUrl}/` }) },
      { "@type": "MobileApplication", name: siteName, description: homeDescription, applicationCategory: "HealthApplication", operatingSystem: "Android", inLanguage: "ru", publisher },
      { "@type": "FAQPage", mainEntity: faq.map(({ q, a }) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) },
    ],
  },
  {
    path: "/blog",
    title: "Журнал Dopamine Fitness: статьи о тренировках, питании и прогрессе",
    description: "Статьи о тренировках, питании, замерах и работе тренера с клиентами — коротко и по делу.",
    type: "website",
    schema: [],
  },
  {
    path: "/blog/progressiya-nagruzok",
    title: articleTitle,
    description: articleDescription,
    type: "article",
    schema: [
      { "@type": "Article", headline: articleTitle, description: articleDescription, datePublished: "2026-06-12", inLanguage: "ru", author: publisher, publisher, ...(siteUrl && { mainEntityOfPage: `${siteUrl}/blog/progressiya-nagruzok` }) },
      ...(siteUrl ? [{
        "@type": "BreadcrumbList",
        itemListElement: [["Главная", "/"], ["Журнал", "/blog"], ["Прогрессия нагрузок", "/blog/progressiya-nagruzok"]]
          .map(([name, path], index) => ({ "@type": "ListItem", position: index + 1, name, item: siteUrl + path })),
      }] : []),
    ],
  },
];

export const notFoundTitle = "Страница не найдена — Dopamine Fitness";

export const normalizePath = (pathname: string) => pathname.replace(/\/+$/, "") || "/";
export const findPage = (pathname: string) => pages.find(({ path }) => path === normalizePath(pathname));

const escape = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function headFor(pathname: string) {
  const page = findPage(pathname);
  if (!page) return `<title>${escape(notFoundTitle)}</title>\n<meta name="robots" content="noindex" />`;

  const meta = (key: "name" | "property", name: string, content: string) => `<meta ${key}="${name}" content="${escape(content)}" />`;
  const tags = [
    `<title>${escape(page.title)}</title>`,
    meta("name", "description", page.description),
    meta("property", "og:type", page.type),
    meta("property", "og:site_name", siteName),
    meta("property", "og:locale", "ru_RU"),
    meta("property", "og:title", page.title),
    meta("property", "og:description", page.description),
  ];
  if (siteUrl) {
    tags.push(
      `<link rel="canonical" href="${escape(siteUrl + page.path)}" />`,
      meta("property", "og:url", siteUrl + page.path),
      meta("property", "og:image", `${siteUrl}/og.png`),
      meta("property", "og:image:width", "1200"),
      meta("property", "og:image:height", "630"),
      meta("name", "twitter:card", "summary_large_image"),
    );
  }
  if (page.schema.length) {
    const json = JSON.stringify({ "@context": "https://schema.org", "@graph": page.schema }).replace(/</g, "\\u003c");
    tags.push(`<script type="application/ld+json">${json}</script>`);
  }
  return tags.join("\n");
}

export const sitemap = siteUrl && [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ...pages.map(({ path }) => `  <url><loc>${escape(siteUrl + path)}</loc></url>`),
  "</urlset>",
  "",
].join("\n");

export const robots = `User-agent: *\nAllow: /\n${siteUrl ? `\nSitemap: ${siteUrl}/sitemap.xml\n` : ""}`;
