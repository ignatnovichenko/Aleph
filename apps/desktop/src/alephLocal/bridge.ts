import type { WebContents } from "electron";
import { ALEPH_LOCAL_CHANNEL, ALEPH_LOCAL_CHANGED } from "../ipc/channels.ts";
import type { ProfileContext } from "./profiles.ts";
import { listTools, saveTool } from "./library.ts";
import { LiveChats } from "./liveChats.ts";
import { acquireDot } from "./dot.ts";
import { acquirePool } from "./devicePool.ts";

let pending: Promise<unknown> = Promise.resolve();
function serialize<T>(fn: () => Promise<T>) {
  const next = pending.then(fn, fn);
  pending = next.then(
    () => {},
    () => {},
  );
  return next;
}

export function bindLocalProfile(
  contents: WebContents,
  ctx: ProfileContext & { now: () => number; nativeAvailable: boolean },
  owns: (url: string) => boolean,
) {
  const pool = ctx.nativeAvailable ? acquirePool(ctx) : null;
  const dot = pool ? acquireDot(ctx) : null;
  const chats = new LiveChats(ctx, () => {
    if (!contents.isDestroyed() && owns(contents.getURL())) contents.send(ALEPH_LOCAL_CHANGED);
  });
  contents.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) chats.observe(false);
  });
  contents.once("destroyed", () => {
    pool?.close();
    dot?.close();
    chats.dispose();
  });
  contents.ipc.handle(ALEPH_LOCAL_CHANNEL, async (event, command: unknown, arg: unknown) => {
    if (
      contents.isDestroyed() ||
      !event.senderFrame ||
      event.senderFrame !== contents.mainFrame ||
      !owns(event.senderFrame.url)
    )
      throw new Error("Local profile is unavailable.");
    try {
      switch (command) {
        case "dot":
          return await dot?.run(arg);
        case "pool":
          return await pool?.run(arg);
        case "observe":
          chats.observe(arg === true);
          return;
        case "tools":
          return await serialize(() => listTools(ctx));
        case "save":
          return await serialize(() => saveTool(ctx, arg));
        case "connect":
          if (typeof arg === "boolean") return await serialize(() => chats.connect(arg));
          break;
        case "chats":
          return await chats.list();
        case "messages":
          if (typeof arg === "string") return await chats.messages(arg);
          break;
      }
    } catch {
      /* Never expose file paths, config snippets or model output in IPC errors. */
    }
    throw new Error("The requested local operation could not be completed.");
  });
}
