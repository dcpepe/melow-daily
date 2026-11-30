import { addDays, ymd } from "./dates";

// Parses the quick-add box, e.g. "Call Nordvolt CFO fri p1 #sales @alex".
// Pure function so it can run as you type and be unit tested.

export type Person = { id: string; email: string; name: string | null };

export type ParsedQuickAdd = {
  title: string;
  due: string | null; // YYYY-MM-DD
  priority: "P0" | "P1" | "P2" | null;
  tags: string[];
  ownerIds: string[];
};

const WEEKDAYS: Record<string, number> = {
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2,
  wed: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5, sat: 6, saturday: 6,
};

function nextWeekday(today: Date, target: number) {
  const diff = (target - today.getDay() + 7) % 7;
  return addDays(today, diff === 0 ? 7 : diff);
}

function matchPerson(handle: string, people: Person[]) {
  const h = handle.toLowerCase();
  return people.find((p) => {
    const local = p.email.split("@")[0].toLowerCase();
    const first = (p.name || "").split(/\s+/)[0].toLowerCase();
    return h === local || (first !== "" && h === first);
  });
}

export const DEFAULT_TAGS = ["Sales", "Outreach", "Ops", "Admin", "B2G"];

/** Reuses an existing tag whatever its case (#ops -> Ops); new tags get a capital first letter. */
export function canonicalTag(raw: string, known: string[] = []) {
  const t = raw.trim().replace(/^#/, "");
  if (!t) return "";
  const match = [...DEFAULT_TAGS, ...known].find((k) => k.toLowerCase() === t.toLowerCase());
  return match ?? t[0].toUpperCase() + t.slice(1);
}

export function parseQuickAdd(
  text: string,
  today: Date,
  people: Person[],
  knownTags: string[] = [],
): ParsedQuickAdd {
  const out: ParsedQuickAdd = { title: "", due: null, priority: null, tags: [], ownerIds: [] };
  const words: string[] = [];
  const tokens = text.trim().split(/\s+/).filter(Boolean);

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const l = tok.toLowerCase();
    const nextL = tokens[i + 1]?.toLowerCase();

    if (l === "today" || l === "tod") out.due = ymd(today);
    else if (l === "tomorrow" || l === "tmrw" || l === "tmr") out.due = ymd(addDays(today, 1));
    else if (l === "next" && nextL === "week") {
      out.due = ymd(nextWeekday(today, 1));
      i++;
    } else if (Object.prototype.hasOwnProperty.call(WEEKDAYS, l)) {
      out.due = ymd(nextWeekday(today, WEEKDAYS[l]));
    } else if (/^in\b/.test(l) && /^\d+d$/.test(nextL || "")) {
      out.due = ymd(addDays(today, parseInt(nextL!, 10)));
      i++;
    } else if (/^p[0-2]$/.test(l)) {
      out.priority = l.toUpperCase() as ParsedQuickAdd["priority"];
    } else if (/^#[\p{L}\p{N}_-]+$/u.test(tok)) {
      const t = canonicalTag(tok, knownTags);
      if (!out.tags.includes(t)) out.tags.push(t);
    } else if (/^@[\p{L}\p{N}._-]+$/u.test(tok) && matchPerson(tok.slice(1), people)) {
      const p = matchPerson(tok.slice(1), people)!;
      if (!out.ownerIds.includes(p.id)) out.ownerIds.push(p.id);
    } else {
      words.push(tok);
    }
  }
  out.title = words.join(" ");
  return out;
}
