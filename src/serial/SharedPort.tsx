import { useSyncExternalStore } from "react";
import type { useSerialConnection } from "./useSerialConnection";

export type NodeConnection = ReturnType<typeof useSerialConnection>;

// TX nodes only borrow a live endpoint. Unmounting a node cannot close it.
export class PortPool {
  private current = new Map<string, NodeConnection>();
  private listeners = new Set<() => void>();

  publish(port: string, value?: NodeConnection) {
    if (value) this.current.set(port, value);
    else this.current.delete(port);
    this.listeners.forEach(notify => notify());
  }

  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => this.listeners.delete(notify);
  };

  get(port: string) { return this.current.get(port); }
}

export function usePort(pool: PortPool, port: string) {
  return useSyncExternalStore(pool.subscribe, () => pool.get(port));
}
