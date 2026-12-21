import { strict as assert } from "node:assert";
import { after, test } from "node:test";
import { createServer } from "vite";

const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: "custom" });
after(() => server.close());
const { link, initialGraph, buildPlan, createsCycle, makeNode, loadGraph, compatible, virtualFeedback, updateSerial } = await server.ssrLoadModule("/src/plugins/workflow/graph.ts");
const { evaluate } = await server.ssrLoadModule("/src/plugins/workflow/comparison.ts");

function example() {
  const nodes = [
    ["plot", "plot", "key"], ["scale", "calculate", "result * 2"], ["diff", "calculate", "A.temp - B.temp"],
    ["a", "regex"], ["b", "regex"], ["rx1", "source"], ["rx2", "source", "2"],
  ].map(([id, kind, config]) => {
    const node = makeNode(kind, 20, 20, id);
    if (config) node.config = config;
    return node;
  });
  const edges = [
    { from: "rx1", to: "a" }, { from: "rx2", to: "b" },
    { from: "a", to: "diff", key: "timestamp" }, { from: "b", to: "diff", key: "seq" },
    { from: "diff", to: "scale" }, { from: "scale", to: "plot" },
  ];
  return { nodes, edges };
}

function run(left, right) {
  const { routes } = buildPlan(example());
  const sources = new Map([["a", "COM7 RX"], ["b", "COM8 RX"]]);
  const data = rows => ({ matched: rows.length, history: rows.map(values => ({ values, breakBefore: false })) });
  return evaluate(routes, sources, { "COM7 RX/a": data(left), "COM8 RX/b": data(right) });
}

test("routes follow their own RX nodes even in reverse graph order", () => {
  const graph = example();
  const plan = buildPlan(graph);
  assert.equal(plan.invalid, false);
  assert.equal(plan.decoders.a.frameBytes, undefined);
  assert.equal(plan.decoders.b.frameBytes, 2);
  assert.equal(plan.owners.get("a"), "rx1");
  assert.equal(plan.owners.get("b"), "rx2");
  assert.equal(createsCycle(graph.edges, "scale", "a"), true);
  assert.equal(createsCycle(graph.edges, "scale", "b"), true);
  globalThis.localStorage = { getItem: () => JSON.stringify(graph) };
  assert.equal(loadGraph().nodes.length, graph.nodes.length);
  graph.edges.push({ from: "scale", to: "diff" });
  assert.equal(loadGraph().nodes.length, 3);
});

test("out-of-order timestamps, gaps and chained operations retain exact keys", () => {
  const t = 1740000000000;
  const results = run([{timestamp:t,temp:20},{timestamp:t+1,temp:80},{timestamp:t+2,temp:12}],
    [{seq:t+2,temp:16},{seq:t,temp:9}]);
  const plot = results.get("plot");
  assert.deepEqual(plot.history.map(row => [row.sync, ...Object.values(row.values)]), [[t,22],[t+2,-8]]);
  assert.equal(plot.history[1].breakBefore, true);
  assert.equal(plot.skipped, 1);
});

test("no positional fallback for unmatched, missing, unsafe or ambiguous keys", () => {
  const unsafe = Number.MAX_SAFE_INTEGER + 1;
  const results = run([{timestamp:0,temp:4},{timestamp:1,temp:9},{timestamp:1,temp:10},{temp:3},{timestamp:unsafe,temp:9}],
    [{seq:2,temp:1},{seq:1,temp:2},{temp:8},{seq:unsafe,temp:1},{seq:0,temp:3}]);
  assert.equal(results.get("diff").ambiguous, true);
  assert.deepEqual(results.get("diff").history.map(row => [row.sync,row.values.result]), [[0,1]]);
});

test("RX and TX are source and sink, including virtual feedback detection", () => {
  const rx = { ...makeNode("source", 0, 0, "rx"), serial: { port: "VCOM1" } };
  const tx = { ...makeNode("send", 0, 0, "tx"), serial: { port: "VCOM2" } };
  assert.ok(compatible(rx, tx));
  assert.ok(!compatible(tx, rx));
  assert.ok(!compatible(makeNode("plot", 0, 0, "p"), tx));
  const graph = { nodes: [rx, tx], edges: [{ from: rx.id, to: tx.id }] };
  assert.ok(virtualFeedback(graph));
  tx.serial.port = "COM2";
  assert.ok(!virtualFeedback(graph));
  assert.equal(buildPlan(graph).owners.get("tx"), "rx");
  globalThis.localStorage = { getItem: () => JSON.stringify({ nodes: [], edges: [] }) };
  assert.equal(loadGraph().nodes.length, 0);
});

