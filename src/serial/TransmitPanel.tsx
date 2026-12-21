import { useState } from "react";
import type { Messages } from "../preferences/messages";
import { WorkbenchIcon } from "../workbench/WorkbenchIcon";
import { buildPayload, type Ending, type SendFormat } from "./traffic";
import { defaultSend, type SendOptions } from "./settings";
import { usePort, type PortPool } from "./SharedPort";

export function TransmitPanel({ pool, port, copy, automatic, locked, raw, options = defaultSend, onChange }: {
  automatic: boolean; locked: boolean; raw: boolean;
  options?: SendOptions;
  onChange: (options: SendOptions) => void;
  pool: PortPool;
  port: string;
  copy: Messages["serial"]["terminal"];
}) {
  // Keep drafts per instance in memory. Loading a graph never schedules a write.
  const serial = usePort(pool, port);
  const [draft, setDraft] = useState("");
  const { format, ending } = options;
  const setFormat = (format: SendFormat) => onChange({ format, ending });
  const setEnding = (ending: Ending) => onChange({ format, ending });
  const last = serial?.traffic.entries.at(-1);
  const payload = buildPayload(draft, format, ending);
  const ready = !!draft && !!serial?.connection && !serial.waitingForPeer && !serial.pending && !serial.signals.break;
  function send() {
    if (ready && "bytes" in payload) void serial.send(payload.bytes);
  }
  return <div className="flow-details tx-compose">
    {automatic && <p>{raw ? copy.forwardRaw : copy.forwardValues}</p>}
    {!raw && <label>{copy.sendFormat}
      <select disabled={automatic && locked} value={format} onChange={e => setFormat(e.target.value === "text" ? "text" : "hex")}>
        <option value="text">{copy.formats.text}</option><option value="hex">{copy.formats.hex}</option>
      </select>
    </label>}
    {!raw && format === "text" && <label>{copy.ending}
      <select disabled={automatic && locked} value={ending} onChange={e => setEnding(e.target.value as Ending)}>
        {(["none","lf","cr","crlf"] as const).map(key => <option key={key} value={key}>{copy.endings[key]}</option>)}
      </select>
    </label>}
    {!automatic && <><label>{copy.input}
      <textarea rows={4} spellCheck={false} value={draft} maxLength={16384}
        placeholder={format === "text" ? "Temp=25.6" : copy.placeholders.hex}
        onChange={e => setDraft(e.target.value)}
        onKeyDown={e => {
          if (e.ctrlKey && e.key === "Enter") {
            e.preventDefault();
            if (!e.repeat && !e.nativeEvent.isComposing) send();
          }
        }}/>
    </label>
    <div className="tx-actions">
      <button type="button" disabled={!ready || "error" in payload} title={copy.shortcut} onClick={send}>
        <WorkbenchIcon name="send" size={15}/>{copy.send}
      </button>
      <small>{"bytes" in payload ? payload.bytes.length + " B" : copy.validation[payload.error]}</small>
    </div>
    </>}
    {last?.direction === "tx" && <p role="status">{copy.sentBytes} {new Date(last.time).toLocaleTimeString()} · {last.bytes.length} B</p>}
    {serial?.shortWrite && <p role="alert">{copy.shortWrite}</p>}
  </div>;
}
