import { SharedTooltipTrigger } from "../../../../apps/web/src/components/ui/shared-tooltip.tsx";
import { useId, useRef } from "react";
import { useGT } from "gt-react";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "../../../../apps/web/src/components/ui/combobox.tsx";
import { ChevronsUpDownIcon, FileIcon, PaperclipIcon, RefreshCwIcon, XIcon } from "lucide-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { PROVIDER_SEND_TURN_MAX_FILE_BYTES } from "@t3tools/contracts/chatAttachment";
import { DEFAULT_RUNTIME_MODE } from "@t3tools/contracts/providerPolicy";
import type { Bot, WorkspaceStage, WorkspaceFile, TaskAgentId } from "@t3tools/tasks-contracts/v1";
import type { ComposerFileAttachment } from "../../../../apps/web/src/composerDraftStore.ts";
import {
  startAttachmentUpload,
  getUploadedAttachments,
  awaitAttachmentUploads,
  releaseAttachmentUpload,
} from "../../../../apps/web/src/lib/attachmentUploadQueue.ts";
import { randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Checkbox } from "../../../../apps/web/src/components/ui/checkbox.tsx";
import { Input } from "../../../../apps/web/src/components/ui/input.tsx";
import { Textarea } from "../../../../apps/web/src/components/ui/textarea.tsx";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../../../apps/web/src/components/ui/select.tsx";

export type Roster = ReadonlyMap<TaskAgentId, Bot>;
export interface FilePick {
  readonly key: string;
  readonly file: File;
  readonly replaces?: WorkspaceFile["id"];
}

// Do not allocate an upload or touch a host until the person confirms Save
// or Start. The server claims its own copies before this releases the drafts.
export async function upload<T>(
  environmentId: EnvironmentId,
  picks: readonly FilePick[],
  active: () => boolean,
  send: (files: readonly WorkspaceFile[]) => Promise<T>,
) {
  const images: ComposerFileAttachment[] = picks.map(({ file }) => ({
    type: "file",
    id: randomUUID(),
    file,
    name: file.name,
    mimeType: file.type || "application/octet-stream",
    sizeBytes: file.size,
  }));
  try {
    for (const image of images) startAttachmentUpload({ environmentId, image });
    if (images.length) await awaitAttachmentUploads(images.map((image) => image.id));
    if (!active()) throw new Error("Session changed");
    const result = getUploadedAttachments({ environmentId, images });
    const files = result?.filter((item): item is WorkspaceFile => item.type === "file");
    if (!files || files.length !== images.length) throw new Error("Upload unavailable");
    return await send(files);
  } finally {
    for (const image of images) releaseAttachmentUpload(image.id);
  }
}