test("receipt axis keeps unequal rates, equal times and missing streams", () => {
  const graph = example();
  graph.nodes = graph.nodes.filter(n => !["diff","scale"].includes(n.id));
  graph.nodes.find(n => n.id === "plot").config = "received";
  graph.edges = [...graph.edges.slice(0, 2), { from: "a", to: "plot" }, { from: "b", to: "plot" }];
  const { routes } = buildPlan(graph);
  const sources = new Map([["a", "COM7 RX"], ["b", "COM8 RX"]]);
  const samples = times => ({ history: times.map((receivedAt,i) => ({ receivedAt, values: { temp: i }, breakBefore: false })) });
  const stats = { "COM7 RX/a": samples([100, 103, 105]) };
  const plot = () => evaluate(routes, sources, stats).get("plot");
  assert.equal(plot().history.length, 3);
  stats["COM8 RX/b"] = samples([101, 105]);
  assert.deepEqual(plot().history.map(r => r.sync), [100,101,103,105,105]);
  assert.deepEqual(Object.values(plot().values), [2,1]);
});

test("receipt plot preserves gaps and selected values without mutating shared samples", () => {
  const graph = initialGraph();
  graph.edges[1].field = "temp";
  const history = [
    { receivedAt: 2, values: { temp: 0, other: 7 }, breakBefore: false },
    { receivedAt: 1, values: { other: 3 }, breakBefore: true },
  ];
  const result = evaluate(buildPlan(graph).routes, new Map([["parser", "rx"]]), {
    "rx/parser": { history },
  }).get("chart");
  assert.deepEqual(result.history.map(row => Object.values(row.values)), [[], [0]]);
  assert.equal(result.history[0].breakBefore, true);
  assert.deepEqual({ ...result.values }, { "rx · temp": 0 });
  assert.equal(history[0].values.other, 7);
});

test("automatic TX sends new samples in order and discards queued writes at stop", async () => {
  const { forwarding, encodeSample } = await server.ssrLoadModule("/src/plugins/workflow/forward.ts");
  const graph = example();
  const tx = { ...makeNode("send",0,0,"tx"), serial: { port: "COM9" } };
  graph.nodes.push(tx);
  graph.edges.push({ from:"a", to:"tx" });
  const sent = [];
  const target = { sessionId: "1", connection: {}, signals: {}, send: async bytes => { sent.push(bytes); return true; } };
  let active = true;
  const forward = forwarding(buildPlan(graph), new Map([["a","COM7 RX"]]), { get: () => target }, () => active, assert.fail);
  const stats = { "COM7 RX/a": {history:[1,2,3].map(sequence => ({sequence, values:{x:sequence}}))} };
  forward("COM7 RX", [], stats, 1);
  await new Promise(resolve => setTimeout(resolve, 0));
  forward("COM7 RX", [], stats, 3);
  assert.deepEqual(sent, [[50,13,10],[51,13,10]]);
  forward("COM7 RX", [], stats, 0);
  active = false;
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(sent.length, 3);
  tx.sendOptions = { format:"hex", ending:"lf" };
  assert.deepEqual(encodeSample(tx,{a:0,b:255}),[0,255]);
  assert.equal(encodeSample(tx,{a:256}),undefined);
});

test("one port shares line parameters while each node keeps its own framing", () => {
  let graph = example();
  const settings = { port: "COM7", baudRate: 9600, dataBits: 8, stopBits: 1, parity: "none", flowControl: "none" };
  graph.nodes.push({ ...makeNode("send", 20, 20, "tx"), sendOptions: { format: "hex", ending: "crlf" } });
  graph = updateSerial(graph, "rx1", settings);
  graph = updateSerial(graph, "rx2", { ...settings, baudRate: 115200 });
  graph = updateSerial(graph, "tx", { ...settings, baudRate: 4800 });
  assert.equal(graph.nodes.find(n => n.id === "tx").serial.baudRate, 9600);
  graph = updateSerial(graph, "tx", { ...settings, baudRate: 57600 });
  globalThis.localStorage = { getItem: () => JSON.stringify(graph) };
  const restored = loadGraph();
  assert.deepEqual(restored.nodes.filter(n => n.serial).map(n => n.serial.baudRate), [57600,57600,57600]);
  assert.equal(buildPlan(restored).decoders.b.frameBytes, 2);
  assert.equal(buildPlan(restored).decoders.a.frameBytes, undefined);
  assert.deepEqual(restored.nodes.find(n => n.id === "tx").sendOptions, { format: "hex", ending: "crlf" });
});

