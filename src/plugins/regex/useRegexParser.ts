import { compileBinary } from "../workflow/binary";
import { signalKey } from "../workflow/generator";
import { useCallback, useRef, useState } from "react";
import type { Decoder } from "../workflow/graph";

export type Values = Record<string, number>;
export type ParsedBatch = { frame?: number; samples: Values[]; breaks?: number[]; unmatched: number; invalid: number; dropped: number; lostAlignment?: boolean };
export type PlotSample = { receivedAt?: number; sequence?: number; values: Values; breakBefore: boolean; breaks?: Set<string>; sync?: number; original?: Values };
export type Stats = { values: Values; history: PlotSample[]; matched: number; unmatched: number; invalid: number; dropped: number; lostAlignment?: boolean };
export type Forward = (source: string, bytes: number[], stats: Record<string, Stats>, previous: number) => void;
type Readers = Map<string, Map<string,(bytes:number[],overrun:boolean)=>ParsedBatch>>;
export type Run = { readers: Readers; rules: Map<string, Rules>; stats: Record<string, Stats>; sequence: number; forward?: Forward };
export function sourceKey(port: string, direction: "RX" | "TX") { return port + " " + direction; }
export function statsKey(source: string, decoder: string) { return source + "/" + decoder; }
type Rules = Record<string, Decoder & { revision: number }>;
const empty: Stats = { values: {}, history: [], matched: 0, unmatched: 0, invalid: 0, dropped: 0 };

export function useRegexParser() {
  const current = useRef<Run | null>(null);
  const revision = useRef(0);
  const [rule, setRule] = useState<Run | null>(null);
  const [stats, setStats] = useState<Record<string, Stats>>({});

  const repaint = useRef<number | undefined>(undefined);
  function enable(decoders: Record<string, Decoder>, sources: Map<string, string>, forward?: Forward, binary = new Map<string,string>()) {
    const version = ++revision.current;
    const rules = new Map<string, Rules>();
    for (const [id, spec] of Object.entries(decoders)) {
      const source = sources.get(id)!;
      if (!rules.has(source)) rules.set(source, Object.create(null));
      rules.get(source)![id] = { ...spec, revision: version };
    }
    for (const source of sources.values()) if (!rules.has(source)) rules.set(source, Object.create(null));
    const readers: Readers = new Map();
    for (const [id,config] of binary) {
      const source=sources.get(id);
      if (!source) continue;
      if (!readers.has(source)) readers.set(source,new Map());
      readers.get(source)!.set(id,compileBinary(config)!.stream());
    }
    window.clearTimeout(repaint.current);
    repaint.current=undefined;
    const next: Run = { readers, rules, stats: {}, sequence: 0, forward };
    current.current = next;
    setRule(next);
    setStats({});
  }

  function stop() {
    window.clearTimeout(repaint.current);
    repaint.current=undefined;
    if (current.current) setStats(current.current.stats);
    current.current = null;
    setRule(null);
  }

  const accept = useCallback((requested: Run | null, source: string, outputs?: Record<string, ParsedBatch>, receivedAt = Date.now(), bytes: number[] = [], overrun=false) => {
    const rules = requested?.rules.get(source);
    if (!requested || !rules || current.current !== requested) return;
    const readers=requested.readers.get(source);
    const batches=Object.entries(outputs ?? {});
    if (readers && (bytes.length || overrun)) {
      for (const [id,read] of readers) batches.push([id,read(bytes,overrun)]);
    }
    const changed = batches.filter(([id, b]) => (Object.hasOwn(rules, id) || readers?.has(id) || source === signalKey(id))
      && (b.samples.length || b.invalid || b.unmatched || b.dropped));
    // Consume each native batch once, even when React batches several renders.
    const previousSequence = requested.sequence;
    if (changed.length) {
      const previous = requested.stats;
      const next = { ...previous };
      for (const [id, batch] of changed) {
        const key = statsKey(source, id);
        const old = previous[key] ?? empty;
        const gaps = new Set(batch.breaks);
        const rows = batch.samples.map((values, i) => ({ values, original:batch.frame === undefined ? undefined : {frame:batch.frame}, receivedAt, sequence: ++requested.sequence, breakBefore: gaps.has(i) }));
        next[key] = {
          values: Object.fromEntries([Object.entries(old.values), ...batch.samples.map(Object.entries)].flat()),
          history: rows.length ? old.history.concat(rows).slice(-512) : old.history,
          matched: old.matched + rows.length, invalid: old.invalid + batch.invalid,
          lostAlignment: batch.lostAlignment,
          dropped: old.dropped + batch.dropped, unmatched: old.unmatched + batch.unmatched,
        };
      }
      requested.stats = next;
      // Publish only the latest bounded snapshot. Forwarding below still sees every batch.
      repaint.current ??= window.setTimeout(()=>{
        repaint.current=undefined;
        if (current.current===requested) setStats(requested.stats);
      },40);
    }
    if (bytes.length || previousSequence !== requested.sequence) {
      requested.forward?.(source, bytes, requested.stats, previousSequence);
    }
  }, []);
  return { current, rule, stats, enable, stop, accept };
}
