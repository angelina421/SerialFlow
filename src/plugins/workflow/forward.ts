import { readSignal } from "./generator";
import { buildPayload, maxSendBytes } from "../../serial/traffic";
import { defaultSend } from "../../serial/settings";
import type { PortPool } from "../../serial/SharedPort";
import { sourceKey, type Forward, type Values } from "../regex/useRegexParser";
import { evaluate } from "./comparison";
import type { buildPlan, FlowNode } from "./graph";

type Plan = ReturnType<typeof buildPlan>;

export function encodeSample(node: FlowNode, values: Values) {
  const fields = Object.values(values);
  if (!fields.length) return;
  const { format, ending } = node.sendOptions ?? defaultSend;
  if (format === "hex") {
    return fields.length <= maxSendBytes && fields.every(n => Number.isInteger(n) && n >= 0 && n <= 255)
      ? fields : undefined;
  }
  const payload = buildPayload(fields.length === 1 ? String(fields[0]) : JSON.stringify(values), format, ending);
  if ("bytes" in payload) return payload.bytes;
}

// One bounded queue per destination. Never replay old samples on re-render,
// retry a partial write, or carry queued data into a different session or run.
export function forwarding(plan: Plan, sources: Map<string, string>, pool: PortPool,
  active: () => boolean, fail: (port: string, encoding?: boolean) => void): Forward {
  const frames = new Map(plan.routes.map(route => [route.node.id, route.frame]));
  // Never evaluate charts or unrelated RX branches on the write path.
  const needed = new Set(plan.sends.map(s => s.input.id));
  for (const route of [...plan.routes].reverse()) {
    if (needed.has(route.node.id)) route.inputs.forEach(id=>needed.add(id));
  }
  const routes=plan.routes.filter(r=>needed.has(r.node.id));
  const upstream=new Set(routes.filter(r=>r.source).map(r=>sources.get(r.node.id)));
  // A generator produces unique increasing frame numbers. Only the latest
  // matching samples can complete a new frame on this tick.
  const generatorsOnly=routes.every(r=>r.node.kind==="generator" ||
    (r.node.kind==="frame" && r.keys.every(k=>k==="frame"))) &&
    routes.filter(r=>r.node.kind==="generator").every(r=>readSignal(r.node.config)?.field!=="frame");
  const queues = new Map<string, number[][]>();
  const sessions = new Map(plan.sends.map(({ tx }) => {
    const port = tx.serial!.port;
    return [port, pool.get(port)?.sessionId];
  }));
  async function drain(port: string, queue: number[][]) {
    while (active() && queue.length) {
      const target = pool.get(port);
      if (!target?.connection || target.sessionId !== sessions.get(port) || target.waitingForPeer ||
          target.signals.break || !await target.send(queue[0]!)) {
        if (active()) fail(port);
        return;
      }
      queue.shift();
    }
  }
  function enqueue(port: string, bytes?: number[]) {
    if (!active()) return;
    const queue = queues.get(port) ?? [];
    if (!bytes || queue.length >= 256) { fail(port); return; }
    queues.set(port, queue);
    queue.push(bytes);
    if (queue.length === 1) void drain(port, queue);
  }
  return (source, bytes, stats, previous) => {
    let streams: ReturnType<typeof evaluate> | undefined;
    for (const { tx, input, field } of plan.sends) {
      const port = tx.serial!.port;
      if (input.kind === "source") {
        if (source !== sourceKey(input.serial!.port, "RX")) continue;
        for (let i = 0; i < bytes.length; i += maxSendBytes) enqueue(port, bytes.slice(i, i + maxSendBytes));
      } else {
        if (!upstream.has(source)) continue;
        if (!streams) {
          let snapshot=stats;
          if (generatorsOnly) {
            const latest=Object.values(stats).find(s=>(s.history.at(-1)?.sequence ?? 0)>previous);
            const key=latest?.history.at(-1)?.original?.frame;
            if (key===undefined) continue;
            snapshot=Object.fromEntries(Object.entries(stats).map(([id,s])=>
              [id,{...s,history:s.history.filter(r=>r.original?.frame===key)}]));
          }
          streams=evaluate(routes,sources,snapshot,previous);
        }
        for (const row of streams.get(input.id)?.history ?? []) {
          if ((row.sequence ?? 0) <= previous || !Object.keys(row.values).length) continue;
          if (field && !Object.hasOwn(row.values, field)) continue;
          if (input.kind === "frame") {
            const payload = frames.get(input.id)?.encode(row.values);
            if (!payload) { fail(port,true); return; }
            enqueue(port, payload);
            continue;
          }
          enqueue(port, encodeSample(tx, field ? { [field]: row.values[field]! } : row.values));
        }
      }
    }
  };
}
