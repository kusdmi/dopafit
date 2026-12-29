import { Link } from "react-router";
import { progressionCover } from "../article-covers";
import { ArticleCard } from "../components/ArticleCard";
import { ProductAction, downloadLink } from "../components/SiteLinks";
import { Clock, User, ChevronRight, Share2 } from "lucide-react";

const RELATED = [
  { category: "Тренировки", title: "Сплит Push / Pull / Legs: разбор схемы", readTime: 8 },
  { category: "Тренировки", title: "Сколько подходов делать на массу", readTime: 5 },
  { category: "Тренировки", title: "Как избежать застоя в тренировках", readTime: 6 },
];

const TOC = [
  { id: "what", label: "Что такое прогрессия нагрузок" },
  { id: "ways", label: "Способы прогрессии" },
  { id: "freq", label: "Как часто увеличивать нагрузку" },
  { id: "track", label: "Как отслеживать прогресс" },
  { id: "mistakes", label: "Частые ошибки" },
];

export function ArticlePage() {
  const scrollTo = (id: string) => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div style={{ background: "#111214", minHeight: "100vh", paddingTop: "24px" }}>
      <div className="max-w-[1200px] mx-auto px-6 py-10">
        {/* Breadcrumbs */}
        <nav className="flex flex-wrap items-center gap-2 mb-10" style={{ fontSize: "13px", color: "#B2B6BE" }}>
          {[
            { label: "Главная", to: "/" },
            { label: "Журнал", to: "/blog" },
            { label: "Тренировки", to: "/blog" },
            { label: "Прогрессия нагрузок", to: null },
          ].map((crumb, i, arr) => (
            <span key={crumb.label} className="flex items-center gap-2">
              {crumb.to ? (
                <Link to={crumb.to} style={{ color: "#B2B6BE", textDecoration: "none", transition: "color 0.2s" }}
                  onMouseEnter={(e) => { (e.target as HTMLElement).style.color = "#FF8B36"; }}
                  onMouseLeave={(e) => { (e.target as HTMLElement).style.color = "#B2B6BE"; }}
                >
                  {crumb.label}
                </Link>
              ) : (
                <span style={{ color: "#F6F6F7" }}>{crumb.label}</span>
              )}
              {i < arr.length - 1 && <ChevronRight size={12} />}
            </span>
          ))}
        </nav>

        {/* Article layout */}
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_300px] gap-12">
          {/* Main content */}
          <article>
            {/* Article header */}
            <header style={{ marginBottom: "36px" }}>
              <span style={{ display: "inline-block", background: "#3A2417", color: "#FF8B36", fontWeight: 600, fontSize: "13px", padding: "5px 14px", borderRadius: "9999px", marginBottom: "20px" }}>
                Тренировки
              </span>
              <h1 style={{ fontWeight: 800, fontSize: "clamp(28px,4vw,44px)", color: "#F6F6F7", lineHeight: 1.15, letterSpacing: "-0.03em", marginBottom: "20px" }}>
                Прогрессия нагрузок: как расти в силе и массе без застоя
              </h1>
              <div className="flex flex-wrap items-center gap-4" style={{ fontSize: "14px", color: "#B2B6BE", marginBottom: "28px" }}>
                <span className="flex items-center gap-2">
                  <div style={{ width: "28px", height: "28px", borderRadius: "50%", background: "rgba(255,112,3,0.2)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <User size={13} color="#FF8B36" />
                  </div>
                  Редакция Dopamine Fitness
                </span>
                <span style={{ width: 3, height: 3, borderRadius: "50%", background: "#B2B6BE", flexShrink: 0 }} />
                <span>12 июня 2026</span>
                <span style={{ width: 3, height: 3, borderRadius: "50%", background: "#B2B6BE", flexShrink: 0 }} />
                <span className="flex items-center gap-1"><Clock size={13} /> 8 мин чтения</span>
              </div>
              {/* Cover */}
              <img src={progressionCover} width={1360} height={765} alt="Спортсмен поднимает штангу с пола" style={{ width: "100%", height: "clamp(220px, 40vw, 400px)", objectFit: "cover", borderRadius: "20px", marginBottom: "40px" }} />
            </header>

            {/* TOC */}
            <div style={{ background: "#191B1F", border: "1px solid #363940", borderRadius: "16px", padding: "24px 28px", marginBottom: "40px" }}>
              <p style={{ fontWeight: 700, fontSize: "14px", color: "#F6F6F7", letterSpacing: "0.06em", textTransform: "uppercase", marginBottom: "16px" }}>Содержание</p>
              <ol style={{ listStyle: "none", padding: 0, margin: 0 }}>
                {TOC.map((item, i) => (
                  <li key={item.id} style={{ marginBottom: "10px" }}>
                    <button
                      onClick={() => scrollTo(item.id)}
                      style={{ background: "none", border: "none", cursor: "pointer", fontSize: "15px", color: "#B2B6BE", padding: 0, textAlign: "left", display: "flex", gap: "10px", transition: "color 0.2s" }}
                      onMouseEnter={(e) => { (e.target as HTMLElement).style.color = "#FF8B36"; }}
                      onMouseLeave={(e) => { (e.target as HTMLElement).style.color = "#B2B6BE"; }}
                    >
                      <span style={{ color: "#FF8B36", fontWeight: 600, flexShrink: 0 }}>{i + 1}.</span>
                      {item.label}
                    </button>
                  </li>
                ))}
              </ol>
            </div>

            {/* Body */}
            <div style={{ fontSize: "17px", color: "#B2B6BE", lineHeight: 1.8 }}>
              {/* Intro */}
              <p style={{ marginBottom: "32px", color: "#B2B6BE" }}>
                Если месяцами поднимаешь один и тот же вес — у мышц нет причин расти. Прогрессия нагрузок — это принцип, при котором ты системно увеличиваешь нагрузку, чтобы тело продолжало адаптироваться. Разберём, как делать это правильно и как отслеживать в Dopamine Fitness.
              </p>

              {/* Section 1 */}
              <h2 id="what" style={{ fontWeight: 800, fontSize: "clamp(20px,2.5vw,28px)", color: "#F6F6F7", letterSpacing: "-0.02em", margin: "0 0 16px", scrollMarginTop: "100px" }}>
                Что такое прогрессия нагрузок
              </h2>
              <p style={{ marginBottom: "32px" }}>
                Мышцы — это адаптивная система. Они растут только тогда, когда получают стимул сильнее привычного. Это называется принцип перегрузки: тело привыкает к текущей нагрузке и перестаёт на неё реагировать. Чтобы продолжать прогресс, нагрузку нужно постепенно и целенаправленно увеличивать. Без этого принципа самая красивая программа тренировок превращается в топтание на месте.
              </p>

              {/* Section 2 */}
              <h2 id="ways" style={{ fontWeight: 800, fontSize: "clamp(20px,2.5vw,28px)", color: "#F6F6F7", letterSpacing: "-0.02em", margin: "0 0 16px", scrollMarginTop: "100px" }}>
                Способы прогрессии
              </h2>
              <p style={{ marginBottom: "16px" }}>Прогрессия — это не только «добавить вес на штангу». Существует несколько инструментов:</p>
              <ul style={{ listStyle: "none", padding: 0, margin: "0 0 32px" }}>
                {[
                  "Увеличить рабочий вес — классический и самый очевидный способ",
                  "Добавить повторения при том же весе (7 → 8 → 10 повторений)",
                  "Добавить рабочий подход (3×8 → 4×8)",
                  "Сократить время отдыха между подходами",
                  "Улучшить технику и амплитуду движения — это тоже нагрузка",
                  "Увеличить частоту тренировки мышечной группы",
                ].map((item) => (
                  <li key={item} style={{ display: "flex", gap: "12px", marginBottom: "12px", alignItems: "flex-start" }}>
                    <span style={{ color: "#FF8B36", fontSize: "18px", flexShrink: 0, lineHeight: 1.4 }}>→</span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>

              {/* Section 3 */}
              <h2 id="freq" style={{ fontWeight: 800, fontSize: "clamp(20px,2.5vw,28px)", color: "#F6F6F7", letterSpacing: "-0.02em", margin: "0 0 16px", scrollMarginTop: "100px" }}>
                Как часто увеличивать нагрузку
              </h2>
              <p style={{ marginBottom: "32px" }}>
                Не нужно ждать идеального момента — прогрессия работает через маленькие регулярные шаги. Новичкам подходит линейная прогрессия: добавляй вес каждую тренировку. Опытным атлетам стоит мыслить циклами: планируй рост на 2–4 недели вперёд. Главное — не делать рывков. +2,5 кг на штанге каждую неделю дадут +130 кг за год. Именно так работает системный подход.
              </p>

              {/* Inline CTA */}
              <div style={{ background: "#3A2417", border: "1px solid rgba(255,112,3,0.25)", borderRadius: "20px", padding: "32px", textAlign: "center", margin: "40px 0" }}>
                <p style={{ fontWeight: 700, fontSize: "20px", color: "#F6F6F7", marginBottom: "10px" }}>
                  Веди прогресс автоматически
                </p>
                <p style={{ fontSize: "15px", color: "#B2B6BE", marginBottom: "24px", lineHeight: 1.7 }}>
                  Dopamine Fitness сам строит графики веса и повторений по каждому упражнению, чтобы ты видел рост.
                </p>
                <ProductAction destination="app" className="dopa-button dopa-button-medium" fallback={downloadLink}>Попробовать в приложении</ProductAction>
              </div>

              {/* Section 4 */}
              <h2 id="track" style={{ fontWeight: 800, fontSize: "clamp(20px,2.5vw,28px)", color: "#F6F6F7", letterSpacing: "-0.02em", margin: "0 0 16px", scrollMarginTop: "100px" }}>
                Как отслеживать прогресс
              </h2>
              <p style={{ marginBottom: "32px" }}>
                Без записи результатов прогрессия превращается в угадайку. Фиксируй вес и количество повторений в каждом подходе после каждой тренировки. Уже через месяц у тебя будет объективная картина: какие упражнения растут, а где застой. Dopamine Fitness автоматически строит графики по каждому упражнению — ты видишь динамику и принимаешь решения на основе данных, а не ощущений.
              </p>

              {/* Section 5 */}
              <h2 id="mistakes" style={{ fontWeight: 800, fontSize: "clamp(20px,2.5vw,28px)", color: "#F6F6F7", letterSpacing: "-0.02em", margin: "0 0 16px", scrollMarginTop: "100px" }}>
                Частые ошибки
              </h2>
              <ul style={{ listStyle: "none", padding: 0, margin: "0 0 32px" }}>
                {[
                  "Гнаться за весом в ущерб технике — рост веса при плохой технике это риск травмы, а не прогресс",
                  "Менять программу каждую неделю — мышцам нужно время, чтобы адаптироваться. Программа работает за 4–8 недель",
                  "Игнорировать восстановление — сон и питание — такая же часть прогрессии, как и тренировки",
                ].map((item) => (
                  <li key={item} style={{ display: "flex", gap: "12px", marginBottom: "14px", alignItems: "flex-start", background: "#191B1F", border: "1px solid #363940", borderRadius: "14px", padding: "16px 18px" }}>
                    <span style={{ color: "#FF8B36", flexShrink: 0, fontWeight: 700 }}>!</span>
                    <span style={{ fontSize: "15px" }}>{item}</span>
                  </li>
                ))}
              </ul>

              {/* Conclusion */}
              <div style={{ background: "#191B1F", borderLeft: "3px solid #FF7003", padding: "20px 24px", borderRadius: "0 12px 12px 0", marginBottom: "40px" }}>
                <p style={{ color: "#B2B6BE", lineHeight: 1.8, margin: 0 }}>
                  Прогрессия нагрузок — это марафон, а не спринт. Маленькие последовательные шаги приводят к большим результатам. Веди дневник тренировок, доверяй процессу, и результат не заставит себя ждать.
                </p>
              </div>
            </div>

            {/* Author */}
            <div style={{ background: "#191B1F", border: "1px solid #363940", borderRadius: "16px", padding: "24px", display: "flex", gap: "16px", alignItems: "center", marginBottom: "40px" }}>
              <div style={{ width: "52px", height: "52px", borderRadius: "50%", background: "rgba(255,112,3,0.2)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                <span style={{ fontSize: "22px" }}>🏅</span>
              </div>
              <div>
                <p style={{ fontWeight: 700, fontSize: "15px", color: "#F6F6F7", marginBottom: "4px" }}>Редакция Dopamine Fitness</p>
                <p style={{ fontSize: "13px", color: "#B2B6BE", lineHeight: 1.6 }}>
                  Пишем о фитнесе и прогрессе без воды. Каждый материал проверен практикой.
                </p>
              </div>
            </div>

            {/* Final CTA + share */}
            <div style={{ background: "#3A2417", border: "1px solid rgba(255,112,3,0.2)", borderRadius: "20px", padding: "32px", textAlign: "center", marginBottom: "48px" }}>
              <h3 style={{ fontWeight: 800, fontSize: "22px", color: "#F6F6F7", marginBottom: "8px" }}>
                Начни отслеживать прогресс
              </h3>
              <p style={{ fontSize: "14px", color: "#B2B6BE", marginBottom: "24px" }}>Применяй принципы статьи прямо сегодня</p>
              <div className="flex flex-wrap justify-center gap-3 mb-6">
                <ProductAction destination="app" className="dopa-button dopa-button-medium" fallback={downloadLink}>Скачать приложение</ProductAction>
              </div>
              <div className="flex justify-center items-center gap-2" style={{ fontSize: "13px", color: "#B2B6BE" }}>
                <Share2 size={14} />
                <span>Поделиться статьёй</span>
              </div>
            </div>
          </article>

          {/* Sidebar */}
          <aside className="hidden lg:block">
            <div style={{ position: "sticky", top: "96px" }}>
              <div style={{ background: "#191B1F", border: "1px solid #363940", borderRadius: "16px", padding: "24px", marginBottom: "16px" }}>
                <p style={{ fontWeight: 700, fontSize: "13px", color: "#F6F6F7", letterSpacing: "0.06em", textTransform: "uppercase", marginBottom: "16px" }}>Содержание</p>
                {TOC.map((item, i) => (
                  <button
                    key={item.id}
                    onClick={() => scrollTo(item.id)}
                    style={{ display: "flex", gap: "10px", width: "100%", background: "none", border: "none", cursor: "pointer", fontSize: "13px", color: "#B2B6BE", padding: "6px 0", textAlign: "left", transition: "color 0.2s" }}
                    onMouseEnter={(e) => { (e.target as HTMLElement).style.color = "#FF8B36"; }}
                    onMouseLeave={(e) => { (e.target as HTMLElement).style.color = "#B2B6BE"; }}
                  >
                    <span style={{ color: "#FF8B36", fontWeight: 600, flexShrink: 0 }}>{i + 1}.</span>
                    {item.label}
                  </button>
                ))}
              </div>
              <div style={{ background: "#3A2417", border: "1px solid rgba(255,112,3,0.2)", borderRadius: "16px", padding: "24px" }}>
                <p style={{ fontWeight: 700, fontSize: "15px", color: "#F6F6F7", marginBottom: "8px" }}>Dopamine Fitness</p>
                <p style={{ fontSize: "13px", color: "#B2B6BE", lineHeight: 1.7, marginBottom: "16px" }}>
                  Фиксируй каждую тренировку и видь свой рост на графиках.
                </p>
                <ProductAction destination="signup" className="dopa-button dopa-button-medium" fallback={downloadLink}>Попробовать бесплатно</ProductAction>
              </div>
            </div>
          </aside>
        </div>

        {/* Related articles */}
        <section style={{ paddingTop: "60px", borderTop: "1px solid #363940", marginTop: "20px" }}>
          <h2 style={{ fontWeight: 800, fontSize: "26px", color: "#F6F6F7", letterSpacing: "-0.02em", marginBottom: "32px" }}>
            Читайте также
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
            {RELATED.map((a) => (
              <ArticleCard key={a.title} {...a} />
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
