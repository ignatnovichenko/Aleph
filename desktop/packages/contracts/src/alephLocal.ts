/** Local to the owning desktop. Never forwarded to a peer, project, hosted
 * provider, telemetry sink, browser guest, or remote environment. */
export type LocalDriver = "codex" | "claude" | "grok";
export type LocalAccount = {
  id: string;
  name: string;
  driver: LocalDriver;
  folder: string;
  alsoReads?: Partial<Record<LocalToolKind, string>>;
  disabled?: Partial<Record<LocalToolKind, string[]>>;
};
export type LocalToolKind = "skill" | "mcp";
export type LocalIssue =
  | "changed"
  | "unsupported"
  | "unreadable"
  | "sensitive"
  | "conflict"
  | "invalid"
  | "missing"
  | "disabled"
  | "tooLarge";
export type LocalCopy = {
  account: string;
  revision: string;
  managed: boolean;
  /** File read implicitly from another tool's shared search path. */
  inherited?: string;
  description?: string;
  variant?: string;
  issue?: LocalIssue;
};
export type LocalTool = {
  name: string;
  kind: LocalToolKind;
  copies: LocalCopy[];
};
export type LocalCatalog = {
  profiles: LocalAccount[];
  tools: LocalTool[];
  unavailable: Array<{ account: string; kind: LocalToolKind }>;
};
export type LocalToolSource =
  | { from: "account"; account: string; revision: string }
  | { from: "editor"; body: string };
export type LocalChange = {
  kind: LocalToolKind;
  name: string;
  source: LocalToolSource;
  /** A toggle applies only to the exact copy the user has seen.
   * Entries the user didn't change are never rewritten. */
  changes: Array<{ account: string; revision: string | null; install: boolean }>;
};
export type LocalChangeReport = {
  changed: string[];
  errors: Array<{ account: string; issue: LocalIssue }>;
};
export type LocalChat = {
  id: string;
  driver: LocalDriver;
  account: string;
  session: string;
  title: string;
  project: string;
  updated: number;
  active: boolean;
};
export type LocalChatList = {
  enabled: boolean;
  chats: LocalChat[];
  limited: boolean;
  unavailable: number;
};
export type LocalMessage = { role: "user" | "assistant"; text: string; at: number | null };
export type LocalTranscript = {
  id: string;
  messages: LocalMessage[];
  earlier: boolean;
  resume: string | null;
};
export type AlephLocalBridge = {
  pool?: import("./alephPool.ts").PoolBridge;
  dot?: import("./alephDot.ts").DotBridge;
  listTools: () => Promise<LocalCatalog>;
  saveTool: (input: LocalChange) => Promise<LocalChangeReport>;
  listChats: () => Promise<LocalChatList>;
  connectChats: (enabled: boolean) => Promise<LocalChatList>;
  messages: (id: string) => Promise<LocalTranscript | null>;
  onChanges: (notify: () => void) => () => void;
};
