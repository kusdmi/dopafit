import { useState } from "react";
import { Link, useLocation } from "react-router";
import { Menu, X } from "lucide-react";
import { normalizePath } from "../seo";
import { Brand, ProductAction, downloadLink } from "./SiteLinks";

const navLinks = [
  { label: "Главная", to: "/" },
  { label: "Журнал", to: "/blog" },
];

export function Header() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const pathname = normalizePath(useLocation().pathname);
  const closeMenu = () => setMobileOpen(false);

  const links = navLinks.map(({ label, to }) => (
    <Link key={to} to={to} aria-current={pathname === to ? "page" : undefined}>{label}</Link>
  ));

  return (
    <header className="dopa-header" onKeyDown={(event) => {
      if (event.key === "Escape" && mobileOpen) {
        closeMenu();
        document.getElementById("dopa-menu-toggle")?.focus();
      }
    }}>
      <div className="dopa-container dopa-header-inner">
        <div onClick={closeMenu}><Brand /></div>
        <nav className="dopa-header-nav" aria-label="Основная навигация">{links}</nav>
        <div className="dopa-header-actions">
          <ProductAction destination="app" className="dopa-button dopa-button-small" fallback={downloadLink}>Скачать приложение</ProductAction>
        </div>
        <button id="dopa-menu-toggle" className="dopa-menu-toggle" type="button" onClick={() => setMobileOpen(!mobileOpen)}
          aria-label={mobileOpen ? "Закрыть меню" : "Открыть меню"} aria-expanded={mobileOpen} aria-controls="dopa-mobile-nav">
          {mobileOpen ? <X size={22} aria-hidden="true" /> : <Menu size={22} aria-hidden="true" />}
        </button>
      </div>
      <nav id="dopa-mobile-nav" className="dopa-mobile-nav" aria-label="Мобильная навигация" hidden={!mobileOpen}>
        <div className="dopa-container" onClick={closeMenu}>
          {links}
          <ProductAction destination="app" className="dopa-button" fallback={downloadLink}>Скачать приложение</ProductAction>
        </div>
      </nav>
    </header>
  );
}
