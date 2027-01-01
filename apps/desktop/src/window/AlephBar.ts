// oxlint-disable effecttsgo/global-timers, effecttsgo/global-date -- Electron guide callbacks compare synchronous expiry times in the native window.
import { BrowserWindow, globalShortcut, nativeTheme, screen } from "electron";
import { graphite, opal } from "@t3tools/shared/alephPalette";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Sibling preload path for the native Electron window.
import * as NodePath from "node:path";
import type { AlephBarCommand, AlephBarSetup } from "@t3tools/contracts/ipc";
import {
  ALEPH_LOCAL_WINDOWS,
  ALEPH_STOP_WORK,
  ALEPH_BAR_SETUP,
  ALEPH_BAR_EVENT,
  ALEPH_BAR_FINISHED,
  ALEPH_BAR_PRIVATE,
} from "../ipc/channels.ts";
import { hyprlandFocus, isHyprland, primarySelection, desktopTargets } from "./HyprlandTarget.ts";
import { setQuickLauncher, setStopLauncher } from "./QuickLauncher.ts";
import { bindPulse } from "./AlephPulse.ts";
import { makeGuideOutline } from "./GuideOutline.ts";
import { activeWindow, type ActiveWindow } from "../snapShot/ActiveWindow.ts";

const invoke = "Control+Alt+Space";
const pause = "Control+Alt+K";
const doc =
  "<!doctype html><html><head><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'\"><title>Aleph</title></head><body></body></html>";

