import { compileBinary } from "./binary";
import { buildPayload } from "../../serial/traffic";
import { useRef, useState } from "react";
import type { Messages } from "../../preferences/messages";
import type { Values } from "../regex/useRegexParser";
import type { formulaInputs } from "./formulaInputs";
import { readLayout, writeLayout, reorder, types, type Layout, type Field } from "./frameLayout";
import { autoFrame, compileFrame, formats, framePreview } from "./frame";

export function FrameEditor({ t, config, change, disabled, inputs, latest, receive }: {
  receive?: {label:string; config:string}[];
  t: Messages["workflow"]["packet"]; config: string; change: (config: string) => void;
  disabled: boolean; inputs: ReturnType<typeof formulaInputs>; latest?: Values;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  const [format, setFormat] = useState<string>("f32le");
  const hex = !!receive || config.startsWith("hex");
  const drafts = useRef(new Map<string,string>());
  const prefix = hex ? "hex:" : "text:";
  const auto = config === prefix.slice(0,-1);
  const template = auto ? autoFrame(hex,inputs.choices) : config.slice(prefix.length);
  const [advanced, setAdvanced] = useState(() => !readLayout(template,hex));
  const [draft,setDraft] = useState<{config:string;layout:Layout}>();
  const [over, hover] = useState<number>();
  const [limit, warn] = useState(false);
  const layout = !auto && draft?.config === config ? draft.layout : readLayout(template,hex);
  function save(next: Layout) {
    const text = prefix + writeLayout(next,hex);
    warn(text.length > 2048);
    if (text.length > 2048) return;
    setDraft({config:text,layout:next});
    change(text);
  }
  function patch(i: number, value: Partial<Field>) {
    if (layout) save({...layout,fields:layout.fields.map((f,j) => i===j ? {...f,...value} : f)});
  }
  function append(name:string) {
    if (!layout) return;
    save({...layout,fields:[...layout.fields,{name,type:"f32",endian:"le",label:hex ? "" : name+"="}],
      gaps:[...layout.gaps,layout.fields.length ? hex ? " " : "," : ""]});
  }
  const [probe,setProbe]=useState<string>();
  const binary=receive ? compileBinary(config) : undefined;
  const frame = compileFrame(config,inputs.choices);
  const example=binary && frame?.encode(Object.fromEntries(binary.names.map((key,i)=>[key,i+1])));
  const line=probe ?? (example ? framePreview(example,true) : "");
  const test=receive && line ? buildPayload(line,"hex","none") : undefined;
  const decoded=binary && test && "bytes" in test && test.bytes.length===binary.size
    ? binary.stream()(test.bytes).samples[0] : undefined;
  function addField() {
    let i=1;
    while (layout?.fields.some(f=>f.name==="ch"+i)) i++;
    append("ch"+i);
  }
  const sample = latest ?? Object.fromEntries(inputs.choices.map((key,i) => [key,i+1]));
  const bytes = frame && !frame.refs.some(inputs.unknown) && frame.encode(sample);
  function insert(token: string) {
    const el = box.current!;
    const next = template.slice(0,el.selectionStart) + token + template.slice(el.selectionEnd);
    if (next.length + prefix.length > 2048) return;
    const pos = el.selectionStart + token.length;
    change(prefix + next);
    el.focus();
    requestAnimationFrame(() => el.setSelectionRange(pos,pos));
  }
  return <div className="formula-editor frame-editor">
    <div className="rx-modes">
      <button aria-pressed={!advanced} disabled={!layout || !advanced} onClick={()=>setAdvanced(false)}>{t.visual}</button>
      <button aria-pressed={advanced} disabled={advanced} onClick={()=>{setAdvanced(true);warn(false);}}>{t.advanced}</button>
    </div>
    {receive ? <div className="formula-ops">
      {receive.length>0 && <select aria-label={t.from} value="" disabled={disabled} onChange={e=>{
        const chosen=receive[Number(e.target.value)];
        if (chosen) {setDraft(undefined);change(chosen.config);setProbe(undefined);setAdvanced(false);}
      }}>
        <option disabled value="">{t.from}</option>
        {receive.map((r,i)=><option key={i} value={i}>{r.label}</option>)}
      </select>}
      {binary && <strong>{binary.size} B</strong>}
      {!advanced && layout && <button disabled={disabled || layout.fields.length>=8} onClick={addField}>＋ {t.add} · {layout.fields.length}/8</button>}
    </div> : <div className="formula-ops">
      <label>{t.format}<select value={prefix} disabled={disabled} onChange={e => { warn(false); drafts.current.set(prefix,config); change(drafts.current.get(e.target.value) ?? e.target.value.slice(0,-1)); }}>
        <option value="text:">UTF-8</option><option value="hex:">HEX</option>
      </select></label>
      <button disabled={disabled || auto} onClick={() => {warn(false);change(prefix.slice(0,-1));}}>{t.auto}</button>
    </div>}
    {advanced && !layout && <p role="alert">{t.fix}</p>}
    {!advanced && layout && <div className="frame-visual" data-receive={!!receive}>
      <div className="frame-bounds">
        <label>{t.head}<input disabled={disabled || !layout.fields.length} value={layout.gaps[0] ?? ""} placeholder={hex ? "AA 55" : "$"}
          onChange={e=>save({...layout,gaps:[e.target.value,...layout.gaps.slice(1)]})}/></label>
        <label>{t.tail}<input disabled={disabled} value={layout.tail} placeholder={hex ? "0D 0A" : "\\r\\n"}
          onChange={e=>save({...layout,tail:e.target.value})}/></label>
      </div>
      <div className="frame-row frame-columns" data-hex={hex}>
        <span/><span>{t.field}</span><span>{hex?t.type:t.label}</span>{hex && <span>{t.order}</span>}<span>{t.gap}</span>
      </div>
      {layout.fields.map((f,i) => <div className="frame-row" data-hex={hex} data-index={i} data-over={over===i} key={i}>
        <button className="frame-grip" title={t.drag} aria-label={t.drag+" "+f.name} disabled={disabled}
          onKeyDown={e=>{
            const to = i+(e.key==="ArrowUp"?-1:e.key==="ArrowDown"?1:0);
            if (to===i || !layout.fields[to]) return;
            e.preventDefault();
            const root=e.currentTarget.closest(".frame-visual");
            save(reorder(layout,i,to));
            root?.querySelectorAll<HTMLButtonElement>(".frame-grip")[to]?.focus();
          }}
          onPointerDown={e=>{if(e.button===0){e.currentTarget.setPointerCapture(e.pointerId);hover(i);}}}
          onPointerMove={e=>{
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
            const rows=e.currentTarget.closest(".frame-visual")!.querySelectorAll<HTMLElement>("[data-index]");
            let to=0;
            for (const row of rows) if (e.clientY>=row.getBoundingClientRect().top) to=Number(row.dataset.index);
            hover(to);
          }}
          onPointerUp={()=>{if(over!==undefined && over!==i)save(reorder(layout,i,over));hover(undefined);}}
          onLostPointerCapture={()=>hover(undefined)}>⠿</button>
        {receive ? <input aria-label={t.field+" "+(i+1)} maxLength={48} disabled={disabled} value={f.name}
          onChange={e=>patch(i,{name:e.target.value})}/> : <code title={f.name}>{f.name}</code>}
        {hex ? <>
          <select disabled={disabled} aria-label={f.name+" "+t.type} value={f.type} onChange={e=>patch(i,{type:e.target.value})}>
            {types.map(type=><option key={type} value={type}>{type.toUpperCase()}</option>)}
          </select>
          <select disabled={disabled || f.type.endsWith("8")} aria-label={f.name+" "+t.order}
            value={f.type.endsWith("8")?"":f.endian} onChange={e=>patch(i,{endian:e.target.value})}>
            {f.type.endsWith("8") ? <option value="">—</option> : <><option value="le">{t.little}</option><option value="be">{t.big}</option></>}
          </select>
        </> : <input disabled={disabled} aria-label={f.name+" "+t.label} value={f.label} onChange={e=>patch(i,{label:e.target.value})}/>}
        {i+1<layout.fields.length ? <input disabled={disabled} aria-label={f.name+" "+t.gap} value={layout.gaps[i+1]}
          onChange={e=>save({...layout,gaps:layout.gaps.map((g,j)=>j===i+1?e.target.value:g)})}/> : <span>—</span>}
        {receive && <button title={t.remove} aria-label={t.remove+" "+f.name} disabled={disabled || layout.fields.length===1}
          onClick={()=>save({...layout,fields:layout.fields.filter((_,j)=>j!==i),gaps:layout.gaps.filter((_,j)=>j!==(i||1))})}>×</button>}
      </div>)}
      <div className="formula-choices">{inputs.choices.filter(key=>!layout.fields.some(f=>f.name===key)).map(key=>
        <button key={key} disabled={disabled} onClick={()=>append(key)}>+ {key}</button>)}</div>
      <label>{t.template}<output>{template}</output></label>
      {limit && <p role="alert">{t.limit}</p>}
    </div>}
    {(advanced || !layout) && <><div className="formula-choices">
      {hex && !receive && <select disabled={disabled} aria-label={t.format + " HEX"} value={format} onChange={e => setFormat(e.target.value)}>
        {formats.map(f => <option key={f}>{f}</option>)}
      </select>}
      {inputs.choices.map(key => <button key={key} disabled={disabled}
        onClick={() => insert("{" + key + (hex ? ":" + format : "") + "}")}>{key}</button>)}
      {!hex && ["\\r\\n","\\n",","].map(token => <button key={token} disabled={disabled} onClick={() => insert(token)}>{token}</button>)}
    </div>
    <textarea aria-label={t.template} spellCheck={false} ref={box} rows={3} disabled={disabled}
      maxLength={2048-prefix.length} value={template} onChange={e => {setDraft(undefined);change(prefix + e.target.value);}}/></>}
    {receive ? <>
      {binary ? <>
        <label>{t.probe}<input value={line} maxLength={4096} spellCheck={false} onChange={e=>setProbe(e.target.value || undefined)}/></label>
        {decoded ? <div className="formula-status">{binary.names.map(key=><code key={key}>{key} = {decoded[key]}</code>)}</div>
          : <p role="alert">{t.invalid}</p>}
      </> : <p role="alert">{t.bad}</p>}
      <p>{t.direct}</p>
    </> : <>{!inputs.choices.length ? <p>{t.empty}</p> : bytes ? <div className="formula-status">
      {latest ? t.actual : t.preview} · {bytes.length} B <code>{framePreview(bytes,hex)}</code>
    </div> : <p role="alert">{t.invalid}</p>}
    <p>{hex && t.binary} {t.hint}</p></>}
  </div>;
}
