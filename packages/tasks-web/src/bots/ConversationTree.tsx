import { useState, useRef, type MouseEvent } from "react";
import { joinColumn } from "../../../../apps/web/src/alephColumns/layout.ts";
import { useThreadRouteRef } from "../../../../apps/web/src/hooks/useThreadRouteTarget.ts";
import { useNavigate, useParams, useRouter } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import {
  ChevronRightIcon,
  CornerDownRightIcon,
  EllipsisIcon,
  GitBranchIcon,
  LockKeyholeIcon,
  MessageSquarePlusIcon,
  MessagesSquareIcon,
  SquarePenIcon,
  CheckIcon,
  BrainIcon,
} from "lucide-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { BOTS_RPC_METHODS, type Bot, type AgentConversation } from "@t3tools/tasks-contracts/v1";
import { conversationRows } from "@t3tools/tasks-client/bots/bots";
import { useProject, useThreadShell } from "../../../../apps/web/src/state/entities.ts";
import { useOrchestrationCommand } from "../../../../apps/web/src/state/use-orchestration-command.ts";
import { threadEnvironment } from "../../../../apps/web/src/state/threads.ts";
import { useThreadActionMenu } from "../../../../apps/web/src/hooks/useThreadActionMenu.ts";
import { MenuItem } from "../../../../apps/web/src/components/ui/menu.tsx";
import {
  Popover,
  PopoverTrigger,
  PopoverPopup,
} from "../../../../apps/web/src/components/ui/popover.tsx";
import { SharedTooltipTrigger } from "../../../../apps/web/src/components/ui/shared-tooltip.tsx";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { toastManager } from "../../../../apps/web/src/components/ui/toast.tsx";
import { BranchOrigin } from "./BranchOrigin.tsx";
import { botChatStatus } from "./botStatus.ts";
import { botPage } from "./botData.tsx";
import { openAgentConversation } from "./openConversation.ts";

type TopicProps = { bot: Bot; environmentId: EnvironmentId };
export function useConversationControls(props: TopicProps) {
  const { bot, environmentId } = props;
  const m = useMessages();
  const router = useRouter();
  const permitted = useExperimentalFeatureRpcPermission(
    environmentId,
    BOTS_RPC_METHODS.openConversation,
  );
  const supported =
    import.meta.env.VITE_ALEPH_DISTRIBUTION === "1" && bot.conversations !== undefined;
  const canCreate = supported && permitted && !bot.agent.archivedAt && bot.agent.enabled;
  const open = (mode: AgentConversation["mode"]) => {
    if (canCreate) void openAgentConversation(router, m, { bot, environmentId, mode });
  };
  return { supported, canCreate, open };
}

type ControlProps = ReturnType<typeof useConversationControls>;
export function ConversationActions({
  controls,
  name,
  expanded,
  toggle,
}: {
  controls: ControlProps;
  name: string;
  expanded: boolean;
  toggle?: (() => void) | undefined;
}) {
  const gt = useGT();
  const label = gt`New conversation with ${{ name }}`;
  return (
    <>
      {controls.canCreate && (
        <SharedTooltipTrigger
          label={label}
          render={
            <button
              type="button"
              aria-label={label}
              data-topic-new=""
              onClick={() => controls.open("shared")}
            />
          }
        >
          <SquarePenIcon aria-hidden />
        </SharedTooltipTrigger>
      )}
      {toggle && (
        <button
          type="button"
          data-topic-toggle=""
          aria-expanded={expanded}
          aria-label={expanded ? gt`Collapse conversations` : gt`Show conversations`}
          onClick={toggle}
        >
          <ChevronRightIcon aria-hidden className={expanded ? "rotate-90" : "rtl:rotate-180"} />
        </button>
      )}
    </>
  );
}

export function ConversationMenuItems({ controls }: { controls: ControlProps }) {
  const gt = useGT();
  return controls.canCreate ? (
    <>
      <MenuItem onClick={() => controls.open("shared")}>
        <MessageSquarePlusIcon />
        {gt`New conversation`}
      </MenuItem>
      <MenuItem onClick={() => controls.open("isolated")}>
        <LockKeyholeIcon />
        {gt`Separate conversation`}
      </MenuItem>
    </>
  ) : null;
}

// The native thread list may have revealed the temporary row before the agent
// list arrived. Reveal the final selection just once, without stealing focus.
function revealConversation(row: HTMLDivElement | null) {
  if (!row) return;
  const frame = requestAnimationFrame(() => {
    if (row.isConnected && !row.matches(":hover"))
      row.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
  return () => cancelAnimationFrame(frame);
}

// Keep only the rails that still have a sibling below this row. Capping the
// visual indent leaves room for a title even in a deeply nested discussion.
const railDepth = (depth: number) => Math.min(depth, 3);
function topicRails(rows: ReturnType<typeof conversationRows>) {
  const rails = new Map<ThreadId, number[]>();
  let open: number[] = [];
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]!;
    const depth = railDepth(row.depth);
    open = open.filter((level) => level <= depth);
    rails.set(row.chat.threadId, open);
    if (!open.includes(depth)) open = [...open, depth];
  }
  return rails;
}

