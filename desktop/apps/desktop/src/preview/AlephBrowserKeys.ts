import {
  BROWSER_COMMAND_PREFIX,
  BROWSER_TAB_PREFIX,
  browserShortcut,
} from "@t3tools/shared/aleph-browser-keys";

/** Only the focused personal guest can ask the owning window for a browser shortcut. */
export function handlePersonalBrowserKey(
  tabId: string,
  contents: Electron.WebContents,
  input: Electron.Input,
  menuChannel: string,
  platform: string,
): boolean {
  if (!tabId.startsWith(BROWSER_TAB_PREFIX) || input.type !== "keyDown" || input.isComposing)
    return false;
  const host = contents.hostWebContents;
  if (!host || host.isDestroyed() || !contents.isFocused() || !contents.focusedFrame) return false;
  const command = browserShortcut(
    {
      code: input.code,
      ctrlKey: input.control,
      metaKey: input.meta,
      altKey: input.alt,
      shiftKey: input.shift,
    },
    platform === "darwin",
  );
  if (!command) return false;
  if (!input.isAutoRepeat) {
    if (["address", "find", "new", "private", "history", "toggle", "close"].includes(command))
      host.focus();
    host.send(menuChannel, BROWSER_COMMAND_PREFIX + tabId + ":" + command);
  }
  return true;
}
