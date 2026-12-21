import type { ParsedBatch, Run, Values, useRegexParser } from "../regex/useRegexParser";

export const waves = ["sine","square","triangle","saw","noise","constant"] as const;
export type Signal = {
  field: string; wave: typeof waves[number]; frequency: number; amplitude: number; offset: number; interval: number;
};
export const defaultSignal: Signal = { field:"Temp", wave:"sine", frequency:1, amplitude:5, offset:25, interval:20 };

export function readSignal(config: string): Signal | undefined {
  try {
    const s: Signal = JSON.parse(config);
    if (typeof s.field !== "string" || !/^[\p{L}_][\p{L}\p{N}_]{0,47}$/u.test(s.field)
      || !waves.includes(s.wave) || !Number.isInteger(s.interval) || s.interval < 10 || s.interval > 10000
      || !Number.isFinite(s.frequency) || s.frequency < 0 || s.frequency > 50
      || !Number.isFinite(s.amplitude) || s.amplitude < 0 || s.amplitude > 1e9
      || !Number.isFinite(s.offset) || Math.abs(s.offset)>1e9) return;
    return s;
  } catch { return; }
}

export function sample(s: Signal, elapsed: number) {
  const phase = (elapsed * s.frequency / 1000) % 1;
  const wave = s.wave === "sine" ? Math.sin(2*Math.PI*phase)
    : s.wave === "square" ? (phase < .5 ? 1 : -1)
    : s.wave === "triangle" ? 1 - Math.abs(phase*4 - 2)
    : s.wave === "saw" ? phase*2-1 : s.wave === "noise" ? 2*Math.random()-1 : 0;
  return Number((s.offset + s.amplitude*wave).toFixed(6));
}

export const signalKey = (id: string) => "signal/" + id;

// Only an explicitly started run owns a timer. Skip delayed ticks rather than
// replaying missed data to a transmitter. Never overlap native preview requests.
export function generateSignal(run: Run, id: string, signal: Signal, accept: ReturnType<typeof useRegexParser>["accept"]) {
  const source = signalKey(id);
  const rules = Object.entries(run.rules.get(source) ?? {});
  const origin = performance.now();
  let stopped = false, timer = 0, frame = 0;
  async function tick() {
    const now = performance.now(), stamp = Date.now();
    const value = sample(signal, now-origin);
    const outputs: Record<string, ParsedBatch> = Object.create(null);
    const batch = (samples: Values[]) => ({samples, unmatched: samples.length ? 0 : 1, invalid:0, dropped:0});
    outputs[id] = {...batch([{[signal.field]:value}]), frame:frame++};
    const line = signal.field + "=" + value;
    for (const [key, {pattern}] of rules) {
      try {
        const values = await window.__TAURI__!.core.invoke<Values|null>("regex_preview", {pattern,line,kind:"regex"});
        outputs[key] = {...batch(values ? [values] : []), frame: frame-1};
      } catch { outputs[key] = { samples:[], unmatched:0, invalid:1, dropped:0 }; }
      if (stopped) return;
    }
    accept(run,source,outputs,stamp);
    if (!stopped) timer = window.setTimeout(tick,Math.max(1,signal.interval-(performance.now()-now)));
  }
  timer = window.setTimeout(tick,0);
  return () => { stopped=true; window.clearTimeout(timer); };
}
