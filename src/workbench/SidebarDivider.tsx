import type { KeyboardEvent, PointerEvent } from "react";

export const minSidebarWidth = 176;
export const preferredSidebarWidth = 248;

export function SidebarDivider({
  label,
  width,
  maxWidth,
  onResize,
}: {
  label: string;
  width: number;
  maxWidth: number;
  onResize: (width: number) => void;
}) {
  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !event.isPrimary) return;

    // Keep receiving pointer events when a drag leaves the narrow divider.
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;

    const divider = event.currentTarget;
    const sidebar = divider.previousElementSibling;
    if (!sidebar) return;
    onResize(event.clientX - sidebar.getBoundingClientRect().left - divider.offsetWidth / 2);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = 16;
    switch (event.key) {
      case "ArrowLeft": onResize(width - step); break;
      case "ArrowRight": onResize(width + step); break;
      case "Home": onResize(minSidebarWidth); break;
      case "End": onResize(maxWidth); break;
      default: return;
    }
    event.preventDefault();
  }

  return (
    <div
      className="workbench__divider"
      role="separator"
      aria-label={label}
      aria-controls="workbench-sidebar"
      aria-orientation="vertical"
      aria-valuemin={minSidebarWidth}
      aria-valuemax={maxWidth}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onKeyDown={handleKeyDown}
    />
  );
}
