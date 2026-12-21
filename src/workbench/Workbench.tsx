import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Messages } from "../preferences/messages";
import { PreferencesPanel } from "../preferences/PreferencesPanel";
import type { Preferences } from "../preferences/preferences";
import { SerialWorkspace } from "../serial/SerialWorkspace";
import { loadGraph, nodeLimit } from "../plugins/workflow/graph";
import { loadProfiles, profile, profilesKey, restoreProfiles } from "../serial/profiles";
import { portLabel } from "../serial/network";
import { WorkflowPanel } from "../plugins/workflow/WorkflowPanel";
import { useSerialPorts } from "../serial/useSerialConnection";
import { PortPool } from "../serial/SharedPort";
import type { SerialSettings } from "../serial/useSerialConnection";
import { useRegexParser } from "../plugins/regex/useRegexParser";
import { WorkbenchIcon } from "./WorkbenchIcon";
import { minSidebarWidth, preferredSidebarWidth, SidebarDivider } from "./SidebarDivider";

type View = "connections" | "plugins" | "settings";

const maxSidebarWidth = 400;
// Reserve space for the activity rail, divider and the primary workspace.
const reservedWidth = 400;

export function Workbench({
  copy,
  preferences,
  storageAvailable,
  onPreferencesChange,
}: {
  copy: Messages;
  preferences: Preferences;
  storageAvailable: boolean;
  onPreferencesChange: (preferences: Preferences) => void;
}) {
  const discovery = useSerialPorts();
  const parser = useRegexParser();
  const [graph, setGraph] = useState(loadGraph);
  const [selected, select] = useState(() => graph.nodes[0]?.id ?? "");
  const [pool] = useState(() => new PortPool());
  const [profiles, setProfiles] = useState(() => loadProfiles(graph));
  const [current, setCurrent] = useState(profiles[0]!.id);
  const active = profiles.find(p => p.id === current) ?? profiles[0]!;
  const [saveFailed, setSaveFailed] = useState(false);
  const tab = useRef<HTMLDivElement>(null);
  const [connections, setConnections] = useState(new Map<string, SerialSettings>());
  const [pending, setPending] = useState(new Set<string>());
  const [configuration, setConfiguration] = useState<HTMLDivElement | null>(null);
  const [workflowStatus, setWorkflowStatus] = useState<HTMLSpanElement | null>(null);
  const [library, setLibrary] = useState<HTMLDivElement | null>(null);
  const properties = useRef<HTMLDialogElement>(null);
  const restored = useRef(false);
  useEffect(() => {
    if (!discovery.sessions || restored.current) return;
    restored.current = true;
    if (discovery.sessions.length) setProfiles(old => restoreProfiles(old, discovery.sessions!));
  }, [discovery.sessions]);

  useEffect(() => {
    try {
      localStorage.setItem(profilesKey, JSON.stringify(profiles.map(item => item.settings)));
      setSaveFailed(false);
    } catch { setSaveFailed(true); }
  }, [profiles]);

  const endpoints = useMemo(() => {
    const options = new Map<string, SerialSettings>();
    for (const { settings } of profiles) if (settings.port) options.set(settings.port, settings);
    return options;
  }, [profiles]);
  const livePorts = useMemo(() => new Set([...connections.values()].map(s => s.port)), [connections]);

  function addProfile() {
    if (profiles.length >= nodeLimit) return;
    const next = profile();
    setProfiles(old => [...old, next]);
    setCurrent(next.id);
  }

  function removeProfile(id: string) {
    if (profiles.length === 1 || connections.has(id) || pending.has(id)) return;
    const remaining = profiles.filter(p => p.id !== id);
    if (id === active.id) setCurrent(remaining[Math.max(0, profiles.indexOf(active) - 1)]!.id);
    setProfiles(remaining);
  }

  const onConnection = useCallback((id: string, settings: SerialSettings | null, busy: boolean) => {
    setConnections(previous => {
      if ((previous.get(id) ?? null) === settings) return previous;
      const next = new Map(previous);
      if (settings) next.set(id, settings);
      else next.delete(id);
      return next;
    });
    setPending(previous => {
      if (previous.has(id) === busy) return previous;
      const next = new Set(previous);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const [view, setView] = useState<View>("connections");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [savedWidth, setSavedWidth] = useState(preferredSidebarWidth);
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  const multi = view === "plugins";
  const connected = connections.get(active.id);
  useLayoutEffect(() => {
    if (view === "connections") tab.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [view, current]);
  const serialVisible = multi || view === "connections";
  const sidebarToggle = useRef<HTMLButtonElement>(null);
  const workflowToggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    function updateViewport() {
      setViewportWidth(window.innerWidth);
    }
    window.addEventListener("resize", updateViewport);
    return () => window.removeEventListener("resize", updateViewport);
  }, []);

  const availableWidth = Math.max(
    minSidebarWidth,
    Math.min(maxSidebarWidth, viewportWidth - reservedWidth),
  );
  const sidebarWidth = Math.min(savedWidth, availableWidth);

  function resizeSidebar(width: number) {
    setSavedWidth(Math.round(Math.min(availableWidth, Math.max(minSidebarWidth, width))));
  }

  function openProperties(id: string) {
    select(id);
    properties.current?.showModal();
  }

  function showSerialView(target: "connections" | "plugins") {
    setSidebarOpen(view !== target || !sidebarOpen);
    if (view === target) return;
    setView(target);
  }

  function toggleSidebar(open: boolean) {
    setSidebarOpen(open);
    (multi ? workflowToggle : sidebarToggle).current?.focus();
  }

  return (
    <div className="workbench">
      <div className="workbench__body">
        <nav className="activity-bar" aria-label={copy.activities}>
          <span className="workbench__brand" title="SerialFlow"><img src="/serialflow.svg" alt="SerialFlow" width="34" height="34"/></span>
          <button type="button" className="activity-bar__button" ref={sidebarToggle}
            aria-label={copy.connections} title={copy.connections} aria-controls="panel-connections workbench-sidebar"
            aria-current={view === "connections" ? "page" : undefined} aria-expanded={view === "connections" && sidebarOpen}
            onClick={() => showSerialView("connections")}>
            <WorkbenchIcon name="connections" size={22} /><span>{copy.connections}</span>
          </button>
          <button type="button" className="activity-bar__button" ref={workflowToggle}
            aria-label={copy.workflow.nav} title={copy.workflow.title} aria-controls="panel-plugins workbench-sidebar"
            aria-current={multi ? "page" : undefined} aria-expanded={multi && sidebarOpen}
            onClick={() => showSerialView("plugins")}>
            <WorkbenchIcon name="plugins" size={22} /><span>{copy.workflow.nav}</span>
          </button>
          <button type="button" className="activity-bar__button activity-bar__settings" aria-controls="panel-settings"
            aria-current={view === "settings" ? "page" : undefined} onClick={() => setView("settings")}>
            <WorkbenchIcon name="settings" size={20} /><span>{copy.settings}</span>
          </button>
        </nav>

        <aside
          id="workbench-sidebar"
          className="workbench__sidebar"
          aria-label={multi ? copy.workflow.library : copy.serial.network.label}
          hidden={!serialVisible || !sidebarOpen}
          style={{ width: sidebarWidth }}
        >
          <div className="sidebar__heading">
            <h2>{multi ? copy.workflow.library : copy.connections}</h2>
            <button type="button" className="icon-button" aria-label={copy.hideSidebar} title={copy.hideSidebar} onClick={() => toggleSidebar(false)}>
              <WorkbenchIcon name="collapse" size={15} />
            </button>
          </div>
          <div className="sidebar__devices" hidden={multi} ref={setConfiguration} />
          <div className="sidebar__library" hidden={!multi} ref={setLibrary} />
        </aside>

        {serialVisible && sidebarOpen && <SidebarDivider label={copy.resizeSidebar} width={sidebarWidth} maxWidth={availableWidth} onResize={resizeSidebar} />}

        <main className="workbench__editor">
          <section id="panel-connections" className="editor-panel communication-panel"
            aria-label={copy.connections} hidden={view !== "connections"}>
            <div className="connection-strip">
              <div className="connection-tabs" role="group" aria-label={copy.connections}>
                {profiles.map(item => {
                  const label = portLabel(item.settings.port) || copy.newPort;
                  const busy = connections.has(item.id) || pending.has(item.id);
                  const close = copy.removePort + " · " + label;
                  return <div className="connection-tab" key={item.id} ref={item === active ? tab : null}
                    data-active={item === active}>
                    <button type="button" className="connection-select" title={label}
                      aria-pressed={item === active} data-connected={connections.has(item.id)}
                      onClick={() => setCurrent(item.id)}><span>{label}</span></button>
                    <button type="button" className="connection-close" aria-label={close}
                      title={busy ? copy.disconnectBeforeClose : profiles.length === 1 ? copy.lastPort : close}
                      disabled={busy || profiles.length === 1} onClick={() => removeProfile(item.id)}>
                      <WorkbenchIcon name="closeTab" size={16}/>
                    </button>
                  </div>;
                })}
              </div>
              <button type="button" className="connection-add" title={copy.addPort}
                disabled={profiles.length >= nodeLimit} onClick={addProfile}>
                <WorkbenchIcon name="addConnection" size={18}/>{copy.addPort}
              </button>
            </div>
            <div className="communication-session">
              {profiles.map((item, index) => {
                const duplicate = !!item.settings.port && !connections.has(item.id) && profiles.some((other, i) =>
                  other !== item && other.settings.port === item.settings.port && (i < index || connections.has(other.id) || pending.has(other.id)));
                return <SerialWorkspace key={item.id + "/" + (item.initial?.sessionId ?? "")}
                  profile={item} displayed={view==="connections"} active={item === active} duplicate={duplicate} pool={pool} discovery={discovery}
                  copy={copy} parser={parser} configuration={configuration} onConnection={onConnection}
                  onSettings={settings => setProfiles(old => old.map(p => p.id === item.id ? { ...p, settings } : p))} />;
              })}
            </div>
          </section>
          <section id="panel-plugins" className="editor-panel" aria-label={copy.workflow.title} hidden={!multi}>
            <WorkflowPanel statusBar={workflowStatus} library={library} copy={copy} parser={parser} visible={multi}
              graph={graph} setGraph={setGraph} selected={selected} select={select} pool={pool}
              properties={properties} openProperties={openProperties} endpoints={endpoints} livePorts={livePorts} />
          </section>

          <section id="panel-settings" className="editor-panel" aria-label={copy.settings} hidden={view !== "settings"}>
            <PreferencesPanel
              copy={copy}
              preferences={preferences}
              storageAvailable={storageAvailable}
              onChange={onPreferencesChange}
            />
          </section>
        </main>
      </div>

      <footer className="status-bar" aria-label={copy.statusBar}>
        {multi ? <span ref={setWorkflowStatus} role="status" className="status-bar__workflow" /> : <span className="status-bar__connection" data-connected={!!connected}>
          <WorkbenchIcon name={connected ? "plug" : "offline"} size={16} />
          {connected ? portLabel(connected.port) + (/^COM/.test(connected.port) ? " · " + connected.baudRate : "") : copy.disconnected}
        </span>}
        {saveFailed && <span role="status">{copy.saveError}</span>}
      </footer>
    </div>
  );
}
