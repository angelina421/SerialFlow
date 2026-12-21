import { compileBinary } from "./binary";
import { compileFrame } from "./frame";
import { formulaInputs } from "./formulaInputs";
import { defaultSignal, readSignal } from "./generator";
import { generate, initialRecipe } from "../regex/visual";
import { networkDraft } from "../../serial/network";
import { parseCalculation } from "./calculation";
import type { Calculation } from "./calculation";
import { type SendOptions } from "../../serial/settings";
import type { SerialSettings } from "../../serial/useSerialConnection";

export type Kind = "command" | "frame" | "generator" | "source" | "send" | "regex" | "calculate" | "plot";
export type Plugin = Exclude<Kind, "source" | "send" | "command">;
export function validName(value: unknown): value is string {
  return typeof value === "string" && value.length <= 48 && !!value.trim()
    && !/[\p{Cc}\p{Cf}]/u.test(value);
}

export type FlowNode = { id: string; kind: Kind; name?: string; x: number; y: number; config: string; binary?: string; lineOnly?: boolean; serial?: SerialSettings; sendOptions?: SendOptions };
export type Edge = { from: string; to: string; field?: string; key?: string };
export type Graph = { nodes: FlowNode[]; edges: Edge[] };
export type Decoder = { kind: "regex"; pattern: string; frameBytes?: number; lineOnly?: boolean };
export type Route = { node: FlowNode; inputs: string[]; keys: string[]; selected: (string | undefined)[]; source?: string; origin?: string; frame?: ReturnType<typeof compileFrame>; calculation?: Calculation; hexDigits?: number };
export const plugins: Plugin[] = ["generator", "regex", "calculate", "frame", "plot"];
export const multiple = (kind: Kind) => kind === "frame" || kind === "calculate" || kind === "plot";
export function inputName(i: number): string {
  return (i >= 26 ? inputName(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + i % 26);
}
export const serialKind = (kind: Kind) => kind === "source" || kind === "send";
export function serialNumber(graph: Graph, node: FlowNode) {
  if (!serialKind(node.kind)) return 0;
  return graph.nodes.filter(n => n.kind === node.kind).findIndex(n => n.id === node.id) + 1;
}
export function nodeLabel(graph: Graph, node: FlowNode, names: Record<Kind, string>) {
  const number = node.kind==="plot" ? graph.nodes.filter(n=>n.kind==="plot").findIndex(n=>n.id===node.id)+1 : serialNumber(graph, node);
  return node.name ?? names[node.kind] + (number ? " " + number : "");
}

// A TX input is a sink. The virtual cable is a transport detail, never a
// graph edge. Reject forwarding loops across the built-in cable.
export function virtualFeedback(graph: Graph) {
  const nodes = new Map(graph.nodes.map(n => [n.id, n]));
  const edges = [...graph.edges];
  for (const tx of graph.nodes) {
    if (tx.kind !== "send" || !tx.serial?.port.startsWith("VCOM")) continue;
    const peer = tx.serial.port === "VCOM2" ? "VCOM1" : "VCOM2";
    for (const rx of nodes.values()) {
      if (rx.kind !== "source" || rx.serial?.port !== peer) continue;
      if (createsCycle(edges, tx.id, rx.id)) return true;
      edges.push({ from: tx.id, to: rx.id });
    }
  }
  return false;
}

export function updateSerial(graph: Graph, id: string, settings: SerialSettings): Graph {
  const previous = graph.nodes.find(n => n.id === id)?.serial?.port;
  const port = settings.port;
  const existing = graph.nodes.find(n => serialKind(n.kind) && n.id !== id && n.serial?.port === port);
  const shared = port && port !== previous && existing?.serial ? existing.serial : settings;
  return { ...graph, nodes: graph.nodes.map(n =>
    n.id === id || (port && serialKind(n.kind) && n.serial?.port === port) ? { ...n, serial: shared } : n) };
}
export const nodeLimit = 16;
export const storageKey = "serialflow.workflow.v1";
export const defaultPattern = generate(initialRecipe);

export function makeNode(kind: Kind, x: number, y: number, id: string = crypto.randomUUID()): FlowNode {
  return { id, kind, x, y, config: kind === "frame" ? "text" : kind === "generator" ? JSON.stringify(defaultSignal) : kind === "plot" ? "received" : kind === "regex" ? defaultPattern : kind === "calculate" ? "result = " : "" };
}

export function initialGraph(): Graph {
  return { nodes: [makeNode("source", 28, 57, "rx"), makeNode("regex", 242, 57, "parser"), makeNode("plot", 456, 57, "chart")],
    edges: [{ from: "rx", to: "parser" }, { from: "parser", to: "chart" }] };
}

// Calculation and plot inputs accept ordered branches. Decoders have one upstream.
export function compatible(from?: FlowNode, to?: FlowNode) {
  if (!from || !to || to.kind==="command") return false;
  if (from.kind==="command") return to.kind==="send";
  if (to.kind === "frame") return ["generator","regex","calculate"].includes(from.kind);
  if (from.kind === "generator") return ["calculate","regex","plot","send"].includes(to.kind);
  if (to.kind === "send") return from.kind !== "plot" && from.kind !== "send";
  return (from.kind === "source" && to.kind === "regex")
    || ((from.kind === "regex" || from.kind === "calculate") && (to.kind === "calculate" || to.kind === "plot"));
}

export function edgeId(edge: Edge) {
  return JSON.stringify([edge.from, edge.to, edge.field ?? null]);
}

// Whole-stream links from older workspaces remain valid. Selecting a field
// replaces the whole-stream link for this pair, never its other named fields.
export function link(graph: Graph, edge: Edge): Graph {
  if (graph.edges.some(e => edgeId(e) === edgeId(edge))) return graph;
  const target = graph.nodes.find(n => n.id === edge.to)!;
  if (target.kind==="send") {
    // Manual buttons share the TX socket with each other and one stream.
    // Rewiring a button must not broadcast to its previous destination.
    const commands=new Set(graph.nodes.filter(n=>n.kind==="command").map(n=>n.id));
    const keep=graph.edges.filter(e=>commands.has(edge.from) ? e.from!==edge.from
      : e.to!==edge.to || commands.has(e.from));
    return {...graph,edges:[...keep,edge]};
  }
  const keep = multiple(target.kind);
  const edges = graph.edges.filter(e => e.to !== edge.to || (keep &&
    (e.from !== edge.from || (e.field && edge.field))));
  return { ...graph, edges: [...edges, edge] };
}

export function sameRecord(edges: Edge[]) {
  return edges.length > 1 && edges.every(e => e.from === edges[0]!.from && !!e.field);
}

export function createsCycle(edges: Edge[], from: string, to: string) {
  const pending = [from];
  const visited = new Set<string>();
  while (pending.length) {
    const id = pending.pop()!;
    if (id === to) return true;
    if (visited.has(id)) continue;
    visited.add(id);
    for (const edge of edges) if (edge.to === id) pending.push(edge.from);
  }
  return false;
}

export function validSettings(s: SerialSettings) {
  return s && typeof s.port === "string" && (/^(COM[0-9]{1,10}|VCOM[12])?$/i.test(s.port) || networkDraft(s.port))
    && Number.isInteger(s.baudRate) && s.baudRate >= 0 && s.baudRate <= 4000000
    && [5,6,7,8].includes(s.dataBits) && [1,2].includes(s.stopBits) && !(s.dataBits === 5 && s.stopBits === 2)
    && ["none","even","odd"].includes(s.parity) && ["none","hardware","software"].includes(s.flowControl);
}

export function loadGraph(): Graph {
  try {
    const graph: Graph = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges) || graph.nodes.length > nodeLimit
      || graph.edges.length > 8 * nodeLimit ** 2) return initialGraph();
    const retired = new Set(graph.nodes.filter(n => ["array", "python"].includes(n.kind)).map(n => n.id));
    if (retired.size) {
      graph.nodes = graph.nodes.filter(n => !retired.has(n.id));
      graph.edges = graph.edges.filter(e => !retired.has(e.from) && !retired.has(e.to));
    }
    const nodes = new Map(graph.nodes.map(n => [n.id, n]));
    if (nodes.size !== graph.nodes.length || graph.nodes.some(n => typeof n.id !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(n.id)
      || (n.binary !== undefined && (n.kind !== "regex" || typeof n.binary !== "string" || n.binary.length > 2048))
      || (n.lineOnly !== undefined && typeof n.lineOnly !== "boolean")
      || (n.serial !== undefined && !validSettings(n.serial))
      || (n.sendOptions !== undefined && ((n.kind !== "send" && n.kind !== "command") || !n.sendOptions
        || !["text", "hex"].includes(n.sendOptions.format) || !["none", "lf", "cr", "crlf"].includes(n.sendOptions.ending)))
      || (n.name !== undefined && !validName(n.name))
      || (!serialKind(n.kind) && n.kind!=="command" && !plugins.includes(n.kind)) || typeof n.config !== "string" || n.config.length > 2048
      || ![n.x, n.y].every(v => Number.isFinite(v) && v >= 0 && v <= 4000))) return initialGraph();
    if (new Set(graph.edges.map(e => edgeId(e))).size !== graph.edges.length
      || graph.nodes.some(n => n.kind==="command" ? graph.edges.filter(e=>e.from===n.id).length>1 :
        !multiple(n.kind) && graph.edges.filter(e => e.to === n.id && nodes.get(e.from)?.kind!=="command").length > 1)
      || graph.edges.some(e => (e.field !== undefined && (typeof e.field !== "string" || !e.field.length ||
        e.field.length > 1024 || nodes.get(e.from)?.kind !== "regex"))
        || (e.key !== undefined && (typeof e.key !== "string" || e.key.length > 128))
        || !compatible(nodes.get(e.from), nodes.get(e.to)) || createsCycle(graph.edges, e.from, e.to))) return initialGraph();
    // Preserve older explicitly keyed plots. Unkeyed charts use the host clock.
    for (const node of graph.nodes) {
      if (node.kind==="command") delete node.serial;
      if (node.kind === "plot" && !node.config) {
        node.config = graph.edges.some(e => e.to === node.id && e.key !== undefined) ? "key" : "received";
      }
    }
    // Older graphs can contain different UART settings for the same name.
    const byPort = new Map<string, SerialSettings>();
    for (const node of graph.nodes) {
      if (!serialKind(node.kind) || !node.serial?.port) continue;
      const port = node.serial.port.toUpperCase();
      if (!byPort.has(port)) byPort.set(port, { ...node.serial, port });
      node.serial = byPort.get(port);
    }
    return graph;
  } catch { return initialGraph(); }
}

