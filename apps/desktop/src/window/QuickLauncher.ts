// The secondary process can only show an already-armed, empty panel or pause it.
// No task text, app names, URL or untrusted arguments can be forwarded.
type Binding = { open: () => void; pause: () => void };
let current: Binding | undefined;
export function setQuickLauncher(open: () => void, pause: () => void) {
  const binding = { open, pause };
  current = binding;
  return () => {
    if (current === binding) current = undefined;
  };
}
export function runQuickLauncher(args: readonly string[]) {
  if (!current || process.platform !== "linux") return false;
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
