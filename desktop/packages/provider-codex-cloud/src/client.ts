import { defineProviderClient } from "@t3tools/provider-core/client";
import { CLOUD_DRIVER, CodexCloudSettings } from "./settings.ts";

export { CLOUD_DRIVER, CLOUD_MODEL, isCloudThreadId } from "./settings.ts";

export const codexCloudClient = defineProviderClient({
  driverKind: CLOUD_DRIVER,
  label: "Codex Cloud",
  featured: true,
  settingsSchema: CodexCloudSettings,
  icon: {
    viewBox: "0 0 24 24",
    fill: { light: "#486989", dark: "#A4C8EB" },
    paths: [
      {
        fillRule: "evenodd",
        d: "M8.25 20a7.25 7.25 0 1 1 6.95-9.3A4.69 4.69 0 1 1 17.8 20Zm0-1.9a5.35 5.35 0 1 1 5.32-5.9l.1 1.03 1-.2 1.75-.32a2.78 2.78 0 1 1 .53 5.39Z",
      },
    ],
  },
});
