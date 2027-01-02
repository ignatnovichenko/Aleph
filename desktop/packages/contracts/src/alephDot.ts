/** Personal Dot. The mailbox credential is write-only at the IPC boundary. */
export type DotMail = {
  id: string;
  thread: string;
  at: number;
  subject: string;
  text: string;
  from: "me" | "dot" | "unverified";
  uncertain?: boolean;
  clipped?: boolean;
};
export type DotKind = "task" | "note" | "result" | "file";
export type DotShare = { kind: DotKind; title: string; text: string };
export type DotItem = {
  id: string;
  kind: DotKind | "request";
  at: number;
  title: string;
  text?: string;
};
export type DotLink = {
  phase: "off" | "connecting" | "login" | "approval" | "ready" | "published" | "funnel" | "failed";
  endpoint?: string;
  loginURL?: string;
  pin?: string;
  paired?: boolean;
  published?: boolean;
  items?: DotItem[];
  inbox?: DotItem[];
};
export type DotCommand =
  | {
      op:
        | "info"
        | "check"
        | "signOut"
        | "forget"
        | "startLink"
        | "link"
        | "badge"
        | "publish"
        | "rotate"
        | "stopLink";
    }
  | { op: "connect"; address: string; dot: string; password: string; remember: boolean }
  | { op: "send"; thread: string; body: string; token: string }
  | { op: "share"; entry: DotShare }
  | { op: "remove"; id: string };
export type DotError =
  | "offline"
  | "unavailable"
  | "network"
  | "auth"
  | "imap"
  | "delivery"
  | "uncertain"
  | "invalid"
  | "storage"
  | "busy"
  | "missing"
  | "changed";
export type DotResult = {
  error?: DotError;
  account?: {
    address: string;
    dot: string;
    connected: boolean;
    remembered: boolean;
    lastCheck?: number;
  };
  messages?: DotMail[];
  vault?: boolean;
  badge?: number;
  link?: DotLink;
  more?: boolean;
  thread?: string;
};
export type DotBridge = (input: DotCommand) => Promise<DotResult>;
