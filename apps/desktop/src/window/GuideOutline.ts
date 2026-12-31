// oxlint-disable effecttsgo/global-timers -- Short-lived, non-interactive Electron guidance overlay.
import { join } from "node:path";
import { BrowserWindow, screen } from "electron";
import type { SnapShotAccessibilityNode } from "@t3tools/contracts/chatAttachment";
import { activeWindow, type ActiveWindow } from "../snapShot/ActiveWindow.ts";
import { startSnapShotAccessibilityProcess } from "../snapShot/SnapShotAccessibilityProcess.ts";

function sameWindow(before: ActiveWindow, current: ActiveWindow | undefined) {
  return (
    current !== undefined &&
    before.id === current.id &&
    before.owner.processId === current.owner.processId &&
    before.title === current.title &&
    before.owner.path === current.owner.path &&
    before.bounds.x === current.bounds.x &&
    before.bounds.y === current.bounds.y &&
    before.bounds.width === current.bounds.width &&
    before.bounds.height === current.bounds.height
  );
}
const normalize = (text: string) =>
  text.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase();
function locate(root: SnapShotAccessibilityNode, label: string) {
  const stack = [root],
    wanted = normalize(label);
  let result: SnapShotAccessibilityNode["bounds"] = null;
  while (stack.length) {
    const node = stack.pop()!;
    stack.push(...node.children);
    const rect = node.bounds;
    if (!rect || node.state?.enabled === false || !node.name || normalize(node.name) !== wanted)
      continue;
    if (rect.width > 700 || rect.height > 160 || rect.width < 5 || rect.height < 5) continue;
    if (result) return null;
    result = rect;
  }
  return result;
}

// The model can refer to an exact name in the approved app. Never accept
// coordinates, HTML or a command from a reply. This process reads accessibility
// bounds locally and discards the tree. It takes no picture and sends no text.
export function makeGuideOutline(platform: NodeJS.Platform) {
  let version = 0;
  let outline: BrowserWindow | undefined;
  let worker: ReturnType<typeof startSnapShotAccessibilityProcess> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clear = () => {
    version++;
    clearTimeout(timer);
    worker?.close();
    worker = undefined;
    if (outline && !outline.isDestroyed()) outline.destroy();
    outline = undefined;
  };
  const display = async (win: ActiveWindow, label: string) => {
    clear();
    const ticket = version;
    const valid = async () =>
      sameWindow(win, await activeWindow(platform).catch(() => undefined)) && version === ticket;
    if (
      !label.trim() ||
      label.length > 100 ||
      win.owner.processId === process.pid ||
      !(await valid())
    )
      return false;
    const { x, y, width, height } = win.bounds;
    const reader = (worker = startSnapShotAccessibilityProcess(
      join(__dirname, "snapShot", "SnapShotAccessibilityWorker.cjs"),
    ));
    const context = await reader
      .read({ active: win, platform, sourceTitle: win.title, imageSize: { width, height } })
      .result.finally(() => reader.close());
    const tree = context?.accessibility;
    if (!tree || tree.format !== "element-tree" || tree.truncated || ticket !== version)
      return false;
    const at = locate(tree.root, label);
    if (!at || at.x + at.width > width || at.y + at.height > height || !(await valid()))
      return false;
    const frame = { ...at, x: x + at.x, y: y + at.y };
    const dip = platform === "win32" ? screen.screenToDipRect(null, frame) : frame;
    const rect = {
      x: Math.round(dip.x) - 7,
      y: Math.round(dip.y) - 7,
      width: Math.round(dip.width) + 14,
      height: Math.round(dip.height) + 14,
    };
    const marker = (outline = new BrowserWindow({
      ...rect,
      show: false,
      frame: false,
      transparent: true,
      focusable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      hasShadow: false,
      fullscreenable: false,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        javascript: false,
      },
    }));
    marker.setIgnoreMouseEvents(true);
    marker.setMenu(null);
    const html = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>
    body{margin:3px;height:calc(100vh - 12px);border:3px solid #087cfa;border-radius:10px;box-shadow:0 0 0 1px #fff,0 1px 3px #00388160;animation:indicate .35s ease-out}
    @keyframes indicate{from{opacity:0;transform:scale(.97)}to{opacity:1;transform:none}}
    @media(prefers-reduced-motion:reduce){body{animation:none}}</style>`;
    await marker.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
    if (!(await valid()) || marker.isDestroyed()) {
      if (ticket === version) clear();
      return false;
    }
    marker.showInactive();
    const until = Date.now() + 3500;
    const follow = async () => {
      if (version !== ticket) return;
      if (Date.now() >= until || !(await valid())) {
        if (version === ticket) clear();
      } else timer = setTimeout(() => void follow(), platform === "win32" ? 140 : 470);
    };
    timer = setTimeout(() => void follow(), 200);
    return true;
  };
  return { clear, display };
}
