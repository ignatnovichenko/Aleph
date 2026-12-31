import type { DesktopRequest, DesktopActivity } from "@t3tools/computer-use-contracts/rpc";
import { useGT } from "gt-react";
import { MonitorIcon, OctagonXIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";

export function useDesktopNames() {
  const gt = useGT();
  const names: Record<string, string> = {
    computer_get_app_state: gt`Read the window`,
    computer_list_apps: gt`List apps`,
    computer_screenshot: gt`Capture this window`,
    computer_click: gt`Click`,
    click: gt`Click`,
    computer_secondary_action: gt`Use a context action`,
    computer_scroll: gt`Scroll`,
    scroll: gt`Scroll`,
    computer_drag: gt`Drag`,
    computer_type_text: gt`Type text`,
    type: gt`Type text`,
    computer_press_key: gt`Press key`,
    key: gt`Press key`,
    computer_set_value: gt`Set a field`,
    computer_desktop_sequence: gt`Run a series of actions`,
    wait: gt`Wait for text`,
  };
  return (key: string) => names[key] ?? key;
}

export function DesktopHistory({ rows }: { rows: ReadonlyArray<DesktopActivity> }) {
  const gt = useGT();
  const name = useDesktopNames();
  const outcome = {
    reading: gt`Reading`,
    changing: gt`In progress`,
    review: gt`Waiting for you`,
    read: gt`Read`,
    returned: gt`Action returned`,
    blocked: gt`Stopped or unconfirmed`,
    interrupted: gt`Interrupted`,
  };
  if (!rows.length) return null;
  return (
    <section className="space-y-2 border-t pt-3">
      <h3 className="text-sm font-medium">{gt`Recent activity`}</h3>
      {rows.slice(0, 6).map((row) => (
        <div key={row.id} className="flex items-center justify-between gap-2 text-xs">
          <span className="min-w-0 truncate">
            {row.app} · {name(row.action)}
          </span>
          <span className="shrink-0 text-muted-foreground">
            {outcome[row.outcome]} ·{" "}
            {new Date(row.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </span>
        </div>
      ))}
    </section>
  );
}

export function DesktopReview({
  item,
  chat,
  busy,
  onDecide,
  onStop,
}: {
  item: DesktopRequest;
  chat: string;
  busy: boolean;
  onDecide: (ok: boolean) => void;
  onStop: () => void;
}) {
  const gt = useGT();
  const label = useDesktopNames();
  const [detail, setDetail] = useState(false);
  const fields: Record<string, unknown> = JSON.parse(item.preview);
  const steps = Array.isArray(fields.steps)
    ? (fields.steps as Record<string, unknown>[])
    : [fields];
  return (
    <section
      aria-label={gt`Review desktop input`}
      className="flex max-h-[75dvh] w-full flex-col gap-3 rounded-2xl border bg-popover p-4 text-popover-foreground shadow-lg"
    >
      <div className="flex items-center gap-2">
        <MonitorIcon className="size-4 shrink-0" />
        <span className="min-w-0 truncate text-sm font-medium">
          {item.app} · {chat}
        </span>
      </div>
      <div className="min-h-0 space-y-2 overflow-auto text-sm">
        {typeof fields.before === "string" ? (
          <div className="break-words text-muted-foreground">
            {gt`In the document containing`} <bdi>{fields.before}</bdi>
          </div>
        ) : null}
        <ol className="list-inside list-decimal space-y-2 text-sm">
          {steps.map((step, i) => (
            <li key={i}>
              <span>{label(String(step.kind ?? item.action))}</span>
              {typeof step.elementIndex === "number" ? (
                <span className="ms-1 text-muted-foreground">#{step.elementIndex}</span>
              ) : null}
              {step.x !== undefined ? (
                <span className="ms-1">
                  ({String(step.x)}, {String(step.y)})
                </span>
              ) : null}
              {["key", "value", "text", "direction", "action"].map((k) =>
                typeof step[k] === "string" ? (
                  <bdi
                    key={k}
                    className="mt-1 block whitespace-pre-wrap rounded-md bg-muted px-2 py-1 font-mono text-xs [overflow-wrap:anywhere]"
                  >
                    {k === "key" && Array.isArray(step.modifiers)
                      ? [...step.modifiers, step[k]].join(" + ")
                      : step[k]}
                  </bdi>
                ) : null,
              )}
            </li>
          ))}
        </ol>
        {typeof fields.expected === "string" ? (
          <div className="break-words text-muted-foreground">
            {gt`Check for`} <bdi>{fields.expected}</bdi>
          </div>
        ) : null}
        <button
          type="button"
          className="text-xs text-muted-foreground underline underline-offset-2"
          onClick={() => setDetail((v) => !v)}
        >{gt`Exact arguments`}</button>
        {detail ||
        item.action === "computer_drag" ||
        item.action === "computer_click" ||
        item.action === "computer_scroll" ? (
          <pre className="whitespace-pre-wrap text-xs [overflow-wrap:anywhere]">{item.preview}</pre>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button size="sm" variant="ghost" className="me-auto text-destructive" onClick={onStop}>
          <OctagonXIcon className="size-3.5" />
          {gt`Pause`}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => onDecide(false)}
        >{gt`Decline`}</Button>
        <Button
          size="sm"
          disabled={busy || item.until <= Date.now()}
          onClick={() => onDecide(true)}
        >{gt`Allow once`}</Button>
      </div>
    </section>
  );
}
