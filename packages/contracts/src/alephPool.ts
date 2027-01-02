/** Desktop-only pool API. Only opaque IDs and human-visible Codex data can
 * cross the network. The IPC bridge is restricted to the main Aleph frame. */
export type PoolMachine = {
  id: string;
  name: string;
  login: string;
  owner: boolean;
  local: boolean;
  online: boolean;
};
export type PoolMember = { id: string; login: string };
export type PoolProject = { id: string; profile: string; profileName: string; folder: string };
export type PoolTeam = {
  id: string;
  name: string;
  members: (PoolMember & { write: boolean })[];
  projects: PoolProject[];
};
export type PoolState = {
  phase: "off" | "connecting" | "login" | "approval" | "ready" | "unsupported" | "failed";
  loginURL?: string;
  machines?: PoolMachine[];
  members?: PoolMember[];
  teams?: PoolTeam[];
  configRevision?: string;
  noCodex?: boolean;
};
export type PoolRef = { profile: string; thread: string; project: string };
export type PoolRow = PoolRef & {
  title: string;
  folder: string;
  /** Only present on this machine, for a shareable project. */
  localFolder?: string;
  profileName: string;
  groups?: string[];
  updated: number;
  active?: boolean;
  readOnly?: boolean;
};
export type PoolMessage = { id: string; role: "user" | "assistant"; text: string; at?: number };
export type PoolRequest =
  | { query: { op: "connect" | "status" | "pause" | "logout" } }
  | { query: { op: "team" }; team?: PoolTeam; remove?: string; configRevision: string }
  | {
      host: string;
      query:
        | { op: "list"; archived?: boolean; cursor?: string; search?: string }
        | (PoolRef & { op: "read"; archived?: boolean; cursor?: string; revision?: string })
        | (PoolRef & { op: "send"; nonce: string; revision: string; prompt: string });
    };
export type PoolError =
  | "invalid"
  | "denied"
  | "offline"
  | "busy"
  | "changed"
  | "unavailable"
  | "missing"
  | "uncertain"
  | "expired";
export type PoolResult = {
  state?: PoolState;
  error?: PoolError;
  rows?: PoolRow[];
  more?: string;
  partial?: boolean;
  messages?: PoolMessage[];
  revision?: string;
  active?: boolean;
  failed?: boolean;
  readOnly?: boolean;
  unchanged?: boolean;
  clipped?: boolean;
};
export type PoolBridge = (input: PoolRequest) => Promise<PoolResult>;
