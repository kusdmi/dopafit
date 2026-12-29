import type { CSSProperties } from "react";

const exercises = [
  { name: "Жим лёжа", sets: "4×8 · 90 кг", done: true },
  { name: "Жим гантелей", sets: "3×12 · 28 кг", done: true },
  { name: "Разводка", sets: "3×15 · 16 кг", done: false },
  { name: "Трицепс блок", sets: "4×12 · 25 кг", done: false },
  { name: "Французский жим", sets: "3×10 · 30 кг", done: false },
];

const clients = [
  { name: "Алексей М.", note: "Push сегодня", active: true, progress: 85 },
  { name: "Марина К.", note: "Rest день", active: false, progress: 72 },
  { name: "Иван С.", note: "Pull завтра", active: true, progress: 91 },
  { name: "Анна Р.", note: "Замеры сегодня", active: false, progress: 60 },
  { name: "Дмитрий В.", note: "Нет программы", active: false, progress: 0 },
];

const bars = [45, 52, 48, 62, 58, 75, 68, 80, 72, 88, 82, 95];

export function HeroPhones() {
  return (
    <div className="dopa-phones" role="img" aria-label="Три экрана приложения: тренировка, прогресс и список клиентов">
      <div className="dopa-phones-stage" aria-hidden="true">
        <div className="dopa-phone dopa-phone-left">
          <b>Тренировка</b><small>Push · Сегодня</small>
          {exercises.map(({ name, sets, done }) => (
            <div key={name} className="dopa-phone-row" data-done={done}>
              <i className="dopa-phone-check" /><span><strong>{name}</strong><small>{sets}</small></span>
            </div>
          ))}
          <div className="dopa-phone-split"><small>Выполнено</small><small className="dopa-accent">2 / 5</small></div>
          <div className="dopa-phone-progress" />
        </div>

        <div className="dopa-phone dopa-phone-right">
          <b>Клиенты</b><small>8 активных</small>
          {clients.map(({ name, note, active, progress }, index) => (
            <div key={name} className="dopa-phone-row">
              <i className="dopa-phone-avatar" style={{ "--hue": index * 47 + 20 } as CSSProperties}>{name[0]}</i>
              <span><strong>{name}</strong><small className={active ? "dopa-accent" : undefined}>{note}</small></span>
              {progress > 0 && <em>{progress}%</em>}
            </div>
          ))}
          <div className="dopa-phone-summary"><small>Средний прогресс</small><b className="dopa-accent">76%</b></div>
        </div>

        <div className="dopa-phone dopa-phone-center">
          <div className="dopa-phone-split"><span><b>Прогресс</b><small>Июнь 2026</small></span><i className="dopa-phone-dot" /></div>
          <div className="dopa-phone-card">
            <small>Жим лёжа, кг</small>
            <div className="dopa-phone-bars">{bars.map((value, index) => <i key={index} style={{ height: `${(value / 95) * 100}%` }} />)}</div>
            <div className="dopa-phone-split">{["Янв", "Мар", "Май", "Июн"].map((month) => <small key={month}>{month}</small>)}</div>
          </div>
          <div className="dopa-phone-stats">
            <div className="dopa-phone-card"><small>Тренировок</small><b>24</b><em>+3</em></div>
            <div className="dopa-phone-card"><small>Вес, кг</small><b>82.4</b><em>-1.2</em></div>
          </div>
          <div className="dopa-phone-card">
            <small>Замеры тела</small>
            <svg width="100%" height="38" viewBox="0 0 192 38" preserveAspectRatio="none">
              <path d="M0,34 L28,28 L56,24 L84,19 L112,16 L140,11 L168,7 L192,4 L192,38 L0,38 Z" fill="#ff7003" fillOpacity="0.14" />
              <path d="M0,34 L28,28 L56,24 L84,19 L112,16 L140,11 L168,7 L192,4" fill="none" stroke="#ff7003" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </div>
          <div className="dopa-phone-row"><i className="dopa-phone-square" /><span><strong>Жим лёжа</strong><small>4×8 · 95 кг · +5 кг</small></span></div>
        </div>
      </div>
    </div>
  );
}