test("legacy connection and workflow drafts reopen without flow control", async () => {
  const { loadProfiles } = await server.ssrLoadModule("/src/serial/profiles.ts");
  const settings = { port: "COM7", baudRate: 9600, dataBits: 8, stopBits: 1, parity: "even", flowControl: "hardware" };
  const graph = updateSerial(example(), "rx1", { ...settings, flowControl: "software" });
  for (const stored of [[settings], null]) {
    globalThis.localStorage = { getItem: () => JSON.stringify(stored) };
    assert.deepEqual(loadProfiles(graph)[0].settings, { ...settings, flowControl: "none" });
  }
});

test("network endpoints validate before open and share only exact matches", async () => {
  const { validNetwork, initialPort, networkDraft } = await server.ssrLoadModule("/src/serial/network.ts");
  for (const mode of ["TCP", "LISTEN", "UDP"]) assert.ok(validNetwork(initialPort(mode)));
  for (const bad of ["TCP/:", "TCP/127.0.0.1:0", "TCP/0.0.0.0:42", "UDP/0.0.0.0:1/127.0.0.1:65536", "LISTEN/256.0.0.1:9"]) {
    assert.equal(validNetwork(bad), false);
  }
  assert.equal(networkDraft("TCP/127.:90"), true);
  assert.equal(networkDraft("TCP/localhost:9000"), false);
  const settings = { port: initialPort("UDP"), baudRate: 115200, dataBits: 8, stopBits: 1, parity: "none", flowControl: "none" };
  let graph = updateSerial(example(), "rx1", settings);
  graph = updateSerial(graph, "rx2", { ...settings });
  assert.equal(graph.nodes.find(n => n.id === "rx2").serial, settings);
  graph = updateSerial(graph, "rx2", { ...settings, port: "UDP/127.0.0.1:9000/127.0.0.1:9002" });
  assert.notEqual(graph.nodes.find(n => n.id === "rx2").serial.port, settings.port);
});

test("connection tabs migrate shared endpoints and restore native sessions independently of nodes", async () => {
  const { loadProfiles, restoreProfiles } = await server.ssrLoadModule("/src/serial/profiles.ts");
  const settings = { port: "COM7", baudRate: 115200, dataBits: 8, stopBits: 1, parity: "none", flowControl: "none" };
  const graph = updateSerial(updateSerial(example(), "rx1", settings), "rx2", settings);
  const tabs = loadProfiles(graph);
  assert.equal(tabs.length, 1);
  const restored = restoreProfiles(tabs, [settings, { ...settings, port: "VCOM2" }].map((connection, i) => ({ connection, sessionId: String(i) })));
  assert.equal(restored.length, 2);
  assert.equal(restored[0].id, tabs[0].id);
  assert.equal(restored[1].initial.sessionId, "1");
  assert.equal(graph.nodes.some(n => n.serial?.port === "VCOM2"), false);
});

test("named pins from one record calculate without a frame and survive reloading", () => {
  let graph = initialGraph();
  graph.nodes.find(n => n.id === "parser").config = "A=(?<hot>\\d+) B=(?<cold>\\d+)";
  graph.nodes.push({ ...makeNode("calculate",0,0,"diff"), config:"A.hot - B.cold" });
  for (const to of ["diff","chart"]) {
    for (const field of ["hot","cold","cold"]) graph = link(graph,{from:"parser",to,field});
  }
  assert.equal(graph.edges.length,5);
  globalThis.localStorage = { getItem: () => JSON.stringify(graph) };
  const loaded = loadGraph();
  assert.deepEqual(loaded.edges,graph.edges);
  const plan = buildPlan(loaded);
  const data = { history: [{hot:12,cold:7,extra:9},{hot:15,cold:1,extra:2}].map(values => ({values,receivedAt:25,breakBefore:false})) };
  const results = evaluate(plan.routes,new Map([["parser","VCOM1 RX"]]),{"VCOM1 RX/parser":data});
  assert.deepEqual(results.get("diff").history.map(row=>row.values.result),[5,14]);
  assert.deepEqual(Object.keys(results.get("chart").values),["A · VCOM1 RX · hot","B · VCOM1 RX · cold"]);
  assert.equal(results.get("diff").skipped,undefined);
});

test("selected fields retain hidden frame keys for cross-device math", () => {
  const graph = example();
  for (const edge of graph.edges.filter(e => e.to === "diff")) edge.field = "temp";
  const { routes } = buildPlan(graph);
  const data = values => ({ history: [{ values, receivedAt:7, breakBefore:false }] });
  const result = evaluate(routes,new Map([["a","COM1 RX"],["b","COM2 RX"]]),{
    "COM1 RX/a":data({timestamp:82,temp:25}),"COM2 RX/b":data({seq:82,temp:12}),
  });
  assert.equal(result.get("diff").values.result,13);
  assert.equal(result.get("diff").history[0].sync,82);
});

