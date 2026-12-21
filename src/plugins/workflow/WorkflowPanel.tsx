import { createPortal } from "react-dom";
import { CommandEditor } from "./Command";
import { compileBinary, defaultBinary } from "./binary";
import { FrameEditor } from "./FrameEditor";
import { generateSignal, readSignal, signalKey } from "./generator";
import { SignalEditor } from "./SignalEditor";
import { StackedPanes } from "../../workbench/StackedPanes";
import { FormulaEditor } from "./FormulaEditor";
import { formulaInputs } from "./formulaInputs";
import { RegexEditor } from "../regex/RegexEditor";
import { RegexExample, useRegexExamples } from "../regex/RegexExample";
import { forwarding } from "./forward";
import { portLabel } from "../../serial/network";
import type { PortPool } from "../../serial/SharedPort";
import { TransmitPanel } from "../../serial/TransmitPanel";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Messages } from "../../preferences/messages";
import type { Dispatch, RefObject, SetStateAction } from "react";
import type { SerialSettings } from "../../serial/useSerialConnection";
import { formatResult } from "./calculation";
import { ChannelResults } from "../regex/ChannelResults";
import { sourceKey, statsKey, type useRegexParser, type Values } from "../regex/useRegexParser";
import { WorkbenchIcon } from "../../workbench/WorkbenchIcon";
import { createsCycle, link, sameRecord, edgeId, buildPlan, makeNode, inputName, multiple, nodeLimit, nodeLabel, virtualFeedback, serialNumber, storageKey, validName } from "./graph";
import type { Entry } from "./library";
import type { Graph } from "./graph";
import { WorkflowCanvas } from "./WorkflowCanvas";
import { evaluate, type Stream } from "./comparison";
import "./workflow.css";

type Point = { x: number; y: number };
const clamp = (v: number) => Math.round(Math.max(4, Math.min(4000, v)));

