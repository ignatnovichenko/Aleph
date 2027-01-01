// oxlint-disable-next-line effecttsgo/node-builtin-import -- content receipts bind a local preview to the reviewed inputs.
import * as NodeCrypto from "node:crypto";

export const workspaceDigest = () => NodeCrypto.createHash("sha256");

export const workspaceProof = (value: unknown) =>
  workspaceDigest().update(JSON.stringify(value)).digest("hex");
