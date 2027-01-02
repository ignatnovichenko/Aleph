// oxlint-disable effecttsgo/node-builtin-import -- Runs at module load, before the Effect runtime exists.
// Side-effect module: `main.ts` imports it first. See UpcomputerStartupEnvironment.ts.
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as Electron from "electron";

import { applyUpcomputerStartupEnvironment } from "./UpcomputerStartupEnvironment.ts";

// The packaged desktop has its own profile, independent of upstream CLI overrides.
// Keep CODEX_HOME intact so a local Codex installation can be reused.
if (Electron.app.isPackaged) {
  const root = NodePath.join(NodeOS.homedir(), ".aleph");
  process.env.UPCOMPUTER_HOME = root;
  process.env.T3CODE_HOME = root;
  process.env.UPCOMPUTER_TELEMETRY_ENABLED = "false";
  process.env.UPCOMPUTER_DISABLE_AUTO_UPDATE = "true";
  delete process.env.T3CODE_PORT;
  delete process.env.UPCOMPUTER_PORT;
  delete process.env.VITE_DEV_SERVER_URL;
}
applyUpcomputerStartupEnvironment({
  env: process.env,
  appVersion: Electron.app.getVersion(),
  homeDirectory: NodeOS.homedir(),
  joinPath: NodePath.join,
});
