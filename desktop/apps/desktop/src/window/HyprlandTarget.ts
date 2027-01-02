// oxlint-disable effecttsgo/node-builtin-import -- bounded, non-shell reads of the local compositor.
import { execFile } from "node:child_process";

function query(program: string, args: string[], maxBuffer: number): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(program, args, { encoding: "utf8", timeout: 1300, maxBuffer }, (error, text) =>
      resolve(error ? undefined : text),
    );
  });
}
export const isHyprland = () =>
  process.platform === "linux" && !!process.env.HYPRLAND_INSTANCE_SIGNATURE;

// A compositor supplies a suggestion only. The AT-SPI backend must still
// observe the named app and find the owner's anchor before input.
export async function hyprlandFocus() {
  if (!isHyprland()) return;
  const value = await query("/usr/bin/hyprctl", ["-j", "activewindow"], 65536);
  if (!value) return;
  try {
    const w = JSON.parse(value);
    if (
      !w ||
      typeof w !== "object" ||
      w.pid === process.pid ||
      w.mapped === false ||
      w.hidden === true ||
      typeof w.class !== "string" ||
      typeof w.title !== "string"
    )
      return;
    const title = w.title
      .replace(/[\x00-\x1f\x7f]/gu, " ")
      .trim()
      .slice(0, 256);
    const identity = String(w.class || w.initialClass || "")
      .replace(/[\x00-\x1f\x7f]/gu, "")
      .trim();
    if (!identity || identity.length > 256) return;
    const app = identity.startsWith("org.") ? identity.split(".").at(-1)! : identity;
    return { app, title };
  } catch {
    return;
  }
}

// PRIMARY is read only after an explicit click. Never read or overwrite the
// clipboard, never include the selection in a request without review.
export async function primarySelection() {
  if (!isHyprland()) return;
  const value = await query(
    "/usr/bin/wl-paste",
    ["--primary", "--no-newline", "--type", "text"],
    32000,
  );
  return value && value.length <= 7000 && !value.includes("\0") ? value : undefined;
}

// Probing installed libraries never enumerates the person's windows. A window
// list is fetched only by the explicit picker, never passed to a provider.
export async function desktopTargets(includeTitles: boolean) {
  const hyprland = isHyprland();
  const accessibility =
    process.platform === "linux"
      ? (
          await query(
            "/usr/bin/python3",
            [
              "-I",
              "-c",
              "import gi; gi.require_version('Atspi', '2.0'); from gi.repository import Atspi; print('ready')",
            ],
            4096,
          )
        )?.trim() === "ready"
      : null;
  const windows: Array<{ app: string; title: string }> = [];
  if (hyprland && includeTitles) {
    const value = await query("/usr/bin/hyprctl", ["-j", "clients"], 1_048_576);
    try {
      const clients: unknown = JSON.parse(value ?? "[]");
      if (Array.isArray(clients))
        for (const w of clients) {
          if (windows.length >= 100) break;
          if (
            !w ||
            typeof w !== "object" ||
            w.pid === process.pid ||
            !w.mapped ||
            w.hidden ||
            typeof w.class !== "string" ||
            typeof w.title !== "string"
          )
            continue;
          const id = w.class.replace(/[\x00-\x1f\x7f]/gu, "").trim();
          const app = id.startsWith("org.") ? id.split(".").at(-1)! : id;
          const title = w.title
            .replace(/[\x00-\x1f\x7f]/gu, " ")
            .trim()
            .slice(0, 256);
          if (
            app &&
            app.length <= 256 &&
            title &&
            !windows.some((win) => win.title === title && win.app === app)
          )
            windows.push({ app, title });
        }
    } catch {
      /* Manual targeting remains available even if hyprctl is unavailable. */
    }
  }
  return { hyprland, accessibility, windows };
}
