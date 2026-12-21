import { useMemo, useState } from "react";
import type { Messages } from "../../preferences/messages";
import { defaultSignal, readSignal, sample, waves } from "./generator";

type Props = { config:string; change:(config:string)=>void; disabled:boolean; t:Messages["workflow"]["signal"] };

export function SignalEditor({config,change,disabled,t}:Props) {
  const [draft, setDraft] = useState(() => {
    const s = readSignal(config) ?? defaultSignal;
    return {field:s.field,wave:s.wave,frequency:String(s.frequency),interval:String(s.interval),
      amplitude:String(s.amplitude),offset:String(s.offset)};
  });
  function update(key: keyof typeof draft, value:string) {
    const next = {...draft,[key]:value};
    setDraft(next);
    const string = JSON.stringify({field:next.field,wave:next.wave,frequency:+next.frequency,
      interval:+next.interval,amplitude:+next.amplitude,offset:+next.offset});
    change(Object.values(next).every(Boolean) && readSignal(string) ? string : "");
  }
  const s=useMemo(()=>readSignal(config),[config]);
  const path = useMemo(()=>s && Array.from({length:161},(_,i) => {
    const value = sample({...s,amplitude:s.amplitude ? 1 : 0,offset:0},i*Math.min(25,12.5/(s.frequency||1)));
    return (i?"L":"M")+i*3+" "+(42-value*32);
  }).join(" "),[s]);
  const example=useMemo(()=>s && sample(s,0),[s]);
  return <div className="signal-editor">
    <label>{t.field}<input disabled={disabled} maxLength={48} value={draft.field} onChange={e=>update("field",e.target.value)}/></label>
    <label>{t.wave}<select disabled={disabled} value={draft.wave} onChange={e=>update("wave",e.target.value)}>
      {waves.map(w=><option key={w} value={w}>{t[w]}</option>)}
    </select></label>
    {(["frequency","interval","amplitude","offset"] as const).map(key=>
      <label key={key}>{t[key]}<input type="number" step="any" disabled={disabled}
        value={draft[key]} onChange={e=>update(key,e.target.value)}/></label>)}
    {s ? <div className="signal-preview">
      <svg viewBox="0 0 480 84" preserveAspectRatio="none" aria-label={t.wave}>
        <path d="M0 42H480" stroke="var(--border)" />
        <path d={path} stroke="var(--rx)" fill="none" strokeWidth="2" vectorEffect="non-scaling-stroke"/>
      </svg>
      <code>{s.field}={example}</code>
      <p>{s.frequency*s.interval>=500 && s.wave!=="noise" && s.wave!=="constant" ? t.slow : t.tip}</p>
    </div> : <p role="alert">{t.invalid}</p>}
  </div>;
}
