/** Scope native guest actions to the personal browser, never to an agent preview. */
export const BROWSER_TAB_PREFIX = "aleph-personal-";
export const BROWSER_COMMAND_PREFIX = "aleph:browser:";

export interface BrowserKey {
  readonly code: string;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
}

export function browserShortcut(input: BrowserKey, mac: boolean) {
  const { code, shiftKey: shift, altKey: alt, ctrlKey: ctrl, metaKey: meta } = input;
  if (ctrl && !meta && !alt && code === "Tab") return shift ? "previous" : "next";
  if (alt && !ctrl && !meta && !shift) {
    if (code === "ArrowLeft") return "back";
    if (code === "ArrowRight") return "forward";
  }
  if (alt || (mac ? !meta || ctrl : !ctrl || meta)) return;
  if (shift) {
    if (code === "KeyU") return "toggle";
    if (code === "KeyT") return "reopen";
    if (code === "KeyN") return "private";
    if (code === "KeyR") return "hardReload";
  }
  if (code === "Equal" || code === "NumpadAdd") return "larger";
  if (code === "Minus" || code === "NumpadSubtract") return "smaller";
  if (shift) return;
  switch (code) {
    case "KeyT":
      return "new";
    case "KeyW":
      return "close";
    case "KeyL":
      return "address";
    case "KeyF":
      return "find";
    case "KeyD":
      return "bookmark";
    case "KeyR":
      return "reload";
    case "KeyH":
      return "history";
    case "Digit0":
    case "Numpad0":
      return "reset";
    default:
      return;
  }
}
export type BrowserCommand = NonNullable<ReturnType<typeof browserShortcut>>;
