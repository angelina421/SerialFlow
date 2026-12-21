import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { WorkbenchIcon } from "../workbench/WorkbenchIcon";

type Port = { port: string; deviceName: string | null };

export function PortPicker({ ports, selected, locked, label, placeholder, onChange }: {
  ports: Port[];
  selected: string;
  locked: boolean;
  label: string;
  placeholder: string;
  onChange: (port: string) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [activePort, setActivePort] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const activeIndex = Math.max(0, ports.findIndex((item) => item.port === activePort));
  const active = ports[activeIndex];
  const available = !locked && ports.length > 0;
  const expanded = open && available;

  useEffect(() => {
    if (!expanded) return;
    list.current?.focus();
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [expanded]);

  useEffect(() => {
    if (expanded) list.current?.children[activeIndex]?.scrollIntoView({ block: "nearest" });
  }, [expanded, activeIndex]);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  function expand() {
    if (!available) return;
    setActivePort(selected || ports[0]?.port || "");
    setOpen(true);
  }

  function choose(port: string) {
    onChange(port);
    close();
  }

  function navigate(event: KeyboardEvent) {
    if (!active) return;
    let index = activeIndex;
    switch (event.key) {
      case "ArrowDown": index = Math.min(index + 1, ports.length - 1); break;
      case "ArrowUp": index = Math.max(index - 1, 0); break;
      case "Home": index = 0; break;
      case "End": index = ports.length - 1; break;
      case "Escape": event.preventDefault(); close(); return;
      case "Enter":
      case " ": event.preventDefault(); choose(active.port); return;
      default: return;
    }
    event.preventDefault();
    setActivePort(ports[index]!.port);
  }

  return (
    <div className="serial-panel__row">
      <label id={id + "-port-label"} htmlFor={id + "-port-trigger"}>{label}</label>
      <div className="port-picker" ref={root} onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}>
        <button type="button" id={id + "-port-trigger"} ref={trigger} className="port-picker__trigger"
          aria-haspopup="listbox" aria-expanded={expanded} aria-controls={expanded ? id + "-port-list" : undefined}
          aria-labelledby={id + "-port-label " + id + "-port-value"} aria-disabled={!available}
          onClick={() => expanded ? close() : expand()} onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); expand(); }
          }}>
          <span id={id + "-port-value"}>{selected || placeholder}</span><WorkbenchIcon name="dropdown" size={14} />
        </button>
        {expanded && <div className="port-picker__popup">
          <div id={id + "-port-list"} ref={list} role="listbox" tabIndex={-1} aria-labelledby={id + "-port-label"}
            aria-activedescendant={id + "-port-option-" + activeIndex} onKeyDown={navigate}>
            {ports.map((item, index) => <div key={item.port} role="option" id={id + "-port-option-" + index}
              aria-selected={item.port === selected} data-active={index === activeIndex}
              aria-label={item.deviceName ? `${item.port}, ${item.deviceName}` : item.port}
              onPointerMove={() => setActivePort(item.port)} onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(item.port)}>{item.port}</div>)}
          </div>
          {active?.deviceName && <div className="port-picker__detail">{active.deviceName}</div>}
        </div>}
      </div>
    </div>
  );
}
