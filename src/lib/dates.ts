// Due dates are calendar days ("2026-12-04"), stored as Postgres DATE and
// passed around as YYYY-MM-DD strings so time zones never shift them.

export function ymd(d: Date) {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

export function addDays(d: Date, n: number) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

export function parseYmd(s: string) {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** Whole days from today to the given date (negative when overdue). */
export function daysFromToday(due: string, today = new Date()) {
  const a = parseYmd(ymd(today)).getTime();
  const b = parseYmd(due).getTime();
  return Math.round((b - a) / 86_400_000);
}

export function dueLabel(due: string | null, today = new Date()) {
  if (!due) return "No date";
  const n = daysFromToday(due, today);
  if (n < 0) return n === -1 ? "1 day overdue" : `${-n} days overdue`;
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  return parseYmd(due).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

/** DB DATE column value -> "YYYY-MM-DD" (DATE comes back as UTC midnight). */
export function dateToYmd(d: Date | null) {
  return d ? d.toISOString().slice(0, 10) : null;
}

/** "YYYY-MM-DD" -> value for a DB DATE column. */
export function ymdToDate(s: string | null | undefined) {
  if (!s) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error(`Bad date: ${s}`);
  return new Date(`${s}T00:00:00.000Z`);
}
