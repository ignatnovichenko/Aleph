// The queue, ordinary turns, short cuts and screen executor share one local
// environment. Close admission *before* asking workers to interrupt. A restart
// must not accidentally release a pause or repeat an external action.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- sync file creation provides a process-independent pause marker.
import * as NodeFS from "node:fs";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- a fresh receipt prevents stale clients from unpausing.
import * as NodeCrypto from "node:crypto";

type Stop = () => Promise<void>;
const stops = new Map<string, Stop>();
export function provideEmergencyStop(path: string, stop: Stop) {
  stops.set(path, stop);
  return () => {
    if (stops.get(path) === stop) stops.delete(path);
  };
}
export async function stopDesktopAccess(path: string) {
  await stops.get(path)?.();
}
const marker = (path: string) => path + ".aleph-paused";
export function workPaused(path?: string) {
  if (!path) return false;
  try {
    return !!NodeFS.statSync(marker(path), { throwIfNoEntry: false });
  } catch {
    return true;
  }
}
export function pauseReceipt(path: string) {
  try {
    const token = NodeFS.readFileSync(marker(path), "utf8").trim();
    if (!/^[a-f0-9-]{36}$/.test(token)) throw new Error("Unreadable pause marker");
    return token;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
export function holdWork(path: string) {
  const token = NodeCrypto.randomUUID();
  const tmp = marker(path) + "." + token;
  NodeFS.writeFileSync(tmp, token, { flag: "wx", mode: 0o600 });
  try {
    NodeFS.renameSync(tmp, marker(path));
  } catch (error) {
    NodeFS.rmSync(tmp, { force: true });
    throw error;
  }
  return token;
}
export function releaseWork(path: string, token: string) {
  if (pauseReceipt(path) !== token) throw new Error("The pause changed");
  NodeFS.unlinkSync(marker(path));
}
