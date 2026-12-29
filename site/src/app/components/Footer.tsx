import { Instagram, Send, Youtube } from "lucide-react";
import { Link } from "react-router";
import rustore from "../../assets/icons/rustore.png";
import { Brand, ProductAction, brandName, downloadLink } from "./SiteLinks";

const productLinks = [
  { label: "Возможности", to: "/#features" },
  { label: "Для тренеров", to: "/#trainers" },
  { label: "Скачать", to: downloadLink },
];

export function Footer() {
  return (
    <footer className="dopa-footer">
      <div className="dopa-container">
        <div className="dopa-footer-columns">
          <div className="dopa-footer-brand">
            <Brand />
            <p>Тренируйся осознанно.<br />Веди прогресс.</p>
          </div>
          <nav aria-label="Журнал">
            <p>Журнал</p>
            {["Тренировки", "Питание", "Замеры", "Спортпит", "Тренерам"].map((category) => (
              <Link key={category} to="/blog">{category}</Link>
            ))}
          </nav>
          <nav aria-label="Продукт">
            <p>Продукт</p>
            {productLinks.map(({ label, to }) => <Link key={to} to={to}>{label}</Link>)}
          </nav>
          <div id="download" tabIndex={-1}>
            <p>Скачать</p>
            {/* Просто плашка, без ссылки: так решил владелец */}
            <span className="dopa-store"><img src={rustore} width={14} height={14} alt="" />RuStore</span>
          </div>
        </div>
        <div className="dopa-footer-legal">
          <p>
            © 2026 {brandName} · <ProductAction destination="privacy">Политика конфиденциальности</ProductAction>
            {" · "}<ProductAction destination="terms">Условия использования</ProductAction>
          </p>
          {/* Адресов соцсетей пока нет, поэтому это значки, а не ссылки */}
          <div className="dopa-footer-social" aria-hidden="true">
            <Instagram size={18} /><Youtube size={18} /><Send size={18} />
          </div>
        </div>
      </div>
    </footer>
  );
}
