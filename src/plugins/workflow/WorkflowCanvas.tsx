import { CommandButton } from "./Command";
import type { PortPool } from "../../serial/SharedPort";
import { readSignal } from "./generator";
import { formulaInputs } from "./formulaInputs";
import { parseCalculation } from "./calculation";
import { portLabel } from "../../serial/network";
import { useEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";
import type { Messages } from "../../preferences/messages";
import { WorkbenchIcon } from "../../workbench/WorkbenchIcon";
import { edgeId, multiple, compatible, createsCycle, nodeLimit, nodeLabel } from "./graph";
import type { Edge, FlowNode, Graph, Kind } from "./graph";
import { createPortal } from "react-dom";
import { PluginLibrary, icon } from "./PluginLibrary";
import type { Entry } from "./library";

type Point = { x: number; y: number };
type Gesture = { start: Point; pointerId: number; node?: FlowNode; plugin?: Entry; wire?: string; field?: string };
const width = 176, portY = 73;
const inputs = { frame:"values", regex: "raw", calculate: "values", plot: "values", send: "both" } as const;

function curve(a: Point, b: Point) {
  // Bring backward links out past each card before turning into a clear row.
  if (b.x <= a.x) {
    const upper = Math.min(a.y,b.y), lower = Math.max(a.y,b.y);
    const lane = lower - upper >= 110 ? (upper + 19 + lower - portY) / 2 : lower + 32;
    const out = a.x + 14, into = Math.max(1, b.x - 14);
    const da = Math.sign(lane - a.y), db = Math.sign(b.y - lane);
    const r = Math.min(6, (out - into) / 2, (b.x - into) / 2);
    return [
      "M", a.x, a.y, "H", out-r, "Q", out, a.y, out, a.y+r*da,
      "V", lane-r*da, "Q", out, lane, out-r, lane,
      "H", into+r, "Q", into, lane, into, lane+r*db,
      "V", b.y-r*db, "Q", into, b.y, into+r, b.y, "H", b.x,
    ].join(" ");
  }
  const bend = Math.min((b.x - a.x) / 2, Math.max(40, (b.x - a.x) * .45));
  return `M ${a.x} ${a.y} C ${a.x+bend} ${a.y}, ${b.x-bend} ${b.y}, ${b.x} ${b.y}`;
}

export function WorkflowCanvas({ pool, library, graph, captures, copy, selected, locked, select, openProperties, move, add, remove, connect }: {
  pool: PortPool;
  library: HTMLElement | null;
  captures: Map<string, { names: string[] }>;
  graph: Graph; copy: Messages["workflow"]; selected: string; locked: boolean;
  openProperties: (id: string) => void;
  select: (id: string) => void; move: (id: string, point: Point) => void;
  remove: (id: string) => void;
  add: (item: Entry, point: Point) => void; connect: (from: string, to: string, field?: string) => void;
}) {
  const board = useRef<HTMLDivElement>(null);
  const [zoom,setZoom]=useState(1);
  const [wide,expand]=useState(false);
  useEffect(()=>{
    if(!wide)return;
    const escape=(e:KeyboardEvent)=>{
      if(e.key==="Escape" && !document.querySelector("dialog[open]"))expand(false);
    };
    window.addEventListener("keydown",escape);
    return ()=>window.removeEventListener("keydown",escape);
  },[wide]);
  function resize(next:number,px?:number,py?:number) {
    const scroller=board.current!.parentElement!;
    const x=px ?? scroller.clientWidth/2, y=py ?? scroller.clientHeight/2;
    const level=Math.min(3,Math.max(.25,Math.round(next*100)/100));
    const left=(scroller.scrollLeft+x)*level/zoom-x, top=(scroller.scrollTop+y)*level/zoom-y;
    setZoom(level);
    requestAnimationFrame(()=>scroller.scrollTo(left,top));
  }
  useEffect(()=>{
    const el=board.current!.parentElement!;
    function wheel(event:WheelEvent) {
      if (!event.ctrlKey || !event.deltaY)return;
      event.preventDefault();
      const rect=el.getBoundingClientRect();
      resize(zoom*(event.deltaY<0?1.15:1/1.15),event.clientX-rect.left,event.clientY-rect.top);
    }
    el.addEventListener("wheel",wheel,{passive:false});
    return ()=>el.removeEventListener("wheel",wheel);
  },[zoom]);
  const gesture = useRef<Gesture | null>(null);
  const skipClick = useRef(false);
  const [wire, setWire] = useState<string | null>(null);
  const [pin, setPin] = useState<string>();
  const [reverse, setReverse] = useState(false);
  const [cursor, setCursor] = useState<Point | null>(null);
  const [ghost, setGhost] = useState<{ item: Entry; at: Point } | null>(null);
  const [warning, setWarning] = useState(false);
  const byId = new Map(graph.nodes.map(n => [n.id, n]));
  const origin = wire && byId.get(wire);
  const point = (event: PointerEvent) => {
    const rect = board.current!.getBoundingClientRect();
    return { x: (event.clientX - rect.left)/zoom, y: (event.clientY - rect.top)/zoom };
  };
  function start(event: PointerEvent<HTMLButtonElement>, item: Partial<Gesture>) {
    if (event.button !== 0 || !event.isPrimary) return;
    cancel();
    skipClick.current = false;
    const at = point(event);
    gesture.current = { start: at, pointerId: event.pointerId, ...item };
    event.currentTarget.setPointerCapture(event.pointerId);
    if (item.wire) {
      setReverse(event.currentTarget.hasAttribute("data-in"));
      setPin(item.field);
      setWire(item.wire);
      setCursor(at);
    }
  }
  function track(event: PointerEvent) {
    const g = gesture.current;
    if (!g || g.pointerId !== event.pointerId) return;
    const at = point(event);
    const dx = at.x - g.start.x, dy = at.y - g.start.y;
    if (Math.hypot(dx, dy) < 4 && !skipClick.current) return;
    skipClick.current = true;
    if (g.plugin) setGhost({ item: g.plugin, at });
    if (g.node) move(g.node.id, { x: g.node.x + dx, y: g.node.y + dy });
    if (g.wire) setCursor(at);
  }
  function finishLink(from: string, to: string, field?: string) {
    if (!compatible(byId.get(from), byId.get(to)) || createsCycle(graph.edges, from, to)) setWarning(true);
    else { connect(from, to, field); setWarning(false); }
    setWire(null); setCursor(null);
  }
  function end(event: PointerEvent) {
    const g = gesture.current;
    if (!g || g.pointerId !== event.pointerId) return;
    track(event);
    setGhost(null);
    const hit = document.elementFromPoint(event.clientX, event.clientY);
    if (skipClick.current && g.plugin && board.current?.contains(hit)) add(g.plugin, placement(point(event)));
    if (g.wire && skipClick.current) {
      const target = reverse ? hit?.closest<HTMLElement>("[data-out]")?.dataset.out
        : hit?.closest<HTMLElement>("[data-in]")?.dataset.in;
      if (target) {
        if (reverse) finishLink(target, g.wire, hit?.closest<HTMLElement>("[data-out]")?.dataset.field);
        else finishLink(g.wire, target, g.field);
      }
      else { setWire(null); setCursor(null); }
    }
    gesture.current = null;
  }
  function cancel() { if (gesture.current) skipClick.current = true; gesture.current = null; setGhost(null); setWire(null); setCursor(null); setWarning(false); }
  function pins(n: FlowNode): (string | undefined)[] {
    return n.kind === "regex" ? captures.get(n.id)?.names ?? [] : [undefined];
  }
  // Older whole-record links still transport one record. Draw each field at
  // its real source pin without changing the pairing or forwarding semantics.
  const sockets = new Map<string, string[]>();
  const inputGroups = new Map<Edge, string[]>();
  for (const node of graph.nodes) {
    if (!multiple(node.kind)) continue;
    const { groups } = formulaInputs(graph, node.id, captures);
    graph.edges.filter(edge => edge.to === node.id).forEach((edge, i) => inputGroups.set(edge, groups[i]!));
  }
  const wires = graph.edges.flatMap(edge => {
    const a = byId.get(edge.from)!, b = byId.get(edge.to)!;
    const fields = a.kind === "regex" && !edge.field ? pins(a) : [edge.field];
    const labels = sockets.get(b.id) ?? [];
    sockets.set(b.id, labels);
    const group = inputGroups.get(edge);
    return (fields.length ? fields : [undefined]).map((field, i) => {
      const row = labels.length;
      if (multiple(b.kind)) {
        const label = group?.[i];
        labels.push(label || field || nodeLabel(graph, a, copy.names));
      }
      return { edge, a, b, field, row };
    });
  });
  function openRow(n: FlowNode) {
    return sockets.get(n.id)?.length ?? 0;
  }
  function height(n: FlowNode) {
    return 92 + Math.max(openRow(n), pins(n).length - 1) * 25;
  }
  function output(n: FlowNode, field?: string) {
    return { x: n.x + width, y: n.y + portY + Math.max(0, pins(n).indexOf(field)) * 25 };
  }
  function placement(at: Point) {
    return { x: Math.max(12, at.x - width / 2), y: Math.max(4, at.y - portY) };
  }
  function insert(item: Entry, keyboard: boolean) {
    if (!keyboard && skipClick.current) return;
    const viewport = board.current!.parentElement!;
    const columns = Math.max(1, Math.floor(viewport.clientWidth / zoom / 212));
    for (let i = 0; i <= nodeLimit * 4; i++) {
      const x = 20 + i % columns * 212, y = 20 + Math.floor(i / columns) * 118;
      if (graph.nodes.some(n => Math.abs(n.x - x) < 200 && n.y < y + 104 && n.y + height(n) + 12 > y)) continue;
      add(item, { x, y });
      requestAnimationFrame(() => viewport.scrollTo(0, Math.max(0, (y + 112)*zoom - viewport.clientHeight)));
      return;
    }
  }
  function configure(id: string) {
    cancel();
    openProperties(id);
  }
  const names: Record<Kind, string> = copy.names;
  function inputType(n: FlowNode) {
    if (multiple(n.kind)) return copy.addInput;
    if (n.kind === "source" || n.kind === "generator" || n.kind==="command") return "";
    const incoming=graph.edges.filter(e=>e.to===n.id);
    const parent=byId.get((incoming.find(e=>byId.get(e.from)?.kind!=="command") ?? incoming[0])?.from ?? "");
    if (n.kind === "send" && parent) return parent.kind === "source" || parent.kind === "frame" || parent.kind==="command" ? copy.data.raw : copy.data.values;
    return copy.data[inputs[n.kind]];
  }
  function hint(n: FlowNode) {
    if (n.kind==="command") return (n.sendOptions?.format==="hex"?"HEX":"UTF-8")+" · "+(n.config || copy.action.configure);
    if (n.kind === "source" || n.kind === "send") return n.serial?.port ? portLabel(n.serial.port) : copy.unbound;
    if (n.kind === "generator") {
      const signal = readSignal(n.config);
      return signal ? copy.signal[signal.wave]+" · "+signal.frequency+" Hz" : copy.signal.invalid;
    }
    if (n.kind === "plot") return n.config === "key" ? copy.byKey : copy.received;
    if (n.kind==="regex") {
      const fields = captures.get(n.id)?.names.join(", ") || copy.types.regex;
      return (n.binary!==undefined ? "HEX" : "UTF-8")+" · "+fields;
    }
    if (n.kind === "frame") return n.config.startsWith("hex") ? "HEX" : "UTF-8";
    if (n.kind === "calculate") return n.config;
    return copy.types[n.kind];
  }
  function available(n: FlowNode, input: boolean) {
    if (!origin || locked || input === reverse) return;
    const [a, b] = input ? [origin, n] : [n, origin];
    return compatible(a, b) && !createsCycle(graph.edges, a.id, b.id);
  }
  const boundsX=Math.max(250,...graph.nodes.map(n=>n.x+width+24));
  const boundsY=Math.max(140,...graph.nodes.map(n=>n.y+height(n)+24));
  const tools=copy.action;
  function fit(){
    const el=board.current!.parentElement!;
    resize(Math.floor(Math.min(el.clientWidth/boundsX,(el.clientHeight-42)/boundsY,1.75)*100)/100,0,0);
    requestAnimationFrame(()=>el.scrollTo(0,0));
  }
  return <div data-wide={wide} className="flow-builder" onPointerMove={track} onPointerUp={end} onPointerCancel={cancel}
    onLostPointerCapture={e => { if (gesture.current?.pointerId === e.pointerId) cancel(); }}
    onKeyDown={e => { if (e.key === "Escape") cancel(); }}>
    {/* Portal events bubble to the builder, keeping pointer capture and Escape on the same gesture. */}
    {library && createPortal(<PluginLibrary copy={copy} disabled={locked || graph.nodes.length >= nodeLimit}
      start={(e, plugin) => start(e, { plugin })} add={insert} />, library)}
    <div className="flow-scroll"><div className="flow-board" ref={board}
      style={{ zoom, minWidth: boundsX, minHeight: boundsY+42/zoom }}
      onClick={e => { if (e.target === board.current) cancel(); }}>
      <svg className="flow-wires" aria-hidden="true">{wires.map(({edge, a, b, field, row}) =>
        <path key={edgeId(edge) + "/" + (field ?? "")} className={field && !pins(a).includes(field) ? "wire-missing" : undefined}
          d={curve(output(a, field), { x: b.x, y: b.y + portY + row * 25 })} />
      )}{origin && cursor && !locked && <path className="flow-wire-pending" d={reverse ? curve(cursor, { x: origin.x, y: origin.y + portY + openRow(origin) * 25 }) : curve(output(origin, pin),cursor)} />}</svg>
      {graph.nodes.map(n => <div key={n.id} data-node={n.id} data-kind={n.kind} data-selected={selected === n.id}
        onContextMenu={event => {
          event.preventDefault();
          configure(n.id);
        }}
        className="flow-node" style={{ left: n.x, top: n.y, height: height(n) }}>
        <button className="flow-node-body" type="button" title={[names[n.kind], n.name, hint(n)].filter(Boolean).join(" · ")}
          onPointerDown={e => { if (e.button === 0) select(n.id); start(e, { node: n }); }}
          aria-pressed={selected === n.id} onClick={() => select(n.id)}>
          <span className="flow-node-type"><WorkbenchIcon name={icon[n.kind]} size={17} />
            {names[n.kind]}</span>
          <strong>{n.name?.trim() || hint(n)}</strong>
        </button>
        <button type="button" className="flow-gear icon-button" aria-haspopup="dialog"
          aria-label={nodeLabel(graph, n, names) + " · " + copy.properties} title={copy.properties}
          onClick={() => configure(n.id)}><WorkbenchIcon name="settings" size={15}/></button>
        <button type="button" className="flow-delete icon-button" disabled={locked}
          aria-label={nodeLabel(graph, n, names) + " · " + copy.remove} title={copy.remove}
          onClick={() => { cancel(); remove(n.id); }}><WorkbenchIcon name="trash" size={15}/></button>
        {sockets.get(n.id)?.map((label, i) => <span key={i} className="flow-port input assigned"
          style={{ top: portY - 12 + i * 25 }} title={label+" · "+copy.data.values}><span>{label}</span><small>{copy.data.values}</small></span>)}
        {n.kind==="command" && <CommandButton node={n} pool={pool} copy={copy} target={byId.get(graph.edges.find(e=>e.from===n.id)?.to ?? "")}/>}
        {n.kind !== "source" && n.kind !== "generator" && n.kind!=="command" && <button type="button" className="flow-port input" data-in={n.id}
          style={{ top: portY - 12 + openRow(n) * 25 }}
          data-compatible={available(n, true)} data-pending={!locked && reverse && wire === n.id}
          aria-label={nodeLabel(graph, n, names) + " · " + (copy.input + " · " + inputType(n))}
          title={(copy.input + " · " + inputType(n))}
          onPointerDown={e => { if (!wire || reverse) start(e, { wire: n.id }); }}
          disabled={locked} onClick={e => {
            if (wire && !reverse) finishLink(wire,n.id,pin);
            else if (!skipClick.current || e.detail === 0) { setWire(n.id); setReverse(true); setWarning(false); }
          }}>{multiple(n.kind) ? "+ " + copy.addInput : inputType(n)}</button>}
        {n.kind !== "plot" && n.kind !== "send" && pins(n).map((field, index) => {
          const binaryRX = n.kind==="source" && graph.edges.some(e=>e.from===n.id && byId.get(e.to)?.binary!==undefined);
          const label = field ?? (n.kind==="command" ? copy.data.raw : n.kind === "frame" ? copy.packet.output : n.kind === "source" ? copy.data.raw + " · " + (binaryRX ? "HEX" : n.config ? "HEX " + n.config + " B" : "UTF-8")
            : n.kind === "generator" ? readSignal(n.config)?.field ?? copy.output : n.kind === "calculate" ? parseCalculation(n.config)?.output ?? n.config.match(/^\s*([\p{L}_][\p{L}\p{N}_]*)\s*[=＝]/u)?.[1] ?? copy.output : copy.data.values);
          const type = n.kind === "frame" ? copy.data.raw : copy.data.values;
          const typed = n.kind !== "source" && n.kind!=="command" ? label+" · "+type : label;
          return <button key={field ?? ""} type="button" className="flow-port output" data-out={n.id} data-field={field}
            style={{ top: portY - 12 + index * 25 }}
            data-compatible={available(n, false)} data-pending={!locked && !reverse && wire === n.id && pin === field}
            disabled={locked} aria-label={nodeLabel(graph, n, names) + " · " + copy.output + " · " + typed}
            title={copy.output + " · " + typed}
            onPointerDown={e => { if (!reverse || !wire) start(e, { wire: n.id, field }); }}
            onClick={e => {
              if (reverse && wire) finishLink(n.id,wire,field);
              else if (!skipClick.current || e.detail === 0) { setWire(n.id); setPin(field); setReverse(false); setWarning(false); }
            }}><span>{label}</span>{n.kind !== "source" && n.kind!=="command" && <small>{type}</small>}</button>;
        })}
      </div>)}
      {ghost && <div className="flow-node plugin-ghost" aria-hidden="true" data-kind={ghost.item.kind}
        style={{ left: placement(ghost.at).x, top: placement(ghost.at).y }}>
        <div className="flow-node-body"><WorkbenchIcon name={icon[ghost.item.kind]} size={22}/>
          <span>{names[ghost.item.kind]}</span><strong>{ghost.item.preset?.name ?? copy.types[ghost.item.kind]}</strong>
        </div>
      </div>}
    </div></div>
    <div className="canvas-tools">
      <button title={tools.zoomOut} aria-label={tools.zoomOut} disabled={zoom<=.25} onClick={()=>resize(zoom-.15)}><WorkbenchIcon name="minus"/></button>
      <button title={tools.reset} aria-label={tools.reset} onClick={()=>resize(1)}>{Math.round(zoom*100)}%</button>
      <button title={tools.zoomIn} aria-label={tools.zoomIn} disabled={zoom>=3} onClick={()=>resize(zoom+.15)}><WorkbenchIcon name="plus"/></button>
      <button title={tools.fit} aria-label={tools.fit} onClick={fit}><WorkbenchIcon name="fit"/></button>
      <button title={wide?tools.exit:tools.expand} aria-label={wide?tools.exit:tools.expand} onClick={()=>expand(!wide)}><WorkbenchIcon name={wide?"shrink":"expand"}/></button>
    </div>
    {(warning || (wire && !locked)) && <small className="flow-hint" role="status">{warning ? copy.incompatible : reverse ? copy.pickOutput : copy.pickInput}</small>}
  </div>;
}