const { readRecipe, generate, validate, initialRecipe } = await server.ssrLoadModule("/src/plugins/regex/visual.ts");

test("visual rules preserve literal syntax, Unicode names and type choices", () => {
  assert.deepEqual(readRecipe(generate(initialRecipe)), initialRecipe);
  const fields = [
    { name: "温度", prefix: "[T]+=", kind: "number" },
    { name: "n", prefix: "N=", kind: "integer" },
    { name: "m", prefix: "", kind: "decimal" },
    { name: "code", prefix: "C=", kind: "hex" },
  ];
  for (const separator of [",", " ", "|", ")(?:", "\\"]) {
    const recipe = { fields, separator };
    const pattern = generate(recipe);
    assert.deepEqual(readRecipe(pattern), recipe);
    const line = ["[T]+=-1.23e2", "N=42", ".2", "C=0xFF"].join(separator);
    assert.deepEqual(Object.values(new RegExp(pattern).exec(line).groups), ["-1.23e2","42",".2","0xFF"]);
  }
  assert.equal(readRecipe("^T=(?<x>.*)$"), undefined);
});

test("unsafe visual edits are rejected and integers do not silently truncate", () => {
  const f = { name: "id", prefix: "ID=", kind: "integer" };
  assert.equal(validate({ fields: [f,f], separator: "," }), "duplicate");
  assert.equal(validate({ fields: [{ ...f, name: "9a" }], separator: "," }), "badName");
  assert.equal(validate({ fields: [f,{ ...f, prefix: "", name: "y" }], separator: "" }), "ambiguous");
  const recipe = { fields: [f], separator: "," };
  assert.deepEqual(readRecipe(generate(recipe)), recipe);
  assert.equal(new RegExp(generate(recipe)).test("ID=12.5"), false);
});

const { parseCalculation, calculate } = await server.ssrLoadModule("/src/plugins/workflow/calculation.ts");
const { formulaInputs } = await server.ssrLoadModule("/src/plugins/workflow/formulaInputs.ts");

test("one assignment, precedence, grouping and numeric formats", () => {
  const calc = text => calculate(parseCalculation(text), { hot: 30, cold: 21 });
  assert.deepEqual(calc("温差=hot-cold"), {温差:9});
  assert.deepEqual(calc("均值＝(hot+cold)÷2"), {均值:25.5});
  assert.deepEqual(calc("偏差 = -cold+hot×2-1e-1"), {偏差:38.9});
  assert.deepEqual(calc("hot/0"), {});
  assert.deepEqual(calc("hot+0x10"), {result:46});
  assert.deepEqual(calc("v=hex hot"), {v:30});
  assert.deepEqual(calc("crc=crc16 1,3,0,0,0,10"), {crc:0xcdc5});
  for (const text of ["x=y=hot","x=hot;z=cold","x=hot+","x=(cold","x=hot()","x=hot cold","1=hot","-".repeat(300)+"hot"]) {
    assert.equal(parseCalculation(text), undefined, text);
  }
});

test("ambiguous inputs require qualification and named results feed downstream calculations", () => {
  const graph=example();
  const info=formulaInputs(graph,"diff",new Map([["a",{names:["temp"]}],["b",{names:["temp"]}]]));
  assert.deepEqual(info.choices,["A.temp","B.temp"]);
  assert(info.unknown("temp") && !info.unknown("B.temp"));
  graph.nodes.find(n=>n.id==="diff").config="差值=A.temp-B.temp";
  graph.nodes.find(n=>n.id==="scale").config="scaled=差值*2";
  assert.deepEqual(formulaInputs(graph,"scale",new Map()).choices,["差值"]);
  const data=values=>({history:[{values}],matched:1});
  const res=evaluate(buildPlan(graph).routes,new Map([["a","A"],["b","B"]]),{
    "A/a":data({timestamp:1,temp:12}), "B/b":data({seq:1,temp:8})
  });
  assert.deepEqual(res.get("scale").history[0].values,{scaled:8});
});

test("nested math, precedence, domains and arity", () => {
  const read = formula => calculate(parseCalculation("out=" + formula), { x:3, y:4 }).out;
  assert.equal(read("sqrt(x^2+y^2)"),5);
  assert.equal(read("hypot(x,y)"),5);
  assert.equal(read("2^3^2"),512);
  assert.equal(read("-2^2+2^-2"),-3.75);
  assert.equal(read("11%3*2"),4);
  assert.equal(read("clamp(avg(x,y,20),0,6)"),6);
  assert.equal(read("max(abs(-3),round(3.6),min(1,2))"),4);
  assert.equal(read("sin(0)+cos(0)+log10(100)+ln(exp(1))"),4);
  for (const text of ["sqrt(-1)", "clamp(x,4,2)", "1%0", "abs(1/0)", "avg(x,missing)"]) {
    assert.equal(read(text),undefined);
  }
  for (const text of ["constructor(x)", "Math.sin(x)", "sqrt(x,y)", "min()", "avg(x,)", "pow(x)", "x^^y"]) {
    assert.equal(parseCalculation(text), undefined, text);
  }
});

