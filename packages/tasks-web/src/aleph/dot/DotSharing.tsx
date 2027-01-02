import { SharedTooltipTrigger } from "../../../../../apps/web/src/components/ui/shared-tooltip.tsx";
import { useRef, useState, useLayoutEffect } from "react";
import { useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckIcon,
  CopyIcon,
  FileTextIcon,
  InboxIcon,
  PaperclipIcon,
  Share2Icon,
  Trash2Icon,
} from "lucide-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { DotCommand, DotLink, DotResult, DotShare } from "@t3tools/contracts/ipc";
import { Button } from "../../../../../apps/web/src/components/ui/button.tsx";
import {
  plannerStoreFor,
  useActiveTasksPaginated,
  usePlannerLive,
  usePlannerSnapshot,
} from "../../planner/data/hooks.ts";

type Action = (command: DotCommand) => Promise<DotResult>;
function Copy({ text }: { text: string }) {
  const gt = useGT();
  const [last, set] = useState("");
  const label = last === text ? gt`Copied` : gt`Copy`;
  return (
    <SharedTooltipTrigger
      label={label}
      render={
        <button
          type="button"
          aria-label={label}

          data-dt="inline"
          onClick={() =>
            void navigator.clipboard.writeText(text).then(
              () => set(text),
              () => set(""),
            )
          }
        >
          {last === text ? <CheckIcon size={15} /> : <CopyIcon size={15} />}
        </button>
      }
    />
  );
}
function TaskPicker({
  environmentId,
  pick,
}: {
  environmentId: EnvironmentId;
  pick: (entry: DotShare) => void;
}) {
  const gt = useGT();
  const store = plannerStoreFor(environmentId);
  usePlannerLive(store);
  const active = useActiveTasksPaginated(store, usePlannerSnapshot(store));
  return (
    <>
      <select
        value=""
        aria-label={gt`Choose a task`}
        onChange={(event) => {
          const t = active.results.find((v) => v.id === event.target.value);
          if (t) pick({ kind: "task", title: t.title, text: t.description || t.title });
        }}
      >
        <option value="" disabled>
          {active.status === "LoadingFirstPage"
            ? gt`Loading…`
            : active.results.length
              ? gt`Choose a task`
              : gt`No active tasks`}
        </option>
        {active.results.map((t) => (
          <option key={t.id} value={t.id}>
            {t.title}
          </option>
        ))}
      </select>
      {active.status === "CanLoadMore" && (
        <button type="button" data-dt="inline" onClick={active.loadMore}>{gt`Load more`}</button>
      )}
    </>
  );
}

