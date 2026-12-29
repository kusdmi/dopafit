import { Link } from "react-router";

export function NotFoundPage() {
  return (
    <section className="dopa-container dopa-not-found">
      <h1>Страница не найдена</h1>
      <p>Возможно, адрес изменился или в нём опечатка.</p>
      <Link to="/" className="dopa-button">На главную</Link>
    </section>
  );
}
