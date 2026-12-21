import { useRef, useSyncExternalStore, type ReactNode } from "react";

const sizes = { workflow: 42, terminal: 76 };
const listeners = new Set<() => void>();
type Layout = keyof typeof sizes;
for (const name of ["workflow", "terminal"] as const) {
  try {
    const saved = Number(localStorage.getItem("serialflow.layout." + name));
    if (saved >= 5 && saved <= 95) sizes[name] = saved;
  } catch { /* The split still works if storage is disabled. */ }
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function StackedPanes({ layout, label, children, lower, collapsed = false }: {
  layout: Layout; label: string; children: ReactNode; lower?: ReactNode; collapsed?: boolean;
}) {
  const expanded = lower && !collapsed;
  const ratio = useSyncExternalStore(subscribe, () => sizes[layout]);
  const ref = useRef<HTMLDivElement>(null);
  const terminal = layout === "terminal";
  const min = terminal ? 165 : 110, bottom = terminal ? 125 : 205;
  function resize(next: number) {
    const height = ref.current!.clientHeight;
    if (!height) return;
    sizes[layout] = Math.max(5, min*100/height, Math.min(95, next, (height-bottom-10)*100/height));
    listeners.forEach(notify => notify());
  }
  function save() {
    try { localStorage.setItem("serialflow.layout." + layout, String(sizes[layout])); }
    catch { /* Keep this session's layout. */ }
  }
  return <div className="stacked-panes" data-layout={layout} ref={ref}
    style={{ minHeight: expanded ? min+bottom+10 : min, gridTemplateRows: expanded ?
      "clamp("+min+"px,"+ratio+"%,calc(100% - "+(bottom+10)+"px)) 10px minmax(0,1fr)" : "minmax(0,1fr)" }}>
    {children}
    {lower && <>
      <div hidden={collapsed} className="row-divider" role="separator" tabIndex={0} aria-label={label} title={label}
        aria-orientation="horizontal" aria-valuenow={Math.round(ratio)} aria-valuemin={5} aria-valuemax={95}
        onPointerDown={e => {
          if (!e.isPrimary || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          e.currentTarget.focus({ preventScroll: true });
        }}
        onPointerMove={e => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          const rect = ref.current!.getBoundingClientRect();
          resize((e.clientY-rect.top-5)*100/rect.height);
        }}
        onLostPointerCapture={save}
        onDoubleClick={() => { resize(terminal ? 76 : 42); save(); }}
        onKeyDown={e => {
          const step = e.key === "ArrowUp" ? -3 : e.key === "ArrowDown" ? 3 : 0;
          if (!step) return;
          e.preventDefault();
          resize(100*e.currentTarget.previousElementSibling!.getBoundingClientRect().height/ref.current!.clientHeight + step);
          save();
        }}/>
      {lower}
    </>}
  </div>;
}
