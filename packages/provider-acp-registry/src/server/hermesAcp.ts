import type { AcpSessionRuntimeStartResult } from "@t3tools/provider-acp/server/AcpSessionRuntime";

// A local agent may run through a wrapper. Keep the display in step with
// the adapter's actual handling of late replies, independent of custom names.
export const isHermes = (initializeResult: AcpSessionRuntimeStartResult["initializeResult"]) =>
  initializeResult.agentInfo?.name === "hermes-agent";
