import { useState } from "react";
import { Link } from "react-router";
import { progressionCover } from "../article-covers";
import { ArticleCard, categoryTone } from "../components/ArticleCard";
import { ProductAction, downloadLink } from "../components/SiteLinks";
import { ChevronRight, Clock } from "lucide-react";

const ALL_ARTICLES = [
  { category: "Тренировки", title: "Прогрессия нагрузок: как расти без застоя", readTime: 8, slug: "/blog/progressiya-nagruzok" },
  { category: "Питание", title: "Сколько белка нужно в день: простой расчёт", readTime: 6 },
  { category: "Замеры", title: "Как правильно делать замеры тела", readTime: 5 },
  { category: "Спортпит", title: "Креатин: зачем нужен и как принимать", readTime: 7 },
  { category: "Тренерам", title: "Как вести клиентов онлайн без хаоса", readTime: 9 },
  { category: "Тренировки", title: "Сплит Push / Pull / Legs: разбор схемы", readTime: 8 },
  { category: "Питание", title: "Дефицит калорий: как худеть без срывов", readTime: 6 },
  { category: "Замеры", title: "Зачем фотографировать прогресс и как это делать", readTime: 4 },
  { category: "Тренировки", title: "Сколько подходов делать на массу", readTime: 5 },
];

const CATEGORIES = ["Все", "Тренировки", "Питание", "Замеры", "Спортпит", "Тренерам"];

export function BlogPage() {
  const [activeCategory, setActiveCategory] = useState("Все");
  const [showCount, setShowCount] = useState(6);

  const filtered = activeCategory === "Все" ? ALL_ARTICLES : ALL_ARTICLES.filter((a) => a.category === activeCategory);
  const visible = filtered.slice(0, showCount);

  return (
    <div style={{ background: "#111214", minHeight: "100vh", paddingTop: "24px" }}>
      {/* Header */}
      <section style={{ padding: "60px 0 48px", background: "#111214" }}>
        <div className="max-w-[1200px] mx-auto px-6">
          <h1 style={{ fontWeight: 800, fontSize: "clamp(32px,5vw,56px)", color: "#F6F6F7", letterSpacing: "-0.03em", marginBottom: "16px" }}>
            Журнал <span style={{ color: "#FF8B36" }}>Dopamine Fitness</span>
          </h1>
          <p style={{ fontSize: "18px", color: "#B2B6BE", lineHeight: 1.7 }}>
            Статьи о тренировках, питании и прогрессе — коротко и по делу.
          </p>
        </div>
      </section>

      {/* Featured article */}
      <section style={{ padding: "0 0 48px" }}>
        <div className="max-w-[1200px] mx-auto px-6">
          <Link to="/blog/progressiya-nagruzok" style={{ textDecoration: "none", display: "block" }}>
            <div
              style={{ background: "#191B1F", border: "1px solid #363940", borderRadius: "20px", overflow: "hidden", transition: "border-color 0.2s, transform 0.2s" }}
              onMouseEnter={(e) => { const el = e.currentTarget as HTMLElement; el.style.borderColor = "rgba(255,112,3,0.25)"; el.style.transform = "translateY(-2px)"; }}
              onMouseLeave={(e) => { const el = e.currentTarget as HTMLElement; el.style.borderColor = "#363940"; el.style.transform = "translateY(0)"; }}
            >
              <div className="grid grid-cols-1 md:grid-cols-2">
                {/* Image side */}
                <img src={progressionCover} width={1360} height={765} alt="" style={{ width: "100%", height: "100%", minHeight: "240px", maxHeight: "420px", objectFit: "cover" }} />
                {/* Text side */}
                <div style={{ padding: "36px" }}>
                  <span style={{ display: "inline-block", background: "#3A2417", color: "#FF8B36", fontWeight: 600, fontSize: "12px", padding: "4px 12px", borderRadius: "9999px", marginBottom: "16px" }}>
                    Тренировки
                  </span>
                  <h2 style={{ fontWeight: 800, fontSize: "clamp(20px,2.5vw,28px)", color: "#F6F6F7", lineHeight: 1.3, letterSpacing: "-0.02em", marginBottom: "14px" }}>
                    Прогрессия нагрузок: как расти без застоя
                  </h2>
                  <p style={{ fontSize: "15px", color: "#B2B6BE", lineHeight: 1.7, marginBottom: "24px" }}>
                    Если месяцами поднимаешь один и тот же вес — у мышц нет причин расти. Разбираем принцип прогрессии и как внедрить его в тренировки.
                  </p>
                  <div className="flex items-center gap-3 mb-6" style={{ color: "#B2B6BE", fontSize: "13px" }}>
                    <span>12 июня 2026</span>
                    <span style={{ width: 3, height: 3, borderRadius: "50%", background: "#B2B6BE", flexShrink: 0 }} />
                    <span className="flex items-center gap-1"><Clock size={12} /> 8 мин</span>
                  </div>
                  <span className="flex items-center gap-1" style={{ fontWeight: 600, fontSize: "14px", color: "#FF8B36" }}>
                    Читать <ChevronRight size={16} />
                  </span>
                </div>
              </div>
            </div>
          </Link>
        </div>
      </section>

      {/* Filter tabs */}
      <section style={{ padding: "0 0 40px" }}>
        <div className="max-w-[1200px] mx-auto px-6">
          <div className="flex flex-wrap gap-3">
            {CATEGORIES.map((cat) => {
              const active = cat === activeCategory;
              return (
                <button key={cat} type="button" className="dopa-filter" data-tone={categoryTone[cat] ?? "all"} aria-pressed={active}
                  onClick={() => { setActiveCategory(cat); setShowCount(6); }}>
                  {cat}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Articles grid */}
      <section style={{ padding: "0 0 60px" }}>
        <div className="max-w-[1200px] mx-auto px-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 mb-10">
            {visible.map((a) => (
              <ArticleCard key={a.title} {...a} />
            ))}
          </div>
          {filtered.length > showCount && (
            <div style={{ textAlign: "center" }}>
              <button
                onClick={() => setShowCount((c) => c + 6)}
                style={{ fontWeight: 600, fontSize: "15px", color: "#FF8B36", background: "transparent", border: "1.5px solid #FF7003", borderRadius: "14px", padding: "12px 32px", cursor: "pointer", transition: "background 0.2s" }}
                onMouseEnter={(e) => { (e.target as HTMLElement).style.background = "rgba(255,112,3,0.08)"; }}
                onMouseLeave={(e) => { (e.target as HTMLElement).style.background = "transparent"; }}
              >
                Показать ещё
              </button>
            </div>
          )}
        </div>
      </section>

      {/* CTA banner */}
      <section style={{ background: "#191B1F", padding: "64px 0" }}>
        <div className="max-w-[1200px] mx-auto px-6" style={{ textAlign: "center" }}>
          <h2 style={{ fontWeight: 800, fontSize: "clamp(22px,3vw,36px)", color: "#F6F6F7", letterSpacing: "-0.02em", marginBottom: "12px" }}>
            Применяй знания на практике
          </h2>
          <p style={{ fontSize: "16px", color: "#B2B6BE", marginBottom: "32px" }}>
            Dopamine Fitness построит графики по твоим тренировкам автоматически
          </p>
          <div className="flex flex-wrap justify-center gap-4">
            <ProductAction destination="app" className="dopa-button dopa-button-medium" fallback={downloadLink}>Скачать приложение</ProductAction>
          </div>
        </div>
      </section>
    </div>
  );
}
