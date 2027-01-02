import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  AlephLocalBridge,
  LocalCatalog,
  LocalTool,
  LocalChange,
  LocalToolKind,
  LocalIssue,
  LocalChangeReport,
} from "@t3tools/contracts/ipc";
import { useGT } from "gt-react";
import {
  CheckIcon,
  ChevronRightIcon,
  FileTextIcon,
  PlugIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { usePrimaryEnvironmentId } from "../state/environments";
import { SettingsSection } from "../components/settings/settingsLayout";
import { Button } from "../components/ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../components/ui/dialog";
import "./local.css";

function useIssueText() {
  const gt = useGT();
  return (issue: LocalIssue) => {
    switch (issue) {
      case "changed":
        return gt`Changed on disk. Reload and select the profile again.`;
      case "unsupported":
        return gt`These settings cannot be transferred safely.`;
      case "disabled":
        return gt`Disabled in this profile.`;
      case "conflict":
        return gt`This profile has its own version.`;
      case "invalid":
        return gt`Check the name and contents.`;
      case "missing":
        return gt`Profile not found.`;
      case "sensitive":
        return gt`Check for credentials. Use environment variables for secrets.`;
      case "tooLarge":
        return gt`Too large to share here.`;
      case "unreadable":
        return gt`Check file access and format.`;
    }
  };
}

function Feedback({ catalog, report }: { catalog: LocalCatalog; report: LocalChangeReport }) {
  const gt = useGT();
  const issueText = useIssueText();
  return (
    <div data-local-note="" role="status">
      {!!report.changed.length && (
        <p>
          <CheckIcon />
          {gt`Saved. Start a new session to load the changes.`}
        </p>
      )}
      {report.errors.map(({ account, issue }) => (
        <p data-local-warn="" key={`${account}:${issue}`}>
          <TriangleAlertIcon />
          <span>
            {catalog.profiles.find((p) => p.id === account)?.name} {issueText(issue)}
          </span>
        </p>
      ))}
    </div>
  );
}

function ShareEditor({
  catalog,
  tool,
  bridge,
  close,
  saved,
}: {
  catalog: LocalCatalog;
  tool: LocalTool;
  bridge: AlephLocalBridge;
  close: () => void;
  saved: (report: LocalChangeReport) => void;
}) {
  const gt = useGT();
  const issueText = useIssueText();
  const creating = tool.copies.length === 0;
  const [name, rename] = useState(tool.name);
  const [body, edit] = useState("");
  const sources = tool.copies.filter((c) => !c.issue);
  const [sourceId, choose] = useState(sources[0]?.account ?? "");
  const source = sources.find((c) => c.account === sourceId);
  const [report, result] = useState<LocalChangeReport | null>(null);
  const [busy, saving] = useState(false);
  const skill = tool.kind === "skill";
  const duplicate =
    creating && catalog.tools.some((t) => t.name === name.trim() && t.kind === tool.kind);
  const valid = skill
    ? /^(?=.{1,64}$)[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name.trim())
    : /^[a-z0-9][a-z0-9._-]{0,80}$/i.test(name.trim());
  const updating = !creating && sourceId === "editor";
  const fromEditor = creating || updating;
  const [picked, select] = useState<Set<string>>(() => new Set(catalog.profiles.map((p) => p.id)));
  const rows = catalog.profiles.map((p) => {
    const copy = tool.copies.find((c) => c.account === p.id);
    const inheritedFrom = p.alsoReads?.[tool.kind];
    const disabled = copy?.issue === "disabled" || !!p.disabled?.[tool.kind]?.includes(name.trim());
    const via = inheritedFrom ? catalog.profiles.find((a) => a.id === inheritedFrom) : undefined;
    const viaCopy = tool.copies.find((c) => c.account === via?.id);
    const viaOff = via?.disabled?.[tool.kind]?.includes(name.trim()) || viaCopy?.issue;
    const takesSource = (viaCopy && !viaCopy.managed) || (!!via && picked.has(via.id));
    const automatic =
      !!via &&
      !copy &&
      !viaOff &&
      takesSource &&
      !catalog.unavailable.some((f) => f.account === via.id && f.kind === tool.kind);
    const inherits =
      !!via && (copy?.inherited === "~/.claude.json" || copy?.inherited === "~/.claude/skills");
    const losingParent = inherits && viaCopy?.managed && !takesSource;
    const unavailable = catalog.unavailable.some((f) => f.account === p.id && f.kind === tool.kind);
    const locked = !!(
      disabled ||
      automatic ||
      unavailable ||
      (copy && (!copy.managed || copy.issue))
    );
    const checked = locked ? !disabled && !losingParent && (!!copy || automatic) : picked.has(p.id);
    const update =
      !!copy && checked && !locked && (updating || (!!source && source.variant !== copy.variant));
    const change = !locked && (checked !== !!copy || update);
    const note = disabled
      ? issueText("disabled")
      : copy?.issue
        ? issueText(copy.issue)
        : unavailable
          ? issueText("unreadable")
          : losingParent
            ? gt`Will remove`
            : automatic && via
              ? gt`From ${{ folder: via.name }}`
              : copy?.inherited
                ? gt`From ${{ folder: copy.inherited }}`
                : !copy
                  ? ""
                  : !copy.managed
                    ? gt`Own version`
                    : !checked
                      ? gt`Will remove`
                      : update
                        ? gt`Will update`
                        : gt`Shared`;
    return { p, copy, checked, change, locked, note };
  });
  const targets = rows.filter((r) => !r.locked);
  const all = targets.every((r) => r.checked);
  const changes = rows.flatMap((r) =>
    r.change ? [{ account: r.p.id, install: r.checked, revision: r.copy?.revision ?? null }] : [],
  );
  const ready =
    !busy &&
    changes.length > 0 &&
    (!fromEditor || (valid && !!body.trim() && !duplicate)) &&
    (fromEditor || source || !changes.some((c) => c.install));
  const title = skill ? gt`New skill` : gt`New MCP server`;
  async function apply() {
    if (!ready) return;
    saving(true);
    const input: LocalChange = {
      name: name.trim(),
      kind: tool.kind,
      source:
        fromEditor || !source
          ? { from: "editor", body }
          : { from: "account", account: source.account, revision: source.revision },
      changes,
    };
    try {
      const answer = await bridge.saveTool(input);
      if (!answer.changed.length && answer.errors.length) result(answer);
      else saved(answer);
    } catch {
      result({ changed: [], errors: [{ account: "", issue: "unreadable" }] });
    } finally {
      saving(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogPopup data-share-dialog="" className="max-w-[32rem]" showCloseButton={!busy}>
        <div data-local-form="">
          <DialogTitle>{creating ? title : tool.name}</DialogTitle>
          {creating ? (
            <label>
              {gt`Name`}
              <input
                autoFocus
                value={name}
                onChange={(e) => rename(e.target.value)}
                maxLength={skill ? 64 : 81}
                placeholder={skill ? "release-notes" : "docs"}
                data-new-shared-name=""
              />
            </label>
          ) : sources.length > 1 || sources.some((c) => c.managed) ? (
            <label>
              {gt`Source`}
              <select value={sourceId} onChange={(e) => choose(e.target.value)}>
                {sources.map((c) => {
                  const account = catalog.profiles.find((p) => p.id === c.account);
                  return (
                    <option key={c.account} value={c.account}>
                      {account?.name} · {c.description || account?.folder}
                    </option>
                  );
                })}
                {sources.some((c) => c.managed) && (
                  <option value="editor">{gt`Replace shared copies…`}</option>
                )}
              </select>
            </label>
          ) : source?.description ? (
            <p>{source.description}</p>
          ) : null}
          {fromEditor && (
            <label>
              {skill ? gt`Instructions or SKILL.md` : gt`Server URL or JSON`}
              <textarea
                value={body}
                rows={4}
                spellCheck={skill}
                data-code={skill ? "no" : "yes"}
                placeholder={
                  skill
                    ? gt`Start with a short description, then add the steps.`
                    : "https://example.com/mcp"
                }
                onChange={(e) => edit(e.target.value)}
                maxLength={131072}
              />
              {duplicate ? (
                <small data-local-warn="">{gt`This name is already in use.`}</small>
              ) : skill && !!name && !valid ? (
                <small data-local-warn="">{gt`Use lowercase English letters, numbers and single hyphens.`}</small>
              ) : !skill ? (
                <small>{gt`Paste an address or one server configuration. Use environment variables for secrets.`}</small>
              ) : null}
            </label>
          )}
          <div data-share-head="">
            <strong>{gt`Local profiles`}</strong>
            {targets.length > 1 && (
              <button
                type="button"
                onClick={() => select(new Set(all ? [] : targets.map((r) => r.p.id)))}
              >
                {all ? gt`Clear selection` : gt`Select all`}
              </button>
            )}
          </div>
          <div data-share-targets="">
            {rows.map(({ p, copy, checked, locked, note }) => (
              <label key={p.id} data-off={locked || undefined}>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={locked || busy}
                  onChange={() => {
                    const next = new Set(picked);
                    if (checked) next.delete(p.id);
                    else next.add(p.id);
                    select(next);
                  }}
                />
                <span>
                  <strong>{p.name}</strong>
                  <small>{p.folder}</small>
                </span>
                <small data-local-warn={copy?.issue ? "" : undefined}>{note}</small>
              </label>
            ))}
          </div>
          <p>{gt`Only share tools you trust. Existing personal versions stay in place.`}</p>
          {report && <Feedback catalog={catalog} report={report} />}
          <footer>
            <Button size="sm" variant="ghost" disabled={busy} onClick={close}>{gt`Cancel`}</Button>
            <Button
              size="sm"
              disabled={!ready}
              data-apply-local=""
              onClick={() => void apply()}
            >{gt`Apply`}</Button>
          </footer>
        </div>
      </DialogPopup>
    </Dialog>
  );
}

function Library({ bridge }: { bridge: AlephLocalBridge }) {
  const gt = useGT();
  const [catalog, update] = useState<LocalCatalog | null>(null);
  const [report, result] = useState<LocalChangeReport | null>(null);
  const [error, failed] = useState(false);
  const [busy, pending] = useState(true);
  const [kind, pick] = useState<LocalToolKind>("skill");
  const [tool, show] = useState<LocalTool | null>(null);
  const [query, filter] = useState("");
  const sequence = useRef(0);
  const load = () => {
    const ticket = ++sequence.current;
    return bridge.listTools().then(
      (data) => {
        if (ticket !== sequence.current) return;
        failed(false);
        update(data);
        pending(false);
      },
      () => {
        if (ticket !== sequence.current) return;
        failed(true);
        pending(false);
      },
    );
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- read the local desktop catalog only on entry or after a deliberate update.
  useEffect(() => {
    void load();
    return () => {
      sequence.current++;
    };
  }, [load]);
  const rows = catalog?.tools.filter((t) => t.kind === kind) ?? [];
  const items = rows.filter(
    (t) => !query || t.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const title = kind === "skill" ? gt`New skill` : gt`New MCP server`;
  return (
    <SettingsSection
      id="aleph-shared-tools"
      title={gt`Skills and MCP across profiles`}
      description={gt`Set up a skill or server once for local Codex, Claude Code and Grok accounts.`}
      headerAction={
        <div className="flex items-center gap-1">
          <Button
            size="icon-sm"
            variant="ghost"
            title={gt`Refresh`}
            aria-label={gt`Refresh`}
            onClick={() => {
              result(null);
              pending(true);
              void load();
            }}
            disabled={busy}
          >
            <RefreshCwIcon />
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!catalog?.profiles.length || busy || error}
            onClick={() => show({ name: "", kind, copies: [] })}
          >
            <PlusIcon />
            {title}
          </Button>
        </div>
      }
    >
      <div data-local-library="">
        <div data-library-top="">
          {(["skill", "mcp"] as const).map((value) => (
            <button
              type="button"
              key={value}
              aria-pressed={kind === value}
              onClick={() => {
                pick(value);
                result(null);
                filter("");
              }}
            >
              {value === "skill" ? gt`Skills` : "MCP"}
            </button>
          ))}
          {rows.length > 7 && (
            <label>
              <SearchIcon />
              <input
                type="search"
                aria-label={gt`Search`}
                value={query}
                onChange={(e) => filter(e.target.value)}
                placeholder={gt`Search`}
              />
            </label>
          )}
        </div>
        {error ? (
          <p role="alert">{gt`Could not read local profiles.`}</p>
        ) : !catalog ? (
          <p>{gt`Loading…`}</p>
        ) : !catalog.profiles.length ? (
          <p>{gt`Open Codex, Claude Code or Grok on this computer first.`}</p>
        ) : (
          <>
            {report && <Feedback catalog={catalog} report={report} />}
            {catalog.unavailable.some((e) => e.kind === kind) && (
              <p data-local-warn="">{gt`Some profiles could not be read.`}</p>
            )}
            <div data-library-items="">
              {items.map((item) => (
                <button
                  type="button"
                  data-local-item={item.name}
                  key={item.name}
                  onClick={() => show(item)}
                >
                  {kind === "skill" ? <FileTextIcon /> : <PlugIcon />}
                  <span>
                    <strong>{item.name}</strong>
                    <small>
                      {item.copies
                        .map((c) => catalog.profiles.find((p) => p.id === c.account)?.name)
                        .join(" · ")}
                    </small>
                  </span>
                  {item.copies.some((c) => c.issue) && <TriangleAlertIcon data-local-warn="" />}
                  <small>
                    {item.copies.filter((c) => c.issue !== "disabled").length} /{" "}
                    {catalog.profiles.length}
                  </small>
                  <ChevronRightIcon />
                </button>
              ))}
              {!items.length && (
                <p>
                  {query
                    ? gt`No matches`
                    : kind === "skill"
                      ? gt`No local skills yet.`
                      : gt`No local MCP servers yet.`}
                </p>
              )}
            </div>
            {tool && (
              <ShareEditor
                catalog={catalog}
                tool={tool}
                bridge={bridge}
                close={() => show(null)}
                saved={(answer) => {
                  show(null);
                  result(answer);
                  pending(true);
                  void load();
                }}
              />
            )}
          </>
        )}
      </div>
    </SettingsSection>
  );
}

export function SharedTools({ environmentId }: { environmentId: EnvironmentId }) {
  const primary = usePrimaryEnvironmentId();
  const bridge = window.desktopBridge?.alephLocal;
  return primary === environmentId && bridge ? <Library bridge={bridge} /> : null;
}
