import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createServer } from "vite";

const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: "custom" });
after(() => server.close());
const { emptyTraffic, retainTraffic, formatTraffic, exportTraffic, buildPayload } =
  await server.ssrLoadModule("/src/serial/traffic.ts");

function entry(id, size = 1) {
  return { id, direction: id % 2 ? "tx" : "rx", bytes: Array(size).fill(0), text: "", time: 0 };
}

test("evict oldest rows and keep paused totals stable", () => {
  let live = emptyTraffic();
  for (let i = 0; i < 300; i++) live = retainTraffic(live, entry(i));
  const paused = live;
  live = retainTraffic(live, entry(300, 7));
  assert.equal(live.entries.length, 300);
  assert.equal(live.entries[0].id, 1);
  assert.deepEqual(live.totals, { rx: 156, tx: 150 });
  assert.equal(paused.entries[0].id, 0);
  assert.deepEqual(paused.totals, { rx: 150, tx: 150 });
});

test("a single receive can evict multiple rows at the 256 KiB limit", () => {
  let live = emptyTraffic();
  for (let i = 0; i < 64; i++) live = retainTraffic(live, entry(i, 4096));
  assert.equal(live.entries.length, 64);
  live = retainTraffic(live, entry(64, 16384));
  assert.equal(live.entries[0].id, 4);
  assert.deepEqual(live.totals, { rx: 34 * 4096, tx: 30 * 4096 });
});

test("HEX round trip and export preserve all byte values, including zero", () => {
  const row = { ...entry(0), bytes: Array.from({ length: 256 }, (_, i) => i) };
  const hex = formatTraffic(row, "hex");
  assert.ok(hex.startsWith("00 01 02") && hex.endsWith("FD FE FF"));
  assert.deepEqual(buildPayload(hex, "hex", "crlf"), { bytes: row.bytes });
  assert.equal(exportTraffic([row], "hex", false), "RX " + hex + "\r\n");
});

test("appearance follows the system unless an explicit theme was saved", async t => {
  const { loadPreferences } = await server.ssrLoadModule("/src/preferences/preferences.ts");
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
  });
  for (const [saved, expected] of [[null, "system"], ["broken", "system"], ["dark", "dark"], ["light", "light"]]) {
    const getItem = () => saved === null ? null : JSON.stringify({ theme: saved, language: "en" });
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem } });
    assert.equal(loadPreferences().theme, expected);
  }
});
