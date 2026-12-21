import { useRef, useState, type PointerEvent } from "react";
import type { Messages } from "../../preferences/messages";
import { WorkbenchIcon } from "../../workbench/WorkbenchIcon";
import { plugins } from "./graph";
import { capacity, libraryKey, loadLibrary, readPreset, type Entry, type Preset } from "./library";

export const icon = { command:"command", frame: "frame", generator: "signal", source: "rx", send: "tx", regex: "regex", calculate: "calculate", plot: "plot" } as const;

export function PluginLibrary({ copy, disabled, start, add }: {
  copy: Messages["workflow"]; disabled: boolean;
  start: (e: PointerEvent<HTMLButtonElement>, item: Entry) => void;
  add: (item: Entry, keyboard: boolean) => void;
}) {
  const t = copy.catalog;
  const input = useRef<HTMLInputElement>(null);
  const [saved, setSaved] = useState(() => {
    try { return loadLibrary(); } catch { return null; }
  });
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [removing, setRemoving] = useState("");
  const local = saved ?? [];
  function save(next: Preset[]) {
    try {
      localStorage.setItem(libraryKey, JSON.stringify(next));
      setSaved(next);
      setRemoving("");
      setMessage("");
      return true;
    } catch { setMessage(t.storage); return false; }
  }
  async function importFile(file: File) {
    setBusy(true);
    try {
      const preset = await readPreset(file);
      if (local.some(p => p.name.toLowerCase() === preset.name.toLowerCase())) setMessage(t.duplicate);
      else if (save([preset, ...local])) setSearch("");
    } catch { setMessage(t.invalid); }
    finally { setBusy(false); }
  }
  const unavailable = !saved || busy || local.length >= capacity;
  const query = search.trim().toLowerCase();
  function group(label: string, items: Entry[]) {
    const matches = items.filter(({kind, preset}) =>
      [kind, copy.names[kind], copy.types[kind], copy.descriptions[kind], preset?.name].join(" ").toLowerCase().includes(query));
    if (!matches.length) return null;
    return <section><h3>{label}<span>{matches.length}</span></h3>
      {matches.map(item => {
        const {kind, preset} = item;
        const name = preset?.name ?? copy.names[kind];
        return <div className="plugin-row" key={name}>
          <button type="button" data-add={kind} disabled={disabled} title={name + " · " + copy.descriptions[kind] + " · " + copy.gesture}
            aria-label={t.add + " " + name} onPointerDown={e => start(e, item)} onClick={e => add(item, e.detail === 0)}>
            <WorkbenchIcon name={icon[kind]} size={21} />
            <span><strong>{name}</strong><small>{copy.descriptions[kind]}</small></span>
            <WorkbenchIcon name="plus" size={15} />
          </button>
          {preset && <button type="button" disabled={busy} className="plugin-remove" aria-label={t.remove + " " + name}
            title={t.remove} onClick={() => setRemoving(removing === name ? "" : name)}><WorkbenchIcon name="minus" size={14}/></button>}
          {removing === name && preset && <div className="plugin-confirm">
            <button type="button" disabled={busy} onClick={() => save(local.filter(p => p !== preset))}>{t.remove}</button>
            <button type="button" onClick={() => setRemoving("")}>{t.cancel}</button>
          </div>}
        </div>;
      })}
    </section>;
  }
  const user = group(t.local, local.map(preset => ({kind: preset.kind, preset})));
  const builtIn = group(t.builtIn, [{kind: "source"}, {kind: "send"}, {kind:"command"}, ...plugins.map(kind => ({kind}))]);
  return <div className="flow-palette">
    <header>
      <label className="plugin-search"><WorkbenchIcon name="search" size={16}/>
        <input type="search" aria-label={t.search} placeholder={t.search} value={search}
        onChange={e => {setSearch(e.target.value); setRemoving(""); setMessage("");}}/>
      </label>
      <input hidden ref={input} type="file" accept=".json" onChange={e => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (file) void importFile(file);
      }}/>
      <button type="button" title={t.tip} disabled={unavailable}
        onClick={() => input.current?.click()}><WorkbenchIcon name="importPreset" size={18}/>{t.import}</button>
    </header>
    <small role="status">{!saved ? t.storage : message || (local.length >= capacity ? t.full : "")}</small>
    <div className="plugin-results">{user}{builtIn}{!user && !builtIn && <p>{t.empty}</p>}</div>
  </div>;
}
