import { StackedPanes } from "../workbench/StackedPanes";
import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Messages } from "../preferences/messages";
import { WorkbenchIcon } from "../workbench/WorkbenchIcon";
import { buildPayload, endings, exportTraffic, formatTraffic } from "./traffic";
import type { Ending, SendFormat, TrafficBuffer, TrafficEntry } from "./traffic";
import type { NodeConnection } from "./SharedPort";

const fontSizes = Array.from({ length: 13 }, (_, index) => index + 10);
const endingOptions = ["none", "lf", "cr", "crlf"] as const;
const timeFormat = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit", minute: "2-digit", second: "2-digit", fractionalSecondDigits: 3, hour12: false,
});

function FormatSwitch({ value, label, formats, onChange }: {
  value: SendFormat;
  label: string;
  formats: Messages["serial"]["terminal"]["formats"];
  onChange: (format: SendFormat) => void;
}) {
  const [dismissed, setDismissed] = useState(false);
  const next = value === "text" ? "hex" : "text";
  const current = label + " · " + formats[value];
  const action = formats.switchTo + formats[next];

  return <button className="format-switch" type="button" data-format={value}
    aria-label={current + ", " + action} data-dismissed={dismissed}
    onPointerEnter={() => setDismissed(false)} onFocus={() => setDismissed(false)}
    onKeyDown={event => { if (event.key === "Escape") setDismissed(true); }}
    onClick={() => { setDismissed(true); onChange(next); }}>
    {/* Outlined lettering keeps the two marks aligned across system fonts. */}
    <svg key={value} aria-hidden="true" focusable="false" width="32" height="18" viewBox="0 0 36 20"
      fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
      <g transform="translate(2 0) skewX(-10)">
        {value === "text"
          ? <path d="M2 16 6.8 4h1L12 16M4 12h6.5M15 3v13m0-4c0-6 8-6 8 0s-8 6-8 0M33 9c-4-3.2-7 .1-7 3s3 6 7 3" />
          : <path d="M3 4v12M11 4v12M3 10h8M22 4h-7v12h7M15 10h6M25 4l8 12M33 4l-8 12" />}
      </g>
    </svg>
    <span className="format-switch__hint" aria-hidden="true">{current}<small>{action}</small></span>
  </button>;
}

const TrafficRow = memo(function TrafficRow({ entry, format, timestamps }: { entry: TrafficEntry; format: SendFormat; timestamps: boolean }) {
  const text = formatTraffic(entry, format);
  return (
    <li className="serial-terminal__entry" data-direction={entry.direction} data-timestamps={timestamps}>
      {timestamps && <time dateTime={new Date(entry.time).toISOString()}>{timeFormat.format(entry.time)}</time>}
      <span className="serial-terminal__badge"><WorkbenchIcon name={entry.direction} size={14} />{entry.direction.toUpperCase()}</span>
      <code>{text}</code>
    </li>
  );
});

