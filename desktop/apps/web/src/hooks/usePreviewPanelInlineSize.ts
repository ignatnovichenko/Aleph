import { useState } from "react";

import { type ResizableWidthHandlers, useResizableWidth } from "./useResizableWidth";
import { observeResize } from "../lib/observeResize";
import {
  ALEPH_MAX_PANEL_GAP,
  MIN_CHAT_COLUMN_WIDTH,
  MIN_PREVIEW_PANEL_WIDTH,
} from "../rightPanelLayout";

export interface PreviewPanelInlineSize {
  readonly width: number;
  readonly handlers: ResizableWidthHandlers;
  /** Ref-callback body for the panel host: measures the row the panel shares. */
  readonly observeRow: (host: HTMLElement) => () => void;
}

const PREVIEW_PANEL_WIDTH_STORAGE_KEY = "t3code:preview-panel-width";

const PREVIEW_PANEL_MAX_WIDTH_FRACTION = 0.7;

const PREVIEW_PANEL_DEFAULT_WIDTH = 540;
const aleph = import.meta.env.VITE_ALEPH_DISTRIBUTION === "1";

// Keep a working conversation beside the gallery. The default follows the
// window until the user drags this surface's handle and saves their own width.
function panelBounds(viewport: number, container?: number) {
  return {
    maximum: getPreviewPanelMaxWidth(viewport, container),
    preferred: aleph
      ? Math.min(464, Math.max(MIN_PREVIEW_PANEL_WIDTH, Math.round(viewport * 0.285)))
      : PREVIEW_PANEL_DEFAULT_WIDTH,
  };
}

export function usePreviewPanelInlineSize(
  options: {
    readonly enabled?: boolean | undefined;
    readonly widthStorageKey?: string | undefined;
    readonly defaultWidth?: number | undefined;
    readonly container?: HTMLElement | null | undefined;
  } = {},
): PreviewPanelInlineSize {
  const enabled = options.enabled ?? true;
  const container = options.container;
  const [bounds, setBounds] = useState(() =>
    panelBounds(typeof window === "undefined" ? 1280 : window.innerWidth),
  );
  const { width, handlers } = useResizableWidth({
    storageKey: options.widthStorageKey ?? PREVIEW_PANEL_WIDTH_STORAGE_KEY,
    defaultWidth: options.defaultWidth ?? bounds.preferred,
    minWidth: MIN_PREVIEW_PANEL_WIDTH,
    maxWidth: bounds.maximum,
    edge: "left",
  });
  const observeRow = (host: HTMLElement) => {
    const row = container ?? (enabled ? host.parentElement : null) ?? null;
    // The panel's own window: a thread pop-out has its own width.
    const view = host.ownerDocument.defaultView ?? window;
    // A sidebar drag resizes the row every frame. Skip the render when neither
    // the width cap nor the unresized default changed.
    let rowWidth: number | undefined;
    const updateMaxWidth = () => {
      const next = panelBounds(view.innerWidth, rowWidth);
      setBounds((current) =>
        current.maximum === next.maximum && current.preferred === next.preferred ? current : next,
      );
    };
    let frame = 0;
    const onResize = () => {
      if (frame !== 0) return;
      frame = view.requestAnimationFrame(() => {
        frame = 0;
        updateMaxWidth();
      });
    };
    view.addEventListener("resize", onResize);
    // The first observation is flushed before paint, so the width is clamped without an
    // over-wide flash and without forcing layout from the ref callback (a row clientWidth read).
    let stopObserving: (() => void) | undefined;
    if (row) {
      stopObserving = observeResize(row, (entries) => {
        const entry = entries.at(-1);
        if (!entry) return;
        rowWidth = entry.contentRect.width;
        updateMaxWidth();
      });
    } else {
      updateMaxWidth();
    }
    return () => {
      view.removeEventListener("resize", onResize);
      if (frame !== 0) view.cancelAnimationFrame(frame);
      stopObserving?.();
    };
  };
  return { width, handlers, observeRow };
}

function getPreviewPanelMaxWidth(viewportWidth: number, containerWidth?: number): number {
  const fractionCap = Math.floor(viewportWidth * PREVIEW_PANEL_MAX_WIDTH_FRACTION);
  const containerCap =
    containerWidth === undefined
      ? Infinity
      : Math.floor(containerWidth) - MIN_CHAT_COLUMN_WIDTH - (aleph ? ALEPH_MAX_PANEL_GAP : 0);
  // Keep max >= min; an inverted clamp would overwrite the saved width on drag end.
  return Math.max(MIN_PREVIEW_PANEL_WIDTH, Math.min(fractionCap, containerCap));
}
