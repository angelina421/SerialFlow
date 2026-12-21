import { TimeRange } from "./TimeRange";
import { WorkbenchIcon } from "../../workbench/WorkbenchIcon";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Messages } from "../../preferences/messages";
import type { PlotSample, Values } from "./useRegexParser";
import { nearest, range, timeWindow, readStyles, screenY, zoomTime, zoomY, type ChannelStyle, type Vertical } from "./scope";
import "./scope.css";

type Trace = { values: Values; history: PlotSample[]; matched: number };
type Props = Trace & { plotId: string; visible: boolean; copy: Messages["regex"]; byTime?: boolean; formatValue?: (value: number) => string };
const divisions = [1,2,5,10,20,50,100,200,500,1000,2000,5000,10000,30000,60000];
const number = (x: number) => Number.isFinite(x) ? String(+x.toPrecision(6)) : "—";
const time = (ms: number) => Math.abs(ms) >= 1000 ? number(ms / 1000) + " s" : number(ms) + " ms";
function clock(ms: number) {
  const date = new Date(ms);
  return date.toTimeString().slice(0, 8) + "." + String(date.getMilliseconds()).padStart(3, "0");
}

export function ChannelResults(props: Props) {
  const { copy, byTime, visible, formatValue } = props, t = copy.scope;
  const [held, hold] = useState<Trace>();
  const [full, expand] = useState(false);
  const [hidden, hide] = useState<string[]>([]);
  const [division, setDivision] = useState(0);
  const [back, scroll] = useState(0);
  const key = "serialflow.plot." + props.plotId;
  const [styles, setStyles] = useState(() => readStyles(key));
  const [active, select] = useState("");
  const screen = useRef<HTMLDivElement>(null);
  function update(name: string, patch: ChannelStyle) {
    setStyles(old => {
      const next = new Map(old);
      next.delete(name);
      next.set(name, {...old.get(name), ...patch});
      return next;
    });
  }
  useEffect(() => {
    const save = () => {
      try { localStorage.setItem(key, JSON.stringify([...styles].slice(-256))); }
      catch { /* Display adjustments still work in memory. */ }
    };
    const timer = window.setTimeout(save,150);
    window.addEventListener("pagehide",save);
    return () => { window.clearTimeout(timer); window.removeEventListener("pagehide",save); };
  },[styles,key]);
  const [marks, mark] = useState<number[]>([]);
  const [hover, point] = useState<number>();
  const drag = useRef<{ x: number; y: number; back: number; moved: boolean } | undefined>(undefined);
  useEffect(() => {
    if (!full) return;
    function escape(e: KeyboardEvent) { if (e.key === "Escape") expand(false); }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [full]);
  // Wheel handlers on React roots are passive. Cancel scrolling only over the grid.
  useLayoutEffect(() => {
    const el = screen.current;
    if (!el) return;
    function wheel(e: WheelEvent) {
      if (!e.deltaY || !el) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const factor = e.deltaY < 0 ? .8 : 1.25;
      if (e.shiftKey) {
        if (current) update(current.name,{axis: zoomY(axis,factor,(e.clientY-rect.top)/rect.height)});
      } else {
        const next = zoomTime(times,start,span,factor,(e.clientX-rect.left)/rect.width);
        hold(held ?? props);
        setDivision(next.division); scroll(next.back); mark([]); point(undefined);
      }
    }
    el.addEventListener("wheel",wheel,{passive:false});
    return () => el.removeEventListener("wheel",wheel);
  });
  if (!visible) return null;
  const { history, values, matched } = held ?? props;
  const channels = Object.keys(values).map((name, i) => ({ name, color: styles.get(name)?.color ?? "var(--chart-" + (1 + i % 8) + ")" }));
  const selected = channels.filter(c => !hidden.includes(c.name));
  const names = new Set(selected.map(c => c.name));
  const keyed = history.every(row => row.sync !== undefined);
  const times = history.map((row, i) => keyed ? row.sync! : matched - history.length + 1 + i);
  const bounds = timeWindow(times, division, back);
  const snap = byTime && bounds.span >= 1;
  const start = snap ? Math.round(bounds.start) : bounds.start;
  const end = snap ? Math.round(bounds.end) : bounds.end;
  const span = end-start || bounds.span;
  const limit = bounds.limit;
  const windowRows = history.filter((_, i) => times[i]! >= start && times[i]! <= end);
  const auto = range(windowRows, names);
  const current = selected.find(c => c.name === active) ?? selected[0];
  const common = (held ? range(history, names) : auto) ?? {center:0, div:1};
  const axisFor = (name: string) => styles.get(name)?.axis ?? common;
  const axis = current ? axisFor(current.name) : common;
  const { center, div } = axis;
  const changeAxis = (next: Vertical) => current && update(current.name,{axis:next});
  const x = (v: number) => (v - start) / span;

  const stamp = (v: number) => byTime ? clock(Math.round(v)) : Number.isInteger(v) ? String(v) : number(v);
  const duration = byTime ? time : number;
  const compact = (v:number) => {
    const short = (n:number) => String(+n.toPrecision(4));
    return !byTime ? short(v) : v>=1000 ? short(v/1000)+" s" : v<1 ? short(v*1000)+" µs" : short(v)+" ms";
  };
  const at = (v: number) => {
    const sample: Values = Object.create(null);
    history.forEach((row, i) => { if (times[i] === v) Object.assign(sample, row.values); });
    return sample;
  };
  const [a,b] = marks;
  const av = a === undefined ? undefined : at(a), bv = b === undefined ? undefined : at(b);
  const read = hover !== undefined && !marks.length ? at(hover) : undefined;
  const fmt = (v?: number) => v === undefined ? "—" : formatValue ? formatValue(v) : Number.isSafeInteger(v) ? String(v) : String(+v.toPrecision(9));
  function resume() { hold(undefined); mark([]); scroll(0); point(undefined); }
  function reset() { setDivision(0); setStyles(new Map([...styles].map(([name,c])=>[name,{color:c.color}]))); scroll(0); mark([]); point(undefined); }
  function cursor(el: HTMLElement, px: number) {
    const rect = el.getBoundingClientRect();
    const value = nearest(times, start + (px - rect.left) / rect.width * span);
    return value >= start && value <= end ? value : undefined;
  }
  const windowValues: Values = Object.create(null);
  for (const row of windowRows) Object.assign(windowValues,row.values);
  const view = <div className="scope" data-full={full}>
    <div className="scope-tools">
      <button className="scope-pause" aria-pressed={!!held} onClick={() => held ? resume() : hold(props)}>
        <WorkbenchIcon name={held ? "resume":"hold"} size={17}/>{held ? t.resume : t.hold}
      </button>
      <label className="timebase">{byTime ? t.time : t.axis}
        <select value={division} onChange={e => {setDivision(+e.target.value); scroll(0); mark([]);}}>
          <option value={0}>{t.auto}</option>
          {division > 0 && !divisions.includes(division) && <option value={division}>{t.custom}</option>}
          {divisions.map(n =>
            <option key={n} value={n}>{duration(n)}/div</option>)}
        </select>
        <output title={duration(span/10)+"/div"}>{divisions.includes(division) ? (byTime?"Δt ":"ΔX ")+compact(span) : compact(span/10)+"/div"}</output>
      </label>
      {current && <div className="scope-scale" style={{color:current.color}}>
        <strong title={current.name}>{current.name.split(" · ").at(-1)}</strong>
        <button title={t.out} aria-label={t.out} onClick={() => changeAxis(zoomY(axis,2))}>−</button>
        <input key={current.name+":"+div} type="number" aria-label={t.gain} title={t.gain} min="0" step="any" defaultValue={number(div)}
          onKeyDown={e=>{if(e.key==="Enter")e.currentTarget.blur();}}
          onBlur={e=>{const v=e.target.valueAsNumber; if(v>0 && Number.isFinite(v)) changeAxis({...axis,div:v}); else e.target.value=number(div);}}/>
        <span>/div</span>
        <button title={t.in} aria-label={t.in} onClick={() => changeAxis(zoomY(axis,.5))}>＋</button>
        <button aria-label={t.clearChannel} title={t.clearChannel} onClick={()=>update(current.name,{axis:undefined})}><WorkbenchIcon name="refresh" size={14}/></button>
      </div>}
      <button onClick={reset}>{t.reset}</button>
      <button className="scope-expand" title={full ? t.exit : t.full} aria-label={full ? t.exit : t.full}
        onClick={() => expand(!full)}><WorkbenchIcon name={full ? "shrink" : "expand"}/></button>
    </div>
    <div className="scope-layout">
      <div className="scope-channels"><table>
        <thead><tr><th>{copy.channel}</th><th>{av ? "A" : read ? t.cursor : copy.latest}</th>{bv && <><th>B</th><th>ΔY</th></>}</tr></thead>
        <tbody>{channels.map(({ name, color }) => <tr key={name} data-active={name===current?.name}>
          <th scope="row"><div className="scope-channel">
            <input type="checkbox" aria-label={name} checked={names.has(name)}
              onChange={e => hide(e.target.checked ? hidden.filter(n => n !== name) : [...hidden,name])}/>
            <label className="trace-color" title={t.color} style={{background:color}}>
              <input type="color" aria-label={t.color+" "+name} value={styles.get(name)?.color ?? "#54d9c0"}
                onClick={e=>{
                  const rgb=getComputedStyle(e.currentTarget.parentElement!).backgroundColor.match(/\d+/g);
                  if (rgb?.length===3) e.currentTarget.value="#"+rgb.map(c=>Number(c).toString(16).padStart(2,"0")).join("");
                }}
                onChange={e=>{select(name);update(name,{color:e.target.value});}}/>
            </label>
            <button className="trace-name" title={name} aria-pressed={current?.name===name}
              onClick={()=>{select(name);hide(hidden.filter(n=>n!==name));}}>{name.split(" · ").at(-1)}</button>
          </div></th>
          <td title={String((av ?? read ?? windowValues)[name] ?? "—")}>{fmt((av ?? read ?? windowValues)[name])}</td>
          {bv && <><td title={String(bv[name] ?? "—")}>{fmt(bv[name])}</td><td>{number(bv[name]! - av![name]!)}</td></>}
        </tr>)}</tbody>
      </table></div>
      <figure aria-label={copy.trend}>
        <div className="scope-y" style={{color:current?.color}}>{[4,2,0,-2,-4].map(n => <span key={n}>{number(center + n*div)}</span>)}</div>
        <div ref={screen} className="scope-screen" title={t.hint}
          onPointerDown={e => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            const rect = e.currentTarget.getBoundingClientRect();
            const sample = cursor(e.currentTarget,e.clientX);
            const nearby = sample === undefined ? {} : at(sample);
            let target = current, distance = 14;
            for (const channel of selected) {
              const dy = Math.abs(screenY(nearby[channel.name]!,axisFor(channel.name))*rect.height - (e.clientY-rect.top));
              if (dy < distance) { target = channel; distance = dy; }
            }
            if (target) {
              select(target.name);
              drag.current = { x:e.clientX, y:e.clientY, back, moved:false };
            }
            hold(held ?? props);
          }}
          onPointerMove={e => {
            const d = drag.current;
            if (d && Math.hypot(e.clientX - d.x,e.clientY - d.y) > 3) d.moved = true;
            if (d?.moved) {
              scroll(Math.max(0,Math.min(limit,d.back+(e.clientX-d.x)*span/e.currentTarget.clientWidth)));
              mark([]); point(undefined);
            } else point(cursor(e.currentTarget,e.clientX));
          }}
          onPointerUp={e => {
            if (drag.current && !drag.current.moved) {
              const v = cursor(e.currentTarget,e.clientX);
              if (v !== undefined) mark(marks.length === 1 ? [...marks,v] : [v]);
            }
            drag.current = undefined;
          }}
          onLostPointerCapture={() => {drag.current = undefined;}}
          onPointerLeave={() => point(undefined)}>
          <svg viewBox="0 0 1000 400" preserveAspectRatio="none" role="img" aria-label={copy.trend}>
            {selected.map(({name,color}) => {
              const path: string[] = [];
              let previous = false;
              history.forEach((row,i) => {
                if (!Object.hasOwn(row.values,name)) { if (!byTime) previous = false; return; }
                const px = x(times[i]!)*1000, py = screenY(row.values[name]!,axisFor(name))*400;
                if (!Number.isFinite(py)) { previous = false; return; }
                const xy = px.toFixed(2) + " " + py.toFixed(2);
                path.push(previous && !row.breakBefore && !row.breaks?.has(name) ? "L"+xy : "M"+xy+"l0 0");
                previous = true;
              });
              return <path key={name} data-channel={name} d={path.join(" ")} stroke={color} fill="none"
                strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke"/>;
            })}
          </svg>
          {!auto && <span className="scope-empty">{selected.length ? copy.noWindowValues : copy.chooseChannels}</span>}
          {marks.map((v,i) => <span className="scope-mark" key={i} style={{left:x(v)*100+"%"}}><b>{i?"B":"A"}</b></span>)}
          {hover !== undefined && !marks.includes(hover) && <span className="scope-hover" style={{left:x(hover)*100+"%"}}/>}
        </div>
        <figcaption><span>{stamp(start)}</span><strong>{byTime ? "Δt " : "ΔX "}{compact(span)}</strong><span>{stamp(end)}</span></figcaption>
        <TimeRange byTime={!!byTime} first={times[0]!} last={times.at(-1)!} start={start} end={end} stamp={stamp} t={t}
          freeze={()=>hold(held ?? props)} change={next=>{setDivision(next.division);scroll(next.back);mark([]);point(undefined);}}/>
      </figure>
    </div>
    <div className="scope-readout">
      {a !== undefined ? <><span>A {stamp(a)}</span>{b !== undefined ? <><span>B {stamp(b)}</span>
        <strong>{byTime ? "Δt " : "ΔX "}{duration(b-a)}</strong>
        {byTime && b!==a && <span>1/|Δt| {number(1000/Math.abs(b-a))} Hz</span>}</> : t.second}
        <button onClick={() => mark([])}>{t.clear}</button></> : hover !== undefined ? stamp(hover) : t.hint}
    </div>
  </div>;
  return full ? createPortal(view,document.body) : view;
}
