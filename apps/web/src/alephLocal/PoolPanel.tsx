import type { PoolMachine, PoolProject, PoolState, PoolTeam } from "@t3tools/contracts/ipc";
import { useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  ChevronRightIcon,
  FolderIcon,
  LaptopIcon,
  LoaderCircleIcon,
  MonitorIcon,
  PlusIcon,
  UsersRoundIcon,
} from "lucide-react";
import { useState } from "react";
import { Button } from "../components/ui/button";
import { poolIssue } from "./PoolTranscript";
import type { PoolIndex } from "./poolIndex";
import "./pool.css";

type Model = ReturnType<PoolIndex["get"]> & { index: PoolIndex };
type Selection = { project: PoolProject } | { team: PoolTeam } | { fresh: true };
function dotLink(url: string) {
  void window.desktopBridge?.openExternal(url);
}
function sortedProjects(pool: Model, edit: Selection) {
  const items = new Map<string, PoolProject>();
  if ("project" in edit) items.set(edit.project.id, edit.project);
  const self = pool.state.machines?.find((m) => m.local);
  const projects = self ? pool.pages.get(self.id)?.rows : [];
  for (const row of projects ?? []) {
    if (!row.localFolder) continue;
    items.set(row.project, {
      id: row.project,
      folder: row.localFolder,
      profile: row.profile,
      profileName: row.profileName,
    });
  }
  for (const team of pool.state.teams ?? []) for (const p of team.projects) items.set(p.id, p);
  return [...items.values()];
}
function TeamAccess({ pool, start, done }: { pool: Model; start: Selection; done: () => void }) {
  const gt = useGT();
  const state = pool.state;
  const [revision] = useState(state.configRevision ?? "");
  const [data, change] = useState<PoolTeam>(() =>
    "team" in start
      ? start.team
      : { id: "", name: "", members: [], projects: "project" in start ? [start.project] : [] },
  );
  const [saving, setSaving] = useState(false);
  const [confirm, showConfirm] = useState(false);
  const [warning, warn] = useState("");
  const members = new Map(
    [...data.members, ...(state.members ?? [])].map((item) => [item.id, item]),
  );
  const projects = sortedProjects(pool, start);
  const local = state.machines?.find((m) => m.local);
  const submit = async (remove: boolean) => {
    if (saving) return;
    setSaving(true);
    warn("");
    const err = await pool.index.refresh({
      query: { op: "team" },
      configRevision: revision,
      ...(remove ? { remove: data.id } : { team: data }),
    });
    setSaving(false);
    if (err) {
      if (err === "changed") {
        warn(gt`Access changed on this computer. Reopen this panel before saving.`);
        void pool.index.refresh();
      } else warn(poolIssue(gt, err));
      return;
    }
    done();
  };
  return (
    <>
      <PoolHeader
        back={done}
        title={data.id ? gt`Team access` : gt`New team pool`}
        note={local?.name}
      />
      <div data-pool-scroll="">
        <label data-pool-name="">
          <span>{gt`Team name`}</span>
          <input
            type="text"
            maxLength={40}
            autoFocus
            value={data.name}
            onChange={(e) => change({ ...data, name: e.target.value })}
          />
        </label>
        <h4>{gt`Projects on this computer`}</h4>
        <p>{gt`Members can see past and future Codex chats in these project folders. Check the full path before sharing.`}</p>
        {projects.map((p) => (
          <label key={p.id} data-pool-item="">
            <FolderIcon />
            <span>
              <strong dir="auto">{p.folder.split("/").pop()}</strong>
              <small>
                {p.profileName} · {p.folder}
              </small>
            </span>
            <input
              type="checkbox"
              checked={data.projects.some((row) => row.id === p.id)}
              onChange={(e) =>
                change({
                  ...data,
                  projects: e.target.checked
                    ? [...data.projects, p]
                    : data.projects.filter((row) => row.id !== p.id),
                })
              }
            />
          </label>
        ))}
        {!projects.length && <p>{gt`Open a local Codex conversation to choose its project.`}</p>}
        {local && pool.pages.get(local.id)?.more && (
          <Button
            size="sm"
            variant="ghost"
            disabled={pool.loading}
            onClick={() => void pool.index.load("more", new Set([local.id]))}
          >{gt`Show more`}</Button>
        )}
        <h4>{gt`People`}</h4>
        <p>{gt`Invite people to your Tailscale network and have them connect Aleph. Allow replies only for people you trust. Replies use this computer’s Codex account.`}</p>
        <button
          type="button"
          data-pool-link=""
          onClick={() => dotLink("https://login.tailscale.com/admin/users")}
        >
          {gt`Manage network members`}
          <ArrowUpRightIcon />
        </button>
        {[...members.values()].map((user) => {
          const current = data.members.find((v) => v.id === user.id);
          return (
            <label key={user.id} data-pool-item="">
              <span>{user.login}</span>
              <select
                aria-label={user.login}
                value={current ? (current.write ? "reply" : "read") : ""}
                onChange={(e) => {
                  const choice = e.target.value;
                  const rest = data.members.filter((m) => m.id !== user.id);
                  change({
                    ...data,
                    members: choice
                      ? [...rest, { id: user.id, login: user.login, write: choice === "reply" }]
                      : rest,
                  });
                }}
              >
                <option value="">{gt`No access`}</option>
                <option value="read">{gt`Read only`}</option>
                <option value="reply">{gt`Can reply`}</option>
              </select>
            </label>
          );
        })}
      </div>
      <footer>
        {warning && <p data-local-warn="">{warning}</p>}
        {confirm ? (
          <div>
            <p>{gt`Remove this team’s access to all selected projects?`}</p>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => showConfirm(false)}
            >{gt`Cancel`}</Button>
            <Button
              size="sm"
              disabled={saving}
              onClick={() => void submit(true)}
            >{gt`Remove`}</Button>
          </div>
        ) : (
          <div>
            {data.id && (
              <Button
                variant="ghost"
                size="sm"
                disabled={saving}
                onClick={() => showConfirm(true)}
              >{gt`Remove access`}</Button>
            )}
            <span />
            <Button
              size="sm"
              disabled={
                !data.name.trim() || saving || !data.members.length || !data.projects.length
              }
              onClick={() => void submit(false)}
            >{gt`Save access`}</Button>
          </div>
        )}
      </footer>
    </>
  );
}

