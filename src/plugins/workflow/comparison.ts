import { statsKey, type PlotSample, type Stats, type Values } from "../regex/useRegexParser";
import { inputName, type Route } from "./graph";
import { calculate } from "./calculation";

export type Stream = Pick<Stats, "matched" | "history" | "values"> & {
  label: string;
  skipped?: number;
  ambiguous?: boolean;
  byTime?: boolean;
};

function keyOf(row: PlotSample, field: string) {
  const key = field === "sync" && row.sync !== undefined ? row.sync
    : Object.hasOwn(row.values, field) ? row.values[field] : row.original?.[field];
  return key !== undefined && Number.isFinite(key) && Math.abs(key) <= Number.MAX_SAFE_INTEGER ? key : undefined;
}

// Index only the bounded decoder windows. Repeated keys are ambiguous, even if
// the duplicates arrived in separate IPC batches. Never fall back to row position.
function pair(streams: Stream[], keys: string[]) {
  let ambiguous = false;
  const indexes = streams.map((stream, i) => {
    const byKey = new Map<number, PlotSample | null>();
    for (const row of stream.history) {
      const key = keyOf(row, keys[i]!);
      if (key === undefined) continue;
      if (byKey.has(key)) {
        ambiguous = true;
        byKey.set(key, null);
      } else byKey.set(key, row);
    }
    return byKey;
  });
  const groups: { sync: number; rows: PlotSample[]; gap: boolean }[] = [];
  let gap = false;
  const allKeys = new Set(indexes.flatMap(index => [...index.keys()]));
  for (const sync of [...allKeys].sort((a,b) => a - b)) {
    const rows = indexes.map(index => index.get(sync));
    if (rows.every((row): row is PlotSample => !!row)) {
      groups.push({ sync, rows, gap });
      gap = false;
    } else gap = true;
  }
  const skipped = streams.reduce((total, stream) => total + stream.history.length - groups.length, 0);
  return { groups, skipped, ambiguous };
}

function project(row: PlotSample, field?: string): PlotSample {
  if (!field) return row;
  return { ...row, original: row.values,
    values: Object.hasOwn(row.values, field) ? { [field]: row.values[field]! } : {} };
}

function operands(rows: PlotSample[]) {
  if (rows.length === 1) return rows[0]!.values;
  const values: Values = Object.create(null);
  const unique = new Map<string, number | null>();
  rows.forEach((row, i) => {
    for (const [field, value] of Object.entries(row.values)) {
      values[inputName(i) + "." + field] = value;
      unique.set(field, unique.has(field) ? null : value);
    }
  });
  for (const [field, value] of unique) if (value !== null && !Object.hasOwn(values, field)) values[field] = value;
  return values;
}

// Independent inputs share a clock, not a join. Select the field while
// building each point to avoid copying the entire decoder window per wire.
function receivedPlot(
  label: string,
  inputs: string[],
  selected: Route["selected"],
  results: Map<string, Stream>,
): Stream {
  const history: PlotSample[] = [];
  const values: Values = Object.create(null);
  inputs.forEach((id, i) => {
    const stream = results.get(id);
    if (!stream) return;
    const prefix = (inputs.length > 1 ? inputName(i) + " · " : "") + stream.label + " · ";
    const field = selected[i];
    for (const sample of stream.history) {
      const point: Values = Object.create(null);
      if (field) {
        if (Object.hasOwn(sample.values, field)) point[prefix + field] = sample.values[field]!;
      } else {
        for (const [key, value] of Object.entries(sample.values)) point[prefix + key] = value;
      }
      history.push({
        values: point,
        receivedAt: sample.receivedAt,
        sync: sample.receivedAt,
        breakBefore: sample.breakBefore,
      });
    }
  });
  history.sort((a, b) => (a.sync ?? 0) - (b.sync ?? 0));
  for (const row of history) Object.assign(values, row.values);
  return { label, values, history, matched: history.length, byTime: true };
}

export function evaluate(routes: Route[], sources: Map<string, string>, stats: Record<string, Stats>, after?:number) {
  const results = new Map<string, Stream>();
  for (const { node, source, inputs, keys, selected, calculation, origin } of routes) {
    if (source) {
      const label = sources.get(node.id)!;
      const data = stats[statsKey(label, node.id)];
      if (data) results.set(node.id, { ...data, label });
      continue;
    }
    if (node.kind === "plot" && node.config === "received") {
      results.set(node.id, receivedPlot(node.id, inputs, selected, results));
      continue;
    }
    const streams = inputs.map((id, i) => {
      const stream = results.get(id);
      const field = selected[i];
      return field && stream ? { ...stream, history: stream.history.map(row => project(row, field)) } : stream;
    });
    if (!streams.every((s): s is Stream => !!s)) continue;
    const multi = streams.length > 1;
    const first = streams[0]!;
    // Several pins on the very same regex always share a capture row.
    // Only independently sampled inputs need a frame/timestamp join.
    const together = multi && ((node.kind === "frame" && !!origin) || inputs.every((id,i) => id === inputs[0] && !!selected[i]));
    const keyed = (multi && !together) || (node.kind === "plot" && node.config === "key" && !first.history.some(row => row.sync !== undefined));
    const { groups, skipped, ambiguous } = keyed ? pair(streams, keys)
      : { groups: first.history.map((row,i) => ({ rows: streams.map(s => s.history[i]!), sync: row.sync, gap: false })),
          skipped: first.skipped, ambiguous: first.ambiguous };
    const values: Values = Object.create(null);
    // Frames are terminal values. Compute fields only for newly completed
    // groups when forwarding, retaining full histories for downstream math.
    const needed = node.kind==="frame" && after!==undefined
      ? groups.filter(g=>g.rows.some(row=>(row.sequence??0)>after)) : groups;
    const history = needed.map(({ rows, sync, gap }): PlotSample => {
      const row: PlotSample = { values: Object.create(null), sync,
        receivedAt: Math.max(...rows.map(r => r.receivedAt ?? 0)),
        sequence: Math.max(...rows.map(r => r.sequence ?? 0)), breakBefore: gap || rows.some(r => r.breakBefore) };
      if (node.kind === "plot") {
        rows.forEach((sample, i) => {
          const prefix = (multi ? inputName(i) + " · " : "") + streams[i]!.label + " · ";
          for (const [key, value] of Object.entries(sample.values)) row.values[prefix + key] = value;
        });
      } else if (node.kind === "frame") {
        row.values = operands(rows);
      } else if (calculation) {
        if (!multi || together) row.original = rows[0]!.original ?? rows[0]!.values;
        row.values = calculate(calculation, operands(rows));
      }
      Object.assign(values, row.values);
      return row;
    });
    const label = multi ? inputs.map((_,i) => inputName(i)).join("+") : first.label;
    results.set(node.id, { history, values, matched: multi ? history.length : first.matched, label, skipped, ambiguous });
  }
  return results;
}
