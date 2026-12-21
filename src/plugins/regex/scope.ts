import type { PlotSample } from "./useRegexParser";

export function timeWindow(times: number[], division: number, back: number) {
  const last = times.at(-1) ?? 0, first = times[0] ?? last;
  const span = division ? 10 * division : last - first || 10;
  const limit = Math.max(0, last - first - span);
  const end = !division && first === last ? last + span / 2 : last - Math.max(0, Math.min(limit, back));
  return { start: end - span, end, span, limit };
}

export function range(rows: PlotSample[], selected: Set<string>) {
  let min = Infinity, max = -Infinity;
  for (const row of rows) for (const [name, value] of Object.entries(row.values)) {
    if (!selected.has(name)) continue;
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  if (min > max) return;
  const center = min / 2 + max / 2;
  const step = (max / 7 - min / 7) || Math.abs(center) / 8 || 1;
  const unit = Math.pow(10, Math.floor(Math.log10(step))) || Number.MIN_VALUE;
  const div = ([1, 2, 2.5, 5, 10].find(n => n * unit >= step) ?? 10) * unit;
  // Prefer round tick labels when the data still fits with a small margin.
  const rounded = Math.round(center / div) * div;
  const fits = Number.isFinite(rounded) && Math.max(max - rounded, rounded - min) / div <= 3.9;
  return { center: fits ? rounded : center, div };
}

export function nearest(times: number[], target: number) {
  let lo = 0, hi = times.length - 1;
  while (lo < hi) {
    const mid = (hi + lo) >> 1;
    if (times[mid]! < target) lo = mid + 1;
    else hi = mid;
  }
  return lo && target - times[lo - 1]! < times[lo]! - target ? times[lo - 1]! : times[lo]!;
}

export type Vertical = { center: number; div: number };
export type ChannelStyle = { color?: string; axis?: Vertical };

export function readStyles(key: string) {
  const styles = new Map<string, ChannelStyle>();
  try {
    const items = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(items)) return styles;
    for (const item of items.slice(-256)) {
      if (!Array.isArray(item) || typeof item[0] !== "string") continue;
      const [name, value] = item;
      const {color, axis} = value ?? {};
      const entry: ChannelStyle = {};
      if (typeof color === "string" && /^#[a-f0-9]{6}$/i.test(color)) entry.color = color;
      if (axis && Number.isFinite(axis.center) && Number.isFinite(axis.div) && axis.div > 0)
        entry.axis = { center: axis.center, div: axis.div };
      styles.set(name,entry);
    }
  } catch { /* Ignore invalid or unavailable local preferences. */ }
  return styles;
}

// Position is a fraction measured down from the top.
export function screenY(value: number, axis: Vertical) {
  return .5 - (value / 8 - axis.center / 8) / axis.div;
}

export function zoomY(axis: Vertical, factor: number, anchor = .5): Vertical {
  const div = axis.div * factor;
  const center = axis.center + (.5-anchor)*8*(axis.div-div);
  return div > 0 && Number.isFinite(div) && Number.isFinite(center) ? {center, div} : axis;
}

export function selectWindow(first:number,last:number,start:number,end:number,edge:"left"|"right"|"both",delta:number,precision=1) {
  const full = last-first;
  if (full<=0) return {division:0,back:0};
  const min = Math.min(full,Math.max(full/100000, Math.min(precision,full)));
  let a=Math.max(first,Math.min(last-min,start)), b=Math.min(last,Math.max(a+min,end));
  if (edge==="left") a=Math.max(first,Math.min(b-min,a+delta));
  if (edge==="right") b=Math.min(last,Math.max(a+min,b+delta));
  if (edge==="both") {
    const shift=Math.min(last-b,Math.max(first-a,delta));
    a+=shift;
    b+=shift;
  }
  return {division:a===first && b===last ? 0 : (b-a)/10,back:last-b};
}

export function zoomTime(times: number[], start: number, span: number, factor: number, anchor: number) {
  const full = times.at(-1)! - times[0]!;
  if (full <= 0 || span * factor >= full) return { division: 0, back: 0 };
  const next = Math.max(Math.min(1, full), span * factor);
  const back = times.at(-1)! - start - (span*anchor + next*(1-anchor));
  return { division: next/10, back: Math.max(0, Math.min(full-next,back)) };
}
