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
        "rounded-full px-2.5 py-1 text-[13px] disabled:opacity-50 " +
        (on ? "bg-acc-bg font-bold text-acc-ink" : "bg-chip text-muted hover:text-ink")
      }
    >
      {children}
    </button>
  );
}

/** Due-date pill: red when overdue, accent for today, quiet otherwise. */
export function DuePill({ due, todayYmd }: { due: string; todayYmd: string }) {
  const today = parseYmd(todayYmd);
  const n = daysFromToday(due, today);
  const cls = n < 0 ? "bg-chip text-danger" : n === 0 ? "bg-acc-bg text-acc-ink" : "bg-chip text-muted";
  return <span className={"rounded-full px-2 text-[12px] whitespace-nowrap " + cls}>{dueLabel(due, today)}</span>;
}

/** Status circle, one per board column (Linear style). */
export function StatusRing({ status, className = "" }: { status: string; className?: string }) {
  const base = "inline-block h-[14px] w-[14px] shrink-0 rounded-full ";
  const look: Record<string, string> = {
    inbox: "border-[1.5px] border-dashed border-faint",
    todo: "border-[1.5px] border-[#c3c9d3]",
    doing: "border-[1.5px] border-acc bg-[conic-gradient(var(--color-acc)_0_50%,transparent_50%)]",
    waiting: "border-[1.5px] border-dotted border-wait",
    review: "border-[1.5px] border-rev bg-[conic-gradient(var(--color-rev)_0_75%,transparent_75%)]",
    done: "border-[1.5px] border-acc bg-acc",
    late: "border-[1.5px] border-danger",
    suggestion: "border-[1.5px] border-dashed border-acc",
  };
  return <span aria-hidden className={base + (look[status] ?? look.todo) + " " + className} />;
}

const ICONS: Record<string, React.ReactNode> = {
  today: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M8 4.5V8l2.5 1.5" />
    </>
  ),
  board: (
    <>
      <rect x="2" y="2.5" width="3.5" height="11" rx="1" />
      <rect x="6.5" y="2.5" width="3.5" height="7" rx="1" />
      <rect x="11" y="2.5" width="3" height="9" rx="1" />
    </>
  ),
  archive: (
    <>
      <rect x="2" y="3" width="12" height="3" rx="1" />
      <path d="M3 6v7h10V6M6.5 9h3" />
    </>
  ),
  plug: <path d="M6 2v3M10 2v3M4.5 5h7v2.5A3.5 3.5 0 0 1 8 11a3.5 3.5 0 0 1-3.5-3.5zM8 11v3" />,
  email: (
    <>
      <rect x="2" y="3.5" width="12" height="9" rx="1.5" />
      <path d="m2.5 4.5 5.5 4 5.5-4" />
    </>
  ),
  meeting: (
    <>
      <rect x="2" y="3" width="12" height="11" rx="1.5" />
      <path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3" />
    </>
  ),
  crm: (
    <>
      <ellipse cx="8" cy="4" rx="5" ry="2" />
      <path d="M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4M3 8c0 1.1 2.2 2 5 2s5-.9 5-2" />
    </>
  ),
  check: <path d="M3 8.5 6.5 12 13 4.5" />,
  search: (
    <>
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5 14 14" />
    </>
  ),
  calendar: (
    <>
      <rect x="2" y="3" width="12" height="11" rx="1.5" />
      <path d="M2 6.5h12" />
    </>
  ),
};

/** 15px line icon. */
export function Icon({ name, className = "" }: { name: keyof typeof ICONS | string; className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden
      className={"h-[15px] w-[15px] shrink-0 fill-none stroke-current " + className}
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {ICONS[name] ?? ICONS.check}
    </svg>
  );
}
