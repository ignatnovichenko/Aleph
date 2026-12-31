// An explicit local bridge for the owner, never a tool available to the model.
// A read retains live Excel objects briefly. A write consumes that exact handle.
// No clipboard, injected keystrokes, URL handlers or workbook paths from the UI.
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { readFile } from "node:fs/promises";
import { watch } from "node:fs";
import { dialog, type BrowserWindow } from "electron";
import type {
  ExcelSelection,
  ExcelChange,
  ExcelReceipt,
  ExcelReadError,
} from "@t3tools/contracts/ipc";
import { EXCEL_READ, EXCEL_APPLY, EXCEL_RELEASE } from "../ipc/channels.ts";
import script from "./ExcelSelection.ps1?raw";

const badText = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u;
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= 256 && !badText.test(v);
const index = (x: unknown): x is number =>
  typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const unavailable: ExcelReceipt = { applied: 0, state: "changed" };
const uncertain: ExcelReceipt = { applied: 0, state: "uncertain" };

// The feature is opt-in even on hosts where the upstream empty list means all.
// Re-read from the host, never from settings relayed by a renderer or an agent.
async function permissions(path: string): Promise<"deny" | "read" | "write"> {
  try {
    const value: unknown = JSON.parse(await readFile(path, "utf8"));
    if (!record(value) || !record(value.computerUse)) return "deny";
    const settings = value.computerUse;
    if (
      settings.enabled !== true ||
      !Array.isArray(settings.allowedApps) ||
      !settings.allowedApps.some(
        (name: unknown) =>
          typeof name === "string" && /^(?:microsoft )?excel(?:\.exe)?$/i.test(name.trim()),
      )
    )
      return "deny";
    return settings.mode === "control" ? "write" : "read";
  } catch {
    return "deny";
  }
}

function connect() {
  const executable = join(
    process.env.SystemRoot ?? "C:\\Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  // Static trusted code, no user value interpolated into the command line.
  const child = spawn(
    executable,
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-STA", "-Command", script],
    { shell: false, stdio: ["pipe", "pipe", "ignore"], windowsHide: true },
  );
  type Response = Record<string, unknown>;
  let done = false;
  let buffer = "";
  let callback: ((value: Response | null) => void) | undefined;
  const close = () => {
    if (done) return;
    done = true;
    callback?.(null);
    if (!child.killed && child.exitCode === null) child.kill();
  };
  child.on("error", close);
  child.on("close", close);
  child.stdin.on("error", close);
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    if (buffer.length > 4_000_000 || !callback) return close();
    if (!buffer.includes("\n")) return;
    try {
      const answer: unknown = JSON.parse(buffer);
      buffer = "";
      if (!record(answer)) return close();
      callback(answer);
    } catch {
      close();
    }
  });
  const ask = (line?: string) =>
    new Promise<Response | null>((resolve) => {
      if (done || callback) {
        resolve(null);
        return;
      }
      const timer = setTimeout(close, 20_000);
      callback = (answer) => {
        clearTimeout(timer);
        callback = undefined;
        resolve(answer);
      };
      if (line !== undefined) child.stdin.write(line + "\n", "utf8");
    });
  return { ask, close, valid: () => !done };
}

