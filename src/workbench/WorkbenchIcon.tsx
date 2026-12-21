import type { ReactNode } from "react";

// All icons share a 24-unit grid and inherit the control's theme and state.
const transfer = <path strokeWidth="2.5" d="M5 19 19 5M8.5 5H19v10.5M4 12l3.5-3.5" />;

const paths = {
  expand: <path strokeWidth="2.2" d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/>,
  shrink: <path strokeWidth="2.2" d="M9 4v5H4m16 0h-5V4m0 16v-5h5m-16 0h5v5"/>,
  search: <><circle cx="10.5" cy="10.5" r="6.8"/><path d="m16 16 5 5"/></>,
  importPreset: <path strokeWidth="2.1" d="M12 3v11m-4-4 4 4 4-4M6 8H4l-2 8v3a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-3l-2-8h-2M2 16h5l2 2h6l2-2h5" />,
  addConnection: <path strokeWidth="2.5" d="M12 4v16M4 12h16" />,
  closeTab: <path strokeWidth="2.2" d="m6 6 12 12M18 6 6 18" />,
  trash: <path d="M3 6h18M9 6V3h6v3m-10 0 1 14h12l1-14M10 10v6m4-6v6" />,
  plus: <path d="M4 12h16M12 4v16" />,
  minus: <path d="M4 12h16" />,
  fontSize: <path strokeWidth="2.4" d="M2 7V5h12v2M8 5v14m-3 0h6m2-8h9m-4.5 0v8" />,
  lineEnd: <path strokeWidth="2.3" d="M3 5h11M3 10h6m12-4v6a4 4 0 0 1-4 4H5m4-4-4 4 4 4" />,
  sendFile: <path strokeWidth="2.1" d="M11 21H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7l5 5v2m-5-7v5h5m-8 8h12m-4-4 4 4-4 4" />,
  dropdown: <path strokeWidth="2.8" d="m5 9 7 7 7-7" />,
  rx: <g transform="rotate(180 12 12)">{transfer}</g>,
  tx: transfer,
  plot: <path d="M3 4v16h18M6 15l4-6 4 4 6-9" />,
  network: <path d="M9 3h6v5H9zM3 16h6v5H3zm12 0h6v5h-6zM12 8v4m-6 4v-4h12v4" />,
  port: <path d="M7 3h10v7H7zM5 10h14v4a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4zM12 18v4M10 6v1m4-1v1" />,
  plug: <path d="M9 2v6m6-6v6M4 8h16M6 8v4a6 6 0 0 0 12 0V8m-6 10v4" />,
  filter: <path d="M3 5h18l-7 8v6l-4 2v-8z" />,
  signal: <g strokeWidth="1.35"><path stroke="var(--rx)" d="M2 10h4l2-6 3 12 2-6h9" /><path stroke="var(--tx)" d="M2 14h5m6 0h1l2 6 2-6h4" /></g>,
  settings: <><circle cx="12" cy="12" r="3.3"/><path d="m10 2-.6 2.5-2.6 1.4-2.4-.7-2 3.5L4.2 11v2l-1.8 2.3 2 3.5 2.4-.7 2.6 1.4L10 22h4l.6-2.5 2.6-1.4 2.4.7 2-3.5-1.8-2.3v-2l1.8-2.3-2-3.5-2.4.7-2.6-1.4L14 2z"/></>,
  plugins: <><rect x="2" y="9" width="5" height="6" rx="1.3"/><rect x="16" y="2" width="6" height="6" rx="1.3"/><rect x="16" y="16" width="6" height="6" rx="1.3"/><path d="M7 12h3a2 2 0 0 0 2-2V7a2 2 0 0 1 2-2h2M10 12a2 2 0 0 1 2 2v3a2 2 0 0 0 2 2h2"/></>,
  frame: <g strokeWidth="1.6"><path d="M6 5H3v14h3m12-14h3v14h-3"/><path d="M7 9v6m5-6v6m5-6v6" stroke="var(--tx)"/></g>,
  calculate: <><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8m-8 5h2m4 0h2m-8 4h2m4 0h2"/></>,
  array: <><path d="M8 4H4v16h4m8-16h4v16h-4"/><circle cx="10" cy="12" r=".6"/><circle cx="14" cy="12" r=".6"/></>,
  regex: <><circle cx="5" cy="18" r="1.5" /><path d="M15 3v12m-5-9 10 6m-10 0 10-6" /></>,
  command: <><rect x="2" y="4" width="20" height="16" rx="4"/><path strokeWidth="2" d="m7 9 3 3-3 3m6 0h4"/></>,
  fit: <><path d="M8 4H4v4m12-4h4v4M4 16v4h4m8 0h4v-4"/><rect x="8" y="9" width="8" height="6" rx="1"/></>,
  hold: <><circle cx="12" cy="12" r="9.4" fill="currentColor" fillOpacity=".1"/><path strokeWidth="2.7" d="M9.5 8.5v7m5-7v7"/></>,
  resume: <><circle cx="12" cy="12" r="9.4" fill="currentColor" fillOpacity=".1"/><path d="M10 8.5v7l6-3.5z" fill="currentColor" strokeWidth="1.2"/></>,
  connections: <path d="M3 8h15m-4-4 4 4-4 4M21 16H6m4-4-4 4 4 4" />,
  console: <><rect x="2.5" y="4" width="19" height="16" rx="3" /><path d="m6.5 9 3 3-3 3m6 0H17" /></>,
  send: <path d="m3 10 18-7-7 18-3-8-8-3Zm8 3 10-10" />,
  collapse: <><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M9 4v16m8-11-3 3 3 3"/></>,
  arrow: <path d="M4 12h15m-6-6 6 6-6 6" />,
  back: <path d="M20 12H5m6-6-6 6 6 6" />,
  sliders: <>
    <path d="M5 3v5m0 4v9m7-18v10m0 4v4m7-18v3m0 4v11" />
    <path d="M3 8h4v4H3zm7 5h4v4h-4zm7-7h4v4h-4z" />
  </>,
  chevron: <path d="m9 5 7 7-7 7" />,
  refresh: <path d="M21 4v6h-6M3 20v-6h6M4 9a8.5 8.5 0 0 1 14-3l3 4M3 14l3 4a8.5 8.5 0 0 0 14-3" />,
  clock: <><circle cx="12" cy="12" r="8" /><path d="M12 7v5l3 2" /></>,
  play: <path d="m8 5 11 7-11 7z" />,
  pause: <path d="M8 5v14m8-14v14" />,
  record: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="4" stroke="none" fill="currentColor" /></>,
  save: <path strokeWidth="2.4" d="M12 3v12m-5-5 5 5 5-5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3M7 4v3" />,
  eraser: <path strokeWidth="2.3" d="m3 14 10-10a1.4 1.4 0 0 1 2 0l6 6a1.4 1.4 0 0 1 0 2l-8 8H8l-5-4a1.4 1.4 0 0 1 0-2ZM8 9l8 8m-3 3h8M3 9l3-3" />,
  file: <path d="M6 3h8l4 4v14H6zm8 0v5h4M9 13h6m-6 4h6" />,
  offline: <path d="m3 3 18 18M9 3v2m6-2v5m-4 0h9m-2 0v4M4 8h2v4a6 6 0 0 0 10 4m-4 2v4" />,
} satisfies Record<string, ReactNode>;

export function WorkbenchIcon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  );
}
