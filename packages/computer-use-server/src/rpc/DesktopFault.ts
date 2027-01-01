import { ComputerUseRpcError } from "@t3tools/computer-use-contracts/rpc";

// Translate native failures once. Keep messages for the desktop owner, never
// attach the raw object, a stack or an arbitrary value to the RPC response.
export function desktopFault(message: string) {
  return new ComputerUseRpcError({ message });
}
export function desktopFailure(cause: unknown) {
  return desktopFault(
    cause instanceof Error && cause.message.trim() ? cause.message : "Desktop operation failed.",
  );
}
