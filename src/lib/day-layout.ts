// Places a day's timed events in a vertical column (like Google Calendar's
// day view): minutes from midnight in the user's time zone, side-by-side
// lanes for overlaps, and an hour range that always covers every event.

/** "YYYY-MM-DD" of an instant in a time zone. */
export function ymdInZone(d: Date, timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** Minutes since local midnight of an instant in a time zone (0..1439). */
export function minutesInZone(d: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return h * 60 + m;
}

export function hhmm(minutes: number) {
  const m = Math.max(0, Math.min(24 * 60, Math.round(minutes)));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

export type DayItem = { id: string; startMin: number; endMin: number };
export type PlacedItem<T extends DayItem> = T & { lane: number; lanes: number; top: number; height: number };

/**
 * Lanes: events that overlap share a cluster; each gets the first free lane,
 * and every event in a cluster is drawn 1/lanes wide.
 */
export function layoutDay<T extends DayItem>(
  items: T[],
  opts: { pxPerHour: number; minHour?: number; maxHour?: number; minHeight?: number },
) {
  const sorted = [...items].sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);
  const firstStart = sorted.length ? Math.min(...sorted.map((i) => i.startMin)) : Infinity;
  const lastEnd = sorted.length ? Math.max(...sorted.map((i) => i.endMin)) : -Infinity;
  const startHour = Math.min(opts.minHour ?? 8, Math.floor(firstStart / 60));
  const endHour = Math.max(opts.maxHour ?? 19, Math.min(24, Math.ceil(lastEnd / 60)));
  const ppm = opts.pxPerHour / 60;
  const minHeight = opts.minHeight ?? 22;

  const placed: PlacedItem<T>[] = [];
  let cluster: PlacedItem<T>[] = [];
  let clusterEnd = -1;
  let laneEnds: number[] = [];

  const closeCluster = () => {
    const lanes = Math.max(1, laneEnds.length);
    for (const p of cluster) p.lanes = lanes;
    cluster = [];
    laneEnds = [];
  };

  for (const item of sorted) {
    if (item.startMin >= clusterEnd) closeCluster();
    let lane = laneEnds.findIndex((end) => end <= item.startMin);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(item.endMin);
    } else {
      laneEnds[lane] = item.endMin;
    }
    const p: PlacedItem<T> = {
      ...item,
      lane,
      lanes: 1,
      top: (item.startMin - startHour * 60) * ppm,
      height: Math.max(minHeight, (Math.max(item.endMin, item.startMin + 15) - item.startMin) * ppm - 2),
    };
    cluster.push(p);
    placed.push(p);
    clusterEnd = Math.max(clusterEnd, item.endMin);
  }
  closeCluster();

  return {
    startHour,
    endHour,
    height: (endHour - startHour) * opts.pxPerHour,
    hours: Array.from({ length: endHour - startHour + 1 }, (_, i) => startHour + i),
    items: placed,
    /** y position for a minute-of-day, for the now-line. */
    y: (minute: number) => (minute - startHour * 60) * ppm,
  };
}
