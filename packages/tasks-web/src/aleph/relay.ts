import type { DragEvent } from "react";
import type { Bot, DirectionTask, WorkspaceMethod } from "@t3tools/tasks-contracts/v1";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedArtifact } from "../artifacts/artifactData.ts";
import type { Crew } from "./RosterEditor.tsx";
import type { Place } from "./Station.tsx";
import { randomUUID } from "../../../../apps/web/src/lib/utils.ts";

export type Payload =
  | { kind: "agent"; bot: Bot }
  | { kind: "team"; crew: Crew }
  | { kind: "task"; task: DirectionTask }
  | { kind: "document"; artifact: ScopedArtifact }
  | { kind: "tabs"; keys: readonly string[] }
  | { kind: "files"; files: readonly File[] }
  | { kind: "method"; method: WorkspaceMethod };
export type Parcel = Place & Payload;
export type Transfer = { first: Parcel; second?: Parcel | undefined; key: string };
export const agentParcel = (environmentId: EnvironmentId, bot: Bot): Parcel => ({
  kind: "agent",
  environmentId,
  projectId: bot.projectId,
  bot,
});
export const documentParcel = (artifact: ScopedArtifact): Parcel => ({
  kind: "document",
  environmentId: artifact.environmentId,
  projectId: artifact.projectId,
  artifact,
});
export function parcelKey(p: Parcel) {
  switch (p.kind) {
    case "agent":
      return p.kind + ":" + p.bot.agent.id;
    case "team":
      return p.kind + ":" + p.crew.roster.id;
    case "task":
      return p.kind + ":" + p.task.id;
    case "method":
      return p.kind + ":" + p.method.id;
    case "document":
      return p.kind + ":" + p.artifact.id;
    case "tabs":
      return p.kind + ":" + p.keys.join("/");
    case "files":
      return p.kind + ":" + JSON.stringify(p.files.map((f) => [f.name, f.lastModified, f.size]));
  }
}
export function fits(a: Parcel, b: Parcel) {
  if (a.environmentId !== b.environmentId || a.projectId !== b.projectId) return false;
  if (a.kind === "agent" && b.kind === "agent") return a.bot.agent.id !== b.bot.agent.id;
  if (a.kind === "document" || b.kind === "document")
    return [a.kind, b.kind].some((x) => x === "agent" || x === "method");
  if (a.kind === "task" || b.kind === "task")
    return [a.kind, b.kind].some((x) => x === "team" || x === "agent");
  if (a.kind === "method" || b.kind === "method") return a.kind === "files" || b.kind === "files";
  if (a.kind === "agent" || b.kind === "agent") return a.kind === "tabs" || b.kind === "tabs";
  return false;
}
const listeners = new Set<() => void>();
let pending: Transfer | null = null;
export const requests = {
  current: () => pending,
  subscribe: (f: () => void) => {
    listeners.add(f);
    return () => {
      listeners.delete(f);
    };
  },
  close: (key: string) => {
    if (pending?.key === key) {
      pending = null;
      for (const f of listeners) f();
    }
  },
};
export function deliver(first: Parcel, second?: Parcel) {
  if (pending || (second && !fits(first, second))) return;
  pending = { first, second, key: randomUUID() };
  for (const f of listeners) f();
}
const type = "application/x-aleph-local";
let active: { source: Parcel; nonce: string } | null = null;
const recipients = new WeakMap<Element, Parcel>();
const highlight =
  "outline:1.5px dashed color-mix(in srgb,var(--foreground) 34%,transparent);outline-offset:-2px";
function cue() {
  for (const el of document.querySelectorAll<HTMLElement>("[data-aleph-target]")) {
    const dest = recipients.get(el);
    if (active && dest && fits(active.source, dest)) el.dataset.alephReady = "";
    else {
      delete el.dataset.alephReady;
      delete el.dataset.alephOver;
    }
  }
}
function end() {
  if (!active) return;
  active = null;
  cue();
  window.removeEventListener("dragend", end, true);
  window.removeEventListener("blur", end);
}
export function beginTransfer(e: DragEvent, source: Parcel, alsoComposer = false) {
  if (pending) return;
  end();
  if (!document.getElementById("aleph-relay-style")) {
    const style = document.createElement("style");
    style.id = "aleph-relay-style";
    style.textContent =
      "[data-aleph-ready]{" +
      highlight +
      "} [data-aleph-over]{background:color-mix(in srgb,var(--primary) 11%,var(--background))!important;outline:2px solid color-mix(in srgb,var(--primary) 72%,transparent)!important;outline-offset:-2px;box-shadow:0 6px 18px #0001}";
    document.head.append(style);
  }
  const nonce = randomUUID();
  active = { source, nonce };
  // Only a one-gesture nonce ever enters the system dragboard. Never serialize
  // bot instructions, browser excerpts, project material or access flags.
  e.dataTransfer.setData(type, nonce);
  if (!alsoComposer) e.dataTransfer.effectAllowed = "copyMove";
  window.addEventListener("dragend", end, true);
  window.addEventListener("blur", end);
  cue();
}
export function sourceProps(source: Parcel) {
  return {
    draggable: true,
    onDragStart: (e: DragEvent) => {
      e.stopPropagation();
      beginTransfer(e, source);
    },
  };
}
export function targetProps(dest: Parcel, onPair?: (from: Parcel) => void) {
  const accept = (event: DragEvent<HTMLElement>) =>
    (active && event.dataTransfer.types.includes(type) && fits(active.source, dest)) ||
    (dest.kind === "method" && event.dataTransfer.types.includes("Files"));
  return {
    "data-aleph-target": dest.kind,
    ref: (el: HTMLElement | null) => {
      if (el) {
        recipients.set(el, dest);
        if (active && fits(active.source, dest)) el.dataset.alephReady = "";
      }
    },
    onDragOver: (event: DragEvent<HTMLElement>) => {
      if (!accept(event)) return;
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.dataset.alephOver = "";
      event.dataTransfer.dropEffect = event.dataTransfer.effectAllowed === "move" ? "move" : "copy";
    },
    onDragLeave: (event: DragEvent<HTMLElement>) => {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))
        return;
      delete event.currentTarget.dataset.alephOver;
    },
    onDrop: (event: DragEvent<HTMLElement>) => {
      delete event.currentTarget.dataset.alephOver;
      if (!accept(event)) return;
      event.preventDefault();
      event.stopPropagation();
      const from: Parcel | undefined =
        active && event.dataTransfer.getData(type) === active.nonce
          ? active.source
          : dest.kind === "method" && event.dataTransfer.files.length
            ? { ...dest, kind: "files", files: [...event.dataTransfer.files] }
            : undefined;
      end();
      if (!from || !fits(from, dest)) return;
      if (onPair) onPair(from);
      else deliver(from, dest);
    },
  };
}