function Snapshot({
  environmentId,
  run,
  busy,
  close,
}: {
  environmentId: EnvironmentId;
  run: Action;
  busy: boolean;
  close: () => void;
}) {
  const gt = useGT();
  const [value, setValue] = useState<DotShare>({ kind: "note", title: "", text: "" });
  const [problem, setProblem] = useState(false);
  const fileID = useRef(0);
  const form = useRef<HTMLFormElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- this editor opens below a variable-length list of previously shared items.
  useLayoutEffect(() => {
    form.current?.scrollIntoView({ block: "nearest" });
  }, []);
  const bytes = new TextEncoder();
  const large = bytes.encode(value.text).length > 48000 || bytes.encode(value.title).length > 280;
  const ready = !!value.title.trim() && !!value.text.trim() && !large && !problem;
  return (
    <form
      ref={form}
      data-dt="fields"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && !busy)
          void run({ op: "share", entry: value }).then((r) => {
            if (!r.error) close();
          });
      }}
    >
      <h4>{gt`Share a copy`}</h4>
      <div data-dt="buttons">
        {(["note", "task", "result", "file"] as const).map((kind) => (
          <button
            type="button"
            key={kind}
            aria-pressed={kind === value.kind}
            onClick={() => {
              if (kind === value.kind) return;
              fileID.current++;
              setProblem(false);
              setValue({ kind, title: "", text: "" });
            }}
          >
            {kind === "note"
              ? gt`Note`
              : kind === "task"
                ? gt`Task`
                : kind === "result"
                  ? gt`Result`
                  : gt`Text file`}
          </button>
        ))}
      </div>
      {value.kind === "task" && <TaskPicker environmentId={environmentId} pick={setValue} />}
      {value.kind === "file" && (
        <label data-dt="file">
          <PaperclipIcon size={14} />
          {gt`Choose a text file up to 48 KB`}
          <input
            type="file"
            accept="text/*,.txt,.md,.csv,.json,.yaml,.yml"
            onChange={(event) => {
              const f = event.target.files?.[0];
              if (!f) return;
              event.target.value = "";
              const ref = ++fileID.current;
              setValue({ kind: "file", title: "", text: "" });
              setProblem(false);
              if (f.size > 48000) {
                setProblem(true);
                return;
              }
              void f
                .arrayBuffer()
                .then((buffer) => {
                  if (ref !== fileID.current) return;
                  const text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
                  if (text.includes("\0")) {
                    setProblem(true);
                    return;
                  }
                  setValue({ kind: "file", title: f.name, text });
                })
                .catch(() => {
                  if (ref === fileID.current) setProblem(true);
                });
            }}
          />
        </label>
      )}
      <input
        type="text"
        value={value.title}
        onChange={(e) => setValue({ ...value, title: e.target.value })}
        aria-label={gt`Title`}
        placeholder={gt`Title`}
        maxLength={280}
      />
      <textarea
        value={value.text}
        onChange={(e) => setValue({ ...value, text: e.target.value })}
        rows={5}
        aria-label={gt`Shared text`}
        placeholder={
          value.kind === "result"
            ? gt`Paste the result to share…`
            : gt`Only this text and title will be shared.`
        }
        maxLength={48000}
      />
      {(large || problem) && (
        <small role="alert">{gt`Use a short title and UTF-8 text up to 48 KB.`}</small>
      )}
      <small>{gt`Review the copy and remove any secrets. Future edits stay private.`}</small>
      <div data-dt="buttons">
        <Button type="submit" disabled={!ready || busy} size="sm">{gt`Share this copy`}</Button>
        <Button
          size="sm"
          type="button"
          variant="outline"
          disabled={busy}
          onClick={close}
        >{gt`Cancel`}</Button>
      </div>
    </form>
  );
}

