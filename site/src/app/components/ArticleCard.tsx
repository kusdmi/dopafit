import { Link } from "react-router";
import { Clock } from "lucide-react";
import { articleCovers } from "../article-covers";

export const categoryTone: Record<string, string> = {
  "Тренировки": "brand",
  "Питание": "success",
  "Замеры": "info",
  "Спортпит": "trainer",
  "Тренерам": "warning",
};

interface ArticleCardProps {
  category: string;
  title: string;
  readTime: number;
  date?: string;
  slug?: string;
}

export function ArticleCard({ category, title, readTime, date = "12 июня 2026", slug = "/blog/progressiya-nagruzok" }: ArticleCardProps) {
  const cover = articleCovers[title];
  return (
    <Link to={slug} className="dopa-article" data-tone={categoryTone[category] ?? "brand"}>
      <span className="dopa-article-cover">{cover && <img src={cover} width={960} height={600} alt="" loading="lazy" decoding="async" />}</span>
      <span className="dopa-article-body">
        <span className="dopa-tag">{category}</span>
        <strong>{title}</strong>
        <span className="dopa-article-meta">{date}<i aria-hidden="true" /><Clock size={12} aria-hidden="true" />{readTime} мин</span>
      </span>
    </Link>
  );
}
