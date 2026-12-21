import { useEffect, useRef, useState } from "react";
import { displayText, emptyTraffic, maxSendBytes, retainTraffic } from "./traffic";
import type { TrafficEntry } from "./traffic";
import { sourceKey, useRegexParser, type ParsedBatch } from "../plugins/regex/useRegexParser";

export type SerialSettings = {
  port: string;
  baudRate: number;
  dataBits: number;
  stopBits: number;
  parity: "none" | "even" | "odd";
  flowControl: "none" | "software" | "hardware";
};

const errorKinds = [
  "networkOpen", "networkClosed", "networkWrite", "unavailable", "unsupported", "invalidSettings", "alreadyOpen", "peerClosed", "virtualFull", "portBusy",
  "portMissing", "openFailed", "scanFailed", "configureFailed", "signalFailed", "breakReleaseFailed",
  "readFailed", "writeFailed", "notConnected", "invalidPayload", "breakActive", "fileReadFailed", "saveFailed", "captureActive",
] as const;

type SerialErrorKind = (typeof errorKinds)[number];
type SerialError = { kind: SerialErrorKind; osCode?: number };
export type SerialPortInfo = { port: string; deviceName: string | null };
type SerialSignals = { dtr: boolean; rts: boolean; break: boolean };
export type SerialSession = { connection: SerialSettings; sessionId: string; signals: SerialSignals };
type SerialSnapshot = { ports: SerialPortInfo[]; sessions: SerialSession[] };
type CaptureInfo = { name: string; bytes: string; active: boolean; failed: boolean; loss: boolean };
type SerialRead = { receivedAt?: number; peer?: string; bytes: number[]; overrun: boolean; outputs?: Record<string, ParsedBatch>; capture?: CaptureInfo };
type Operation = "open" | "close" | "send";

type FileTransfer = { sent: number; total: number; status: "sending" | "complete" | "cancelled" | "interrupted" };

const inactiveSignals: SerialSignals = { dtr: false, rts: false, break: false };
// A completed write is a wakeup, never an echo. RX still comes exclusively
// from the native reader, including when TX and RX share one handle.
const wakeReaders = new Map<string,()=>void>();
const idleReadMs = 20;
const activeReadMs = 3;
const portScanIntervalMs = 2000;

function readError(error: unknown): SerialError {
  if (error && typeof error === "object" && "kind" in error) {
    const kind = errorKinds.find((candidate) => candidate === error.kind);
    if (kind) {
      return { kind, osCode: "osCode" in error && typeof error.osCode === "number" ? error.osCode : undefined };
    }
  }
  return { kind: "unavailable" };
}

export function useSerialPorts() {
  const core = window.__TAURI__?.core;
  const [ports, setPorts] = useState<SerialPortInfo[]>([]);
  const [scanError, setScanError] = useState<SerialError | null>(null);
  const [sessions, setSessions] = useState<SerialSession[] | null>(null);
  const requestScan = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!core) return;
    let active = true;
    let scanning = false;
    let initialized = false;
    const desktop = core;

    async function scan() {
      if (scanning || !active || document.hidden) return;
      scanning = true;
      try {
        const snapshot = await desktop.invoke<SerialSnapshot>("serial_list", {});
        if (!active) return;
        setPorts(snapshot.ports);
        setScanError(null);
        // Restore native sessions once on window startup. Later scans own only
        // the device list: a delayed reply must never undo a connect or disconnect.
        if (!initialized) {
          initialized = true;
          setSessions(snapshot.sessions);
        }
      } catch (reason) {
        if (active) setScanError(readError(reason));
      } finally {
        scanning = false;
      }
    }

    requestScan.current = scan;
    void scan();
    const timer = window.setInterval(scan, portScanIntervalMs);
    document.addEventListener("visibilitychange", scan);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", scan);
      requestScan.current = null;
    };
  }, [core]);

  return { ports, scanError, sessions, refresh: () => requestScan.current?.() };
}

