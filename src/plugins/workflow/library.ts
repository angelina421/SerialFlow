import { compileFrame } from "./frame";
import { readSignal } from "./generator";
import { parseCalculation } from "./calculation";
import { validName, plugins, type Plugin } from "./graph";

export type Preset = { kind: Plugin; name: string; config: string };
export type Entry = { kind: Plugin | "source" | "send" | "command"; preset?: Preset };
export const libraryKey = "serialflow.plugins.v1";
export const capacity = 64;

// Copy only supported node parameters. A file cannot supply edges, IDs or execution state.
function parsePreset(value: unknown): Preset {
  if (!value || typeof value !== "object") throw Error();
  const { kind, name, config } = value as Preset;
  if (!plugins.includes(kind) || !validName(name) || typeof config !== "string"
    || config.includes("\0") || config.length > 2048 || (kind !== "plot" && !config.trim())) throw Error();
  const size = new TextEncoder().encode(config).length;
  if ((kind === "frame" && !compileFrame(config, ["sample"])) || (kind === "generator" && !readSignal(config)) || (kind === "regex" && size > 1024)
    || (kind === "calculate" && !parseCalculation(config))
    || (kind === "plot" && config !== "")) throw Error();
  return { name: name.trim(), kind, config };
}

export async function readPreset(file: File): Promise<Preset> {
  if (!file.size || file.size > 16384 || !/\.json$/i.test(file.name)) throw Error();
  const source = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  return parsePreset(JSON.parse(source));
}

export function loadLibrary(): Preset[] {
  const data: unknown = JSON.parse(localStorage.getItem(libraryKey) ?? "[]");
  if (!Array.isArray(data) || data.length > capacity) throw Error();
  const entries = data.filter(p => p?.kind !== "array" && p?.kind !== "python").map(parsePreset);
  if (new Set(entries.map(p => p.name.toLowerCase())).size !== entries.length) throw Error();
  return entries;
}
