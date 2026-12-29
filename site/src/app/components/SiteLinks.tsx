import type { ReactNode } from "react";
import { Dumbbell } from "lucide-react";
import { Link } from "react-router";

export const brandName = "Dopamine Fitness";

// Пока адрес не задан в .env, кнопка ведёт на блок «Скачать» в подвале, а без запасной ссылки остаётся неактивной.
const destinations = {
  app: import.meta.env.VITE_DOPAFIT_RUSTORE_URL,
  signup: import.meta.env.VITE_DOPAFIT_SIGNUP_URL,
  referral: import.meta.env.VITE_DOPAFIT_REFERRAL_URL,
  privacy: import.meta.env.VITE_DOPAFIT_PRIVACY_URL,
  terms: import.meta.env.VITE_DOPAFIT_TERMS_URL,
};

export const downloadLink = "/#download";

export function Brand() {
  return (
    <Link to="/" className="dopa-brand">
      <span className="dopa-brand-mark"><Dumbbell size={16} strokeWidth={2.5} aria-hidden="true" /></span>
      <span>Dopamine <span className="dopa-accent">Fitness</span></span>
    </Link>
  );
}

export function ProductAction({ destination, children, className, fallback }: {
  destination: keyof typeof destinations;
  children: ReactNode;
  className?: string;
  fallback?: string;
}) {
  const url = destinations[destination];
  if (url) return <a href={url} className={className}>{children}</a>;
  if (fallback) return <Link to={fallback} className={className}>{children}</Link>;
  return className
    ? <button type="button" disabled className={className}>{children}</button>
    : <span>{children}</span>;
}