export function DotSharing({
  environmentId,
  link,
  run,
  busy,
}: {
  environmentId: EnvironmentId;
  link: DotLink;
  run: Action;
  busy: boolean;
}) {
  const gt = useGT();
  const [adding, add] = useState(false);
  const [confirm, ask] = useState(false);
  const state = link.phase;
  const online = state === "published";
  const published = online || link.published;
  return (
    <section data-dt="paper">
      <div data-dt="heading">
        <Share2Icon size={19} />
        <h3>{gt`Dot access`}</h3>
      </div>
      {state === "off" ? (
        <>
          <p>{gt`Let ChatGPT read copies you choose and leave requests for your review. Requests never run automatically.`}</p>
          <p>{gt`Requires custom MCP apps in ChatGPT and Tailscale Funnel. Availability in Dot depends on your ChatGPT account.`}</p>
          <Button
            size="sm"
            disabled={busy}
            onClick={() => void run({ op: "startLink" })}
          >{gt`Set up access`}</Button>
        </>
      ) : (
        <>
          {online ? (
            <>
              <p>
                {link.paired
                  ? gt`ChatGPT is connected. Only the copies below are available.`
                  : gt`In ChatGPT, add an MCP app with OAuth using this URL. Enter the one-time code only on the Aleph authorization page.`}
              </p>
              {link.endpoint && (
                <div data-dt="key">
                  <code>{link.endpoint}</code>
                  <Copy text={link.endpoint} />
                </div>
              )}
              {link.pin && (
                <>
                  <small>{gt`One-time code · 10 minutes`}</small>
                  <div data-dt="key">
                    <code>{link.pin}</code>
                    <Copy text={link.pin} />
                  </div>
                </>
              )}
              <div data-dt="buttons">
                <button
                  data-dt="inline"
                  type="button"
                  disabled={busy}
                  onClick={() => void run({ op: "rotate" })}
                >
                  {link.paired ? gt`Revoke and get a new code` : gt`New code`}
                </button>
              </div>
            </>
          ) : state === "login" && link.loginURL ? (
            <>
              <p>{gt`Sign in to Tailscale to set up a separate connection for ChatGPT. Publishing is a separate step.`}</p>
              <Button
                size="sm"
                onClick={() => {
                  if (link.loginURL) void window.desktopBridge?.openExternal(link.loginURL);
                }}
              >
                {gt`Sign in to Tailscale`}
                <ArrowUpRightIcon />
              </Button>
            </>
          ) : state === "ready" || state === "funnel" ? (
            <>
              <p>{gt`Publish a public HTTPS address for this session. Reading shared items requires your authorization. Anyone can see the server address and public metadata.`}</p>
              {state === "funnel" && (
                <p>{gt`Enable HTTPS and Funnel in your Tailscale network, then try again.`}</p>
              )}
              <div data-dt="buttons">
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => void run({ op: "publish" })}
                >{gt`Publish MCP address`}</Button>
                <button
                  type="button"
                  data-dt="inline"
                  onClick={() =>
                    void window.desktopBridge?.openExternal("https://tailscale.com/kb/1223/funnel")
                  }
                >
                  Funnel
                  <ArrowUpRightIcon size={14} />
                </button>
              </div>
            </>
          ) : (
            <p>
              {state === "approval"
                ? gt`Waiting for a network administrator to approve this device.`
                : state === "failed"
                  ? gt`Could not start the connection. Stop and try again.`
                  : gt`Connecting…`}
            </p>
          )}
          {online && (
            <>
              {link.inbox?.map((it) => (
                <details key={it.id} data-dt="request">
                  <summary>
                    <InboxIcon size={15} />
                    {it.title}
                  </summary>
                  <p dir="auto">{it.text}</p>
                  <div data-dt="buttons">
                    {it.text && <Copy text={it.text} />}
                    <button
                      type="button"
                      data-dt="inline"
                      onClick={() => void run({ op: "remove", id: it.id })}
                    >{gt`Dismiss request`}</button>
                  </div>
                </details>
              ))}
              <h4>{gt`Shared with ChatGPT`}</h4>
              {link.items?.map((it) => (
                <div data-dt="shared" key={it.id}>
                  <FileTextIcon size={15} />
                  <span>{it.title}</span>
                  <SharedTooltipTrigger
                    label={gt`Stop sharing`}
                    render={
                      <button
                        type="button"
                        data-dt="inline"
                        aria-label={gt`Stop sharing`}

                        disabled={busy}
                        onClick={() => void run({ op: "remove", id: it.id })}
                      >
                        <Trash2Icon size={14} />
                      </button>
                    }
                  />
                </div>
              ))}
              {adding ? (
                <Snapshot
                  environmentId={environmentId}
                  run={run}
                  busy={busy}
                  close={() => add(false)}
                />
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => add(true)}
                >{gt`Share a copy`}</Button>
              )}
            </>
          )}
          <div data-dt="forget">
            {published && (
              <small>{gt`Closing this window keeps access on. Stopping or quitting Aleph clears shared copies and pending requests here. Data already read by ChatGPT may remain there.`}</small>
            )}
            {confirm && published ? (
              <div data-dt="buttons">
                <Button
                  size="sm"
                  onClick={() => {
                    ask(false);
                    add(false);
                    void run({ op: "stopLink" });
                  }}
                >{gt`Stop and clear`}</Button>
                <Button variant="outline" size="sm" onClick={() => ask(false)}>{gt`Cancel`}</Button>
              </div>
            ) : (
              <button
                type="button"
                data-dt="inline"
                onClick={() => (published ? ask(true) : void run({ op: "stopLink" }))}
              >{gt`Stop access`}</button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
