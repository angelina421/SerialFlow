import { endpoint, initialPort, modes, validNetwork, type Mode } from "./network";
import { useId, useRef, useState } from "react";
import type { Messages } from "../preferences/messages";
import { WorkbenchIcon } from "../workbench/WorkbenchIcon";
import { PortPicker } from "./PortPicker";
import type { SerialSettings } from "./useSerialConnection";
import type { NodeConnection } from "./SharedPort";
import { defaultSerial as defaults } from "./settings";

const parities = ["none", "even", "odd"] as const;
const rates = [9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600, 1000000];

export function SerialPanel({ copy, serial, settings = defaults, duplicate, onSettings }: {
  settings?: SerialSettings;
  duplicate: boolean;
  onSettings: (settings: SerialSettings) => void;
  copy: Messages["serial"];
  serial: NodeConnection;
}) {
  const titleId = useId();
  const [customBaud, setCustomBaud] = useState(() => !rates.includes(settings.baudRate));
  const selected = serial.connection?.port ?? settings.port;
  const address = endpoint(selected);
  const { mode } = address;
  const net = copy.network;
  const network = mode !== "SERIAL";
  const previous = useRef<Partial<Record<Mode, string>>>({});
  const virtual = selected.startsWith("VCOM");
  const device = serial.ports.find((entry) => entry.port === selected);
  const displayed = serial.connection ?? settings;
  const locked = !!serial.connection || !!serial.pending;
  const showCustomBaud = !rates.includes(displayed.baudRate) || (!serial.connection && customBaud);
  const validBaud = Number.isInteger(settings.baudRate) && settings.baudRate >= 1 && settings.baudRate <= 4000000;
  const valid = network ? validNetwork(selected) : !!device && (virtual || validBaud);
  const canConnect = serial.available && !locked && !duplicate && valid;
  const connectLabel = mode === "LISTEN" ? net.start : mode === "UDP" ? net.bind : network ? net.connect : copy.connect;
  const panelError = serial.error ?? (network ? null : serial.scanError);

  function update<K extends keyof SerialSettings>(key: K, value: SerialSettings[K]) {
    onSettings({ ...settings, [key]: value });
  }

  function field(key: "localIp" | "localPort" | "remoteIp" | "remotePort") {
    const ip = key.endsWith("Ip");
    return <label className="serial-panel__row">
      <span>{net[key]}</span>
      <input type="text" inputMode={ip ? "decimal" : "numeric"} autoComplete="off" spellCheck={false}
        maxLength={ip ? 15 : 5} value={address[key]} onChange={event => {
          const value = event.currentTarget.value;
          if (!(ip ? /^[0-9.]*$/ : /^\d*$/).test(value)) return;
          const next = { ...address, [key]: value };
          const local = next.localIp + ":" + next.localPort;
          const remote = next.remoteIp + ":" + next.remotePort;
          update("port", mode + "/" + (mode === "TCP" ? remote : mode === "UDP" ? local + "/" + remote : local));
        }} />
    </label>;
  }

  return (
    <form className="serial-panel" data-connected={!!serial.connection} aria-labelledby={titleId} onSubmit={(event) => {
      event.preventDefault();
      if (!canConnect) return;
      if (network) void serial.connect({ ...defaults, port: selected });
      else if (device) void serial.connect({ ...(virtual ? defaults : settings), port: device.port });
    }}>
      <label className="serial-panel__row serial-panel__interface">
        <strong>{net.label}</strong>
        <select value={mode} disabled={locked} onChange={event => {
          const next = modes.find(item => item === event.currentTarget.value);
          if (!next) return;
          previous.current[mode] = selected;
          update("port", previous.current[next] ?? initialPort(next));
        }}>
          {modes.map(value => <option key={value} value={value}>{net.modes[value]}</option>)}
        </select>
      </label>
      <p className="serial-panel__hint">{net.hints[mode]}</p>
      <header className="serial-panel__heading">
        <h3 id={titleId}>
          <WorkbenchIcon name={network ? "network" : "port"} size={18}/>
          {network ? net.parameters : copy.parameters}
        </h3>
        {!network && <button type="button" className="icon-button" aria-label={copy.refresh} title={copy.refresh}
          onClick={serial.refresh} disabled={!serial.available || !!serial.pending}>
          <WorkbenchIcon name="refresh" size={16}/>
        </button>}
      </header>
      {network ? <>
        <fieldset className="serial-panel__fields" disabled={locked} aria-labelledby={titleId}>
          {mode !== "TCP" && <>{field("localIp")}{field("localPort")}</>}
          {mode !== "LISTEN" && <>{field("remoteIp")}{field("remotePort")}</>}
        </fieldset>
        {!valid && <p className="serial-panel__error">{net.invalid}</p>}
        {serial.connection && mode !== "TCP" && <p className="serial-panel__hint" role="status">
          {serial.peer ? (mode === "UDP" ? net.sender : net.client) + " · " + serial.peer : mode === "LISTEN" ? net.listening : copy.connected}
        </p>}
      </> : <>
        <PortPicker ports={serial.ports} selected={device || serial.connection ? selected : ""}
          label={copy.port} placeholder={serial.ports.length ? copy.selectPort : copy.noPorts}
          locked={!serial.available || locked} onChange={port => { setCustomBaud(false); update("port", port); }} />
        <fieldset hidden={virtual} className="serial-panel__fields" aria-labelledby={titleId} disabled={!serial.available || locked}>
          <label className="serial-panel__row">
            <span>{copy.baud}</span>
            <select value={showCustomBaud ? "custom" : displayed.baudRate} onChange={(event) => {
              const value = event.currentTarget.value;
              setCustomBaud(value === "custom");
              if (value !== "custom") update("baudRate", Number(value));
            }}>
              {rates.map((rate) => <option key={rate} value={rate}>{rate}</option>)}
              <option value="custom">{copy.customBaud}</option>
            </select>
          </label>
          {showCustomBaud && <label className="serial-panel__row">
            <span>{copy.customBaud}</span>
            <input type="number" min={1} max={4000000} step={1} required value={displayed.baudRate || ""}
              onChange={(event) => update("baudRate", Number(event.currentTarget.value))} />
          </label>}
          <div className="serial-panel__framing">
            <label className="serial-panel__row">
              <span>{copy.parity}</span>
              <select value={displayed.parity} onChange={(event) => {
                const parity = parities.find((item) => item === event.currentTarget.value);
                if (parity) update("parity", parity);
              }}>
                {parities.map((parity) => <option key={parity} value={parity}>{copy.parities[parity]}</option>)}
              </select>
            </label>
            <label className="serial-panel__row">
              <span>{copy.dataBits}</span>
              <select value={displayed.dataBits} onChange={(event) => {
                const dataBits = Number(event.currentTarget.value);
                onSettings({ ...settings, dataBits, stopBits: dataBits === 5 ? 1 : settings.stopBits });
              }}>
                {[5, 6, 7, 8].map((value) => <option key={value}>{value}</option>)}
              </select>
            </label>
            <label className="serial-panel__row">
              <span>{copy.stopBits}</span>
              <select value={displayed.stopBits} onChange={(event) => update("stopBits", Number(event.currentTarget.value))}>
                <option>1</option><option disabled={displayed.dataBits === 5}>2</option>
              </select>
            </label>
          </div>
        </fieldset>
      </>}
      {duplicate && <p role="alert" className="serial-panel__error">{copy.duplicate}</p>}
      <div className="serial-panel__actions">
        {serial.connection
          ? <button key="disconnect" type="button" className="serial-panel__button" disabled={!!serial.pending} onClick={serial.disconnect}><WorkbenchIcon name="offline" size={16} />{mode === "LISTEN" ? net.stop : copy.disconnect}</button>
          : <button key="connect" type="submit" className="serial-panel__button serial-panel__button--primary"
              disabled={!canConnect}><WorkbenchIcon name="plug" size={16} />{connectLabel}</button>}
        <span role="status">{!serial.available ? copy.desktopOnly : serial.pending ? copy.pending[serial.pending] : ""}</span>
      </div>
      {panelError && <p className="serial-panel__error" role="alert">
        {copy.errors[panelError.kind]}{panelError.osCode === undefined ? "" : ` (${panelError.osCode})`}
      </p>}
    </form>
  );
}