function ConversationRow({
  environmentId,
  chat,
  depth,
  rails,
  current,
  projectCwd,
}: {
  environmentId: EnvironmentId;
  chat: AgentConversation;
  depth: number;
  rails: readonly number[];
  current: boolean;
  projectCwd: string | null;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const threadRef = scopeThreadRef(environmentId, chat.threadId);
  const currentlyOpen = useThreadRouteRef();
  const shell = useThreadShell(threadRef);
  const status = botChatStatus(shell)?.kind;
  const raw = shell?.title || chat.title;
  const label =
    !raw || raw === "New thread" ? (chat.parentId ? gt`New branch` : gt`New conversation`) : raw;
  const [editing, edit] = useState<string | null>(null);
  const stopped = useRef(false);
  const rename = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const { openMenu } = useThreadActionMenu({
    threadRef,
    projectCwd,
    onStartRename: () => {
      stopped.current = false;
      edit(label);
    },
    canShareWithGuest: false,
  });
  const showMenu = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    openMenu(
      event.type === "contextmenu"
        ? { x: event.clientX, y: event.clientY }
        : { x: rect.left, y: rect.bottom + 1 },
    );
  };
  const save = async () => {
    if (stopped.current) return;
    stopped.current = true;
    edit(null);
    const title = editing?.trim();
    if (!title || title === label) return;
    const result = await rename({ environmentId, input: { threadId: chat.threadId, title } });
    if (result._tag === "Failure")
      toastManager.add({ type: "error", title: gt`Couldn't rename this conversation` });
  };
  const isolated = chat.mode === "isolated";
  if (shell?.archivedAt || shell?.deletedAt) return null;
  return (
    <div
      ref={current ? revealConversation : undefined}
      data-topic-row=""
      data-selected={current || undefined}
      style={{ marginInlineStart: `${depth * 0.875}rem` }}
      onContextMenu={editing === null ? showMenu : undefined}
    >
      {rails.map((level) => (
        <span
          key={level}
          data-topic-rail=""
          aria-hidden
          style={{ insetInlineStart: `-${(depth - level) * 0.875 + 0.75}rem` }}
        />
      ))}
      {editing === null ? (
        <SharedTooltipTrigger
          label={label}
          render={
            <button
              type="button"
              data-topic-thread={chat.threadId}
              aria-current={current ? "page" : undefined}
              onClick={(e) => {
                if (e.altKey && currentlyOpen && joinColumn(currentlyOpen, threadRef)) return;
                void navigate({ to: "/$environmentId/$threadId", params: threadRef });
              }}
            />
          }
        >
          {chat.parentId && depth === 0 && !isolated && (
            <CornerDownRightIcon aria-label={gt`Branch`} className="rtl:-scale-x-100" />
          )}
          {isolated && <LockKeyholeIcon aria-label={gt`Separate conversation`} />}
          <span dir="auto" className="min-w-0 flex-1 truncate">
            {label}
          </span>
          {status && (
            <span
              data-topic-status={status}
              aria-label={
                status === "working" || status === "preparing"
                  ? gt`Working`
                  : gt`Conversation update`
              }
            />
          )}
        </SharedTooltipTrigger>
      ) : (
        <input
          ref={(node) => {
            if (node && node !== document.activeElement) {
              node.focus();
              node.select();
            }
          }}
          aria-label={gt`Conversation title`}
          value={editing}
          onChange={(e) => edit(e.target.value)}
          onBlur={() => void save()}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape") {
              stopped.current = true;
              edit(null);
              e.stopPropagation();
            }
            if (e.key === "Enter") {
              e.preventDefault();
              void save();
            }
          }}
        />
      )}
      {editing === null && (
        <button
          type="button"
          data-topic-menu=""
          onClick={showMenu}
          aria-label={gt`Actions for ${{ title: label }}`}
        >
          <EllipsisIcon aria-hidden />
        </button>
      )}
    </div>
  );
}

