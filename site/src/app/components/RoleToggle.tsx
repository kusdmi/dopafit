import athleteIcon from "../../assets/icons/person-lifting-weights.svg";
import trainerIcon from "../../assets/icons/man-teacher.svg";

export type Role = "self" | "trainer";
export interface RoleOption { title: string; note: string; photo: string }

const icons = { self: athleteIcon, trainer: trainerIcon };

export function RoleToggle({ label, value, onChange, options, compact = false }: {
  label: string;
  value: Role;
  onChange: (role: Role) => void;
  options: Record<Role, RoleOption>;
  compact?: boolean;
}) {
  return (
    <div className={compact ? "dopa-role dopa-role-compact" : "dopa-role"} role="group" aria-label={label}>
      {(["self", "trainer"] as const).map((role) => {
        const { title, note, photo } = options[role];
        const active = value === role;
        return (
          <button key={role} type="button" data-role={role} aria-pressed={active} onClick={() => onChange(role)}>
            <img className="dopa-role-photo" src={photo} alt="" loading="lazy" decoding="async" />
            <span className="dopa-role-head">
              <span className="dopa-role-icon"><img src={icons[role]} width={20} height={20} alt="" /></span>
              <span><strong>{title}</strong>{active && <small>{note}</small>}</span>
            </span>
            {active ? <span className="dopa-role-chosen">Выбрано</span> : <span className="dopa-role-hint">Нажмите, чтобы выбрать</span>}
          </button>
        );
      })}
    </div>
  );
}