test("input pin labels follow edges, including duplicate names and removals", () => {
  const graph = example();
  const edges = graph.edges.filter(e=>e.to==="diff");
  edges.forEach(e=>e.field="temp");
  const labels=()=>formulaInputs(graph,"diff",new Map()).groups;
  assert.deepEqual(labels(),[["A.temp"],["B.temp"]]);
  graph.edges=graph.edges.filter(e=>e!==edges[0]);
  assert.deepEqual(labels(),[["temp"]]);
});

const { range, nearest, timeWindow } = await server.ssrLoadModule("/src/plugins/regex/scope.ts");

test("scope time divisions, cursor snap and bounded review", () => {
  const times = [10,10,60,120,190,410];
  assert.equal(nearest(times, 58),60);
  assert.equal(nearest(times, 999),410);
  assert.deepEqual(timeWindow(times,0,0),{start:10,end:410,limit:0,span:400});
  assert.equal(timeWindow(times,10,900).start,10);
  assert.equal(timeWindow(times,10,0).start,310);
  assert.equal(timeWindow([8,8],0,0).start,3);
  const rows=[{values:{a:3,b:900}},{values:{a:7}}];
  assert.deepEqual(range(rows,new Set(["a"])),{center:5,div:1});
  assert.equal(range(rows,new Set()),undefined);
  assert(Number.isFinite(range([{values:{a:-1e308}},{values:{a:1e308}}],new Set(["a"])).div));
});

test("retired nodes and presets leave unrelated wiring intact", async () => {
  const graph = initialGraph();
  const saved=structuredClone(graph);
  saved.nodes.push({id:"old",kind:"python"},{id:"bytes",kind:"array"});
  saved.edges.push({from:"rx",to:"bytes"},{from:"bytes",to:"old"},{from:"old",to:"chart"});
  globalThis.localStorage = { getItem: () => JSON.stringify(saved) };
  assert.deepEqual(loadGraph(),graph);
  const {loadLibrary,readPreset}=await server.ssrLoadModule("/src/plugins/workflow/library.ts");
  const preset={kind:"calculate",name:"v",config:"x/1000"};
  globalThis.localStorage={getItem:()=>JSON.stringify([{kind:"python"},preset,{kind:"array"}])};
  assert.deepEqual(loadLibrary(),[preset]);
  await assert.rejects(readPreset(new File(["test"],"old.py")));
  await assert.rejects(readPreset(new File([JSON.stringify({...preset,kind:"array"})],"old.json")));
  assert.deepEqual(await readPreset(new File([JSON.stringify(preset)],"test.json")),preset);
});

test("plot input pins follow selected channels and assignment names", () => {
  const graph = example();
  graph.nodes.find(n=>n.id==="scale").config="电压=result/1000";
  graph.edges.push({from:"a",to:"plot",field:"temp"});
  assert.deepEqual(formulaInputs(graph,"plot",new Map()).groups,[["电压"],["temp"]]);
  graph.nodes.find(n=>n.id==="rx1").lineOnly=true;
  assert.equal(buildPlan(graph).decoders.a.lineOnly,true);
  assert.equal(buildPlan(graph).decoders.b.lineOnly,undefined);
});

const { screenY, zoomY, zoomTime, readStyles } = await server.ssrLoadModule("/src/plugins/regex/scope.ts");
test("scope zoom preserves cursor coordinates without a channel offset", () => {
  const first = {center:15,div:5};
  const second = {center:20,div:5};
  assert.equal(screenY(20, first),.375);
  assert.equal(screenY(20, second),.5);
  const updated = zoomY(first,.5,.25);
  assert.equal(updated.div,2.5);
  assert.equal(screenY(25,updated),.25);
  assert.equal(screenY(25,first),.25);
  const times=[1000,1100,1800,2000];
  const zoom = zoomTime(times,1000,1000,.5,.3);
  const {start, span} = timeWindow(times,zoom.division,zoom.back);
  assert.equal(start+.3*span,1300);
  assert.equal(timeWindow(times,100,-100).start,1000);
  assert.equal(timeWindow(times,100,100).start,1000);
});
test("stored scope settings are bounded and validated", () => {
  const axis={center:1,div:.2,offset:-2};
  globalThis.localStorage={getItem:()=>JSON.stringify([["temp",{color:"#ffcc00",axis}],["bad",{color:"url()",axis:{...axis,div:0}}]])};
  assert.deepEqual(readStyles("plot").get("temp"),{color:"#ffcc00",axis:{center:1,div:.2}});
  assert.deepEqual(readStyles("plot").get("bad"),{});
});

