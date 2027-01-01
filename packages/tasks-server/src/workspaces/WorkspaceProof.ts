// oxlint-disable-next-line effecttsgo/node-builtin-import -- content receipts bind a local preview to the reviewed inputs.
import * as NodeCrypto from "node:crypto";

export const workspaceProof = (value: unknown) =>
  NodeCrypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
