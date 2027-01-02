// Stage the Linux app from a locked, built workspace. No additional npm resolution at release time.
import fs from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { selectCliRuntimeExternalDependencies } from "../../scripts/lib/cli-external-packages.ts";
import { selectDesktopRuntimeExternalDependencies } from "../../scripts/lib/desktop-external-packages.ts";

const [destination, version, nativeDir] = process.argv.slice(2);
if (
  process.platform !== "linux" ||
  process.arch !== "x64" ||
  !destination ||
  !nativeDir ||
  !/^\d+\.\d+\.\d+$/.test(version ?? "")
) {
  throw new Error(
    "Usage on Linux x86_64: node packaging/aleph/stage.mjs NEW_DIRECTORY 0.5.0 NATIVE_BIN_DIRECTORY",
  );
}
const root = path.resolve(import.meta.dirname, "../..");
const releaseRevision = process.env.ALEPH_RELEASE_COMMIT ?? "HEAD";
if (releaseRevision !== "HEAD" && !/^[0-9a-f]{40}$/.test(releaseRevision)) {
  throw new Error("ALEPH_RELEASE_COMMIT must identify the published source commit");
}
const output = path.resolve(destination);
const native = path.resolve(nativeDir);
const app = path.join(output, "resources/app");
const assets = path.join(app, "apps/desktop/prod-resources");
const client = path.join(app, "apps/server/dist/client");
const electron = path.join(root, "apps/desktop/node_modules/electron/dist");
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const readPackage = (folder) => readJson(path.join(folder, "package.json"));
const copy = (from, to, filter = () => true) => {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.cpSync(from, to, {
    recursive: true,
    dereference: true,
    filter: (file) => filter(path.relative(from, file)),
  });
};
const executable = (file) => fs.chmodSync(file, 0o755);
const copyBinary = (from, to) => {
  copy(from, to);
  executable(to);
};
const distFilter = (relative) =>
  !relative.endsWith(".map") && !relative.split("/").includes(".cache");
for (const file of [
  "apps/desktop/dist-electron/boot.cjs",
  "apps/server/dist/bin.mjs",
  "apps/web/dist/index.html",
]) {
  fs.accessSync(path.join(root, file));
}
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.mkdirSync(output); // Never merge another build into an existing installation.
copy(electron, output, (file) => file !== "resources/default_app.asar");
fs.renameSync(path.join(output, "electron"), path.join(output, "aleph-bin"));
for (const file of ["aleph-bin", "chrome-sandbox", "chrome_crashpad_handler"])
  executable(path.join(output, file));
for (const directory of ["apps/desktop/dist-electron", "apps/server/dist"]) {
  copy(path.join(root, directory), path.join(app, directory), distFilter);
}
copy(path.join(root, "apps/web/dist"), client, distFilter);
const extension = "apps/desktop/gnome-extension";
for (const file of readJson(path.join(root, extension, "bundle.json")).files) {
  copy(path.join(root, extension, file), path.join(output, "resources/gnome-extension", file));
}
copyBinary(path.join(native, "aleph-pool"), path.join(output, "resources/aleph-pool/aleph-pool"));
copyBinary(
  path.join(native, "t3-resource-monitor"),
  path.join(output, "resources/resource-monitor/t3-resource-monitor"),
);
copyBinary(
  path.join(native, "t3-hyprland-snap-shot"),
  path.join(output, "resources/hyprland-capture/t3-hyprland-snap-shot"),
);
copy(
  path.join(root, "native/hyprland-snap-shot/protocols"),
  path.join(output, "resources/hyprland-capture/protocols"),
);
execFileSync("bash", [path.join(import.meta.dirname, "render-icons.sh"), assets]);
for (const [file, size] of Object.entries({
  "favicon-16x16.png": 16,
  "favicon-32x32.png": 32,
  "apple-touch-icon.png": 180,
  "icon-192x192.png": 192,
  "icon-512x512.png": 512,
})) {
  copy(path.join(assets, "icons", size + ".png"), path.join(client, file));
}
copy(path.join(assets, "icon.ico"), path.join(client, "favicon.ico"));
const manifestFile = path.join(client, "manifest.webmanifest");
const manifest = readJson(manifestFile);
fs.writeFileSync(
  manifestFile,
  JSON.stringify({ ...manifest, name: "Aleph", short_name: "Aleph" }, null, 2) + "\n",
);
copy(path.join(assets, "icon.png"), path.join(output, "aleph.png"));
copyBinary(path.join(import.meta.dirname, "launch.sh"), path.join(output, "aleph"));
copyBinary(
  path.join(import.meta.dirname, "browser-host.py"),
  path.join(output, "resources", "browser-host.py"),
);
const browserDir = path.join(output, "resources", "chromium");
copy(path.join(import.meta.dirname, "chromium"), browserDir);
const tabManifest = readJson(path.join(browserDir, "manifest.json"));
const icons = {};
for (const size of [16, 32, 128]) {
  const name = "aleph-" + size + ".png";
  copy(path.join(assets, "icons", size + ".png"), path.join(browserDir, name));
  icons[String(size)] = name;
}
fs.writeFileSync(
  path.join(browserDir, "manifest.json"),
  JSON.stringify({ ...tabManifest, version, icons }, null, 2) + "\n",
);
// Bundle the optional marketplace server with the same package parser used in the UI.
const storeDir = path.join(output, "resources", "store");
fs.mkdirSync(storeDir, { recursive: true });
const storeParser = "packages/tasks-web/src/marketplace/offers.ts";
fs.writeFileSync(
  path.join(storeDir, "offers.mjs"),
  stripTypeScriptTypes(fs.readFileSync(path.join(root, storeParser), "utf8")),
);
const storeSource = fs.readFileSync(path.join(import.meta.dirname, "store.mjs"), "utf8");
if (!storeSource.includes("../../" + storeParser)) throw Error("Store parser reference changed");
fs.writeFileSync(
  path.join(storeDir, "store.mjs"),
  storeSource.replace("../../" + storeParser, "./offers.mjs"),
);
copyBinary(path.join(import.meta.dirname, "store.sh"), path.join(output, "aleph-store"));
copy(
  path.join(import.meta.dirname, "virtual-display.py"),
  path.join(output, "resources", "virtual-display.py"),
);
for (const name of ["LICENSE", "TRADEMARK.md", "third-party-licenses"])
  copy(path.join(root, name), path.join(app, name));