export function WorkflowPanel({ statusBar, library, copy, parser, visible, graph, setGraph, selected, select, pool, properties, openProperties, endpoints, livePorts }: {
  statusBar: HTMLElement | null; library: HTMLElement | null;
  copy: Messages; parser: ReturnType<typeof useRegexParser>; visible: boolean;
  graph: Graph; setGraph: Dispatch<SetStateAction<Graph>>;
  selected: string; select: (id: string) => void;
  properties: RefObject<HTMLDialogElement | null>;
  openProperties: (id: string) => void;
  pool: PortPool;
  endpoints: Map<string, SerialSettings>; livePorts: Set<string>;
}) {
  const t = copy.workflow, rx = copy.regex;
  const [started, setStarted] = useState(new Map<string, string>());
  const binaryDrafts=useRef(new Map<string,string>());
  const [chart,setChart]=useState<string | null>(null);
  const plotArea=useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const [showLive, setShowLive] = useState(false);
  const [saveFailed,setSaveFailed] = useState(false);
  const generation = useRef(0);
  const [runId, setRunId] = useState(0);
  const captures = useRegexExamples(graph);
  const plan = useMemo(() => buildPlan(graph), [graph]);
  const node = graph.nodes.find(n => n.id === selected);
  const incoming = graph.edges.filter(e => e.to === selected);
  const live = !!parser.rule;
  const core = window.__TAURI__?.core;
  const byTime = node?.kind === "plot" && node.config === "received";
  const hex = node?.config !== "";
  const binaryOnly = node?.kind==="source" && graph.edges.some(e=>e.from===node.id && plan.binary.has(e.to))
    && !graph.edges.some(e=>e.from===node.id && plan.decoders[e.to]);
  const number = node ? serialNumber(graph, node) : 0;
  const sender = node?.kind === "send";
  const command = node?.kind === "command";
  const bound = node?.serial?.port ?? "";
  function setKey(edge: Graph["edges"][number], key: string) {
    edit({ ...graph, edges: graph.edges.map(e => e === edge ? { ...e, key } : e) });
  }
  function setConfig(config: string) {
    edit({ ...graph, nodes: graph.nodes.map(n => n.id === selected ? { ...n, config } : n) });
  }
  const sources = new Map<string, string>();
  const missing = new Set<string>();
  const testing = graph.nodes.some(n => n.kind === "generator" && plan.owners.has(n.id));
  for (const [decoder, owner] of plan.owners) {
    const parent = graph.nodes.find(n => n.id === owner)!;
    if (parent.kind === "generator") { sources.set(decoder, signalKey(owner)); continue; }
    const port = parent.serial?.port;
    // An unbound starter RX should not block a local waveform test.
    if (!port && testing && !plan.sends.some(({tx}) => createsCycle(graph.edges,tx.id,owner))) continue;
    if (port && livePorts.has(port)) sources.set(decoder, sourceKey(port, "RX"));
    else missing.add(nodeLabel(graph, graph.nodes.find(n => n.id === owner)!, t.names));
  }
  for (const { tx } of plan.sends) {
    if (!tx.serial?.port || !livePorts.has(tx.serial.port)) missing.add(nodeLabel(graph, tx, t.names));
  }
  useEffect(() => {
    const run = parser.rule;
    if (!run) return;
    const stops = graph.nodes.flatMap(n => {
      if (n.kind !== "generator" || !run.rules.has(signalKey(n.id))) return [];
      const spec = readSignal(n.config);
      return spec ? [generateSignal(run, n.id, spec, parser.accept)] : [];
    });
    return () => stops.forEach(stop=>stop());
    // Graph properties are locked during a run. Moving a node must not restart its signal.
  }, [parser.rule, parser.accept]);
  const charts=plan.routes.filter(r=>r.node.kind==="plot");
  const focus = chart;
  useEffect(()=>{plotArea.current?.scrollTo(0,0);},[focus]);
  const results = useMemo(() => showLive && visible ? evaluate(plan.routes.filter(r=>
    (r.node.kind!=="plot" || focus==="" || r.node.id===focus) &&
    (r.node.kind!=="frame" || r.node.id===selected)), started, parser.stats) : new Map<string, Stream>(),
    [showLive, visible, focus, selected, plan, started, parser.stats]);
  const errorLabel = (key: string) => Object.hasOwn(rx.errors, key) ? rx.errors[key as keyof typeof rx.errors] : key;
  const selectedRoute = plan.routes.find(r => r.node.id === selected);
  const oneRecord = sameRecord(incoming) || (node?.kind === "frame" && !!selectedRoute?.origin);
  const selectedSource = started.get(selected);
  const selectedStats = selectedSource ? parser.stats[statsKey(selectedSource, selected)] : undefined;
  const current = results.get(selected);
  useEffect(() => {
    generation.current++;
    setChecking(false);
    // Losing an input stops the run without affecting other connections.
    if (live && missing.size) parser.stop();
  }, [livePorts, live, missing.size]);
  useEffect(() => { setError(""); }, [graph]);
  useEffect(() => {
    function save() {
      try { localStorage.setItem(storageKey, JSON.stringify(graph)); setSaveFailed(false); }
      catch { setSaveFailed(true); }
    }
    const timer = window.setTimeout(save, 100);
    window.addEventListener("pagehide", save);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pagehide", save);
    };
  }, [graph]);

  function invalidate() {
    generation.current++;
    setChecking(false); setError(""); setShowLive(false);
  }
  function edit(next: Graph) {
    if (live) return;
    invalidate();
    setGraph(next);
  }
  function add({kind, preset}: Entry, point: Point) {
    if (live || graph.nodes.length >= nodeLimit) return;
    const next = makeNode(kind, clamp(point.x), clamp(point.y));
    if (preset) { next.name = preset.name; if (preset.kind !== "plot") next.config = preset.config; }
    edit({ ...graph, nodes: [...graph.nodes, next] });
    select(next.id);
  }
  function move(id: string, p: Point) {
    setGraph(old => ({ ...old, nodes: old.nodes.map(n => n.id === id ? { ...n, x: clamp(p.x), y: clamp(p.y) } : n) }));
  }
  function remove(id: string) {
    if (live) return;
    properties.current?.close();
    binaryDrafts.current.delete(id);
    const nodes = graph.nodes.filter(n => n.id !== id);
    if (selected === id) select(nodes[0]?.id ?? "");
    edit({ nodes, edges: graph.edges.filter(e => e.from !== id && e.to !== id) });
  }
  async function start() {
    if (!core || live || checking || !sources.size) return;
    const version = ++generation.current;
    setChecking(true);
    setError("");
    try {
      const decoders = Object.fromEntries(Object.entries(plan.decoders).filter(([id]) => sources.has(id)));
      const rules = Object.fromEntries(Object.entries(decoders).map(([id, spec]) => [id, { ...spec, revision: 0 }]));
      await core.invoke("validate_workflow", { rules });
      if (version !== generation.current) return;
      if (plan.sends.length) {
        const forward = forwarding(plan, sources, pool, () => parser.current.current?.forward === forward,
          (port, encoding) => { parser.stop(); setError(encoding ? t.packet.error : t.sendFailed + port); });
        parser.enable(decoders, sources, forward, plan.binary);
      } else parser.enable(decoders, sources, undefined, plan.binary);
      setRunId(id => id + 1);
      setStarted(sources);
      setChart(null);
      setShowLive(true);
    } catch (reason) {
      if (version === generation.current) setError(errorLabel(String(reason)));
    } finally {
      if (version === generation.current) setChecking(false);
    }
  }
  const missingPin = graph.edges.find(edge => edge.field && !captures.get(edge.from)?.names.includes(edge.field));
  const invalidRef = plan.routes.flatMap(({node, calculation}) => calculation
    ? calculation.refs.filter(formulaInputs(graph, node.id, captures).unknown) : [])[0];
  const badFrame = plan.routes.some(r => r.node.kind === "frame" && (!r.frame ||
    r.frame.refs.some(formulaInputs(graph, r.node.id, captures).unknown)));
  const invalidBinary = [...plan.binary].some(([id,config])=>!compileBinary(config) ||
    graph.nodes.find(n=>n.id===plan.owners.get(id))?.kind!=="source");
  const problem = !core ? rx.desktop : invalidBinary ? t.packet.bad : missingPin ? t.missingField + missingPin.field : invalidRef ? t.unknownInput + invalidRef : virtualFeedback(graph) ? t.feedback : badFrame ? t.packet.invalid : plan.invalid ? t.badTransform : !plan.owners.size ? t.noRoute
    : missing.size ? t.selectSources + [...missing].join(", ") : "";
  const notice = error || problem;
  const sampleText = (values: Values, digits?: number) => Object.entries(values)
    .map(([name, value]) => name + " = " + (digits === undefined ? value : formatResult(value, digits))).join("  ·  ");
  const chartName=(i:number)=>nodeLabel(graph,charts[i]!.node,t.names);
  const plots = showLive ? charts.map((r,i) => {
      const plot = results.get(r.node.id);
      const hidden=focus!=="" && focus!==r.node.id;
      return <section hidden={hidden} className="flow-chart" key={r.node.id}><header><h2>{chartName(i)}</h2>
        <small>{live ? t.live : t.frozen}</small></header>
        {plot?.skipped !== undefined && <p>{t.paired} {plot.history.length} · {t.skipped} {plot.skipped}
          {plot.ambiguous && " · " + t.duplicateKey}</p>}
        {hidden || !visible || (plot && Object.keys(plot.values).length) ? <ChannelResults plotId={r.node.id} key={runId}
          {...(plot ?? {history:[],values:{},matched:0})}
          formatValue={r.hexDigits === undefined ? undefined : value => formatResult(value, r.hexDigits!)}
          visible={visible && !hidden} copy={rx}/> : <p>{t.wait}</p>}</section>;
    }) : [];
  return <div className="flow-workspace">
    {visible && statusBar && createPortal(notice ? <>
      <svg aria-hidden="true" width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6">
        <circle cx="10" cy="10" r="8"/><path d="M10 9v5M10 5v2"/>
      </svg>
      <span title={notice}>{notice}</span>
    </> : t.title, statusBar)}
    <header className="flow-header">
      <h1>{t.title}</h1>
      <button className="flow-run" disabled={!live && (!!problem || checking)}
        onClick={() => live ? parser.stop() : void start()}>
        <WorkbenchIcon name={live ? "pause" : "play"} size={15}/>{live ? t.stop : plan.sends.length ? t.runSend : t.run}
      </button>
    </header>
    <StackedPanes layout="workflow" collapsed={chart===null} label={t.resize} lower={plots.length ? <div hidden={chart===null} className="plot-stack">
      <div className="flow-plots" ref={plotArea} data-count={!focus?plots.length:1}>{plots}</div>
    </div> : null}>
    <div className="flow-editor">
    <WorkflowCanvas pool={pool} captures={captures} library={library} graph={graph} selected={selected} copy={t} locked={live} select={select} openProperties={openProperties} add={add} move={move} remove={remove}
      connect={(from,to,field) => {
        const producer = plan.routes.find(route => route.node.id === from);
        const key = producer && producer.inputs.length > 1 && !producer.inputs.every(id => id === producer.inputs[0]) ? "sync" : undefined;
        edit(link(graph, { from, to, field, key }));
        select(to);
      }} />
    {node && <dialog className="flow-inspector" ref={properties} aria-labelledby="node-properties-title">
      <header><h2 id="node-properties-title">{t.names[node.kind]}{number ? " " + number : ""} · {t.properties}</h2>
        <button type="button" className="icon-button" aria-label={t.done} onClick={() => properties.current?.close()}>×</button>
      </header>
      <div className="flow-details">
        <label>{t.instanceName}
          <input className="node-name" maxLength={48} value={node.name ?? ""} disabled={live}
            placeholder={t.nameHint}
            onChange={e => {
              const name = e.target.value;
              if (name.trim() && !validName(name)) return;
              setGraph(old => ({ ...old, nodes: old.nodes.map(n => n.id === selected
                ? { ...n, name: name.trim() ? name : undefined } : n) }));
            }}/>
        </label>
      </div>
      <div className="source-settings" data-sender={sender} hidden={!number}>
        {number > 0 && <div className="flow-details endpoint-binding">
          <label>{sender ? t.targetPort : t.sourcePort}
            <select value={bound} disabled={live} onChange={event => {
              const serial = endpoints.get(event.currentTarget.value);
              edit({ ...graph, nodes: graph.nodes.map(n => n === node ? { ...n, serial } : n) });
            }}>
              <option value="">{t.unbound}</option>
              {bound && !endpoints.has(bound) && <option value={bound}>{portLabel(bound)} · {copy.disconnected}</option>}
              {[...endpoints.keys()].map(port => <option key={port} value={port}>
                {portLabel(port)} · {livePorts.has(port) ? copy.serial.connected : copy.disconnected}
              </option>)}
            </select>
          </label>
          {(!endpoints.size || (bound && !livePorts.has(bound))) && <p>{t.offline}</p>}
        </div>}
        {graph.nodes.filter(n => n.kind === "send").map(tx =>
          <div key={tx.id} hidden={tx.id !== selected}>
            {graph.edges.some(e=>e.to===tx.id) && !plan.sends.some(s=>s.tx.id===tx.id)
              ? <p>{t.action.manual}</p> : <TransmitPanel automatic={plan.sends.some(s=>s.tx.id===tx.id)} locked={live}
              raw={graph.edges.some(e => e.to === tx.id && graph.nodes.some(n => n.id === e.from && (n.kind === "source" || n.kind === "frame")))}
              pool={pool} port={tx.serial?.port ?? ""} options={tx.sendOptions} copy={copy.serial.terminal}
              onChange={sendOptions => setGraph(old => ({ ...old, nodes: old.nodes.map(n => n.id === tx.id ? { ...n, sendOptions } : n) }))} />}
          </div>)}
        {binaryOnly && <p>{t.packet.direct}</p>}
        {!sender && !binaryOnly && <div className="flow-details">
          <label>{t.rxFormat}<select disabled={live} value={hex ? "hex" : "text"}
            onChange={e => setConfig(e.target.value === "hex" ? "3" : "")}>
            <option value="text">{t.rxText}</option><option value="hex">HEX</option>
          </select></label>
          {!hex && <label>{t.framing}<select value={node.lineOnly ? "line" : "auto"} disabled={live}
            onChange={e => { const lineOnly = e.target.value === "line";
              edit({ ...graph, nodes: graph.nodes.map(n => n === node ? { ...n, lineOnly } : n) });
            }}>
            <option value="auto">{t.autoFrame}</option><option value="line">{t.lineFrame}</option>
          </select></label>}
          {hex && <label>{t.frameBytes}<input type="number" min={1} max={64} value={node.config === "0" ? "" : node.config}
            disabled={live} onChange={e => setConfig(e.target.value || "0")} /></label>}
          <p>{hex ? t.hexHelp : node.lineOnly ? t.lineHelp : t.help.source}</p>
        </div>}
        {node.serial?.port.startsWith("VCOM") && <div className="virtual-note">
          <p>{t.virtualHelp}</p>
          {!live &&
            <button type="button" onClick={() => edit({ ...graph, nodes: graph.nodes.map(n => n === node && n.serial
              ? { ...n, serial: { ...n.serial, port: "" } } : n) })}>{t.unpair}</button>}
        </div>}
        {sender && !node.serial?.port && <p>{t.help.send}</p>}
      </div>
      {command && <CommandEditor node={node} copy={copy} locked={live}
        change={next=>edit({...graph,nodes:graph.nodes.map(n=>n===node?next:n)})}/>}
      {!command && (!number || sender) && <div className="flow-details">
        {node.kind === "plot" && <label>{t.axis}
          <select disabled={live} value={byTime ? "received" : "key"} onChange={e => setConfig(e.target.value)}>
            <option value="received">{t.received}</option><option value="key">{t.byKey}</option>
          </select>
        </label>}
        {incoming.map((edge,i) => {
          const parent = graph.nodes.find(n => n.id === edge.from)!;
          const source = plan.owners.get(parent.id);
          return <div key={edgeId(edge)} className="flow-incoming">
            <strong>{multiple(node.kind) ? inputName(i) : t.input}</strong>
            <span>{nodeLabel(graph, parent, t.names)}{edge.field && <code> · {edge.field}</code>}</span>
            {source && source !== parent.id && <span>{nodeLabel(graph, graph.nodes.find(n => n.id === source)!, t.names)}</span>}
            {!sender && !byTime && (!oneRecord || node.kind === "plot") && (incoming.length > 1 || node.kind === "plot") && <label className="pair-key">{t.pairKey}
              <input aria-label={inputName(i) + " " + t.pairKey} disabled={live} maxLength={48} value={edge.key ?? "frame"}
                onChange={event => setKey(edge, event.target.value)} />
            </label>}
            <button disabled={live} onClick={() => edit({ ...graph, edges: graph.edges.filter(e => e !== edge) })}>{t.disconnect}</button>
          </div>;
        })}
        {node.kind === "frame" ? <FrameEditor key={node.id} config={node.config} change={setConfig}
          inputs={formulaInputs(graph,node.id,captures)} disabled={live} t={t.packet} latest={current?.history.at(-1)?.values}/> :
          node.kind === "generator" ? <SignalEditor key={node.id} config={node.config} change={setConfig} disabled={live} t={t.signal}/> :
          node.kind === "regex" ? <>
          <label className="decode-mode">{t.packet.mode}
            <select value={node.binary===undefined?"text":"hex"} disabled={live}
              onChange={e=>{
                if (node.binary!==undefined) binaryDrafts.current.set(node.id,node.binary);
                const binary=e.target.value==="hex" ? binaryDrafts.current.get(node.id) ?? defaultBinary : undefined;
                edit({...graph,nodes:graph.nodes.map(n=>n===node?{...n,binary}:n)});
              }}>
              <option value="text">{t.packet.regular}</option><option value="hex">{t.packet.decode}</option>
            </select>
          </label>
          {node.binary!==undefined ? <FrameEditor key={node.id} config={node.binary} t={t.packet} disabled={live}
            inputs={{choices:[],groups:[],unknown:()=>false}}
            change={binary=>edit({...graph,nodes:graph.nodes.map(n=>n===node?{...n,binary}:n)})}
            receive={plan.routes.filter(r=>r.node.kind==="frame").flatMap((route,i)=>route.frame?.hex && compileBinary("hex:"+route.frame.template)
              ? [{label:route.node.name ?? t.names.frame+" "+(i+1)+" · "+route.frame.refs.join(", "),config:"hex:"+route.frame.template}]:[])}/>
            : <RegexEditor key={node.id} copy={rx} pattern={node.config} disabled={live} change={setConfig}>
            <RegexExample details={captures.get(node.id)?.pattern === node.config ? captures.get(node.id) : undefined} copy={rx} />
          </RegexEditor>}</> : node.kind === "calculate" ?
          <FormulaEditor key={node.id} t={t} value={node.config} disabled={live} change={setConfig}
            inputs={formulaInputs(graph, node.id, captures)}/> : !sender && <p>{byTime ? t.timeHelp : t.help[node.kind]}</p>}
        {node.kind === "calculate" && <p>{t.help[node.kind]}</p>}
        {!byTime && multiple(node.kind) && (node.kind === "plot" || (incoming.length > 1 && !oneRecord)) && <p>{t.join}</p>}
        {current?.skipped !== undefined && <p>{t.paired} {current.history.length} · {t.skipped} {current.skipped}
          {current.ambiguous && " · " + t.duplicateKey}</p>}
        {showLive && selectedStats && <p className="flow-counts">{selectedSource}{(["matched","unmatched","invalid","dropped"] as const).map(k =>
          <span key={k}>{rx[k]} <b>{selectedStats[k]}</b></span>)}</p>}
        {current && node.kind !== "frame" && <output>{sampleText(current.values, selectedRoute?.hexDigits) || rx.noMatch}</output>}
      </div>}
      <footer>
        <button type="button" className="node-remove" disabled={live} onClick={() => remove(selected)}>{t.remove}</button>
        <button type="button" className="flow-run" onClick={() => properties.current?.close()}>{t.done}</button>
      </footer>
    </dialog>}
    </div>
    </StackedPanes>
    {plots.length>0 && <nav className="chart-tabs" aria-label={t.names.plot}>
      {charts.length>1 && <button aria-pressed={chart===""} onClick={()=>setChart(chart==="" ? null : "")}>{t.packet.all}</button>}
      {charts.map(({node},i)=><button key={node.id} aria-pressed={chart===node.id}
        onClick={()=>setChart(chart===node.id ? null : node.id)}>
        <WorkbenchIcon name="plot" size={16}/>{chartName(i)}
      </button>)}
      {chart!==null && <button title={t.hidePlots} aria-label={t.hidePlots} onClick={()=>setChart(null)}>
        <WorkbenchIcon name="chevron" size={16}/>
      </button>}
    </nav>}
    {showLive && Object.values(parser.stats).some(s => s.lostAlignment) && <p role="alert">{t.alignmentLost}</p>}
    {saveFailed && <p role="status">{copy.saveError}</p>}
  </div>;
}
