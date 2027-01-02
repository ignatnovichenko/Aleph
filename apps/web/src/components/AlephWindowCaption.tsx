import type { DesktopBridge } from "@t3tools/contracts/ipc";
import { useGT } from "gt-react";
import { useLayoutEffect, useState } from "react";

type Caption = NonNullable<DesktopBridge["alephCaption"]>;

export function AlephWindowCaption({ caption }: { readonly caption: Caption }) {
  const gt = useGT();
  const [mode, setMode] = useState<"normal" | "maximized" | "fullscreen">("normal");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribe to the native maximize and fullscreen events.
  useLayoutEffect(() => caption.onChange(setMode), [caption]);
  const fullscreen = mode === "fullscreen";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- add the native window control inset while the caption is mounted.
  useLayoutEffect(() => {
    if (fullscreen) return;
    const root = document.documentElement;
    // The titlebar's existing no-drag regions and pop-out offsets all
    // use wco. Its inset now follows the window zoom exactly.
    root.classList.add("wco", "aleph-caption");
    return () => {
      root.classList.remove("wco", "aleph-caption");
    };
  }, [fullscreen]);
  if (fullscreen) return null;
  const maximize = mode === "maximized" ? gt`Restore window` : gt`Maximize window`;
  return (
    <div data-aleph-caption="">
      <button
        type="button"
        aria-label={gt`Minimize window`}
        onClick={() => caption.act("minimize")}
      >
        <svg viewBox="0 0 16 16" aria-hidden>
          <path d="M3 8h10" />
        </svg>
      </button>
      <button type="button" aria-label={maximize} onClick={() => caption.act("toggle-maximize")}>
        <svg viewBox="0 0 16 16" aria-hidden>
          {mode === "maximized" ? (
            <>
              <path d="M5.5 4V3a.75.75 0 0 1 .75-.75h6.5a1 1 0 0 1 1 1v6.5a.75.75 0 0 1-.75.75h-1" />
              <rect x="2.25" y="5.75" width="8" height="8" rx="1.25" />
            </>
          ) : (
            <rect x="3" y="3" width="10" height="10" rx="1.75" />
          )}
        </svg>
      </button>
      <button type="button" aria-label={gt`Close window`} onClick={() => caption.act("close")}>
        <svg viewBox="0 0 16 16" aria-hidden>
          <path d="m3.5 3.5 9 9m-9 0 9-9" />
        </svg>
      </button>
    </div>
  );
}