function PoolHeader({
  title,
  note,
  back,
}: {
  title: string;
  note?: string | undefined;
  back: () => void;
}) {
  const gt = useGT();
  return (
    <header>
      <Button variant="ghost" size="icon-sm" onClick={back} aria-label={gt`Back`}>
        <ArrowLeftIcon />
      </Button>
      <span>
        <strong>{title}</strong>
        {note && <small>{note}</small>}
      </span>
    </header>
  );
}

function DeviceList({
  pool,
  select,
  edit,
}: {
  pool: Model;
  select: (m: PoolMachine) => void;
  edit: (selection: Selection) => void;
}) {
  const gt = useGT();
  const [find, search] = useState("");
  const devices = pool.state.machines ?? [];
  const filter = find.toLocaleLowerCase().trim();
  const show = (m: PoolMachine) => [m.name, m.login].join(" ").toLocaleLowerCase().includes(filter);
  const item = (m: PoolMachine) => {
    const error = pool.issues.has(m.id);
    const status = !m.online
      ? gt`Offline`
      : error
        ? gt`Unavailable`
        : m.local
          ? gt`This computer`
          : gt`Online`;
    return (
      <button
        type="button"
        data-pool-item=""
        key={m.id}
        disabled={!m.online}
        onClick={() => select(m)}
      >
        {m.local ? <LaptopIcon /> : <MonitorIcon />}
        <span>
          <strong dir="auto">{m.name}</strong>
          {!m.owner && <small>{m.login}</small>}
        </span>
        <small data-pool-status={m.online && !error ? "ok" : "off"}>{status}</small>
        <ChevronRightIcon />
      </button>
    );
  };
  const shared = devices.filter((m) => !m.owner && pool.pages.has(m.id));
  return (
    <div data-pool-scroll="">
      <h4 data-pool-section="">
        {gt`My computers`}
        {devices.length > 7 && (
          <button
            type="button"
            data-pool-link=""
            onClick={(event) =>
              event.currentTarget
                .closest("[data-pool-scroll]")
                ?.querySelector("[data-pool-teams]")
                ?.scrollIntoView({ block: "start" })
            }
          >
            {gt`Team pools`}
            <ChevronRightIcon size={14} />
          </button>
        )}
      </h4>
      <p>{gt`Open Aleph on another computer and sign in to the same Tailscale account. Keep Aleph running to stay available.`}</p>
      {devices.length > 7 && (
        <label data-pool-name="">
          <input
            type="search"
            aria-label={gt`Find a computer`}
            placeholder={gt`Find a computer`}
            value={find}
            onChange={(e) => search(e.target.value)}
          />
        </label>
      )}
      {devices.filter((m) => m.owner && show(m)).map(item)}
      {pool.state.noCodex && (
        <p data-local-warn="">{gt`No local Codex profile found. Sign in to Codex and reconnect.`}</p>
      )}
      {pool.issues.size > 0 && (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => void pool.index.load("reset")}
        >{gt`Retry`}</Button>
      )}
      {!!shared.length && (
        <>
          <h4>{gt`Shared with me`}</h4>
          {shared.filter(show).map(item)}
        </>
      )}
      <h4 data-pool-teams="">{gt`Team pools`}</h4>
      <p>{gt`Only projects you choose on this computer are shared. Access follows a member across their devices.`}</p>
      {pool.state.teams?.map((team) => (
        <button type="button" data-pool-item="" key={team.id} onClick={() => edit({ team })}>
          <UsersRoundIcon />
          <span>
            <strong>{team.name}</strong>
            <small>{team.projects.map((p) => p.folder.split("/").pop()).join(", ")}</small>
          </span>
          <small>{team.members.length}</small>
          <ChevronRightIcon />
        </button>
      ))}
      <button type="button" data-pool-item="" onClick={() => edit({ fresh: true })}>
        <PlusIcon />
        <span>{gt`New team pool`}</span>
      </button>
    </div>
  );
}
function Connection({
  state,
  change,
  waiting,
}: {
  state: PoolState;
  change: (op: "connect" | "pause" | "logout") => void;
  waiting: boolean;
}) {
  const gt = useGT();
  const phase = state.phase;
  return (
    <div data-pool-scroll="">
      <div data-pool-setup="">
        <MonitorIcon />
        <h3>{gt`One list for your Codex chats`}</h3>
        <p>{gt`Sign in once per computer with Tailscale. Read and continue local conversations on the computer where they started. No SSH or separate installation.`}</p>
        <p>{gt`All devices on your account can access this computer’s Codex chats. Other people need a project invitation.`}</p>
        {phase === "login" && state.loginURL && (
          <Button
            size="sm"
            onClick={() => {
              if (state.loginURL) dotLink(state.loginURL);
            }}
          >
            {gt`Sign in to Tailscale`}
            <ArrowUpRightIcon />
          </Button>
        )}
        {phase === "approval" && (
          <p>{gt`Waiting for a network administrator to approve this device.`}</p>
        )}
        {phase === "connecting" && (
          <p role="status">
            <LoaderCircleIcon className="animate-spin" />
            {gt`Connecting…`}
          </p>
        )}
        {phase === "unsupported" && <p>{gt`Use a personal login without device tags.`}</p>}
        {phase === "failed" && (
          <p data-local-warn="">{gt`Could not start the connection. Check your network and try again.`}</p>
        )}
        {(phase === "off" || phase === "failed") && (
          <Button size="sm" disabled={waiting} onClick={() => change("connect")}>
            {phase === "failed" ? gt`Retry` : gt`Connect this computer`}
          </Button>
        )}
      </div>
    </div>
  );
}

