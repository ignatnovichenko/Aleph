import { useEffect, useState } from "react";
import { useGT } from "gt-react";
import {
  ArrowDownLeftIcon,
  CheckIcon,
  FileTextIcon,
  Link2Icon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import {
  MAX_WORKSPACE_LINKS,
  workspaceLinkName,
  type WorkspaceLink,
  type CaseHeader,
} from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  Popover,
  PopoverTrigger,
  PopoverPopup,
} from "../../../../apps/web/src/components/ui/popover.tsx";
import { useArtifacts } from "../artifacts/artifactData.ts";
import { readTasksWebClient } from "../environmentApi.ts";
import type { TasksWebProject } from "../ui/shared.ts";

export type SourceChoice = { title: string; link: WorkspaceLink; context?: string };
export const linkKey = (entry: SourceChoice) => entry.link.kind + ":" + entry.link.id;
export const linkTitle = (entry: SourceChoice) =>
  workspaceLinkName(entry.title, entry.link.version);

function Picker({
  project,
  links,
  onPick,
}: {
  project: TasksWebProject;
  links: readonly SourceChoice[];
  onPick: (item: SourceChoice) => void;
}) {
  const gt = useGT();
  const [query, filter] = useState("");
  const [page, show] = useState(40);
  const [cases, load] = useState<readonly CaseHeader[]>();
  const [error, warn] = useState(false);
  const { artifacts, loaded, failed } = useArtifacts([project.environmentId]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetch only while choosing a source. The launch transaction rechecks the reviewed revision.
  useEffect(() => {
    let live = true;
    void readTasksWebClient(project.environmentId)
      .bots.workspaces({ projectId: project.id })
      .then(
        (index) => {
          if (live) load(index.cases.filter((c) => c.phase === "done" && !c.inputNotice));
        },
        () => {
          if (live) warn(true);
        },
      );
    return () => {
      live = false;
    };
  }, [project.environmentId, project.id]);
  const pending = (!cases && !error) || (!loaded && !failed);
  const selected = new Set(links.map(linkKey));
  const options: SourceChoice[] = [
    ...artifacts
      .filter((a) => a.projectId === project.id && !a.archivedAt)
      .map((a): SourceChoice => ({
        title: a.title,
        link: { kind: "artifact", id: a.id, version: a.currentVersion },
      })),
    ...(cases ?? []).map((c): SourceChoice => ({
      title: c.name,
      context: c.method.name,
      link: { kind: "case", id: c.id, version: c.revision },
    })),
  ];
  const tokens = query.toLocaleLowerCase().trim().split(/\s+/u);
  const matches = options.filter((item) => {
    const text = [item.title, item.context].join(" ").toLocaleLowerCase();
    return tokens.every((token) => text.includes(token));
  });
  return (
    <>
      <div className="flex items-center gap-2 border-b px-3">
        <SearchIcon className="size-3.5 text-muted-foreground" />
        <input
          value={query}
          type="search"
          className="h-10 min-w-0 flex-1 text-[13px] outline-none"
          placeholder={gt`Find an artifact or completed case`}
          aria-label={gt`Find an artifact or completed case`}
          onChange={(e) => {
            filter(e.target.value);
            show(40);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              e.currentTarget.parentElement?.nextElementSibling
                ?.querySelector<HTMLButtonElement>("button:not(:disabled)")
                ?.focus();
            }
          }}
        />
      </div>
      <div
        className="max-h-[min(42vh,21rem)] overflow-y-auto overscroll-contain p-1"
        onKeyDown={(e) => {
          if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
          e.preventDefault();
          const choices = Array.from(
            e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
          );
          const index = choices.findIndex((b) => b === e.target);
          if (!index && e.key === "ArrowUp")
            e.currentTarget.previousElementSibling?.querySelector("input")?.focus();
          else choices[index + (e.key === "ArrowUp" ? -1 : 1)]?.focus();
        }}
      >
        {matches.slice(0, page).map((entry) => {
          const id = linkKey(entry);
          const Icon = entry.link.kind === "case" ? ArrowDownLeftIcon : FileTextIcon;
          return (
            <button
              key={id}
              type="button"
              disabled={selected.has(id)}
              onClick={() => onPick(entry)}
              className="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-start hover:bg-accent focus-visible:bg-accent focus-visible:outline-none disabled:opacity-55"
            >
              <Icon className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <bdi className="block text-[13px] font-medium wrap-anywhere">{entry.title}</bdi>
                <span className="text-xs text-muted-foreground">
                  {entry.link.kind === "case" ? gt`Case result` : gt`Artifact`}
                  {entry.context ? (
                    <>
                      {" "}
                      · <bdi>{entry.context}</bdi>
                    </>
                  ) : null}
                </span>
              </span>
              {selected.has(id) ? (
                <CheckIcon className="size-4" />
              ) : (
                <span className="text-xs text-muted-foreground tabular-nums">
                  v{entry.link.version}
                </span>
              )}
            </button>
          );
        })}
        {matches.length > page && (
          <Button variant="ghost" size="sm" onClick={() => show(page + 40)}>{gt`Show more`}</Button>
        )}
        {!matches.length && (
          <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">
            {pending
              ? gt`Looking for sources…`
              : query
                ? gt`No matching sources`
                : gt`This project has no artifacts or completed cases to link yet.`}
          </p>
        )}
        {(error || failed) && (
          <p className="px-2 py-1 text-xs text-destructive">{gt`Some sources could not be loaded. Reopen to retry.`}</p>
        )}
      </div>
    </>
  );
}

export function WorkspaceLinks({
  project,
  links,
  onChange,
}: {
  project: TasksWebProject;
  links: readonly SourceChoice[];
  onChange: (next: SourceChoice[]) => void;
}) {
  const gt = useGT();
  const [open, toggle] = useState(false);
  return (
    <>
      <Popover open={open} onOpenChange={toggle}>
        <PopoverTrigger
          render={
            <Button size="sm" variant="ghost" disabled={links.length >= MAX_WORKSPACE_LINKS} />
          }
        >
          <Link2Icon />
          {gt`Link a source`}
        </PopoverTrigger>
        <PopoverPopup align="start" width="lg" padding="none" className="max-w-[calc(100vw-2rem)]">
          {open && (
            <Picker
              project={project}
              links={links}
              onPick={(item) => {
                onChange([...links, item]);
                toggle(false);
              }}
            />
          )}
        </PopoverPopup>
      </Popover>
      {links.length > 0 && (
        <div className="w-full space-y-1">
          {links.map((entry) => (
            <div key={linkKey(entry)} className="flex items-center gap-2 text-[13px]">
              <Link2Icon className="size-3.5 shrink-0 text-primary" />
              <span className="min-w-0 flex-1 wrap-anywhere">
                <bdi>{entry.title}</bdi>
                <span className="ms-2 text-xs text-muted-foreground">
                  {entry.link.kind === "artifact" ? gt`Artifact` : gt`Case result`} · v
                  {entry.link.version}
                </span>
              </span>
              <Button
                size="icon-sm"
                variant="ghost"
                onClick={() => onChange(links.filter((i) => i !== entry))}
                aria-label={gt`Remove link` + " · " + entry.title}
              >
                <XIcon />
              </Button>
            </div>
          ))}
          <p className="text-xs leading-relaxed text-muted-foreground">{gt`Only a text copy goes to the selected stages. Aleph will flag a newer version before it passes work on.`}</p>
        </div>
      )}
    </>
  );
}
