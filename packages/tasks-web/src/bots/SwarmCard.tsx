import { SharedTooltipTrigger } from "../../../../apps/web/src/components/ui/shared-tooltip.tsx";
import type { SwarmAddress, SwarmResult, SwarmStep } from "@t3tools/tasks-contracts/v1";
import { useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckIcon,
  ChevronRightIcon,
  CopyIcon,
  OrbitIcon,
  SquareIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ExperimentalWebNotificationCardProps } from "../../../../apps/web/src/product/WebFeature.ts";
import { formatShortTimestamp } from "../../../../apps/web/src/timestampFormat.ts";
import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";

function Step({
  item,
  result,
  card,
  expanded,
}: {
  item: SwarmStep;
  result: SwarmResult;
  card: ExperimentalWebNotificationCardProps;
  expanded: boolean;
}) {
  const gt = useGT();
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const [open, setOpen] = useState<boolean | null>(null);
  const visible = (open ?? expanded) && !!item.output;
  const target = result.steps[item.after.at(-1) ?? -1];
  const description =
    item.kind === "brief"
      ? gt`Distribution`
      : item.kind === "synthesis"
        ? gt`Combined answer`
        : item.kind === "review" && target
          ? gt`Checks ${{ name: target.name }}`
          : target?.kind === "answer"
            ? gt`After ${{ name: target.name }}`
            : item.model;
  const progress = {
    pending: gt`Queued`,
    running: gt`Working`,
    waiting: gt`Needs you`,
    done: gt`Done`,
    failed:
      item.issue === "sensitive"
        ? gt`Private data withheld`
        : item.issue === "unavailable"
          ? gt`Unavailable`
          : item.issue === "empty"
            ? gt`No answer`
            : item.issue === "removed"
              ? gt`Removed`
              : gt`Failed`,
    skipped: gt`Skipped`,
    stopped: gt`Stopped`,
  }[item.status];
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- expire the clipboard confirmation and cancel it on unmount.
  useEffect(() => {
    if (!copied) return;
    const timeout = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timeout);
  }, [copied]);
  return (
    <section data-swarm-step={item.status}>
      <div data-swarm-step-bar="">
        <button
          type="button"
          disabled={!item.output}
          aria-expanded={visible}
          onClick={() => setOpen(!visible)}
        >
          <span data-swarm-dot="" aria-label={progress} />
          <strong className="truncate">{item.name}</strong>
          <span className="truncate">{description}</span>
          {item.output && <ChevronRightIcon />}
        </button>
        {item.status !== "done" && item.status !== "waiting" && <span>{progress}</span>}
        {!!item.output && (
          <SharedTooltipTrigger
            label={gt`Copy answer`}
            render={
              <button
                type="button"
                aria-label={gt`Copy answer`}

                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(item.output);
                    setCopied(true);
                    setCopyError(false);
                  } catch {
                    setCopyError(true);
                  }
                }}
              >
                {copied ? <CheckIcon /> : <CopyIcon />}
              </button>
            }
          />
        )}
        {(item.opened ?? !["pending", "skipped", "stopped", "failed"].includes(item.status)) && (
          <SharedTooltipTrigger
            label={gt`Open ${{ name: item.name }}’s work`}
            render={
              <button
                type="button"
                data-swarm-open=""
                aria-label={gt`Open ${{ name: item.name }}’s work`}

                onClick={() => card.onOpenThread(item.threadId)}
              >
                {item.status === "waiting" && progress}
                <ArrowUpRightIcon />
              </button>
            }
          />
        )}
      </div>
      {copyError && <p role="alert">{gt`Copy failed. Select the text to copy it.`}</p>}
      {visible && <div data-swarm-answer="">{card.renderMarkdown(item.output)}</div>}
    </section>
  );
}