export function SerialTerminal({ copy, serial, displayedNow }: {
  displayedNow:boolean;
  copy: Messages["serial"];
  serial: NodeConnection;
}) {
  const terminal = copy.terminal;
  const [fontSize, setFontSize] = useState(13);
  const [format, setFormat] = useState<SendFormat>("text");
  const [sendFormat, setSendFormat] = useState<SendFormat>("text");
  const [ending, setEnding] = useState<Ending>("crlf");
  const [draft, setDraft] = useState("");
  const [validation, setValidation] = useState<"invalidHex" | "tooLong" | "empty" | "emptyFile" | null>(null);
  const [showRx, setShowRx] = useState(true);
  const [showTx, setShowTx] = useState(true);
  const [timestamps, setTimestamps] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [saveState, setSaveState] = useState<"saving" | "saved" | "failed" | null>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  const [snapshot, setSnapshot] = useState<TrafficBuffer | null>(null);
  const { entries: displayed, totals } = snapshot ?? serial.traffic;
  const visible = useMemo(() => {
    if (!displayedNow || (!showRx && !showTx)) return [];
    if (showRx && showTx) return displayed;
    return displayed.filter(entry => entry.direction === (showRx ? "rx" : "tx"));
  }, [displayedNow, displayed, showRx, showTx]);
  const newCount = snapshot ? (serial.traffic.entries.at(-1)?.id ?? 0) - (snapshot.entries.at(-1)?.id ?? 0) : 0;
  const log = useRef<HTMLOListElement>(null);
  const follow = useRef(true);
  const canSend = !!serial.connection && !serial.waitingForPeer && !serial.pending && !serial.signals.break;

  useLayoutEffect(() => {
    setSnapshot(null);
    follow.current = true;
  }, [serial.sessionId]);

  useLayoutEffect(() => {
    if (log.current && !snapshot && follow.current) log.current.scrollTop = log.current.scrollHeight;
  }, [format, visible, timestamps, snapshot, fontSize]);

  function send() {
    if (!canSend) return;
    if (file) {
      setValidation(null);
      void serial.sendFile(file);
      return;
    }
    const payload = buildPayload(draft, sendFormat, ending);
    if ("error" in payload) {
      setValidation(payload.error);
      return;
    }
    setValidation(null);
    void serial.send(payload.bytes);
  }

  async function saveLog() {
    if (!visible.length || saveState === "saving") return;
    setSaveState("saving");
    try {
      const saved = await serial.saveLog(exportTraffic(visible, format, timestamps));
      setSaveState(saved ? "saved" : null);
    } catch {
      setSaveState("failed");
    }
  }

  return (
    <div className="serial-terminal">
    <StackedPanes layout="terminal" label={terminal.resize} lower={
      <form className="serial-terminal__composer" onSubmit={(event) => { event.preventDefault(); send(); }}>
        {file
          ? <div className="serial-terminal__file">
            <WorkbenchIcon name="sendFile" size={20} />
            <div><strong>{file.name}</strong><span>{file.size.toLocaleString()} B · {terminal.rawFile}</span></div>
          </div>
          : <textarea aria-label={terminal.input} placeholder={sendFormat==="hex"?terminal.placeholders.hex:undefined}
              rows={2} maxLength={16384} spellCheck={false} value={draft}
              onChange={(event) => { setDraft(event.currentTarget.value); setValidation(null); }}
              onKeyDown={(event) => {
                if (event.ctrlKey && event.key === "Enter" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  send();
                }
              }} />}
        <div className="serial-terminal__toolbar">
          <div className="serial-terminal__tool-group">
            {!file && <FormatSwitch formats={terminal.formats} value={sendFormat} label={terminal.sendFormat} onChange={(next) => {
              setSendFormat(next);
              setValidation(null);
            }} />}
            <input ref={filePicker} type="file" hidden onChange={(event) => {
              const picked = event.currentTarget.files?.[0];
              if (picked) {
                setFile(picked.size ? picked : null);
                setValidation(picked.size ? null : "emptyFile");
              }
              event.currentTarget.value = "";
            }} />
            <button type="button" className="serial-terminal__tool" data-action="choose-file" disabled={!!serial.pending}
              onClick={() => filePicker.current?.click()} title={terminal.chooseFile} aria-label={terminal.chooseFile}>
              <WorkbenchIcon name="sendFile" size={18} />
            </button>
          </div>
          <div className="serial-terminal__tool-group">
            <button type="button" className="serial-terminal__tool" data-action="clear" disabled={!!serial.pending || (!file && !draft)}
              aria-label={file ? terminal.removeFile : terminal.clearDraft} title={file ? terminal.removeFile : terminal.clearDraft}
              onClick={() => { if (file) setFile(null); else setDraft(""); setValidation(null); }}>
              <WorkbenchIcon name="eraser" size={18} />
            </button>
            <label className="serial-terminal__picker serial-terminal__line-end" title={terminal.ending}>
              <WorkbenchIcon name="lineEnd" size={18} />
              <span className="serial-terminal__ending">{terminal.ending}</span>
              <span aria-hidden="true" className="serial-terminal__ending-value">{terminal.endings[ending]}</span>
              <select aria-label={terminal.ending} value={ending} disabled={!!file || sendFormat === "hex"} onChange={(event) => {
                const picked = endingOptions.find((value) => value === event.currentTarget.value);
                if (picked) { setEnding(picked); setValidation(null); }
              }}>
                {endingOptions.map((value) => <option key={value} value={value}>{terminal.endings[value]}</option>)}
              </select>
              <WorkbenchIcon name="dropdown" size={13} />
            </label>
            {serial.fileTransfer?.status === "sending"
              ? <button type="button" className="serial-panel__button" onClick={serial.cancelFile}>{terminal.cancelFile}</button>
              : <button type="submit" className="serial-panel__button serial-panel__button--primary"
                  disabled={!canSend || (!file && !draft && (sendFormat === "hex" || !endings[ending]))}
                  title={serial.signals.break ? copy.errors.breakActive : undefined}>
                  <WorkbenchIcon name={file ? "sendFile" : "send"} size={16} />
                  {serial.pending === "send" ? copy.pending.send : file ? terminal.sendFile : terminal.send}
                </button>}
          </div>
        </div>
        {validation && <p role="alert">{terminal.validation[validation]}</p>}
      </form>
    }>
      <section className="serial-terminal__monitor" aria-label={terminal.log}>
        <div className="serial-terminal__toolbar serial-terminal__monitor-tools">
          <div className="serial-terminal__tool-group">
            <FormatSwitch formats={terminal.formats} value={format} label={terminal.display} onChange={setFormat} />
            <span className="serial-terminal__separator" aria-hidden="true" />
            <button type="button" className="serial-terminal__tool" data-filter="rx" aria-label={terminal.showRx}
              title={terminal.showRx} aria-pressed={showRx} onClick={() => setShowRx(!showRx)}><WorkbenchIcon name="rx" size={18} />RX</button>
            <button type="button" className="serial-terminal__tool" data-filter="tx" aria-label={terminal.showTx}
              title={terminal.showTx} aria-pressed={showTx} onClick={() => setShowTx(!showTx)}><WorkbenchIcon name="tx" size={18} />TX</button>
            <button type="button" className="serial-terminal__tool" aria-label={terminal.timestamps} title={terminal.timestamps}
              aria-pressed={timestamps} onClick={() => setTimestamps(!timestamps)}><WorkbenchIcon name="clock" size={16} /></button>
            <span className="serial-terminal__separator" aria-hidden="true" />
            <label className="serial-terminal__picker" title={terminal.fontSize}>
              <WorkbenchIcon name="fontSize" size={18} />
              <span aria-hidden="true">{fontSize}</span>
              <select aria-label={terminal.fontSize} value={fontSize}
                onChange={event => setFontSize(Number(event.currentTarget.value))}>
                {fontSizes.map(size => <option key={size} value={size}>{size}</option>)}
              </select>
              <WorkbenchIcon name="dropdown" size={13} />
            </label>
          </div>
          <div className="serial-terminal__tool-group">
            <button type="button" className="serial-terminal__tool" data-action="capture" disabled={!serial.connection || serial.capturePending}
              onClick={() => void serial.toggleCapture()} aria-pressed={!!serial.capture?.active}
              title={serial.capture?.active ? terminal.stopRecord : terminal.record}
              aria-label={serial.capture?.active ? terminal.stopRecord : terminal.record}>
              <WorkbenchIcon name={serial.capture?.active ? "pause" : "record"} size={18} />
            </button>
            <button type="button" className="serial-terminal__tool" data-action="save" disabled={!serial.available || !visible.length || saveState === "saving"}
              onClick={saveLog} title={terminal.saveLog} aria-label={terminal.saveLog}>
              <WorkbenchIcon name="save" size={18} />
            </button>
            <span className="serial-terminal__separator" aria-hidden="true" />
            <button type="button" className="serial-terminal__tool" data-action="clear" disabled={!serial.traffic.entries.length && !serial.overrun}
              title={terminal.clear} aria-label={terminal.clear} onClick={() => {
                follow.current = true;
                setSnapshot(null);
                setSaveState(null);
                serial.clearTraffic();
              }}><WorkbenchIcon name="eraser" size={18} /></button>
          </div>
        </div>
        <div className="serial-terminal__viewport">
          {!!displayed.length && !visible.length && <p className="serial-terminal__empty">
            <WorkbenchIcon name="filter" size={54} />{terminal.noMatchingTraffic}
          </p>}
          <ol className="serial-terminal__log" style={{ fontSize }} ref={log} aria-label={terminal.log} tabIndex={0} onScroll={(event) => {
            const { scrollTop, clientHeight, scrollHeight } = event.currentTarget;
            follow.current = scrollHeight - scrollTop - clientHeight < 16;
          }}>
            {visible.map((entry) => <TrafficRow key={entry.id} entry={entry} format={format} timestamps={timestamps} />)}
          </ol>
        </div>
      </section>
    </StackedPanes>
      <footer className="serial-terminal__monitor-footer" data-paused={!!snapshot}>
        <div className="serial-terminal__totals" title={terminal.visibleBytes}>
          {showRx && <span data-filter="rx"><WorkbenchIcon name="rx" size={15} />RX {totals.rx.toLocaleString()} B</span>}
          {showTx && <span data-filter="tx"><WorkbenchIcon name="tx" size={15} />TX {totals.tx.toLocaleString()} B</span>}
        </div>
        {serial.capture && <span className="serial-terminal__view-count" title={serial.capture.name}>
          {serial.capture.failed ? terminal.captureFailed : serial.capture.active ? terminal.recording : terminal.recorded}
          {" · "}{serial.capture.name} · {serial.capture.bytes} B {serial.capture.loss && terminal.captureLoss}
        </span>}
        <span className="serial-terminal__view-count">
          {snapshot ? `${terminal.newRecords} +${newCount.toLocaleString()}` : `${terminal.visibleRecords} ${visible.length.toLocaleString()}`}
        </span>
        <button type="button" className="serial-terminal__tool" disabled={!serial.connection || !displayed.length}
          onClick={() => {
            if (snapshot) follow.current = true;
            setSnapshot(snapshot ? null : serial.traffic);
          }}>
          <WorkbenchIcon name={snapshot ? "resume" : "hold"} size={18} />
          {snapshot ? terminal.resumeDisplay : terminal.pauseDisplay}
        </button>
      </footer>
      <div className="serial-terminal__feedback">
        {serial.fileTransfer && <p role="status">
          {terminal.transfer[serial.fileTransfer.status]} {serial.fileTransfer.sent.toLocaleString()}/{serial.fileTransfer.total.toLocaleString()} B
        </p>}
        {saveState && <p role={saveState === "failed" ? "alert" : "status"}>{terminal.saveStatus[saveState]}</p>}
        {serial.overrun && <p role="alert">{terminal.overrun}</p>}
        {serial.shortWrite && <p role="alert">{terminal.shortWrite} {serial.shortWrite.written}/{serial.shortWrite.requested} B</p>}
        {serial.error && <p role="alert">{copy.errors[serial.error.kind]}{serial.error.osCode === undefined ? "" : ` (${serial.error.osCode})`}</p>}
      </div>
    </div>
  );
}