export function ConversationTree({ bot, environmentId }: TopicProps) {
  const gt = useGT();
  const params = useParams({ strict: false });
  const project = useProject({ environmentId, projectId: bot.projectId });
  const active = params.environmentId === environmentId ? params.threadId : undefined;
  const [all, showAll] = useState(false);
  const rows = conversationRows(bot, active, all ? Infinity : 6);
  const more = (bot.conversations?.length ?? 0) - rows.length;
  const rails = topicRails(rows);
  return (
    <div
      data-agent-topics=""
      role="group"
      aria-label={gt`Conversations with ${{ name: bot.agent.name }}`}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {rows.map(({ chat, depth }) => (
        <ConversationRow
          key={chat.threadId}
          environmentId={environmentId}
          chat={chat}
          depth={railDepth(depth)}
          rails={rails.get(chat.threadId) ?? []}
          current={active === chat.threadId}
          projectCwd={project?.workspaceRoot ?? null}
        />
      ))}
      {(more > 0 || (all && rows.length > 6)) && (
        <button type="button" data-topic-more="" onClick={() => showAll(!all)}>
          {all ? gt`Show fewer` : gt`Show more`}
          {!all && <span className="ms-1 tabular-nums">{more}</span>}
        </button>
      )}
    </div>
  );
}

export function ConversationHeader({
  bot,
  environmentId,
  threadId,
}: TopicProps & { threadId: ThreadId }) {
  const gt = useGT();
  const controls = useConversationControls({ bot, environmentId });
  const navigate = useNavigate();
  const [open, show] = useState(false);
  if (!controls.supported) return null;
  const chat = bot.conversations?.find((c) => c.threadId === threadId);
  const separate = chat?.mode === "isolated";
  const name = bot.lead?.selected ? gt`Aleph` : bot.agent.name;
  const parent = chat?.parentId;

  const label = separate
    ? gt`Separate conversation`
    : bot.memoryMode === "agent"
      ? gt`Agent-managed memory`
      : gt`Shared memory`;
  const Icon = separate ? LockKeyholeIcon : parent ? GitBranchIcon : MessagesSquareIcon;
  const go = (id: ThreadId) => {
    show(false);
    void navigate({ to: "/$environmentId/$threadId", params: { environmentId, threadId: id } });
  };
  return (
    <Popover open={open} onOpenChange={show}>
      <PopoverTrigger
        data-topic-header=""
        aria-label={gt`Conversations with ${{ name }}`}
        aria-description={label}
      >
        <Icon aria-hidden className="size-3.5" />
        {chat && <span className="truncate">{separate ? gt`Separate` : name}</span>}
      </PopoverTrigger>
      <PopoverPopup width="md" align="end" padding="compact">
        <div data-topic-picker="">
          <div className="flex items-center gap-1.5 px-1.5 pt-1.5 text-sm font-medium">
            <Icon className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">{label}</span>
          </div>
          <p className="px-1.5 pb-2 pt-1.5 text-xs leading-relaxed text-muted-foreground">
            {separate
              ? gt`Aleph keeps this chat out of shared memory. It still appears in your history. Your provider may keep its own memory.`
              : bot.memoryMode === "agent"
                ? gt`Your provider manages memory. Aleph does not pass updates between conversations in this mode.`
                : gt`This agent can use saved facts and excerpts from other shared conversations in this project, even when you change providers.`}
          </p>
          {parent && chat && (
            <BranchOrigin
              chat={chat}
              bot={bot}
              environmentId={environmentId}
              close={() => show(false)}
            />
          )}
          {controls.canCreate && (
            <>
              <button
                type="button"
                onClick={() => {
                  show(false);
                  controls.open("shared");
                }}
              >
                <SquarePenIcon />
                {gt`New conversation`}
              </button>
              <button
                type="button"
                onClick={() => {
                  show(false);
                  controls.open("isolated");
                }}
              >
                <LockKeyholeIcon />
                {gt`Separate conversation`}
              </button>
            </>
          )}
          <div data-topic-switch="">
            <button type="button" onClick={() => go(bot.threadId)}>
              <span className="flex-1 truncate">{name}</span>
              {!chat && <CheckIcon />}
            </button>
            {conversationRows(bot, threadId, Infinity).map(({ chat: c, depth }) => (
              <button
                type="button"
                key={c.threadId}
                style={{ paddingInlineStart: `${0.5 + railDepth(depth) * 0.875}rem` }}
                aria-current={threadId === c.threadId ? "page" : undefined}
                onClick={() => go(c.threadId)}
              >
                {c.mode === "isolated" ? (
                  <LockKeyholeIcon />
                ) : c.parentId ? (
                  <CornerDownRightIcon />
                ) : null}
                <span className="min-w-0 flex-1 truncate">
                  {c.title === "New thread"
                    ? c.parentId
                      ? gt`New branch`
                      : gt`New conversation`
                    : c.title}
                </span>
                {threadId === c.threadId && <CheckIcon />}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => {
              show(false);
              void navigate(botPage(environmentId, { bot: bot.agent.id }));
            }}
          >
            <BrainIcon />
            {gt`Agent settings`}
          </button>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
