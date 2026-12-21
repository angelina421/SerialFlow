import { useRef } from "react";
import { selectWindow } from "./scope";
import type { Messages } from "../../preferences/messages";

type Edge = "left" | "right" | "both";
type Props = {
  first:number; last:number; byTime:boolean; start:number; end:number; t:Messages["regex"]["scope"];
  stamp:(n:number)=>string; freeze:()=>void; change:(next:ReturnType<typeof selectWindow>)=>void;
};

export function TimeRange({first,last,byTime,start,end,t,stamp,freeze,change}: Props) {
  const drag = useRef<{edge:Edge; x:number; start:number; end:number; width:number} | null>(null);
  const full=last-first;
  const precision=byTime?1:Math.min(1,full/1000);
  const left=full ? Math.max(0,(start-first)/full)*100 : 0;
  const right=full ? Math.max(0,(last-end)/full)*100 : 0;
  function capture(edge: Edge) {
    return (event:React.PointerEvent<HTMLElement>)=>{
      if(event.button!==0 || !full) return;
      const el=event.currentTarget;
      el.setPointerCapture(event.pointerId);
      drag.current={edge,x:event.clientX,start,end,width:el.parentElement!.clientWidth};
      freeze();
    };
  }
  return <div className="time-range" role="group" aria-label={t.pan}
    onPointerMove={event=>{
      const d=drag.current;
      if (d && d.width) change(selectWindow(first,last,d.start,d.end,d.edge,(event.clientX-d.x)*full/d.width,precision));
    }}
    onLostPointerCapture={()=>{drag.current=null;}}>
    <div className="time-band" style={{left:left+"%",right:right+"%"}} onPointerDown={capture("both")}/>
    {(["left","right"] as const).map((edge,i)=>{
      const value=i?Math.min(last,end):Math.max(first,start);
      return <button key={edge} role="slider" className={"time-handle "+edge} disabled={!full}
        aria-label={i?t.end:t.begin} aria-valuetext={stamp(value)} title={stamp(value)}
        aria-valuenow={value} aria-valuemin={i?Math.max(first,start):first} aria-valuemax={i?last:Math.min(last,end)}
        style={i?{right:right+"%"}:{left:left+"%"}} onPointerDown={capture(edge)}
        onKeyDown={event=>{
          const step=full/(event.shiftKey?10:100);
          const delta=event.key==="ArrowLeft"?-step:event.key==="ArrowRight"?step:event.key==="Home"?-full:event.key==="End"?full:0;
          if(!delta) return;
          event.preventDefault();
          freeze();
          change(selectWindow(first,last,start,end,edge,delta,precision));
        }}/>;
    })}
  </div>;
}
