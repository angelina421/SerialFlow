export const modes = ["SERIAL", "TCP", "LISTEN", "UDP"] as const;
export type Mode = typeof modes[number];

// The port pool uses the complete endpoint as its identity, including the UDP
// destination. Partially typed addresses may be saved but cannot be opened.
export function networkDraft(port: string) {
  return /^(?:(?:TCP|LISTEN)\/[0-9.]{0,15}:\d{0,5}|UDP\/[0-9.]{0,15}:\d{0,5}\/[0-9.]{0,15}:\d{0,5})$/.test(port);
}

export function endpoint(port: string) {
  const [prefix, first, second] = port.split("/");
  const mode = modes.find(m => m === prefix) ?? "SERIAL";
  const [localIp = "", localPort = ""] = (mode === "TCP" ? "" : first ?? "").split(":");
  const [remoteIp = "", remotePort = ""] = ((mode === "TCP" ? first : second) ?? "").split(":");
  return { mode, localIp, localPort, remoteIp, remotePort };
}

export function initialPort(mode: Mode) {
  switch (mode) {
    case "TCP": return "TCP/127.0.0.1:9000";
    case "LISTEN": return "LISTEN/127.0.0.1:9000";
    case "UDP": return "UDP/127.0.0.1:9000/127.0.0.1:9001";
    case "SERIAL": return "";
  }
}

export function validNetwork(port: string) {
  if (!networkDraft(port)) return false;
  const [mode, ...addresses] = port.split("/");
  return addresses.every((address, index) => {
    const [ip = "", number = ""] = address.split(":");
    const parts = ip.split(".");
    return parts.length === 4 && parts.every(v => String(Number(v)) === v && Number(v) <= 255)
      && (ip !== "0.0.0.0" || (index === 0 && mode !== "TCP"))
      && /^[1-9]\d*$/.test(number) && Number(number) <= 65535;
  });
}

export function portLabel(port: string) {
  return port.replace("LISTEN/", "TCP ◀ ").replace("TCP/", "TCP ▶ ").replace("UDP/", "UDP ").replace("/", " → ");
}
