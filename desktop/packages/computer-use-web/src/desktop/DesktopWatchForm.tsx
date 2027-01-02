import { useState, useEffect, useRef } from "react";
import { useGT, useLocale } from "gt-react";
import { ChevronDownIcon, Repeat2Icon } from "lucide-react";
import type {
  DesktopWatchAction,
  DesktopWatchResponse,
  WatchCriteria,
} from "@t3tools/computer-use-contracts/rpc";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Input } from "../../../../apps/web/src/components/ui/input.tsx";
import { useComputerUseApi } from "../settings/useComputerUseApi.ts";

interface Props {
  thread: string;
  app: string;
  anchor: string;
  request: string;
  permitted: boolean;
  onExpanded: (expanded: boolean) => void;
}

export function DesktopWatchForm({ thread, app, anchor, request, permitted, onExpanded }: Props) {
  const api = useComputerUseApi();
  const gt = useGT();
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [every, setEvery] = useState<WatchCriteria["everyMinutes"]>(60);
  const [max, setMax] = useState<WatchCriteria["maxChanges"]>(5);
  const [find, setFind] = useState("");
  const [response, setResponse] = useState<DesktopWatchResponse>();
  const [previewKey, setPreviewKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const sequence = useRef(0);
  const criteria: WatchCriteria = {
    thread,
    app: app.trim(),
    anchor: anchor.trim(),
    find: find.trim(),
    request: request.trim(),
    everyMinutes: every,
    maxChanges: max,
    language: locale.startsWith("ru") ? "ru" : "en",
  };
  const key = JSON.stringify(criteria);
  const valid =
    permitted &&
    criteria.anchor &&
    criteria.find &&
    criteria.request &&
    criteria.request.length <= 1200;
  const sample = previewKey === key ? response?.preview : undefined;
  useEffect(() => {
    if (!api) return;
    const turn = ++sequence.current;
    void api.desktopWatch({ kind: "list", thread }).then(
      (data) => {
        if (turn === sequence.current) setResponse(data);
      },
      (cause) => {
        if (turn === sequence.current)
          setError(cause instanceof Error ? cause.message : String(cause));
      },
    );
    return () => {
      sequence.current++;
    };
  }, [thread, api]);

  const act = async (action: DesktopWatchAction) => {
    if (!api || busy) return;
    const turn = ++sequence.current;
    setBusy(true);
    setError("");
    setNote("");
    setPreviewKey("");
    try {
      const data = await api.desktopWatch(action);
      if (turn !== sequence.current) return;
      setResponse(data);
      if (action.kind === "preview") setPreviewKey(key);
      if (action.kind === "subscribe") {
        setNote(gt`Check saved. The first alert will follow a change.`);
        setFind("");
      }
      if (action.kind === "revoke") setNote(gt`Check revoked and schedule disabled.`);
    } catch (cause) {
      if (turn === sequence.current)
        setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (turn === sequence.current) setBusy(false);
    }
  };
  const names = {
    armed: gt`Watching`,
    paused: gt`Paused`,
    unavailable: gt`Cannot match source`,
    exhausted: gt`Limit reached`,
    expired: gt`Expired`,
  };
  const labels = [gt`Every 15 minutes`, gt`Hourly`, gt`Every 4 hours`, gt`Every 24 hours`];
  return (
    <section className="space-y-2 border-t pt-3">
      <button
        type="button"
        className="flex w-full items-center gap-2 text-sm font-medium"
        aria-expanded={open}
        onClick={() => {
          if (!busy) {
            setOpen(!open);
            onExpanded(!open);
            setPreviewKey("");
          }
        }}
      >
        <Repeat2Icon className="size-4" />
        {gt`Keep checking`}
        {response?.rules.length ? (
          <span className="rounded-md bg-muted px-1.5 text-xs">{response.rules.length}</span>
        ) : null}
        <ChevronDownIcon className={open ? "ms-auto size-4 rotate-180" : "ms-auto size-4"} />
      </button>
      {open ? (
        <div className="space-y-3">
          <p className="text-xs leading-relaxed text-muted-foreground">{gt`This rule reads one line in the selected document. A change sends that line and your request above to this conversation. No desktop input. Active for up to 30 days while this computer is running.`}</p>
          {response?.rules.map((row) => (
            <div
              key={row.id}
              className="flex items-center justify-between gap-2 rounded-lg bg-muted/50 p-2 text-xs"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="truncate font-medium">
                  {row.criteria.app} · {row.criteria.find}
                </div>
                <div className="truncate text-muted-foreground">{row.criteria.anchor}</div>
                <div className="break-words">{row.criteria.request}</div>
                <div>
                  {names[row.state]} ·{" "}
                  {labels[[15, 60, 240, 1440].indexOf(row.criteria.everyMinutes)]} ·{" "}
                  {gt`${{ n: row.left }} alerts left`}
                </div>
                <div className="text-muted-foreground">
                  {row.checkedAt
                    ? gt`Last check ${{ time: new Date(row.checkedAt).toLocaleString(locale) }}`
                    : gt`Awaiting first check`}
                </div>
              </div>
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => void act({ kind: "revoke", id: row.id })}
              >{gt`Revoke`}</Button>
            </div>
          ))}
          <label className="block space-y-1.5 text-xs font-medium">
            {gt`Unique line label`}
            <Input
              value={find}
              onChange={(event) => setFind(event.target.value)}
              placeholder={gt`Payment status for invoice 42`}
              maxLength={120}
            />
          </label>
          <div className="flex flex-wrap gap-2 text-xs">
            <select
              className="rounded-lg border bg-background p-1.5"
              aria-label={gt`Check frequency`}
              value={every}
              onChange={(e) => setEvery(Number(e.target.value) as typeof every)}
            >
              {[15, 60, 240, 1440].map((n, i) => (
                <option key={n} value={n}>
                  {labels[i]}
                </option>
              ))}
            </select>
            <select
              className="rounded-lg border bg-background p-1.5"
              aria-label={gt`Notification limit`}
              value={max}
              onChange={(e) => setMax(Number(e.target.value) as typeof max)}
            >
              {[1, 5, 20, 50].map((n) => (
                <option key={n} value={n}>{gt`Up to ${{ n }} alerts`}</option>
              ))}
            </select>
          </div>
          {!permitted ? (
            <p className="text-xs text-muted-foreground">{gt`Add this app to the allowed list in Computer Use settings to monitor it.`}</p>
          ) : !valid ? (
            <p className="text-xs text-muted-foreground">{gt`Fill in the document label, a short request above and the line label. Use up to 1200 characters for the request.`}</p>
          ) : null}
          {sample ? (
            <div className="space-y-2 rounded-lg border p-3 text-xs">
              <p>{gt`Only this matching line will be sent when it changes.`}</p>
              <bdi className="block select-text whitespace-pre-wrap font-mono [overflow-wrap:anywhere]">
                {sample.line}
              </bdi>
              <p className="text-muted-foreground">{gt`The app may reopen in the background. Pausing this chat also stops its checks.`}</p>
              <Button
                size="sm"
                disabled={busy || !valid}
                onClick={() => void act({ kind: "subscribe", receipt: sample.receipt })}
              >{gt`Enable this check`}</Button>
            </div>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={!valid || busy}
              onClick={() => void act({ kind: "preview", criteria })}
            >{gt`Preview matching line`}</Button>
          )}
          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          ) : null}
          {note ? (
            <p role="status" className="text-xs">
              {note}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