copy(path.join(import.meta.dirname, "README.ru.md"), path.join(output, "README.ru.md"));
fs.writeFileSync(
  path.join(app, "package.json"),
  JSON.stringify(
    {
      name: "aleph",
      productName: "Aleph",
      version,
      main: "apps/desktop/dist-electron/boot.cjs",
      type: "module",
      description: "Aleph by Lab One. Independent desktop fork of Up.computer based on T3 Code.",
      license: "MIT",
      repository: "https://github.com/ignatnovichenko/Aleph",
      t3codeCommitHash: execFileSync(
        "git",
        ["rev-parse", "--verify", `${releaseRevision}^{commit}`],
        {
          cwd: root,
          encoding: "utf8",
        },
      ).trim(),
    },
    null,
    2,
  ) + "\n",
);

// Resolve each external against its real pnpm parent. Do not copy the development store or
// follow node_modules symlinks out of the installation. Nested versions stay independently resolvable.
function resolvePackage(start, name) {
  for (let here = fs.realpathSync(start); here !== path.dirname(here); here = path.dirname(here)) {
    const candidate = path.join(here, "node_modules", name);
    if (fs.existsSync(path.join(candidate, "package.json"))) return fs.realpathSync(candidate);
  }
  return undefined;
}
function runtimeFile(relative) {
  if (!distFilter(relative) || relative.split("/").includes("node_modules")) return false;
  if (/^prebuilds\/(?!linux-x64(?:\/|$))/.test(relative)) return false;
  if (
    /^bin\/napi-v\d+\/(?!linux(?:\/|$))/.test(relative) ||
    /^bin\/napi-v\d+\/linux\/(?!x64(?:\/|$))/.test(relative)
  )
    return false;
  if (/^dist\/(?:darwin|windows|win32|linux\/arm64)(?:\/|$)/.test(relative)) return false;
  return true;
}
const staged = new Map();
const inventory = {};
function addDependency(parent, targetParent, name, optional = false) {
  const source = resolvePackage(parent, name);
  if (!source) {
    if (optional) return;
    throw new Error("Missing required runtime dependency " + name + " of " + parent);
  }
  const dest = path.join(targetParent, "node_modules", name);
  if (staged.has(source)) {
    const previous = staged.get(source);
    if (previous !== dest && !fs.existsSync(dest)) {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.symlinkSync(path.relative(path.dirname(dest), previous), dest, "dir");
    }
    return;
  }
  if (fs.existsSync(dest)) throw new Error("Conflicting dependency " + dest);
  const pkg = readPackage(source);
  staged.set(source, dest);
  copy(source, dest, runtimeFile);
  inventory[path.relative(app, dest)] = {
    name: pkg.name,
    version: pkg.version,
    license: pkg.license,
  };
  for (const key of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies })) {
    addDependency(source, dest, key, Object.hasOwn(pkg.optionalDependencies ?? {}, key));
  }
}
for (const [dir, select] of [
  ["apps/server", selectCliRuntimeExternalDependencies],
  ["apps/desktop", selectDesktopRuntimeExternalDependencies],
]) {
  const base = path.join(root, dir);
  for (const name of Object.keys(select(readPackage(base).dependencies))) {
    // Cursor SDK is an optional provider with its own distribution terms.
    if (name !== "@cursor/sdk") addDependency(base, app, name);
  }
}
executable(path.join(app, "node_modules/open-computer-use/dist/linux/amd64/open-computer-use"));
fs.writeFileSync(
  path.join(app, "runtime-packages.json"),
  JSON.stringify(inventory, null, 2) + "\n",
);
console.log("Staged Aleph", version, "with", staged.size, "runtime packages in", output);
