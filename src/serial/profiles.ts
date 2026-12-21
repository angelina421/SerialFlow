import { nodeLimit, serialKind, validSettings, type Graph } from "../plugins/workflow/graph";
import { defaultSerial } from "./settings";
import type { SerialSession, SerialSettings } from "./useSerialConnection";

export const profilesKey = "serialflow.connections.v1";
export type Profile = { id: string; settings: SerialSettings; initial?: SerialSession };

export function profile(settings = defaultSerial): Profile {
  // Older drafts can contain handshake settings that are no longer editable.
  return { id: crypto.randomUUID(), settings: { ...settings, flowControl: "none" } };
}

export function loadProfiles(graph: Graph): Profile[] {
  try {
    const saved = JSON.parse(localStorage.getItem(profilesKey) ?? "null");
    if (Array.isArray(saved) && saved.length > 0 && saved.length <= nodeLimit && saved.every(validSettings)) {
      return saved.map(settings => profile(settings));
    }
  } catch { /* Migrate settings from older workspaces if storage is unavailable. */ }
  const unique = new Map<string, SerialSettings>();
  for (const node of graph.nodes) {
    if (serialKind(node.kind) && node.serial?.port) unique.set(node.serial.port, node.serial);
  }
  return unique.size ? Array.from(unique.values(), settings => profile(settings)) : [profile()];
}

// Restore only native handles still alive after a WebView reload. Never open
// an endpoint just because its configuration was stored in a workspace.
export function restoreProfiles(saved: Profile[], sessions: SerialSession[]) {
  const next = [...saved];
  for (const session of sessions) {
    const index = next.findIndex(p => p.settings.port === session.connection.port);
    const restored = { ...profile(session.connection), initial: session };
    if (index < 0) next.push(restored);
    else next[index] = { ...restored, id: next[index]!.id };
  }
  return next;
}
