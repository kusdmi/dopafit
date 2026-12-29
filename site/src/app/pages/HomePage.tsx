import { useState } from "react";
import { ArrowRight, CalendarDays, Camera, ChartNoAxesColumn, ChevronDown, CircleCheck, ClipboardList, Dumbbell, Star } from "lucide-react";
import { ArticleCard } from "../components/ArticleCard";
import { Carousel } from "../components/Carousel";
import { HeroPhones } from "../components/HeroPhones";
import { RoleToggle, type Role } from "../components/RoleToggle";
import { ProductAction, downloadLink } from "../components/SiteLinks";
import { audiences, faq, features, freeBenefits, friendBonuses, journal, premium, reviews } from "./home-content";
import trainerPhoto from "../../assets/home/trainer-client.webp";
import athletePhoto from "../../assets/home/athlete.webp";
import diaryPhoto from "../../assets/home/diary.webp";
import measurementsPhoto from "../../assets/home/measurements.webp";
import chartsPhoto from "../../assets/home/charts.webp";
import programsPhoto from "../../assets/home/programs.webp";
import calendarPhoto from "../../assets/home/calendar.webp";
import giftIcon from "../../assets/icons/wrapped-gift.svg";
import boltIcon from "../../assets/icons/high-voltage.svg";
import moneyIcon from "../../assets/icons/money-with-wings.svg";
import trophyIcon from "../../assets/icons/trophy.svg";

const audiencePhotos = [trainerPhoto, athletePhoto];
const featureIcons = [Dumbbell, Camera, ChartNoAxesColumn, ClipboardList, CalendarDays];
const featurePhotos = [diaryPhoto, measurementsPhoto, chartsPhoto, programsPhoto, calendarPhoto];

const yourBonuses = [
  { icon: boltIcon, tone: "brand", title: "+7 дней Premium", text: "за каждого приглашённого друга" },
  { icon: moneyIcon, tone: "success", title: "Скидка 5%", text: "пока друг активно пользуется подпиской" },
  { icon: trophyIcon, tone: "warning", title: "До 25% постоянной скидки", text: "максимум за 5 активных друзей" },
];

function Checklist({ items, size }: { items: string[]; size: number }) {
  return (
    <ul className="dopa-checklist">
      {items.map((item) => <li key={item}><CircleCheck size={size} aria-hidden="true" />{item}</li>)}
    </ul>
  );
}

function Hero() {
  return (
    <section className="dopa-container dopa-hero">
      <div className="dopa-hero-copy">
        <h1>Тренируйся осознанно. <span>Веди прогресс.</span> Получай результат.</h1>
        <p>Единая фитнес-экосистема с синхронизацией тренера и клиента, полной историей тренировок, аналитикой прогресса и системой мотивации в реальном времени.</p>
        <ProductAction destination="app" className="dopa-button" fallback={downloadLink}>Скачать приложение</ProductAction>
      </div>
      <HeroPhones />
    </section>
  );
}