const { readSignal, defaultSignal, sample } = await server.ssrLoadModule("/src/plugins/workflow/generator.ts");
test("generated signals are bounded and deterministic for periodic waves", () => {
  assert.equal(sample(defaultSignal,250),30);
  assert.equal(sample({...defaultSignal,wave:"square"},750),20);
  assert.equal(sample({...defaultSignal,wave:"triangle"},500),30);
  assert.equal(sample({...defaultSignal,wave:"constant"},10),25);
  for (const patch of [{interval:0},{interval:10.5},{frequency:200},{field:"1x"},{wave:"other"},{amplitude:-1}]) {
    assert.equal(readSignal(JSON.stringify({...defaultSignal,...patch})),undefined);
  }
});
test("generator routes work without hardware and feed extraction and math", () => {
  const graph=initialGraph();
  graph.nodes.push(makeNode("generator",0,0,"gen"),{...makeNode("calculate",0,0,"calc"),config:"delta=Temp-25"});
  const wired=link(graph,{from:"gen",to:"parser"});
  wired.edges.push({from:"gen",to:"calc"},{from:"calc",to:"chart"});
  const plan=buildPlan(wired);
  assert.equal(plan.invalid,false);
  assert.equal(plan.owners.get("parser"),"gen");
  assert.equal(plan.decoders.parser.frameBytes,undefined);
  assert.deepEqual(formulaInputs(wired,"calc",new Map()).choices,["Temp"]);
  const data=values=>({values,matched:1,history:[{values,receivedAt:1,breakBefore:false}]});
  const results=evaluate(plan.routes,new Map([["gen","signal/gen"],["parser","signal/gen"]]),{
    "signal/gen/gen":data({Temp:30}),"signal/gen/parser":data({temp:30})
  });
  assert.deepEqual(Object.values(results.get("chart").values),[30,5]);
});

const { compileFrame } = await server.ssrLoadModule("/src/plugins/workflow/frame.ts");

test("frame templates encode UTF-8, typed binary and reject invalid fields", () => {
  const text = compileFrame("text:温度={temp},H={h}\\r\\n");
  assert.deepEqual(text.encode({temp:-2.5,h:30}), [...Buffer.from("温度=-2.5,H=30\r\n")]);
  assert.equal(text.encode({temp:10}),undefined);
  const binary = compileFrame("hex:AA55 {x:u16be} {y:i16le} {z:f32le} {a} 0D 0A");
  assert.deepEqual(binary.encode({x:258,y:-2,z:1,a:255}),[170,85,1,2,254,255,0,0,128,63,255,13,10]);
  for (const a of [-1,256,1.5,Infinity]) assert.equal(binary.encode({x:1,y:0,z:1,a}),undefined);
  for (const rule of ["hex:F {x}","hex:{x:f64}","text:{x","text:abc","text:{x:u8}"]) assert.equal(compileFrame(rule),undefined);
  assert.equal(compileFrame("text:"+"温".repeat(1500)+"{x}").encode({x:1}), undefined);
});

test("frame builder waits for matching generator frames and TX sends exactly once", async () => {
  const { forwarding } = await server.ssrLoadModule("/src/plugins/workflow/forward.ts");
  const nodes = ["generator","generator","frame","send"].map((kind,i)=>makeNode(kind,0,0,String(i)));
  nodes[3].serial={port:"VCOM1"};
  const edges=[{from:"0",to:"2"},{from:"1",to:"2"},{from:"2",to:"3"}];
  const plan=buildPlan({nodes,edges});
  assert.equal(plan.invalid,false);
  const sent=[];
  const pool={get:()=>({sessionId:"1",connection:{},signals:{},send:async bytes=>{sent.push(bytes);return true;}})};
  const forward=forwarding(plan,new Map([["0","a"],["1","b"]]),pool,()=>true,assert.fail);
  const data=(frame,sequence,Temp)=>({history:[{original:{frame},sequence,values:{Temp}}]});
  forward("a",[],{"a/0":data(1,1,31),"b/1":data(2,2,20)},0);
  assert.equal(sent.length,0);
  const stats={"a/0":data(2,3,35),"b/1":data(2,2,20)};
  forward("a",[],stats,2);
  forward("b",[],stats,3);
  await Promise.resolve();
  assert.deepEqual(sent,[[...Buffer.from("A.Temp=35,B.Temp=20\r\n")]]);
  nodes[2].config="text:{Temp}";
  assert.equal(buildPlan({nodes,edges}).invalid,true);
  assert.equal(compatible(nodes[2],nodes[3]),true);
  assert.equal(compatible(nodes[2],nodes[2]),false);
});

