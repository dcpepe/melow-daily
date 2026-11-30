import type { Owner } from "@/lib/board";
import { daysFromToday, dueLabel, parseYmd } from "@/lib/dates";

export function firstName(p: Pick<Owner, "name" | "email">) {
  return p.name?.split(/\s+/)[0] || p.email.split("@")[0];
}

export function initials(p: Pick<Owner, "name" | "email">) {
  return firstName(p).slice(0, 1).toUpperCase();
}

export function Chip({
  on,
  onClick,
  children,
  disabled,
}: {
  on: boolean;
  onClick: () => void;
  children: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={on}
      className={
        "rounded-full border px-2.5 py-1 text-[13px] disabled:opacity-50 " +
        (on ? "border-gold bg-gold-bg font-bold text-gold-dark" : "border-line bg-white text-[#333] hover:border-line-2")
      }
    >
      {children}
    </button>
  );
}

/** Due-date pill: red when overdue, gold for today, quiet otherwise. */
export function DuePill({ due, todayYmd }: { due: string; todayYmd: string }) {
  const today = parseYmd(todayYmd);
  const n = daysFromToday(due, today);
  const cls =
    n < 0
      ? "bg-danger-bg font-bold text-danger"
      : n === 0
        ? "bg-gold-bg font-bold text-gold-dark"
        : "border border-line text-[#333]";
  return <span className={"rounded px-1.5 text-[12px] " + cls}>{dueLabel(due, today)}</span>;
}
