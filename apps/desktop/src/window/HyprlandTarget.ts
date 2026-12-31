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