test("a captured value and its calculation share a sample without an explicit frame key", () => {
  const nodes=["source","regex","calculate","frame"].map((kind,i)=>makeNode(kind,0,0,String(i)));
  nodes[2].config="v=temp*2";
  const edges=[{from:"0",to:"1"},{from:"1",to:"2",field:"temp"},{from:"1",to:"3",field:"temp"},{from:"2",to:"3"}];
  const plan=buildPlan({nodes,edges});
  const output=evaluate(plan.routes,new Map([["1","rx"]]),{"rx/1":{history:[{values:{temp:3},sequence:1}]}});
  assert.equal(output.get("3").history[0].values.v,6);
});

const {readLayout,writeLayout,reorder}=await server.ssrLoadModule("/src/plugins/workflow/frameLayout.ts");

test("visual packet fields move with their names and encoding, retaining framing literals",()=>{
  const text=readLayout("!T={Temp},H={Hum}\\r\\n",false);
  assert.equal(writeLayout(reorder(text,1,0),false),"!H={Hum},T={Temp}\\r\\n");
  const binary=readLayout("AA {a:u16be} FF {b:i16le} 55",true);
  const result=writeLayout(reorder(binary,0,1),true);
  assert.equal(result,"AA {b:i16le} FF {a:u16be} 55");
  assert.deepEqual(compileFrame("hex:"+result).encode({a:258,b:-2}),[170,254,255,255,1,2,85]);
  assert.equal(readLayout("AA {a:u64be}",true),undefined);
  assert.equal(readLayout("T={Temp",false),undefined);
  assert.equal(readLayout("{Temp:u8}",false),undefined);
});

test("both time handles and the band stay within the same history snapshot",async()=>{
  const {selectWindow}=await server.ssrLoadModule("/src/plugins/regex/scope.ts");
  const move=(start,end,edge,delta)=>{
    const {division,back}=selectWindow(1000,2000,start,end,edge,delta);
    const w=timeWindow([1000,2000],division,back);
    return [w.start,w.end];
  };
  assert.deepEqual(move(1000,2000,"left",200),[1200,2000]);
  assert.deepEqual(move(1200,2000,"right",-300),[1200,1700]);
  assert.deepEqual(move(1200,1700,"both",900),[1500,2000]);
  assert.deepEqual(move(1200,1700,"both",-900),[1000,1500]);
  assert.deepEqual(move(1200,1700,"left",900),[1699,1700]);
  assert.deepEqual(move(1200,1700,"right",-900),[1200,1201]);
  assert.deepEqual(selectWindow(0,0,0,0,"left",1),{division:0,back:0});
});

const {compileBinary}=await server.ssrLoadModule("/src/plugins/workflow/binary.ts");
test("HEX extraction roundtrips every encoder format at every chunk boundary",async()=>{
  const {formats}=await server.ssrLoadModule("/src/plugins/workflow/frame.ts");
  for(const fmt of formats) {
    const rule="hex:AA 55 {x:"+fmt+"} 00 FF {y:u16be} 0D 0A";
    const raw={x:fmt.startsWith("f")?-3.25:fmt.startsWith("i")?-11:123,y:65281};
    const bytes=compileFrame(rule).encode(raw);
    const spec=compileBinary(rule);
    assert.equal(spec.size,bytes.length);
    for(let i=1;i<bytes.length;i++){
      const read=spec.stream();
      assert.equal(read([1,2,3,...bytes.slice(0,i)]).samples.length,0);
      const out=read([...bytes.slice(i),...bytes]);
      assert.deepEqual(out.samples.map(row=>({...row})),[raw,raw]);
    }
  }
});

test("HEX readers resync after a damaged trailer and isolate independent receiver state",()=>{
  const spec=compileBinary("hex:AA {n:i8} 55");
  const a=spec.stream(), b=spec.stream();
  a([170,2]);
  assert.equal(b([85]).samples.length,0);
  assert.equal(a([85]).samples[0].n,2);
  const next=a([170,7,0,170,255,85]);
  assert.equal(next.samples[0].n,-1);
  assert.deepEqual(next.breaks,[0]);
  a([170,1]);
  assert.equal(a([85,170,3,85],true).samples[0].n,3);
  assert.equal(compileBinary("hex:{a:i8}").stream()([1],true).lostAlignment,true);
  assert.equal(compileBinary("hex:{x:u8}{x:u16le}"),undefined);
  assert.equal(compileBinary("hex:{x:f32le}").stream()([0,0,128,127]).invalid,1);
  const large=compileBinary("hex:{x:u8}").stream()(new Array(600).fill(1));
  assert.equal(large.samples.length,512);
  assert.equal(large.dropped,88);
});