export function Choice({
  label,
  value,
  options,
  onChange,
  quiet = false,
}: {
  readonly label: string;
  readonly value: string | null;
  readonly options: readonly { id: string; name: string }[];
  readonly quiet?: boolean;
  readonly onChange: (id: string) => void;
}) {
  const gt = useGT();
  // Keep the familiar native menu for short sets. A long roster should
  // be searchable without scrolling or learning a second keyboard layout.
  if (options.length > 6) {
    type Item = (typeof options)[number];
    const current = options.find((o) => o.id === value);
    return (
      <Combobox<Item>
        items={options}
        itemToStringLabel={(o) => o.name}
        itemToStringValue={(o) => o.id}
        isItemEqualToValue={(a, b) => a.id === b.id}
        value={current ?? null}
        onValueChange={(o) => {
          if (o) onChange(o.id);
        }}
      >
        <ComboboxTrigger
          aria-label={label}
          render={
            <Button
              size="sm"
              variant={quiet ? "ghost" : "outline"}
              title={current?.name}
              className={quiet ? "max-w-44 min-w-0 truncate text-muted-foreground" : "max-w-full"}
            />
          }
        >
          <span dir="auto" className="truncate">
            {current?.name ?? (value ? gt`Unavailable` : label)}
          </span>
          <ChevronsUpDownIcon className="size-3.5 text-muted-foreground" />
        </ComboboxTrigger>
        <ComboboxPopup className="w-72">
          <ComboboxSearchInput placeholder={label} aria-label={gt`Search`} />
          <ComboboxEmpty>{gt`No matches`}</ComboboxEmpty>
          <ComboboxList>
            {(item: Item) => (
              <ComboboxItem key={item.id} value={item}>
                <span dir="auto" className="min-w-0 flex-1 wrap-anywhere">
                  {item.name}
                </span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxPopup>
      </Combobox>
    );
  }
  return (
    <Select<string>
      value={value}
      onValueChange={(id) => {
        if (id) onChange(id);
      }}
    >
      <SelectTrigger
        size="sm"
        aria-label={label}
        variant={quiet ? "ghost" : "default"}
        title={options.find((o) => o.id === value)?.name}
        className={quiet ? "max-w-44 min-w-0 truncate text-muted-foreground" : "max-w-full"}
      >
        <SelectValue placeholder={label}>
          {value ? (options.find((o) => o.id === value)?.name ?? gt`Unavailable`) : null}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup>
        {options.map((o) => (
          <SelectItem key={o.id} value={o.id}>
            {o.name}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

export function Field({
  label,
  value,
  limit = 4000,
  rows = 2,
  onChange,
  placeholder,
}: {
  readonly label: string;
  readonly value: string;
  readonly rows?: number;
  readonly limit?: number;
  readonly onChange: (value: string) => void;
  readonly placeholder?: string;
}) {
  const id = useId();
  const fields = {
    id,
    value,
    maxLength: limit,
    placeholder,
    onChange: (event: { target: { value: string } }) => onChange(event.target.value),
  };
  return (
    <div className="space-y-1">
      <label className="text-xs font-medium text-muted-foreground" htmlFor={id}>
        {label}
      </label>
      {rows === 1 ? <Input {...fields} /> : <Textarea {...fields} rows={rows} />}
    </div>
  );
}

export function Check({
  value,
  label,
  onChange,
}: {
  readonly value: boolean;
  readonly label: string;
  readonly onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <Checkbox checked={value} onCheckedChange={(v) => onChange(!!v)} className="mt-0.5" />
      <span className="wrap-anywhere">{label}</span>
    </label>
  );
}

export function FileButton({
  compact = false,
  single = false,
  label,
  onPick,
}: {
  readonly label: string;
  readonly compact?: boolean;
  readonly single?: boolean;
  readonly onPick: (picks: readonly FilePick[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        hidden
        ref={input}
        type="file"
        multiple={!single}
        onChange={(event) => {
          const additions = Array.from(event.currentTarget.files ?? [], (file) => ({
            key: randomUUID(),
            file,
          }));
          event.currentTarget.value = "";
          if (additions.length) onPick(additions);
        }}
      />
      <Button
        title={label}
        aria-label={label}
        size={compact ? "icon-sm" : "sm"}
        variant={compact ? "ghost" : "outline"}
        onClick={() => input.current?.click()}
      >
        {single ? <RefreshCwIcon /> : <PaperclipIcon />}
        {compact ? null : label}
      </Button>
    </>
  );
}
export const validPick = ({ file }: FilePick) =>
  file.size > 0 &&
  file.size <= PROVIDER_SEND_TURN_MAX_FILE_BYTES &&
  file.name.trim() !== "" &&
  file.name.length <= 255;
export function FileLine({
  name,
  invalid,
  onRemove,
}: {
  readonly name: string;
  readonly invalid?: boolean;
  readonly onRemove: () => void;
}) {
  const gt = useGT();
  return (
    <div className="flex min-w-0 items-center gap-2 py-0.5 text-[13px]">
      <FileIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 wrap-anywhere">
        <bdi>{name}</bdi>
        {invalid ? (
          <span className="text-destructive"> · {gt`Choose a nonempty file up to 50 MB.`}</span>
        ) : null}
      </span>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={gt`Remove file` + " · " + name}
        title={gt`Remove file`}
        onClick={onRemove}
      >
        <XIcon />
      </Button>
    </div>
  );
}
export function AgentMode({ bot }: { readonly bot: Bot | undefined }) {
  const gt = useGT();
  if (!bot) return <p className="text-xs text-destructive">{gt`Unavailable`}</p>;
  const config = bot.agent.config;
  const settings = {
    "approval-required": gt`Supervised`,
    "auto-accept-edits": gt`Auto-accept edits`,
    auto: gt`Auto`,
    "full-access": gt`Full access`,
  };
  const mode = config.runtimeMode ?? DEFAULT_RUNTIME_MODE;
  return (
    <p className="text-xs text-muted-foreground wrap-anywhere">
      <bdi>{bot.agent.name}</bdi> ·{" "}
      <SharedTooltipTrigger
        label={config.modelSelection.instanceId}
        render={<bdi>{config.modelSelection.model}</bdi>}
      />{" "}
      ·{" "}
      <span className={mode === "full-access" ? "font-medium text-foreground" : undefined}>
        {settings[mode]}
      </span>
      {config.interactionMode === "plan" ? <> · {gt`Plan mode`}</> : null}
    </p>
  );
}
export function StageDetails({ stage }: { readonly stage: WorkspaceStage }) {
  const gt = useGT();
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-muted-foreground">{gt`Instructions and checks`}</summary>
      <StageInstructions stage={stage} />
    </details>
  );
}

export function StageInstructions({ stage }: { readonly stage: WorkspaceStage }) {
  const gt = useGT();
  const rows = [
    [gt`Role`, stage.role],
    [gt`Instructions`, stage.instruction],
    [gt`Required checks`, stage.checks],
    [gt`Stop conditions`, stage.stopWhen],
    [gt`Connected skill`, stage.skill?.name],
    [gt`Skill guidance only`, stage.skills],
    [gt`Tools`, stage.tools],
    [gt`Sample result`, stage.example],
    [gt`Shared templates`, stage.templates.map((f) => f.name).join(", ")],
  ] as const;
  return (
    <dl className="mt-2 border-s ps-3">
      {rows.map(([name, value]) =>
        value ? (
          <div key={name} className="mb-2">
            <dt className="font-medium text-muted-foreground">{name}</dt>
            <dd className="whitespace-pre-wrap wrap-anywhere" dir="auto">
              {value}
            </dd>
          </div>
        ) : null,
      )}
    </dl>
  );
}
