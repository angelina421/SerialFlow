export const maxSendBytes = 4096;
export const endings = { none: "", lf: "\n", cr: "\r", crlf: "\r\n" } as const;

export type SendFormat = "text" | "hex";
export type Ending = keyof typeof endings;
export type BuildPayload = { bytes: number[] } | { error: "invalidHex" | "tooLong" | "empty" };
export type TrafficEntry = { id: number; direction: "rx" | "tx"; bytes: number[]; text: string; time: number };

export function buildPayload(input: string, format: SendFormat, ending: Ending): BuildPayload {
  if (format === "text") {
    if (!input && ending === "none") return { error: "empty" };
    const bytes = new TextEncoder().encode(input + endings[ending]);
    return bytes.length > maxSendBytes ? { error: "tooLong" } : { bytes: Array.from(bytes) };
  }

  const hex = input.replace(/\s/g, "");
  if (!hex) return { error: "empty" };
  if (hex.length > maxSendBytes * 2) return { error: "tooLong" };
  if (hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return { error: "invalidHex" };
  return {
    bytes: Array.from({ length: hex.length / 2 }, (_, index) =>
      Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)),
  };
}

export function displayText(value: string): string {
  return value.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, (character) =>
    "\\x" + character.charCodeAt(0).toString(16).padStart(2, "0").toUpperCase());
}

const byteLimit = 256 * 1024;
const rowLimit = 300;
const hexBytes = Array.from({ length: 256 }, (_, byte) =>
  byte.toString(16).padStart(2, "0").toUpperCase());

export type TrafficBuffer = {
  entries: TrafficEntry[];
  totals: Record<TrafficEntry["direction"], number>;
};

export function emptyTraffic(): TrafficBuffer {
  return { entries: [], totals: { rx: 0, tx: 0 } };
}

// A paused terminal still owns the previous snapshot. Copy the retained rows
// once and adjust byte counts only for the new entry and those evicted.
export function retainTraffic(buffer: TrafficBuffer, next: TrafficEntry): TrafficBuffer {
  const { entries } = buffer;
  const totals = { ...buffer.totals };
  totals[next.direction] += next.bytes.length;
  let first = 0;
  while (first < entries.length &&
    (entries.length - first >= rowLimit || totals.rx + totals.tx > byteLimit)) {
    const removed = entries[first++]!;
    totals[removed.direction] -= removed.bytes.length;
  }
  const retained = entries.slice(first);
  retained.push(next);
  return { entries: retained, totals };
}

export function formatTraffic(entry: TrafficEntry, format: SendFormat): string {
  return format === "text"
    ? entry.text
    : entry.bytes.map(byte => hexBytes[byte]).join(" ");
}

export function exportTraffic(entries: TrafficEntry[], format: SendFormat, timestamps: boolean): string {
  return entries.map((entry) => {
    const time = timestamps ? new Date(entry.time).toISOString() + " " : "";
    const text = formatTraffic(entry, format);
    return time + entry.direction.toUpperCase() + " " + text;
  }).join("\r\n") + "\r\n";
}
