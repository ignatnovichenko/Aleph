import { useState } from "react";
import { CloudIcon, ChevronDownIcon, CopyIcon, CheckIcon, SquareTerminalIcon } from "lucide-react";
import { useGT } from "gt-react";
import { isCloudThreadId } from "@t3tools/client-runtime/provider-clients";
import { readProviderConfigText } from "@t3tools/client-runtime/provider-instance-settings";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { Button } from "../ui/button";

// Remote chat IDs are provider output. Only a UUID ever enters an executable command.
// Only a single, metacharacter-free absolute path ending in /codex can replace the default.
export function CloudConversationBar({
  nativeId,
  config,
  open,
  onSettings,
  working,
  interrupted,
  handoff,
}: {
  nativeId: string | null | undefined;
  config: unknown;
  open: ((command: string) => void) | undefined;
  onSettings: () => void;
  working: boolean;
  interrupted: boolean;
  handoff: boolean;
}) {
  const gt = useGT();
  const [expanded, toggle] = useState(false);
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const path = readProviderConfigText(config, "binaryPath");
  const executable =
    !path || path === "codex"
      ? "codex"
      : /^\/(?:[A-Za-z0-9_+.-]+\/)*codex$/.test(path)
        ? path
        : null;
  const command = isCloudThreadId(nativeId)
    ? `${executable ?? "codex"} resume --cloud ${nativeId}`
    : undefined;
  const home = readProviderConfigText(config, "homePath");
  const namedEnvironment = readProviderConfigText(config, "cloudEnvironmentId");
  const canLaunch = executable !== null && !home;
  const label = command
    ? interrupted
      ? gt`Check the result in Codex Cloud`
      : working
        ? gt`Running in Codex Cloud`
        : gt`Cloud chat`
    : handoff
      ? gt`Sending chat context to Codex Cloud`
      : gt`Cloud · ChatGPT plan`;
  return (
    <div data-aleph-cloud="true" className="mb-1.5 px-1 text-xs leading-5 text-muted-foreground">
      <div className="flex items-center justify-between gap-1">
        <button
          type="button"
          className="flex min-w-0 items-center gap-1.5 rounded-lg px-1.5 py-1 text-start transition-colors hover:bg-foreground/5 hover:text-foreground"
          onClick={() => toggle(!expanded)}
          aria-expanded={expanded}
        >
          <CloudIcon className="size-4 shrink-0 text-foreground/80" />
          <span className="truncate">{label}</span>
          <ChevronDownIcon
            className={expanded ? "size-3 shrink-0 rotate-180" : "size-3 shrink-0"}
          />
        </button>
        {command && open && canLaunch ? (
          <Button size="xs" variant="ghost" type="button" onClick={() => open(command)}>
            <SquareTerminalIcon className="size-3.5" />
            {gt`Open in Codex`}
          </Button>
        ) : command && canLaunch ? (
          <Button size="xs" variant="ghost" type="button" onClick={() => copyToClipboard(command)}>
            {isCopied ? <CheckIcon /> : <CopyIcon />}
            {isCopied ? gt`Copied` : gt`Copy resume command`}
          </Button>
        ) : (
          <Button
            size="xs"
            variant="ghost"
            type="button"
            onClick={command ? () => toggle(!expanded) : onSettings}
          >
            {command ? gt`Resume details` : gt`Settings`}
          </Button>
        )}
      </div>
      {(expanded || handoff) && (
        <div className="space-y-1 px-1.5 pb-1 text-xs leading-5">
          {handoff && (
            <p>{gt`Switching to Cloud shares earlier messages and context. Start a new chat to keep them separate.`}</p>
          )}
          {expanded &&
            (!command ? (
              <>
                <p>{gt`Uses the Codex allowance on your ChatGPT plan. Sign in through Codex CLI on this computer.`}</p>
                <p>{gt`New messages, chat context and attachments go to the cloud. Local folders and desktop controls stay on this computer.`}</p>
                {namedEnvironment && (
                  <p className="break-all">
                    {gt`Cloud environment ID`} · <bdi>{namedEnvironment}</bdi>
                  </p>
                )}
              </>
            ) : (
              <>
                <p>{gt`Open the original chat to approve actions or read replies received while Aleph was closed. This does not send a new message.`}</p>
                {!canLaunch && (
                  <p>{gt`Use the CLI and Codex home configured for this provider.`}</p>
                )}
                <div className="flex min-w-0 items-center gap-1">
                  <code className="min-w-0 flex-1 select-all break-all text-foreground/80">
                    {canLaunch ? command : nativeId}
                  </code>
                  <Button
                    size="icon-xs"
                    type="button"
                    variant="ghost"
                    aria-label={canLaunch ? gt`Copy resume command` : gt`Copy chat ID`}
                    onClick={() => copyToClipboard(canLaunch ? command : (nativeId ?? ""))}
                  >
                    {isCopied ? <CheckIcon /> : <CopyIcon />}
                  </Button>
                </div>
              </>
            ))}
        </div>
      )}
    </div>
  );
}