export function buildPlan(graph: Graph) {
  const nodes = new Map(graph.nodes.map(n => [n.id, n]));
  // Command edges only resolve the destination for an explicit button click.
  const streams=graph.edges.filter(e=>nodes.get(e.from)?.kind!=="command");
  const parent = new Map(streams.map(e => [e.to, nodes.get(e.from)]));
  const decoders: Record<string, Decoder> = Object.create(null);
  const binary = new Map<string,string>();
  const routes: Route[] = [];
  const owners = new Map<string, string>();
  let invalid = false;
  for (const node of graph.nodes) {
    if (node.kind === "generator") {
      if (!readSignal(node.config)) invalid = true;
      if (graph.edges.some(e=>e.from===node.id)) owners.set(node.id,node.id);
      continue;
    }
    const source = parent.get(node.id);
    if (node.kind === "send" && source?.kind === "source") owners.set(node.id, source.id);
    if ((source?.kind !== "source" && source?.kind !== "generator") || node.kind !== "regex") continue;
    if (node.binary !== undefined) {
      if (source.kind !== "source" || !compileBinary(node.binary)) invalid=true;
      owners.set(node.id,source.id);
      binary.set(node.id,node.binary);
      continue;
    }
    const frameBytes = source.kind === "source" && source.config ? Number(source.config) : undefined;
    if (frameBytes !== undefined && (!Number.isInteger(frameBytes) || frameBytes < 1 || frameBytes > 64)) invalid = true;
    owners.set(node.id, source.id);
    decoders[node.id] = { kind: "regex", pattern: node.config, frameBytes, lineOnly: source.lineOnly };
  }

  // Compile once in dependency order.
  const visited = new Set<string>();
  const ready = new Map<string, Route>();
  function visit(node: FlowNode) {
    if (visited.has(node.id)) return;
    visited.add(node.id);
    const incoming = streams.filter(e => e.to === node.id);
    const inputs = incoming.map(e => e.from);
    const keys = incoming.map(e => (e.key ?? "frame").trim());
    const timed = node.kind === "plot" && node.config === "received";
    if (!timed && (inputs.length > 1 || node.kind === "plot") && keys.some(key => !validName(key))) invalid = true;
    if (node.kind === "generator" && owners.has(node.id)) {
      const route = {node,inputs,keys,selected:[],source:node.id,origin:node.id};
      ready.set(node.id,route);
      routes.push(route);
      return;
    }
    if (!inputs.length) return;
    const upstream = parent.get(node.id)!;
    const route: Route = { node, inputs, keys, selected: incoming.map(e => e.field) };
    if (upstream.kind !== "source") {
      for (const id of inputs) visit(nodes.get(id)!);
      if (!inputs.every(id => ready.has(id))) { invalid = true; return; }
    }
    if (node.kind === "send") return;
    route.source = owners.get(node.id);
    // A calculation over a single sample preserves its identity even if
    // the original device supplied no explicit sequence number.
    const origin = ready.get(inputs[0]!)?.origin;
    if (route.source) route.origin = node.id;
    else if (origin && inputs.every(id => ready.get(id)?.origin === origin) &&
      (node.kind === "frame" || inputs.length === 1 || sameRecord(incoming))) route.origin = origin;
    if (node.kind === "frame") {
      const fields = formulaInputs(graph, node.id, new Map());
      route.frame = compileFrame(node.config, fields.choices);
      if (!route.frame || route.frame.refs.some(fields.unknown) ||
          incoming.some(e => nodes.get(e.from)?.kind === "regex" && !e.field)) invalid = true;
    }
    if (node.kind === "calculate") {
      const rule = parseCalculation(node.config);
      if (!rule) invalid = true;
      route.calculation = rule;
      route.hexDigits = rule?.op === "crc16" ? 4 : rule?.op === "hex" ? 2 : undefined;
    }
    if (node.kind === "plot" && inputs.length === 1) route.hexDigits = ready.get(upstream.id)?.hexDigits;
    ready.set(node.id, route);
    routes.push(route);
  }
  graph.nodes.forEach(visit);
  const sends = streams.flatMap(edge => {
    const tx = nodes.get(edge.to)!;
    if (tx.kind !== "send") return [];
    const input = nodes.get(edge.from)!;
    return [{ tx, input, field: edge.field }];
  });
  return { decoders, binary, routes, owners, invalid, sends };
}
