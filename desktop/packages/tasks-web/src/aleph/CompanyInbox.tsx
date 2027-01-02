import { useEffect, useRef, useState } from "react";
import { useGT } from "gt-react";
import { BriefcaseBusinessIcon } from "lucide-react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type {
  CompanyWorkRequest,
  CompanyWorkResponse,
  CompanyAssignment,
  CompanyDocument,
} from "@t3tools/contracts/ipc";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Textarea } from "../../../../apps/web/src/components/ui/textarea.tsx";

type Queue = Extract<CompanyWorkResponse, { kind: "list" }>;
type Receipt = Extract<CompanyWorkResponse, { kind: "submitted" }>;
type Page = { file: CompanyDocument; text: string; next: number | null };
type WithoutProject<T> = T extends { project: string } ? Omit<T, "project"> : never;

export function CompanyInbox({
  environmentId,
  projectId,
  onDraft,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  onDraft: (draft: { goal: string; outcome: string; askBefore: string }) => void;
}) {
  const gt = useGT();
  const api = window.desktopBridge;
  const [available, setAvailable] = useState(false);
  const [queue, setQueue] = useState<Queue>();
  const [active, setActive] = useState<CompanyAssignment>();
  const [page, setPage] = useState<Page>();
  const [receipt, setReceipt] = useState<Receipt>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState("");
  const [draft, setDraft] = useState("");
  const [grant, setGrant] = useState(false);
  const [expired, setExpired] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [display, setDisplay] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    let live = true;
    void (async () => {
      if (!api?.companyWork || (await api.getHostEnvironmentId?.()) !== environmentId) return;
      const result = await api.companyWork({ kind: "available", project: projectId });
      if (live) setAvailable(result.kind === "available");
    })().catch(() => {});
    return () => {
      live = false;
    };
  }, [environmentId, projectId, api]);
  useEffect(() => {
    if (!active) return;
    const time = Date.parse(active.expires) - Date.now();
    const timer = setTimeout(
      () => {
        setExpired(true);
        setPage(undefined);
        setGrant(false);
      },
      Number.isFinite(time) ? Math.max(0, time) : 0,
    );
    return () => clearTimeout(timer);
  }, [active]);
  if (!available) return null;
  const offline = gt`Check your company profile, access and the latest assignment status. Nothing was retried.`;
  const unknown = gt`The server did not confirm delivery. Check the original assignment in Fanfold before continuing.`;
  const run = async (request: WithoutProject<CompanyWorkRequest>) => {
    if (lock.current || !api?.companyWork) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const data = await api.companyWork({ project: projectId, ...request });
      switch (data.kind) {
        case "list":
          setQueue(data);
          setActive(undefined);
          setReceipt(undefined);
          setPage(undefined);
          setExpired(false);
          setUncertain(false);
          break;
        case "held":
          setActive(data);
          setPage(undefined);
          setExpired(false);
          setGrant(false);
          setUncertain(false);
          setDraft("");
          setReport("");
          break;
        case "renewed":
          setActive((a) => a && { ...a, expires: data.expires });
          setExpired(false);
          break;
        case "excerpt":
          if (request.kind === "excerpt") {
            const file = active?.files.find((x) => x.id === request.file);
            if (file) setPage({ file, text: data.text, next: data.next });
          }
          break;
        case "submitted":
          setActive(undefined);
          setQueue(undefined);
          setPage(undefined);
          setReceipt(data);
          setReport("");
          setDraft("");
          break;
        case "cancelled":
          break;
        case "unknown":
          setError(unknown);
          setUncertain(true);
          setExpired(true);
          setPage(undefined);
          break;
        default:
          setError(offline);
          setExpired(true);
          setPage(undefined);
      }
    } catch {
      setError(unknown);
      setUncertain(true);
      setExpired(true);
      setPage(undefined);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const load = (offset = 0) => void run({ kind: "list", offset });
  return (
    <section className="space-y-2 border-b border-border/50 pb-2 mb-3 text-sm">
      <Button
        size="sm"
        variant="ghost"
        disabled={busy}
        aria-expanded={display}
        onClick={() => {
          if (!display && !queue && !receipt) load();
          setDisplay((v) => !v);
        }}
      >
        <BriefcaseBusinessIcon />
        {gt`Company assignments`}
      </Button>
      {display && (
        <div className="space-y-3">
          {queue && (
            <p className="text-xs text-muted-foreground">
              <bdi>{queue.workspace}</bdi> · <bdi>{queue.agent}</bdi>
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          {busy && <p role="status">{gt`Contacting Fanfold…`}</p>}
          {receipt && (
            <div role="status">
              <p>
                {receipt.status === "review"
                  ? gt`Submitted to Fanfold for review`
                  : gt`Fanfold confirmed receipt`}
              </p>
              <p className="font-mono text-xs select-text">{receipt.document}</p>
            </div>
          )}
          {!active ? (
            <div className="space-y-2">
              {queue && !queue.entries.length && <p>{gt`No company assignments on this page.`}</p>}
              {queue?.entries.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="wrap-anywhere" dir="auto">
                      {item.title}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {item.linked ? gt`Linked project` : gt`Assigned to this profile`} ·{" "}
                      {item.id.slice(-6)}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || uncertain}
                    onClick={() =>
                      void run({ kind: item.running ? "resume" : "claim", task: item.id })
                    }
                  >
                    {item.running ? gt`Resume` : gt`Claim`}
                  </Button>
                </div>
              ))}
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => load()}
              >{gt`Refresh`}</Button>
              {queue?.next != null && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => load(queue.next!)}
                >{gt`Next page`}</Button>
              )}
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <bdi className="flex-1 font-medium wrap-anywhere">{active.title}</bdi>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => load()}
                >{gt`Back to list`}</Button>
              </div>
              {expired ? (
                <p role="status">{gt`Reopen the assignment to confirm access before continuing.`}</p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                    <span>
                      {gt`Access until`} {new Date(active.expires).toLocaleString()}
                    </span>
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void run({ kind: "renew", task: active.task })}
                    >{gt`Extend`}</Button>
                  </div>
                  <p
                    dir="auto"
                    className="max-h-44 overflow-y-auto whitespace-pre-wrap select-text wrap-anywhere"
                  >
                    {active.brief}
                  </p>
                  {!!active.files.length && (
                    <div className="space-y-1">
                      <h4 className="text-xs font-medium">{gt`Approved sources`}</h4>
                      {active.files.map((file) => (
                        <button
                          key={file.id}
                          className="block text-start underline-offset-2 hover:underline wrap-anywhere"
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void run({
                              kind: "excerpt",
                              task: active.task,
                              file: file.id,
                              offset: 0,
                            })
                          }
                        >
                          <bdi>{file.name}</bdi> · {gt`Version`} {file.version}
                        </button>
                      ))}
                    </div>
                  )}
                  {page && (
                    <div className="space-y-1">
                      <h4 className="font-medium">{page.file.name}</h4>
                      <p
                        className="max-h-48 overflow-auto rounded bg-muted/40 p-2 text-xs whitespace-pre-wrap select-text wrap-anywhere"
                        dir="auto"
                      >
                        {page.text}
                      </p>
                      {page.next !== null && (
                        <Button
                          variant="outline"
                          size="xs"
                          disabled={busy}
                          onClick={() =>
                            void run({
                              kind: "excerpt",
                              task: active.task,
                              file: page.file.id,
                              offset: page.next!,
                            })
                          }
                        >{gt`Continue reading`}</Button>
                      )}
                    </div>
                  )}
                  {!active.restricted && (
                    <details className="space-y-2">
                      <summary className="cursor-pointer">{gt`Prepare a local assignment`}</summary>
                      <p className="text-xs text-muted-foreground">{gt`Write only what this project may see. The original task, source files and permissions stay with Fanfold.`}</p>
                      <Textarea
                        rows={2}
                        maxLength={1400}
                        aria-label={gt`Approved local instructions`}
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                      />
                      <label className="flex items-start gap-2 text-xs">
                        <input
                          type="checkbox"
                          className="accent-foreground"
                          checked={grant}
                          onChange={(e) => setGrant(e.target.checked)}
                        />
                        {gt`I can share this text with this project's lead and team.`}
                      </label>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy || !grant || !draft.trim()}
                        onClick={() => {
                          if (Date.parse(active.expires) > Date.now())
                            onDraft({
                              goal: draft.trim().split("\n")[0]!.slice(0, 160),
                              outcome: draft.trim(),
                              askBefore: gt`Bring the result back to me. I will review it before any company submission.`,
                            });
                        }}
                      >{gt`Review local draft`}</Button>
                    </details>
                  )}
                </>
              )}
              <label className="block space-y-1">
                {gt`Report for Fanfold`}
                <Textarea
                  rows={3}
                  disabled={busy}
                  value={report}
                  maxLength={20000}
                  onChange={(e) => setReport(e.target.value)}
                  placeholder={gt`Include the result and supporting evidence. Only this text will be sent.`}
                />
              </label>
              <p className="text-xs text-muted-foreground">
                {active.approval
                  ? gt`The company will review the report before acceptance.`
                  : gt`This submission can complete the assignment immediately.`}
              </p>
              <Button
                size="sm"
                disabled={busy || expired || uncertain || !report.trim()}
                onClick={() =>
                  void run({ kind: "submit", task: active.task, result: report.trim() })
                }
              >{gt`Review and submit`}</Button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