function Receipt({
  card,
  address,
}: {
  card: ExperimentalWebNotificationCardProps;
  address: SwarmAddress;
}) {
  const gt = useGT();
  const { environmentId } = card;
  const access = useTasksWebAccess(environmentId);
  const { threadId, requestId } = address;
  const [data, setData] = useState<SwarmResult | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [stopping, setStopping] = useState(false);
  const [details, setDetails] = useState<boolean | null>(null);
  const generation = useRef(0);

  // The card is just a reader. Unmounting it, closing the app or changing
  // chat never starts a second job. A finished receipt is read once.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follow this running server receipt until it settles or the reader closes it.
  useEffect(() => {
    // A cold start can mount the restored timeline before the server
    // announces capabilities. Wait for access instead of caching a failure.
    if (!access.canReadAgents) return;
    const current = ++generation.current;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      try {
        const result = await readTasksWebClient(environmentId).bots.swarmResult({
          threadId,
          requestId,
        });
        if (current !== generation.current) return;
        setData(result);
        setError(false);
        failures = 0;
        if (result.status === "running" || result.status === "stopping") {
          timer = setTimeout(read, document.hidden ? 6000 : 1300);
        }
      } catch {
        if (current !== generation.current) return;
        if (++failures < 3) {
          timer = setTimeout(read, failures * 900);
          return;
        }
        setError(true);
      }
    };
    void read();
    return () => {
      ++generation.current;
      clearTimeout(timer);
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- a stop or explicit retry reopens the same receipt.
  }, [environmentId, threadId, requestId, attempt, access.canReadAgents]);

  const stop = async () => {
    setStopping(true);
    try {
      const latest = await readTasksWebClient(environmentId).bots.stopSwarm({
        threadId,
        requestId,
      });
      ++generation.current;
      setData(latest);
      setAttempt((n) => n + 1);
    } catch {
      setError(true);
    } finally {
      setStopping(false);
    }
  };
  const working = data?.status === "running" || data?.status === "stopping";
  const progress = data?.steps.filter((s) => s.status === "done").length ?? 0;
  const final = data?.steps.find((s) => s.kind === "synthesis" && s.status === "done");
  const show = details ?? (!final || data?.status === "partial");
  const unavailable = access.availability === "failed" || access.availability === "unavailable";
  const state =
    data &&
    {
      complete: gt`Done`,
      partial: gt`Partial result`,
      failed: gt`No answer`,
      stopped: gt`Stopped`,
      stopping: gt`Stopping…`,
      running: progress + " / " + data.steps.length,
    }[data.status];
  return (
    <div data-swarm-receipt="" data-v2-item-type="notification">
      <div data-swarm-question="">{data?.question ?? card.notification.summary}</div>
      <div data-swarm-run="">
        <OrbitIcon aria-hidden />
        <strong>
          {data?.mode === "review"
            ? gt`Peer review`
            : data?.mode === "relay"
              ? gt`Relay`
              : gt`Swarm`}
        </strong>
        <span role="status">
          {state ?? (error || unavailable ? gt`Unavailable` : gt`Loading…`)}
        </span>
        <time dateTime={card.createdAt}>
          {formatShortTimestamp(card.createdAt, card.timestampFormat)}
        </time>
        {working && access.canMutateAgents && (
          <button type="button" onClick={stop} disabled={stopping || data?.status === "stopping"}>
            <SquareIcon />
            {gt`Stop`}
          </button>
        )}
        {final && (
          <button type="button" aria-expanded={show} onClick={() => setDetails(!show)}>
            {gt`Contributions`}
            <ChevronRightIcon />
          </button>
        )}
      </div>
      {error && (
        <button
          type="button"
          data-swarm-retry=""
          onClick={() => {
            setError(false);
            setAttempt((n) => n + 1);
          }}
        >{gt`Couldn't refresh. Retry`}</button>
      )}
      {data?.steps.map(
        (item) =>
          (show || item === final) && (
            <Step
              key={item.threadId}
              item={item}
              result={data}
              card={card}
              expanded={item === final || (!final && item.kind !== "brief")}
            />
          ),
      )}
    </div>
  );
}

export default function SwarmCard(props: ExperimentalWebNotificationCardProps) {
  const source = props.notification.source;
  if (source.kind !== "aleph_swarm") return null;
  return (
    <Receipt
      key={JSON.stringify([props.environmentId, source.threadId, source.requestId])}
      address={source}
      card={props}
    />
  );
}