function Audiences() {
  return (
    <section className="dopa-section">
      <div className="dopa-container">
        <h2>Для кого</h2>
        <div className="dopa-audience-grid">
          {audiences.map(({ id, tone, title, description, benefits, action }, index) => (
            <article key={id} id={id} tabIndex={-1} className="dopa-audience" data-tone={tone}>
              <div className="dopa-audience-photo"><img src={audiencePhotos[index]} width={1130} height={560} alt="" loading="lazy" decoding="async" /></div>
              <div className="dopa-audience-body">
                <h3>{title}</h3>
                <p>{description}</p>
                <Checklist items={benefits} size={15} />
                <ProductAction destination="signup" className="dopa-button dopa-button-medium" fallback={downloadLink}>
                  {action}<ArrowRight size={15} aria-hidden="true" />
                </ProductAction>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

function Features() {
  const [role, setRole] = useState<Role>("self");
  const [active, setActive] = useState(0);

  return (
    <section id="features" tabIndex={-1} className="dopa-section" data-role={role}>
      <div className="dopa-container">
        <h2 className="dopa-title-large">Всё, что нужно для тренировок</h2>
        <p className="dopa-lead">Инструменты, которые заменят таблицы и разрозненные приложения</p>
        <RoleToggle label="Возможности для" value={role} onChange={(next) => { setRole(next); setActive(0); }} options={{
          self: { title: "Тренирующийся", note: "Дневник · Замеры · Прогресс · Программы", photo: diaryPhoto },
          trainer: { title: "Тренер", note: "Всё выше + Клиенты · Программы · Контроль", photo: trainerPhoto },
        }} />
        <div className="dopa-features">
          <ol>
            {features.map(({ title, highlight, text, trainer }, index) => {
              const Icon = featureIcons[index];
              const open = active === index;
              return (
                <li key={title} data-active={open}>
                  <button type="button" aria-expanded={open} aria-controls={`dopa-feature-${index}`} onClick={() => setActive(index)}>
                    <span className="dopa-feature-number" aria-hidden="true">0{index + 1}</span>
                    <span className="dopa-feature-icon"><Icon size={18} aria-hidden="true" /></span>
                    <span className="dopa-feature-title">{title}</span>
                    {open && <span className="dopa-feature-highlight">{highlight}</span>}
                  </button>
                  <div id={`dopa-feature-${index}`} hidden={!open}>
                    <p>{text}</p>
                    {role === "trainer" && <p className="dopa-feature-trainer">{trainer}</p>}
                  </div>
                </li>
              );
            })}
          </ol>
          <div className="dopa-feature-photo">
            {featurePhotos.map((photo, index) => (
              <img key={photo} src={photo} alt="" data-active={active === index} loading="lazy" decoding="async" />
            ))}
            <span>0{active + 1} — {features[active].title}</span>
          </div>
        </div>
      </div>
    </section>
  );
}

function Journal() {
  return (
    <section className="dopa-section">
      <div className="dopa-container">
        <h2 className="dopa-title-small">Свежее в Журнале</h2>
        <Carousel label="Статьи журнала" perView={3}>
          {journal.map((article) => <ArticleCard key={article.title} {...article} />)}
        </Carousel>
      </div>
    </section>
  );
}

function Pricing() {
  const [role, setRole] = useState<Role>("self");
  const { plans, benefits } = premium[role];

  return (
    <section id="pricing" tabIndex={-1} className="dopa-section" data-role={role}>
      <div className="dopa-container">
        <h2>Простые и понятные тарифы</h2>
        <p className="dopa-lead">Начните бесплатно — потом решите, нужен ли Premium</p>
        <RoleToggle compact label="Тарифы для" value={role} onChange={setRole} options={{
          self: { title: "Клиент", note: "1 приложение", photo: programsPhoto },
          trainer: { title: "Тренер", note: "1 приложение · более 3 клиентов", photo: trainerPhoto },
        }} />
        <div className="dopa-plans">
          <article className="dopa-plan dopa-plan-free">
            <h3>Бесплатно</h3>
            <p className="dopa-plan-price"><strong>0 ₽</strong></p>
            <p className="dopa-plan-term">навсегда</p>
            <ProductAction destination="signup" className="dopa-button dopa-button-outline" fallback={downloadLink}>Начать бесплатно</ProductAction>
            <Checklist items={freeBenefits} size={13} />
          </article>
          {plans.map(({ title, price, perMonth, save, popular }) => (
            <article key={title} className={popular ? "dopa-plan dopa-plan-popular" : "dopa-plan"}>
              {popular && <span className="dopa-plan-badge">Популярный</span>}
              <h3>{title}</h3>
              <p className="dopa-plan-price"><strong>{price}</strong><span>{save}</span></p>
              <p className="dopa-plan-term">{perMonth}</p>
              <ProductAction destination="signup" className={popular ? "dopa-button" : "dopa-button dopa-button-quiet"} fallback={downloadLink}>Попробовать бесплатно</ProductAction>
              <Checklist items={benefits} size={13} />
            </article>
          ))}
        </div>
        <p className="dopa-plans-note">Оплата российской картой через ЮKassa / СБП. Отмена в любое время — без штрафов.</p>
      </div>
    </section>
  );
}

function Reviews() {
  return (
    <section className="dopa-section">
      <div className="dopa-container">
        <h2 className="dopa-title-center">Что говорят пользователи</h2>
        <Carousel label="Отзывы" perView={2}>
          {reviews.map(({ text, name, about }) => (
            <figure key={name} className="dopa-review">
              <div className="dopa-stars" role="img" aria-label="5 из 5">
                {[1, 2, 3, 4, 5].map((star) => <Star key={star} size={18} fill="currentColor" strokeWidth={0} aria-hidden="true" />)}
              </div>
              <blockquote>«{text}»</blockquote>
              <figcaption><span aria-hidden="true">{name[0]}</span><div><strong>{name}</strong><small>{about}</small></div></figcaption>
            </figure>
          ))}
        </Carousel>
      </div>
    </section>
  );
}

function Referral() {
  return (
    <section className="dopa-section">
      <div className="dopa-container">
        <div className="dopa-referral-title">
          <span className="dopa-pill"><img src={giftIcon} width={14} height={14} alt="" />Реферальная программа</span>
          <h2>Приглашайте друзей —<br /><span className="dopa-accent">тренируйтесь дольше</span></h2>
          <p>Поделитесь своей ссылкой с друзьями и получайте бонусы вместе.</p>
        </div>
        <div className="dopa-referral-grid">
          <article className="dopa-bonus" data-tone="success">
            <header><span><img src={giftIcon} width={17} height={17} alt="" /></span><div><h3>Ваш друг получает</h3><p>при регистрации по вашей ссылке</p></div></header>
            <div className="dopa-bonus-body">
              {friendBonuses.map(({ plan, bonus, share }) => (
                <div className="dopa-bonus-plan" key={plan}>
                  <strong>{plan}</strong><b>{bonus}</b><i aria-hidden="true"><i style={{ width: `${share}%` }} /></i>
                </div>
              ))}
              <p className="dopa-bonus-hint">Чем больше тариф, тем больше подарок другу.</p>
            </div>
          </article>
          <article className="dopa-bonus" data-tone="brand">
            <header><span><img src={boltIcon} width={17} height={17} alt="" /></span><div><h3>А вы получаете</h3><p>за каждого активного друга</p></div></header>
            <div className="dopa-bonus-body">
              {yourBonuses.map(({ icon, tone, title, text }) => (
                <div className="dopa-bonus-row" data-tone={tone} key={title}>
                  <span><img src={icon} width={18} height={18} alt="" /></span><div><strong>{title}</strong><p>{text}</p></div>
                </div>
              ))}
              <p className="dopa-bonus-terms">Скидка действует только пока приглашённый остаётся активным. При отмене — автоматически пересчитывается.</p>
              <ProductAction destination="referral" className="dopa-button dopa-button-medium" fallback={downloadLink}>
                Получить реферальную ссылку<ArrowRight size={15} aria-hidden="true" />
              </ProductAction>
            </div>
          </article>
        </div>
        <p className="dopa-referral-note">Приглашайте друзей, экономьте на подписке и <strong>достигайте целей вместе.</strong></p>
      </div>
    </section>
  );
}

function Faq() {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <section className="dopa-section">
      <div className="dopa-container">
        <h2 className="dopa-title-center">Часто задают</h2>
        <div className="dopa-faq">
          {faq.map(({ q, a }, index) => (
            <div key={q} data-open={open === index}>
              <h3>
                <button type="button" aria-expanded={open === index} aria-controls={`dopa-answer-${index}`} onClick={() => setOpen(open === index ? null : index)}>
                  {q}<ChevronDown size={18} aria-hidden="true" />
                </button>
              </h3>
              <p id={`dopa-answer-${index}`} hidden={open !== index}>{a}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

export function HomePage() {
  return (
    <div className="dopa-home">
      <Hero />
      <Audiences />
      <Features />
      <Journal />
      <Pricing />
      <Reviews />
      <Referral />
      <Faq />
    </div>
  );
}
