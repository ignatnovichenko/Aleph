// oxlint-disable effecttsgo/node-builtin-import -- Local optional desktop integration.
import { execFile } from "node:child_process";
import { isAbsolute } from "node:path";
import { app, dialog, type BrowserWindow } from "electron";
import type {
  CompanyAssignment,
  CompanyWorkResponse,
  CompanyWorkRequest,
} from "@t3tools/contracts/ipc";
import { ALEPH_COMPANY_WORK } from "../ipc/channels.ts";
import adapter from "./CompanyInbox.py?raw";

const id = (s: unknown): s is string => typeof s === "string" && /^[a-f0-9]{32}$/.test(s);
const page = (n: unknown) =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 100_000_000;
const config = () => {
  const keys = [
    "HOME",
    "PATH",
    "SystemRoot",
    "SYSTEMROOT",
    "APPDATA",
    "LOCALAPPDATA",
    "USERPROFILE",
    "LABONE_HOME",
    "ALEPH_COMPANY_AGENT",
    "ALEPH_COMPANY_SERVER",
    "ALEPH_COMPANY_PROFILE",
    "ALEPH_COMPANY_WORKSPACE",
  ] as const;
  const env: NodeJS.ProcessEnv = {};
  for (const key of keys) if (process.env[key]) env[key] = process.env[key];
  const python = process.env.ALEPH_COMPANY_PYTHON;
  const project = process.env.ALEPH_COMPANY_PROJECT;
  if (
    !project ||
    !python ||
    !isAbsolute(python) ||
    !id(env.ALEPH_COMPANY_AGENT) ||
    !id(env.ALEPH_COMPANY_WORKSPACE) ||
    !env.ALEPH_COMPANY_SERVER ||
    !env.ALEPH_COMPANY_PROFILE
  )
    return null;
  let url: URL;
  try {
    url = new URL(env.ALEPH_COMPANY_SERVER);
  } catch {
    return null;
  }
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/" ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)))
  )
    return null;
  return { python, project, env, origin: url.origin };
};

function call(
  runtime: NonNullable<ReturnType<typeof config>>,
  request: CompanyWorkRequest,
  signal: AbortSignal,
) {
  return new Promise<CompanyWorkResponse>((resolve, reject) => {
    const child = execFile(
      runtime.python,
      ["-I", "-X", "utf8", "-c", adapter],
      {
        env: runtime.env,
        shell: false,
        windowsHide: true,
        encoding: "utf8",
        signal,
        timeout: 30000,
        maxBuffer: 900_000,
      },
      (error, stdout) => {
        if (error) {
          reject(new Error("unavailable"));
          return;
        }
        try {
          resolve(JSON.parse(stdout));
        } catch {
          reject(new Error("invalid response"));
        }
      },
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end(JSON.stringify(request));
  });
}

export function bindCompanyInbox(main: BrowserWindow, origins: string[]) {
  const owner = main.webContents;
  const connector = config();
  const valid = () =>
    !main.isDestroyed() &&
    !owner.isDestroyed() &&
    origins.some((origin) => owner.getURL().startsWith(origin + "/"));
  const held = new Map<string, CompanyAssignment>();
  const known = new Map<string, { title: string; running: boolean }>();
  let active: AbortController | undefined;
  const close = () => {
    active?.abort();
    held.clear();
    known.clear();
  };
  owner.on("did-start-navigation", (event) => {
    if (event.isMainFrame && !event.isSameDocument) close();
  });
  owner.ipc.handle(
    ALEPH_COMPANY_WORK,
    async (event, request: CompanyWorkRequest): Promise<CompanyWorkResponse> => {
      if (
        !connector ||
        !request ||
        event.senderFrame !== owner.mainFrame ||
        !valid() ||
        connector.project !== request.project
      )
        return { kind: "offline" };
      if (request.kind === "available") return { kind: "available" };
      if (active || !main.isFocused()) return { kind: "failed" };
      const controller = (active = new AbortController());
      const trusted = () => valid() && !controller.signal.aborted;
      const uncertain = request.kind === "submit" || request.kind === "claim";
      try {
        const ru = app.getLocale().startsWith("ru");
        if (request.kind === "list") {
          if (!page(request.offset)) return { kind: "failed" };
        } else {
          if (!id(request.task)) return { kind: "failed" };
          const row = known.get(request.task);
          const record = held.get(request.task);
          if (request.kind === "claim" || request.kind === "resume") {
            if (!row || row.running !== (request.kind === "resume")) return { kind: "failed" };
          } else if (!record || !(Date.parse(record.expires) > Date.now()))
            return { kind: "failed" };
          if (request.kind === "excerpt") {
            if (
              !page(request.offset) ||
              !id(request.file) ||
              !record?.files.some((doc) => doc.id === request.file)
            )
              return { kind: "failed" };
          } else if (request.kind === "submit" || request.kind === "claim") {
            const submit = request.kind === "submit";
            if (
              request.kind === "submit" &&
              (typeof request.result !== "string" ||
                !request.result.trim() ||
                request.result.length > 20000)
            )
              return { kind: "failed" };
            const confirm = await dialog.showMessageBox(main, {
              type: "question",
              title: "Aleph · Fanfold",
              message: submit
                ? ru
                  ? "Передать отчёт в Fanfold?"
                  : "Send this report to Fanfold?"
                : ru
                  ? "Взять задание компании в работу?"
                  : "Claim this company assignment?",
              detail:
                connector.origin +
                "\n" +
                (record?.title ?? row?.title ?? "").slice(0, 200) +
                "\n" +
                request.task +
                (request.kind === "submit" ? "\n\n" + request.result : ""),
              buttons: [
                ru ? "Отмена" : "Cancel",
                submit ? (ru ? "Передать" : "Send") : ru ? "Взять задание" : "Claim task",
              ],
              defaultId: 0,
              cancelId: 0,
              noLink: true,
            });
            if (confirm.response !== 1 || !trusted()) return { kind: "cancelled" };
            if (submit) held.delete(request.task);
            else known.delete(request.task);
          } else if (request.kind !== "renew" && request.kind !== "resume")
            return { kind: "failed" };
        }
        const result = await call(connector, request, controller.signal);
        if (!trusted()) return { kind: "offline" };
        if (result.kind === "list") {
          known.clear();
          for (const entry of result.entries) known.set(entry.id, entry);
        } else if (result.kind === "held" && "task" in request && request.task === result.task) {
          held.clear();
          held.set(result.task, result);
        } else if (result.kind === "renewed" && request.kind === "renew") {
          const previous = held.get(request.task);
          if (previous) held.set(request.task, { ...previous, expires: result.expires });
        } else if (result.kind !== "excerpt" && result.kind !== "submitted")
          return { kind: "failed" };
        return result;
      } catch {
        held.clear();
        known.clear();
        return { kind: uncertain ? "unknown" : "failed" };
      } finally {
        active = undefined;
      }
    },
  );
  return close;
}
