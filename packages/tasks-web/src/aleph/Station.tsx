import { useRef, useId } from "react";
import { useGT } from "gt-react";
import {
  AppWindowIcon,
  FileTextIcon,
  FolderIcon,
  GlobeIcon,
  SheetIcon,
  FileIcon,
} from "lucide-react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { Bot, StationApp, WorkerRef } from "@t3tools/tasks-contracts/v1";
import {
  useTextFieldSpeech,
  TextFieldSpeechControls,
} from "../../../../apps/web/src/speech/useTextFieldSpeech.tsx";
import { Choice } from "../workspaces/Fields.tsx";
export const workerRef = (bot: Bot): WorkerRef => ({
  id: bot.agent.id,
  version: bot.agent.updatedAt,
});
export const stationIcons = {
  none: AppWindowIcon,
  browser: GlobeIcon,
  editor: FileIcon,
  files: FolderIcon,
  writer: FileTextIcon,
  calc: SheetIcon,
};
export function useStationNames(): Record<StationApp, string> {
  const gt = useGT();
  return {
    none: gt`No desktop`,
    browser: gt`Browser`,
    editor: gt`Text editor`,
    files: gt`Files`,
    writer: "Writer",
    calc: "Calc",
  };
}
export function StationChoice({
  value,
  onChange,
  label,
  quiet = false,
}: {
  value: StationApp;
  onChange: (app: StationApp) => void;
  label: string;
  quiet?: boolean;
}) {
  const names = useStationNames();
  return (
    <Choice
      quiet={quiet}
      label={label}
      value={value}
      options={Object.entries(names).map(([id, name]) => ({ id, name }))}
      onChange={(id) => onChange(id as StationApp)}
    />
  );
}

export type Place = { environmentId: EnvironmentId; projectId: ProjectId };
export function SpokenNote({
  environmentId,
  projectId,
  text,
  setText,
  label,
  limit = 4000,
  rows = 2,
}: Place & {
  text: string;
  setText: (next: string) => void;
  label: string;
  limit?: number;
  rows?: number;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const ownerKey = useId();
  const speech = useTextFieldSpeech({
    environmentId,
    projectId,
    ownerKey: "aleph-note-" + ownerKey,
    label,
    text,
    textareaRef,
    onTextChange: (value) => setText(value.slice(0, limit)),
  });
  return (
    <div className="relative flex items-end gap-1 rounded-xl border bg-background px-3 py-2 shadow-xs focus-within:ring-2 focus-within:ring-ring/20">
      <textarea
        ref={textareaRef}
        className="min-w-0 flex-1 resize-none bg-transparent text-[13px] leading-5 outline-none placeholder:text-muted-foreground"
        rows={rows}
        value={text}
        maxLength={limit}
        aria-label={label}
        placeholder={label}
        onChange={(event) => setText(event.target.value)}
      />
      <TextFieldSpeechControls speech={speech} />
    </div>
  );
}