// The panel has no general desktop bridge, remote content, authentication,
// screenshot, microphone or agent RPC. Only the main window can arm it.
export function bindAlephBar(
  main: BrowserWindow,
  preloadPath: string,
  platform: NodeJS.Platform,
  pauseLocalInput?: () => void,
) {
  const owner = main.webContents;
  const removePulse = bindPulse(
    main,
    NodePath.join(NodePath.dirname(preloadPath), "aleph-bar-preload.cjs"),
    doc,
    pauseLocalInput,
  );
  let setup: AlephBarSetup | null = null;
  let panel: BrowserWindow | undefined;
  const outline = makeGuideOutline(platform);
  let guide: { target: ActiveWindow; until: number; label?: string } | undefined;
  const clearGuide = () => {
    guide = undefined;
    outline.clear();
  };
  let generation = 0;
  let shortcuts = false;
  let unbind: (() => void) | undefined;
  let submitted = false;
  let offer: { id: string; until: number; answered: boolean } | undefined;
  const close = () => {
    offer = undefined;
    clearGuide();
    const old = panel;
    panel = undefined;
    if (old && !old.isDestroyed()) old.destroy();
  };
  const disable = () => {
    generation++;
    submitted = false;
    close();
    unbind?.();
    unbind = undefined;
    if (shortcuts) {
      shortcuts = false;
      globalShortcut.unregister(invoke);
      globalShortcut.unregister(pause);
    }
    setup = null;
  };
  const send = (cmd: AlephBarCommand) => {
    if (!setup || owner.isDestroyed()) return;
    if (cmd.kind !== "pause" && submitted) return;
    if (cmd.kind === "pause") {
      offer = undefined;
      clearGuide();
    }
    submitted = cmd.kind !== "pause";
    owner.send(ALEPH_BAR_EVENT, cmd);
  };
  const show = async () => {
    if (!setup || main.isDestroyed()) return;
    if (panel && !panel.isDestroyed()) {
      if (!submitted) close();
      else panel.focus();
      return;
    }
    const rev = ++generation;
    const foreground = await activeWindow(platform).catch(() => undefined);
    const hypr = await hyprlandFocus().catch(() => undefined);
    if (!setup || rev !== generation || owner.isDestroyed()) return;
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const width = Math.min(570, area.width - 20);
    const height = Math.min(isHyprland() ? 278 : 262, area.height - 20);
    const bar = new BrowserWindow({
      x: area.x + Math.round((area.width - width) / 2),
      y: area.y + Math.round((area.height - height) * 0.28),
      width,
      height,
      resizable: false,
      maximizable: false,
      minimizable: false,
      show: false,
      skipTaskbar: true,
      frame: false,
      alwaysOnTop: true,
      fullscreenable: false,
      title: "Aleph",
      backgroundColor: nativeTheme.shouldUseDarkColors ? graphite.canvas : opal.canvas,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        partition: "aleph-command",
        preload: NodePath.join(NodePath.dirname(preloadPath), "aleph-bar-preload.cjs"),
      },
    });
    panel = bar;
    offer = undefined;
    submitted = false;
    bar.setMenu(null);
    bar.setContentProtection(true);
    bar.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    bar.webContents.on("will-navigate", (e) => e.preventDefault());
    bar.webContents.session.setPermissionRequestHandler((_contents, _permission, done) =>
      done(false),
    );
    bar.on("closed", () => {
      if (panel === bar) {
        panel = undefined;
        clearGuide();
      }
    });
    bar.webContents.ipc.on(ALEPH_BAR_PRIVATE, (event, value: unknown) => {
      if (!setup || panel !== bar || event.senderFrame !== bar.webContents.mainFrame) return;
      if (value === "selection" && !submitted && isHyprland()) {
        void primarySelection()
          .then((text) => {
            if (panel === bar && !bar.isDestroyed() && !submitted && setup && generation === rev)
              bar.webContents.send(ALEPH_BAR_PRIVATE, { selection: text ?? null });
          })
          .catch(() => {});
        return;
      }
      if (value === "close") {
        close();
        return;
      }
      if (value === "prepare" && submitted) {
        owner.send(ALEPH_BAR_EVENT, { kind: "prepare", round: rev });
        return;
      }
      if (value === "conversation" && submitted) {
        owner.send(ALEPH_BAR_EVENT, { kind: "conversation" });
        return;
      }
      if (value === "pause" && submitted) {
        pauseLocalInput?.();
        send({ kind: "pause" });
        return;
      }
      if (value === "point" && submitted && guide?.label && guide.until > Date.now()) {
        const current = guide;
        bar.blur();
        setTimeout(() => {
          if (guide !== current || panel !== bar || !current.label || current.until < Date.now())
            return;
          void outline
            .display(current.target, current.label)
            .catch(() => false)
            .then((ok) => {
              if (guide === current && panel === bar && !bar.isDestroyed())
                bar.webContents.send(ALEPH_BAR_PRIVATE, ok ? "pointed" : "not-found");
            });
        }, 180);
        return;
      }
      if (value === "expand" && submitted) {
        const { workArea } = screen.getDisplayMatching(bar.getBounds());
        const height = Math.min(320, workArea.height - 24);
        const width = Math.min(510, workArea.width - 24);
        bar.setBounds({
          x: workArea.x + workArea.width - width - 12,
          y: workArea.y + workArea.height - height - 12,
          height,
          width,
        });
        return;
      }
      if (!value || typeof value !== "object") return;
      const data = value as Record<string, unknown>;
      if (data.kind === "answer") {
        if (
          !submitted ||
          !offer ||
          offer.answered ||
          data.id !== offer.id ||
          typeof data.allow !== "boolean" ||
          offer.until <= Date.now() ||
          rev !== generation ||
          owner.isDestroyed()
        )
          return;
        offer.answered = true;
        // Put the user's application back in focus before the server
        // re-reads the target. An expired or changed target cannot be reused.
        bar.blur();
        const cmd: AlephBarCommand = {
          kind: "answer",
          id: offer.id,
          round: rev,
          allow: data.allow,
        };
        owner.send(ALEPH_BAR_EVENT, cmd);
        return;
      }
      if (data.kind !== "send" && data.kind !== "edit") return;
      if (data.mode !== "guide" && data.mode !== "together" && data.mode !== "perform") return;
      if (data.mode !== "guide" && !setup.canWrite) return;
      if (
        typeof data.app !== "string" ||
        data.app.length > 256 ||
        typeof data.anchor !== "string" ||
        data.anchor.length > 256 ||
        typeof data.request !== "string" ||
        data.request.length > 8000
      )
        return;
      if (
        data.kind === "send" &&
        (!data.app.trim() ||
          !data.request.trim() ||
          (data.mode === "perform" && !data.anchor.trim()))
      )
        return;
      if (
        data.kind === "send" &&
        data.mode === "guide" &&
        foreground &&
        foreground.title === data.anchor.trim() &&
        foreground.owner.name === data.app.trim()
      ) {
        guide = { target: foreground, until: Date.now() + 5 * 60000 };
      }
      send({
        round: rev,
        kind: data.kind,
        mode: data.mode,
        app: data.app.trim(),
        anchor: data.anchor.trim(),
        request: data.request.trim(),
      });
    });
    await bar.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(doc));
    if (!setup || bar !== panel || bar.isDestroyed()) return;
    bar.webContents.send(ALEPH_BAR_PRIVATE, {
      ...setup,
      app: hypr?.app ?? foreground?.owner.name.slice(0, 256) ?? "",
      anchor: hypr?.title ?? foreground?.title.slice(0, 256) ?? "",
      primary: isHyprland(),
      shortcut: shortcuts,
    });
    bar.show();
    bar.focus();
  };
  owner.ipc.handle(ALEPH_LOCAL_WINDOWS, (event, includeTitles: unknown) => {
    if (event.senderFrame !== owner.mainFrame) throw new Error("Untrusted window");
    return desktopTargets(includeTitles === true);
  });
  owner.ipc.handle(ALEPH_BAR_SETUP, (event, value: unknown) => {
    if (event.senderFrame !== owner.mainFrame) return false;
    disable();
    if (value === null) return true;
    if (!value || typeof value !== "object") return false;
    const next = value as Partial<AlephBarSetup>;
    if (
      typeof next.label !== "string" ||
      !next.label.trim() ||
      typeof next.canWrite !== "boolean" ||
      (next.language !== "ru" && next.language !== "en")
    )
      return false;
    const invokeBar = () => void show().catch(() => close());
    const pauseInput = () => {
      pauseLocalInput?.();
      send({ kind: "pause" });
    };
    let claimed = false;
    try {
      if (!globalShortcut.isRegistered(invoke) && !globalShortcut.isRegistered(pause)) {
        claimed = globalShortcut.register(invoke, invokeBar);
        if (claimed) shortcuts = globalShortcut.register(pause, pauseInput);
      }
    } catch {
      shortcuts = false;
    }
    if (!shortcuts) {
      if (claimed) globalShortcut.unregister(invoke);
      if (!isHyprland()) return false;
    }
    setup = { label: next.label.slice(0, 180), language: next.language, canWrite: next.canWrite };
    if (platform === "linux") unbind = setQuickLauncher(invokeBar, pauseInput);
    return shortcuts ? true : "launcher";
  });
  owner.ipc.on(ALEPH_BAR_FINISHED, (event, result: unknown) => {
    if (!setup || event.senderFrame !== owner.mainFrame) return;
    if (result === "open" || result === "failed") {
      close();
      if (main.isMinimized()) main.restore();
      main.show();
      main.focus();
    } else {
      const bar = panel;
      if (!bar || bar.isDestroyed()) return;
      if (result === "paused") {
        offer = undefined;
        clearGuide();
        bar.webContents.send(ALEPH_BAR_FINISHED, { status: "paused" });
        return;
      }
      if (!result || typeof result !== "object") return;
      const data = result as Record<string, unknown>;
      const { round, text } = data;
      let status = data.status;
      if (round !== generation || !submitted) return;
      if (status === "review") {
        const { id, until, action, app, anchor, preview } = data;
        if (
          typeof id !== "string" ||
          !id ||
          id.length > 128 ||
          typeof until !== "number" ||
          !Number.isFinite(until) ||
          until <= Date.now() ||
          typeof app !== "string" ||
          app.length > 256 ||
          typeof anchor !== "string" ||
          anchor.length > 256 ||
          typeof action !== "string" ||
          action.length > 256 ||
          typeof preview !== "string" ||
          preview.length > 16384
        )
          return;
        offer = { id, until, answered: false };
        const { workArea } = screen.getDisplayMatching(bar.getBounds());
        const width = Math.min(484, workArea.width - 24);
        const height = Math.min(324, workArea.height - 24);
        bar.setBounds({
          x: workArea.x + workArea.width - width - 12,
          y: workArea.y + workArea.height - height - 12,
          height,
          width,
        });
        // Do not steal focus or accept the keystroke the owner is typing.
        bar.webContents.send(ALEPH_BAR_FINISHED, {
          status,
          id,
          until,
          app,
          anchor,
          action,
          preview,
        });
        return;
      }
      if (status === "withdraw") {
        if (!offer || offer.id !== data.id) return;
        status = "sent";
      }
      if (typeof status !== "string" || !["sent", "ready", "check", "paused"].includes(status))
        return;
      offer = undefined;
      if (status === "sent") {
        const { workArea } = screen.getDisplayMatching(bar.getBounds());
        const width = Math.min(380, workArea.width - 24),
          height = 74;
        bar.setBounds({
          x: workArea.x + workArea.width - width - 12,
          y: workArea.y + workArea.height - height - 12,
          width,
          height,
        });
        bar.blur();
      }
      if (status === "paused" || status === "check") clearGuide();
      const label =
        typeof text === "string"
          ? /[«“]([^«»“”\r\n]{1,100})[»”]/u.exec(text.slice(0, 800))?.[1]
          : undefined;
      const canPoint = !!(guide && status === "ready" && guide.until > Date.now() && label?.trim());
      if (canPoint && guide && label) guide.label = label;
      bar.webContents.send(ALEPH_BAR_FINISHED, {
        status,
        canPoint,
        text: typeof text === "string" ? text.slice(0, 4000) : "",
      });
    }
  });
  owner.on("did-start-navigation", (event) => {
    if (event.isMainFrame && !event.isSameDocument) disable();
  });
  // This is an emergency stop only. Global key events can never resume
  // work, type into an app or approve a pending permission request.
  const key = "Control+Alt+Shift+K";
  let registered = false;
  const stopWork = () => {
    if (owner.isDestroyed()) return;
    pauseLocalInput?.();
    owner.send(ALEPH_STOP_WORK);
  };
  const removeStop = platform === "linux" ? setStopLauncher(stopWork) : undefined;
  try {
    registered = globalShortcut.register(key, stopWork);
  } catch {
    /* compositor denied the shortcut. The focused app still handles it. */
  }
  return () => {
    removePulse();
    removeStop?.();
    if (registered) globalShortcut.unregister(key);
    disable();
  };
}
