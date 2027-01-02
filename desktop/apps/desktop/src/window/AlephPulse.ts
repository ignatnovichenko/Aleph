import { BrowserWindow, screen } from "electron";
import type { AlephPulse, AlephPulseAction } from "@t3tools/contracts/ipc";
import { ALEPH_PULSE } from "../ipc/channels.ts";

// A separate, ephemeral overlay. The command panel remains bound to its own
// chat and never shares an approval, foreground target or input permission.
export function bindPulse(main: BrowserWindow, preload: string, doc: string, stop?: () => void) {
  const owner = main.webContents;
  let widget: BrowserWindow | null = null;
  let live: AlephPulse | null = null;
  let ready = false;
  const clear = () => {
    const bar = widget;
    widget = null;
    live = null;
    ready = false;
    if (bar && !bar.isDestroyed()) bar.destroy();
  };
  const emit = (
    action: AlephPulseAction["action"],
    text = "",
    address = "",
    item = live?.item ?? "",
  ) => {
    if (!live || owner.isDestroyed()) return;
    owner.send(ALEPH_PULSE, { action, scope: live.scope, item, address, text });
  };
  const create = () => {
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const width = Math.min(266, area.width - 12);
    const bar = new BrowserWindow({
      x: area.x + Math.round((area.width - width) / 2),
      y: area.y + 8,
      width,
      height: 44,
      frame: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      show: false,
      fullscreenable: false,
      transparent: true,
      backgroundColor: "#00000000",
      hasShadow: false,
      title: "Aleph Pulse",
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        partition: "aleph-pulse",
        preload,
      },
    });
    widget = bar;
    bar.setMenu(null);
    bar.setContentProtection(true);
    bar.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false });
    bar.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    bar.webContents.on("will-navigate", (e) => e.preventDefault());
    bar.webContents.session.setPermissionRequestHandler((_w, _p, done) => done(false));
    bar.once("closed", () => {
      if (widget === bar) {
        emit("close");
        clear();
      }
    });
    bar.webContents.ipc.on(
      ALEPH_PULSE,
      (event, cmd: Partial<AlephPulseAction> & { expanded?: boolean }) => {
        if (
          widget !== bar ||
          !live ||
          event.senderFrame !== bar.webContents.mainFrame ||
          !cmd ||
          cmd.scope !== live.scope
        )
          return;
        if (typeof cmd.expanded === "boolean") {
          const { workArea: a } = screen.getDisplayMatching(bar.getBounds());
          const old = bar.getBounds();
          const width = Math.min(cmd.expanded ? 410 : 266, a.width - 12);
          const height = Math.min(cmd.expanded ? 382 : 44, a.height - 12);
          bar.setBounds({
            width,
            height,
            x: Math.max(
              a.x + 4,
              Math.min(a.x + a.width - width - 4, Math.round(old.x + (old.width - width) / 2)),
            ),
            y: Math.max(a.y + 4, Math.min(a.y + a.height - height - 4, old.y)),
          });
          if (!cmd.expanded) bar.blur();
          return;
        }
        switch (cmd.action) {
          case "close":
            emit("close");
            clear();
            return;
          case "cancel":
            emit("cancel");
            return;
          case "voice":
          case "message":
            // Forward the address that was actually displayed. The renderer
            // validates it against current data and acknowledges stale drafts.
            if (
              typeof cmd.text === "string" &&
              cmd.text.length <= 8000 &&
              typeof cmd.address === "string" &&
              cmd.address.length <= 8192 &&
              typeof cmd.item === "string" &&
              cmd.item.length <= 8192
            )
              emit(cmd.action, cmd.text, cmd.address, cmd.item);
            return;
          case "pause":
            if (live.allowPause && !live.paused) {
              stop?.();
              emit("pause");
            }
            return;
          case "previous":
          case "next":
            if (live.item && cmd.item === live.item && live.total > 1) emit(cmd.action);
            return;
          case "view":
            if (cmd.item !== live.item || !live.item) return;
            emit("view");
            break;
          case "focus":
            break;
          case "lead":
          case "inbox":
            emit(cmd.action);
            break;
          default:
            return;
        }
        if (main.isMinimized()) main.restore();
        main.show();
        main.focus();
      },
    );
    void bar
      .loadURL("data:text/html;charset=utf-8," + encodeURIComponent(doc))
      .then(() => {
        if (widget !== bar || !live || bar.isDestroyed()) return;
        ready = true;
        bar.webContents.send(ALEPH_PULSE, live);
        bar.showInactive();
      })
      .catch(() => {
        if (widget === bar) {
          emit("close");
          clear();
        }
      });
  };
  const receive = (event: Electron.IpcMainEvent, state: AlephPulse | number | null) => {
    if (event.senderFrame !== owner.mainFrame) return;
    if (typeof state === "number") {
      if (ready && live?.voice === "recording" && Number.isFinite(state))
        widget?.webContents.send(ALEPH_PULSE, Math.min(1, Math.max(0, state)));
      return;
    }
    if (!state || typeof state.scope !== "string" || !state.scope) {
      clear();
      return;
    }
    if (live && state.scope !== live.scope) clear();
    live = state;
    if (!widget) create();
    else if (ready) widget.webContents.send(ALEPH_PULSE, live);
  };
  owner.ipc.on(ALEPH_PULSE, receive);
  owner.on("did-start-navigation", (event) => {
    if (event.isMainFrame && !event.isSameDocument) clear();
  });
  return () => {
    owner.ipc.removeListener(ALEPH_PULSE, receive);
    clear();
  };
}
