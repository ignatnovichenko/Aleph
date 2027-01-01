// The secondary process can only show an already-armed, empty panel or pause it.
// No task text, app names, URL or untrusted arguments can be forwarded.
type Binding = { open: () => void; pause: () => void };
let current: Binding | undefined;
let stopWork: (() => void) | undefined;
// A Hyprland binding can request a global stop even with the launcher off.
// No payload, start or resume command can enter through the secondary process.
export function setStopLauncher(stop: () => void) {
  stopWork = stop;
  return () => {
    if (stopWork === stop) stopWork = undefined;
  };
}
export function setQuickLauncher(open: () => void, pause: () => void) {
  const binding = { open, pause };
  current = binding;
  return () => {
    if (current === binding) current = undefined;
  };
}
export function runQuickLauncher(args: readonly string[]) {
  // oxlint-disable-next-line t3code/no-global-process-runtime -- this synchronous Electron main entry has no Effect runtime.
  if (process.platform !== "linux") return false;
  if (args.includes("--aleph-stop-work")) {
    stopWork?.();
    return !!stopWork;
  }
  if (!current) return false;
  if (args.includes("--aleph-pause")) {
    current.pause();
    return true;
  }
  if (args.includes("--aleph-quick")) {
    current.open();
    return true;
  }
  return false;
}