type Host = ReturnType<typeof connect>;
type Selection = {
  host: Host;
  selection: ExcelSelection;
  timer: NodeJS.Timeout;
  ru: boolean;
  expires: number;
};
function visibleGrid(data: unknown, rows: number, cols: number, kind: "string"): data is string[][];
function visibleGrid(
  data: unknown,
  rows: number,
  cols: number,
  kind: "boolean",
): data is boolean[][];
function visibleGrid(data: unknown, rows: number, cols: number, kind: string) {
  return (
    Array.isArray(data) &&
    data.length === rows &&
    data.every(
      (row) =>
        Array.isArray(row) && row.length === cols && row.every((cell) => typeof cell === kind),
    )
  );
}
function label(n: number) {
  let s = "";
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function prepare(input: unknown, grid: ExcelSelection) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 50) return;
  const seen = new Set<string>();
  const edits: ExcelChange[] = [];
  const pages: string[] = [];
  for (const item of input) {
    if (!record(item)) return;
    const { row, column, after } = item;
    if (
      !index(row) ||
      row === 0 ||
      !index(column) ||
      !grid.writable[row]?.[column] ||
      typeof after !== "string" ||
      !after.trim() ||
      after.length > 300 ||
      badText.test(after) ||
      (/^\s*[=+@'-]/.test(after) && !/^-(0|[1-9]\d*)([.,]\d+)?$/.test(after))
    )
      return;
    const original = grid.values[row]?.[column];
    if (!original || badText.test(original) || original.length > 300 || original === after) return;
    const address = label(grid.firstColumn + column) + (grid.firstRow + row);
    if (seen.has(address)) return;
    seen.add(address);
    edits.push({ row, column, after });
    const line = address + "    " + JSON.stringify(original) + "  →  " + JSON.stringify(after);
    const prev = pages.at(-1);
    if (prev && prev.length + line.length < 850) pages[pages.length - 1] = prev + "\n" + line;
    else pages.push(line);
  }
  return { pages, edits };
}

export function bindExcelSelection(
  main: BrowserWindow,
  settingsPath: string,
  origins: readonly string[],
) {
  const owner = main.webContents;
  const config = join(dirname(settingsPath), "computer-use.json");
  const selections = new Map<string, Selection>();
  let generation = 0;
  let active: Host | undefined;
  let busy = false;
  const discard = (id: string) => {
    const held = selections.get(id);
    if (!held) return;
    held.host.close();
    clearTimeout(held.timer);
    selections.delete(id);
  };
  const cancel = () => {
    generation++;
    active?.close();
    for (const id of selections.keys()) discard(id);
  };
  const trusted = () =>
    !main.isDestroyed() &&
    !owner.isDestroyed() &&
    origins.some((origin) => owner.getURL().startsWith(origin + "/"));
  const valid = (rev: number) => rev === generation && trusted();
  // A permissions change invalidates all pending windows, including an open
  // native confirmation. Rechecks below are required even if watching fails.
  const watcher = (() => {
    try {
      const w = watch(dirname(config), { persistent: false }, (_event, file) => {
        if (!file || file.toString().toLowerCase() === "computer-use.json") cancel();
      });
      w.on("error", () => {
        cancel();
        w.close();
      });
      return w;
    } catch {
      return undefined;
    }
  })();
  owner.on("did-start-navigation", (event) => {
    if (event.isMainFrame && !event.isSameDocument) cancel();
  });
  owner.on("render-process-gone", cancel);
  const confirm = async (ru: boolean, action: string, message: string, detail: string) => {
    if (!trusted()) return false;
    const result = await dialog.showMessageBox(main, {
      type: "question",
      title: "Aleph · Excel",
      buttons: [ru ? "Отмена" : "Cancel", action],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      message,
      detail,
    });
    return result.response === 1;
  };
  const fail = (error: ExcelReadError) => ({ error });
  owner.ipc.handle(EXCEL_READ, async (event, language: unknown) => {
    if (
      event.senderFrame !== owner.mainFrame ||
      !trusted() ||
      (language !== "ru" && language !== "en")
    )
      return fail("unavailable");
    if (busy || selections.size >= 8) return fail("busy");
    const ru = language === "ru";
    busy = true;
    const rev = generation;
    let host: Host | undefined;
    try {
      if ((await permissions(config)) === "deny" || !valid(rev)) return fail("disabled");
      host = connect();
      active = host;
      const probe = await host.ask();
      if (!probe || probe.stage === "closed") return fail("closed");
      const { book, sheet, firstRow, firstColumn, rows, cols, address } = probe;
      if (
        probe.stage !== "target" ||
        !text(book) ||
        !text(sheet) ||
        !text(address) ||
        !index(rows) ||
        !index(cols) ||
        rows < 2 ||
        cols < 2 ||
        rows * cols > 10000 ||
        !index(firstRow) ||
        firstRow < 1 ||
        !index(firstColumn) ||
        firstColumn < 1 ||
        !valid(rev)
      )
        return fail("range");
      const title = book + " · " + sheet + " · " + address;
      if (
        !(await confirm(
          ru,
          ru ? "Прочитать" : "Read",
          title,
          ru
            ? "Передать в Aleph выделенные значения для локальной сверки? Они не отправятся модели автоматически."
            : "Read this selection in Aleph for a local comparison? Values are not automatically sent to a model.",
        ))
      )
        return fail("declined");
      const allowed = await permissions(config);
      if (allowed === "deny" || !valid(rev)) return fail("disabled");
      const result = await host.ask("read");
      if (
        !result ||
        result.stage !== "data" ||
        !visibleGrid(result.values, rows, cols, "string") ||
        !visibleGrid(result.writable, rows, cols, "boolean") ||
        !host.valid() ||
        !valid(rev) ||
        (await permissions(config)) === "deny"
      )
        return fail("range");
      const token = randomUUID();
      const selection: ExcelSelection = {
        token,
        book,
        sheet,
        firstRow,
        firstColumn,
        values: result.values,
        writable:
          allowed === "write" ? result.writable : result.writable.map((r) => r.map(() => false)),
      };
      const duration = 10 * 60_000;
      const timer = setTimeout(() => discard(token), duration);
      timer.unref();
      selections.set(token, { selection, host, timer, ru, expires: Date.now() + duration });
      host = undefined;
      return { selection };
    } catch {
      return fail("unavailable");
    } finally {
      host?.close();
      active = undefined;
      busy = false;
    }
  });
  owner.ipc.on(EXCEL_RELEASE, (event, id: unknown) => {
    if (event.senderFrame === owner.mainFrame && typeof id === "string") discard(id);
  });
  owner.ipc.handle(
    EXCEL_APPLY,
    async (event, id: unknown, changes: unknown): Promise<ExcelReceipt> => {
      if (event.senderFrame !== owner.mainFrame || !trusted() || typeof id !== "string" || busy)
        return unavailable;
      const held = selections.get(id);
      if (!held) return unavailable;
      selections.delete(id);
      clearTimeout(held.timer);
      const { host, selection, ru, expires } = held;
      const rev = generation;
      let submitted = false;
      const ready = async () =>
        (await permissions(config)) === "write" &&
        Date.now() < expires &&
        host.valid() &&
        valid(rev);
      active = host;
      busy = true;
      try {
        const data = prepare(changes, selection);
        if (!data || !(await ready())) return unavailable;
        const { pages, edits } = data;
        // Show EVERY cell, including the old value. No writes during review.
        for (const [i, page] of pages.entries()) {
          const end = i === pages.length - 1;
          const action = end ? (ru ? "Внести изменения" : "Apply changes") : ru ? "Далее" : "Next";
          const title =
            selection.book + " · " + selection.sheet + "  (" + (i + 1) + "/" + pages.length + ")";
          const detail =
            page +
            "\n\n" +
            (ru
              ? "Будет изменено ячеек в открытой книге Excel: " +
                edits.length +
                ". Сохранение файла останется за вами."
              : "Cells to change in the open workbook: " +
                edits.length +
                ". Save the file yourself after reviewing.");
          if (!(await confirm(ru, action, title, detail))) return { applied: 0, state: "declined" };
          if (!(await ready())) return unavailable;
        }
        submitted = true;
        const result = await host.ask(JSON.stringify({ action: "apply", changes: edits }));
        if (!result || !index(result.applied) || result.applied > edits.length) return uncertain;
        if (result.stage === "verified" && result.applied === edits.length && valid(rev))
          return { applied: result.applied, state: "verified" };
        if (result.stage === "changed" && result.applied === 0) return unavailable;
        return { applied: result.applied, state: "uncertain" };
      } catch {
        return submitted ? uncertain : unavailable;
      } finally {
        active = undefined;
        busy = false;
        host.close();
      }
    },
  );
  return {
    cancel,
    close() {
      watcher?.close();
      cancel();
    },
  };
}
