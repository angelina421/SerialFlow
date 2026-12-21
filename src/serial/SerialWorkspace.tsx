import { useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import type { Messages } from "../preferences/messages";
import type { useRegexParser } from "../plugins/regex/useRegexParser";
import { SerialPanel } from "./SerialPanel";
import { SerialTerminal } from "./SerialTerminal";
import { useSerialConnection, type SerialSettings, type useSerialPorts } from "./useSerialConnection";
import type { PortPool } from "./SharedPort";
import type { Profile } from "./profiles";

export function SerialWorkspace({ profile, active, displayed, duplicate, pool, discovery, parser, onSettings, copy, configuration, onConnection }: {
  profile: Profile;
  active: boolean; displayed:boolean;
  duplicate: boolean;
  pool: PortPool;
  discovery: ReturnType<typeof useSerialPorts>;
  parser: ReturnType<typeof useRegexParser>;
  onSettings: (settings: SerialSettings) => void;
  copy: Messages;
  configuration: HTMLElement | null;
  onConnection: (id: string, settings: SerialSettings | null, busy: boolean) => void;
}) {
  const serial = useSerialConnection({ discovery, parser, initial: profile.initial });
  const port = serial.connection?.port;
  // Connected sessions already block removal. Publishing every write's busy
  // transition here would redraw the whole workflow twice per TX packet.
  const busy = !serial.connection && !!serial.pending;
  useLayoutEffect(() => onConnection(profile.id, serial.connection, busy),
    [profile.id, onConnection, serial.connection, busy]);
  useLayoutEffect(() => () => { if (port) pool.publish(port); }, [pool, port]);
  useLayoutEffect(() => { if (port) pool.publish(port, serial); });

  return <>
    {configuration && createPortal(
      <div hidden={!active}>
        <SerialPanel settings={profile.settings} duplicate={duplicate} onSettings={onSettings} copy={copy.serial} serial={serial} />
      </div>, configuration)}
    <div className="serial-session-view" hidden={!active} role="region" aria-label={profile.settings.port || copy.messages}>
      <SerialTerminal displayedNow={displayed && active} copy={copy.serial} serial={serial} />
    </div>
  </>;
}