test("binary RX feeds math and two plot nodes without a native text rule",()=>{
  const graph=initialGraph();
  graph.nodes[1].binary="hex:AA {ch1:f32le} {ch2:f32be} 55";
  graph.nodes.push({...makeNode("calculate",0,0,"c"),config:"res=ch1 × abs(ch2)"},makeNode("plot",0,0,"second"));
  graph.edges.push({from:"parser",to:"c",field:"ch1"},{from:"parser",to:"c",field:"ch2"},{from:"c",to:"second"});
  const plan=buildPlan(graph);
  assert.equal(plan.invalid,false);
  assert.equal(plan.decoders.parser,undefined);
  const spec=plan.binary.get("parser");
  const [values]=compileBinary(spec).stream()(compileFrame(spec).encode({ch1:2,ch2:-3})).samples;
  const streams=evaluate(plan.routes,new Map([["parser","RX"]]),{"RX/parser":{history:[{receivedAt:100,values}]}});
  assert.deepEqual(Object.values(streams.get("chart").values),[2,-3]);
  assert.deepEqual(Object.values(streams.get("second").values),[6]);
  globalThis.localStorage={getItem:()=>JSON.stringify(graph)};
  assert.equal(loadGraph().nodes[1].binary,spec);
});

test("manual command persists format without creating any automatic route or send",()=>{
  const command={...makeNode("command",0,0,"manual"), config:"41 00 0D 0A", sendOptions:{format:"hex",ending:"crlf"}};
  const graph={nodes:[command],edges:[]};
  globalThis.localStorage={getItem:()=>JSON.stringify(graph)};
  const saved=loadGraph();
  assert.deepEqual(saved,graph);
  const plan=buildPlan(saved);
  assert.equal(plan.owners.size,0);
  assert.equal(plan.sends.length,0);
  assert.equal(plan.routes.length,0);
  assert(compatible(command,makeNode("send",0,0,"tx")));
  assert(!compatible(makeNode("generator",0,0,"gen"),command));
  command.sendOptions.format="other";
  assert.equal(loadGraph().nodes[0].kind,"source");
});

test("command wiring shares one TX with a stream and never auto-sends commands",()=>{
  const nodes=["command","command","send","send","generator","generator"].map((kind,i)=>makeNode(kind,0,0,String(i)));
  let graph={nodes,edges:[]};
  for(const from of ["4","0","1"]) graph=link(graph,{from,to:"2"});
  assert.equal(graph.edges.length,3);
  const plan=buildPlan(graph);
  assert.equal(plan.invalid,false);
  assert.deepEqual(plan.sends.map(s=>s.input.id),["4"]);
  graph=link(graph,{from:"5",to:"2"});
  assert.deepEqual(graph.edges.map(e=>e.from),["0","1","5"]);
  graph=link(graph,{from:"0",to:"3"});
  assert.deepEqual(graph.edges.map(e=>[e.from,e.to]),[["1","2"],["5","2"],["0","3"]]);
  globalThis.localStorage={getItem:()=>JSON.stringify(graph)};
  assert.deepEqual(loadGraph(),graph);
  const manual=buildPlan({nodes,edges:graph.edges.filter(e=>e.from!=="5")});
  assert.equal(manual.invalid,false);
  assert.equal(manual.sends.length,0);
  assert.equal(manual.owners.size,0);
  for(const kind of ["source","plot","frame","calculate","command","regex"]) assert(!compatible(nodes[0],makeNode(kind,0,0,"other")));
});
test("old command drafts retain names and content but drop direct serial settings",async()=>{
  const {defaultSerial}=await server.ssrLoadModule("/src/serial/settings.ts");
  const node={...makeNode("command",5,5,"cmd"),name:"Read",config:"41 00",sendOptions:{format:"hex",ending:"none"},serial:{...defaultSerial,port:"VCOM1"}};
  globalThis.localStorage={getItem:()=>JSON.stringify({nodes:[node],edges:[]})};
  const restored=loadGraph().nodes[0];
  assert.equal(restored.serial,undefined);
  assert.equal(restored.name,node.name);
  assert.equal(restored.config,node.config);
  assert.deepEqual(restored.sendOptions,node.sendOptions);
});
