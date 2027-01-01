import { PlanId, type ProviderTurnId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import { derive } from "@t3tools/provider-core/server/IdAllocator";
import type {
  ProviderAdapterEvent,
  ProviderAdapterTurnInput,
} from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { CLOUD_DRIVER as driver } from "../settings.ts";
import type { CloudItem } from "./protocol.ts";

type Status = "running" | "completed" | "failed" | "interrupted";
interface Entry {
  readonly ordinal: number;
  readonly startedAt: DateTime.Utc;
  readonly type: string;
  done: boolean;
}

// exec numbers items from zero on every invocation. Reuse an item's row within that
// invocation, but never overwrite an answer from the previous turn of the same chat.
export function makeCloudItems(
  input: ProviderAdapterTurnInput,
  providerTurnId: ProviderTurnId,
  emit: (event: ProviderAdapterEvent) => Effect.Effect<unknown>,
) {
  const { threadId, runId, rootNodeId, providerThread } = input;
  const entries = new Map<string, Entry>();
  const open = new Map<string, CloudItem>();
  const record = Effect.fn("CodexCloud.item")(function* (item: CloudItem, status: Status) {
    if (!item.id.trim() || item.type === "error") return;
    if ((item.type === "agent_message" || item.type === "reasoning") && !item.text?.trim()) return;
    const time = yield* DateTime.now;
    const row = entries.get(item.id) ?? {
      ordinal: entries.size + 1,
      startedAt: time,
      type: item.type,
      done: false,
    };
    if (row.done || row.type !== item.type) return;
    const streaming = status === "running";
    entries.set(item.id, row);
    const identity = { driver, nativeItemId: `${providerThread.id}:${input.attemptId}:${item.id}` };
    const nodeId = derive.nodeFromProviderItem(identity);
    const base = {
      id: derive.turnItemFromProviderItem(identity),
      nodeId,
      threadId,
      runId,
      providerThreadId: providerThread.id,
      providerTurnId,
      nativeItemRef: { driver, nativeId: item.id, strength: "weak" as const },
      parentItemId: null,
      ordinal: row.ordinal,
      startedAt: row.startedAt,
      updatedAt: time,
      status,
      completedAt: streaming ? null : time,
      title: null,
    };
    let turnItem: OrchestrationV2TurnItem;
    switch (item.type) {
      case "agent_message": {
        const messageId = derive.messageFromProviderItem(identity);
        const text = item.text ?? "";
        const phase = item.phase;
        yield* emit({
          type: "message.updated",
          driver,
          message: {
            id: messageId,
            threadId,
            runId,
            nodeId,
            role: "assistant",
            text,
            attachments: [],
            streaming,
            createdBy: "agent",
            creationSource: "provider",
            createdAt: row.startedAt,
            updatedAt: time,
          },
        });
        turnItem = {
          ...base,
          type: "assistant_message",
          messageId,
          text,
          streaming,
          ...(phase === "commentary" || phase === "final_answer" || phase === "partial_answer"
            ? { phase }
            : {}),
        };
        break;
      }
      case "reasoning":
        turnItem = { ...base, type: "reasoning", text: item.text ?? "", streaming };
        break;
      case "command_execution":
        turnItem = {
          ...base,
          type: "command_execution",
          input: item.command ?? "",
          output: (item.aggregated_output ?? "").slice(-65536),
          ...(item.exit_code != null ? { exitCode: item.exit_code } : {}),
        };
        break;
      case "web_search":
        turnItem = { ...base, type: "web_search", patterns: item.query ? [item.query] : [] };
        break;
      case "todo_list": {
        const planId = PlanId.make(`cloud-${base.id}`);
        const steps = (item.items ?? []).flatMap((step, index) =>
          step.text.trim()
            ? [
                {
                  id: String(index),
                  text: step.text.trim(),
                  status: step.completed ? ("completed" as const) : ("pending" as const),
                },
              ]
            : [],
        );
        yield* emit({
          type: "plan.updated",
          driver,
          plan: {
            id: planId,
            threadId,
            runId,
            nodeId,
            kind: "todo_list",
            steps,
            status:
              steps.length && steps.every((step) => step.status === "completed")
                ? "completed"
                : status === "interrupted"
                  ? "superseded"
                  : "active",
          },
        });
        turnItem = { ...base, type: "todo_list", steps, planId };
        break;
      }
      case "file_change":
      case "mcp_tool_call":
      case "collab_tool_call": {
        // Cloud file paths must not be resolved against the local project.
        const detail =
          item.type === "file_change"
            ? (item.changes ?? [])
                .slice(0, 40)
                .map((change) => change.path)
                .join(", ")
            : [item.server, item.tool].filter(Boolean).join(" / ");
        turnItem = {
          ...base,
          type: "system_notice",
          message: `Codex Cloud · ${detail.slice(0, 2048) || item.type}`,
        };
        break;
      }
      default:
        return;
    }
    if (streaming) open.set(item.id, item);
    else {
      open.delete(item.id);
      row.done = true;
    }
    yield* emit({
      type: "node.updated",
      driver,
      node: {
        id: nodeId,
        threadId,
        runId,
        parentNodeId: rootNodeId,
        rootNodeId,
        kind:
          turnItem.type === "assistant_message"
            ? "assistant_message"
            : turnItem.type === "reasoning"
              ? "reasoning"
              : "tool_call",
        status,
        countsForRun: false,
        providerThreadId: providerThread.id,
        providerTurnId,
        nativeItemRef: base.nativeItemRef,
        runtimeRequestId: null,
        checkpointScopeId: null,
        startedAt: row.startedAt,
        completedAt: base.completedAt,
      },
    });
    yield* emit({ type: "turn_item.updated", driver, turnItem });
  });
  return {
    record,
    get nextOrdinal() {
      return entries.size + 1;
    },
    finish: Effect.fn("CodexCloud.closeItems")(function* (completed: boolean) {
      for (const item of Array.from(open.values()))
        yield* record(item, completed ? "completed" : "interrupted");
    }),
  };
}