export function PoolPanel({
  pool,
  back,
  select,
  project,
}: {
  pool: Model;
  back: () => void;
  select: (m: PoolMachine) => void;
  project: PoolProject | undefined;
}) {
  const gt = useGT();
  const [waiting, wait] = useState(false);
  const [edit, show] = useState<Selection | undefined>(project ? { project } : undefined);
  const [error, warn] = useState("");
  const state = pool.state;
  const phase = state.phase;
  const local = state.machines?.find((m) => m.local);
  const command = async (op: "connect" | "pause" | "logout") => {
    if (waiting) return;
    wait(true);
    warn("");
    const err = await pool.index.refresh({ query: { op } });
    wait(false);
    if (err) warn(poolIssue(gt, err));
  };
  return (
    <section data-local-transcript="" data-pool-panel="">
      {edit && phase === "ready" ? (
        <TeamAccess pool={pool} start={edit} done={() => show(undefined)} />
      ) : (
        <>
          <PoolHeader back={back} title={gt`Computers`} note={local?.login ?? "Tailscale"} />
          {phase === "ready" ? (
            <DeviceList pool={pool} select={select} edit={show} />
          ) : (
            <Connection state={state} waiting={waiting} change={(op) => void command(op)} />
          )}
          {phase !== "off" && (
            <footer>
              {error && <p data-local-warn="">{error}</p>}
              <div>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={waiting}
                  onClick={() => void command("pause")}
                >{gt`Disconnect`}</Button>
                {(phase === "ready" || phase === "unsupported") && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={waiting}
                    onClick={() => void command("logout")}
                  >{gt`Sign out`}</Button>
                )}
              </div>
            </footer>
          )}
        </>
      )}
    </section>
  );
}