export function useSerialConnection({
  discovery, initial, parser,
}: {
  discovery: ReturnType<typeof useSerialPorts>;
  initial?: SerialSession;
  parser: ReturnType<typeof useRegexParser>;
}) {
  const { current: parserRule, accept: acceptParsed } = parser;
  const core = window.__TAURI__?.core;
  // The connection tab owns one reader and write lock, regardless of workflow bindings.
  const [sessionId, setSessionId] = useState<string | null>(initial?.sessionId ?? null);
  const [connection, setConnection] = useState<SerialSettings | null>(initial?.connection ?? null);
  const [peer, setPeer] = useState("");
  const [signals, setSignals] = useState(initial?.signals ?? inactiveSignals);
  const [pending, setPending] = useState<Operation | null>(null);
  const [error, setError] = useState<SerialError | null>(null);
  const [traffic, setTraffic] = useState(emptyTraffic);
  const [overrun, setOverrun] = useState(false);
  const [shortWrite, setShortWrite] = useState<{ written: number; requested: number } | null>(null);
  const currentSession = useRef<string | null>(initial?.sessionId ?? null);
  const busy = useRef(false);
  const [capture, setCapture] = useState<CaptureInfo | null>(null);
  const [capturePending, setCapturePending] = useState(false);
  const captureBusy = useRef(false);
  const captureRevision = useRef(0);
  const sequence = useRef(0);
  const fileAbort = useRef<AbortController | null>(null);
  const [fileTransfer, setFileTransfer] = useState<FileTransfer | null>(null);

  function applySession(id: string | null, settings: SerialSettings | null, lines: SerialSignals) {
    if (id !== currentSession.current) {
      setPeer("");
      // Freeze only if this port belongs to the current comparison.
      if (connection && parserRule.current?.rules.has(sourceKey(connection.port, "RX"))) parser.stop();
      captureRevision.current++;
      captureBusy.current = false;
      setCapturePending(false);
      setCapture(null);
    }
    if (id !== null && id !== currentSession.current) {
      setTraffic(emptyTraffic());
      setOverrun(false);
      setFileTransfer(null);
      setShortWrite(null);
    }
    currentSession.current = id;
    setSessionId(id);
    setConnection(settings);
    setSignals(lines);
  }

  function addTraffic(direction: TrafficEntry["direction"], bytes: number[], decoded: string, time = Date.now()) {
    const entry = { id: sequence.current++, direction, bytes, text: displayText(decoded), time };
    setTraffic((previous) => retainTraffic(previous, entry));
  }

  async function run(operation: Operation, action: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setPending(operation);
    setError(null);
    try {
      await action();
    } catch (reason) {
      setError(readError(reason));
    } finally {
      busy.current = false;
      setPending(null);
    }
  }

  useEffect(() => {
    if (!core || sessionId === null || !connection) return;
    const source = sourceKey(connection.port, "RX");
    const desktop = core;
    const activeId = sessionId;
    const isNetwork = connection.port.includes("/");
    const decoder = new TextDecoder();
    let active = true;
    let timer = 0;
    let reading=false, again=false, fastUntil=0;
    function wake() {
      if (!active) return;
      fastUntil=performance.now()+65;
      if (reading) { again=true; return; }
      window.clearTimeout(timer);
      void receive();
    }

    // Only one read can be in flight. A new connection gets its own UTF-8 decoder.
    async function receive() {
      if (!active || currentSession.current !== activeId) return;
      reading=true;
      let delay = idleReadMs;
      try {
        const run = parserRule.current;
        const rule = run?.rules.get(source) ?? null;
        const captureVersion = captureRevision.current;
        const { bytes, overrun, outputs, peer, receivedAt, capture: status } = await desktop.invoke<SerialRead>("serial_read", { sessionId: activeId, rules: rule });
        if (!active || currentSession.current !== activeId) return;
        // Drain queued datagrams promptly, retaining one in-flight read.
        if (bytes.length) {
          fastUntil=performance.now()+65;
          if (isNetwork || bytes.length>=16384) delay=0;
        }
        if (peer !== undefined) {
          setPeer(peer);
          if (!peer) {
            decoder.decode();
            fileAbort.current?.abort();
          }
        }
        acceptParsed(run, source, outputs, receivedAt, bytes, overrun);
        if (status && !captureBusy.current && captureVersion === captureRevision.current) {
          setCapture(old => old && old.bytes === status.bytes && old.name === status.name && old.active === status.active
            && old.failed === status.failed && old.loss === status.loss ? old : status);
        }
        if (overrun) {
          // Do not combine a buffered UTF-8 prefix with bytes across a data loss gap.
          decoder.decode();
          setOverrun(true);
        }
        if (bytes.length) addTraffic("rx", bytes, decoder.decode(Uint8Array.from(bytes), { stream: true }), receivedAt);
      } catch (reason) {
        if (!active || currentSession.current !== activeId) return;
        const failure = readError(reason);
        if (failure.kind === "networkClosed" || failure.kind === "readFailed" || failure.kind === "notConnected") {
          applySession(null, null, inactiveSignals);
          setError(failure);
          return;
        }
        setError(failure);
      }
      reading=false;
      if (!active) return;
      if (again) { again=false; void receive(); return; }
      timer = window.setTimeout(receive, performance.now()<fastUntil ? Math.min(delay,activeReadMs) : delay);
    }

    wakeReaders.set(connection.port,wake);
    timer = window.setTimeout(receive, 0);
    return () => {
      active = false;
      if (wakeReaders.get(connection.port)===wake) wakeReaders.delete(connection.port);
      window.clearTimeout(timer);
    };
  }, [core, sessionId, connection, parserRule, acceptParsed]);

  function connect(draft: SerialSettings) {
    const settings: SerialSettings = { ...draft, flowControl: "none" };
    if (!core || busy.current || currentSession.current !== null) return;
    return run("open", async () => {
      const id = await core.invoke<string>("serial_open", { settings });
      applySession(id, settings, inactiveSignals);
    });
  }

  function disconnect() {
    const id = currentSession.current;
    if (!core || id === null || busy.current) return;
    return run("close", async () => {
      await core.invoke<void>("serial_close", { sessionId: id }).catch(reason => {
        if (readError(reason).kind !== "notConnected") throw reason;
      });
      applySession(null, null, inactiveSignals);
    });
  }

  function transmit(source: Uint8Array | File) {
    const id = currentSession.current;
    if (!core || id === null || !connection) return;
    const channel = sourceKey(connection.port, "TX");
    const isFile = source instanceof File;
    const total = isFile ? source.size : source.length;
    // At low baud rates, keep file chunks within roughly half a second on the wire
    // so they fit the driver timeout and leave frequent cancellation points.
    const chunkSize = isFile ? Math.max(1, Math.min(maxSendBytes, Math.floor(connection.baudRate / 24))) : maxSendBytes;

    let complete = false;
    return run("send", async () => {
      setShortWrite(null);
      if (!isFile) setFileTransfer(null);
      if (!total) return;
      const controller = isFile ? new AbortController() : null;
      const decoder = new TextDecoder();
      let sent = 0;
      if (controller) {
        fileAbort.current = controller;
        setFileTransfer({ sent, total, status: "sending" });
      }
      try {
        while (sent < total && currentSession.current === id && !controller?.signal.aborted) {
          const offset = sent;
          const end = Math.min(offset + chunkSize, total);
          let block: Uint8Array;
          try {
            block = isFile
              ? new Uint8Array(await source.slice(offset, end).arrayBuffer())
              : source.subarray(offset, end);
          } catch {
            throw { kind: "fileReadFailed" };
          }
          if (currentSession.current !== id || controller?.signal.aborted) break;
          const bytes = Array.from(block);
          const workflow = parserRule.current;
          const rules = workflow?.rules.get(channel) ?? null;
          const result = await core.invoke<number | { written: number; outputs: Record<string, ParsedBatch> }>(
            "serial_write", { sessionId: id, bytes, rules, complete: end === total });
          const written = typeof result === "number" ? result : result.written;
          if (typeof result !== "number" && currentSession.current === id) acceptParsed(workflow, channel, result.outputs);
          sent += written;
          if (currentSession.current !== id) break;
          const accepted = block.subarray(0, written);
          if (accepted.length) {
            const text = decoder.decode(accepted, { stream: written === block.length && sent < total });
            addTraffic("tx", Array.from(accepted), text);
            const port=connection.port;
            wakeReaders.get(port==="VCOM1" ? "VCOM2" : port==="VCOM2" ? "VCOM1" : port)?.();
          }
          if (controller) setFileTransfer({ sent, total, status: "sending" });
          // Do not silently replay data after a partial driver write.
          if (written !== block.length) {
            setShortWrite({ written: sent, requested: total });
            break;
          }
        }
        complete = sent === total;
      } finally {
        if (controller) {
          fileAbort.current = null;
          const status = complete ? "complete" : controller.signal.aborted ? "cancelled" : "interrupted";
          setFileTransfer({ sent, total, status });
        }
      }
    }).then(() => complete);
  }

  const sending=useRef<Promise<boolean> | null>(null);
  function send(bytes: number[]) {
    // A manual command may share the port with a running TX node. Keep
    // writes atomic and do not carry a queued write into a new session.
    const id=currentSession.current;
    const write=()=>id && id===currentSession.current ? transmit(Uint8Array.from(bytes)) ?? false : false;
    const next=sending.current ? sending.current.then(write) : Promise.resolve(write());
    sending.current=next;
    void next.finally(()=>{ if (sending.current===next) sending.current=null; });
    return next;
  }

  function sendFile(file: File) {
    return transmit(file);
  }

  function cancelFile() {
    fileAbort.current?.abort();
  }

  async function toggleCapture() {
    const id = currentSession.current;
    if (!core || id === null || captureBusy.current) return;
    const revision = ++captureRevision.current;
    captureBusy.current = true;
    setCapturePending(true);
    setError(null);
    try {
      const status = await core.invoke<CaptureInfo | null>("serial_capture", { sessionId: id, start: !capture?.active });
      if (revision === captureRevision.current && status) setCapture(status);
    } catch (reason) {
      if (revision === captureRevision.current) setError(readError(reason));
    } finally {
      if (revision === captureRevision.current) {
        captureRevision.current++;
        captureBusy.current = false;
        setCapturePending(false);
      }
    }
  }

  function saveLog(contents: string) {
    return core?.invoke<boolean>("serial_save_log", { contents });
  }

  function clearTraffic() {
    setTraffic(emptyTraffic());
    setOverrun(false);
    setShortWrite(null);
  }

  const waitingForPeer = !!connection?.port.startsWith("LISTEN/") && !peer;
  return { peer, waitingForPeer, available: !!core, ports: discovery.ports, connection, sessionId, signals, pending, error,
    scanError: discovery.scanError, traffic, overrun, shortWrite, refresh: discovery.refresh,
    connect, disconnect, send, clearTraffic, sendFile, cancelFile, fileTransfer, saveLog, parser, capture, capturePending, toggleCapture };
}
