import { useState, useRef } from "react";
import { useGT } from "gt-react";
import { CheckIcon, DownloadIcon, ArrowUpRightIcon, ChevronRightIcon } from "lucide-react";
import { resolveWorkspace, type Bot } from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Input } from "../../../../apps/web/src/components/ui/input.tsx";
import { Textarea } from "../../../../apps/web/src/components/ui/textarea.tsx";
import { Choice, Check } from "../workspaces/Fields.tsx";
import { Contents, type StoreContext } from "./Install.tsx";
import {
  parsePackage,
  parsePrice,
  kinds,
  type Package,
  type Price,
  type Offer,
  type Kind,
  type Member,
  type Product,
} from "./offers.ts";
import { publish, saveFile, StoreFailure, manage, offers } from "./catalog.ts";

function choices(context: StoreContext, kind: Kind) {
  if (kind === "team")
    return context.teams
      .filter((t) => t.assigned && t.brief.team)
      .map((t) => ({ id: t.id, name: t.brief.team!.name }));
  if (kind === "workspace")
    return context.index?.methods.map(({ id, name }) => ({ id, name })) ?? [];
  return context.bots
    .filter((b) => b.agent.enabled && !b.agent.archivedAt)
    .map((b) => ({ id: b.agent.id as string, name: b.agent.name }));
}
function source(
  c: StoreContext,
  k: Kind,
  id: string,
  name: string,
  url: string,
  withTeam: boolean,
): Product | null {
  function member(b: Bot, role: string): Member {
    return {
      name: b.agent.name,
      role: role || b.agent.name,
      instructions: b.agent.config.instructions,
    };
  }
  if (k === "mcp") return { kind: k, name, url };
  if (!id) return null;
  if (k === "agent") {
    const b = c.bots.find((b) => b.agent.id === id);
    return b ? { kind: k, member: member(b, b.agent.config.role) } : null;
  }
  if (k === "team") {
    const brief = c.teams.find((t) => t.id === id)?.brief;
    const team = brief?.team;
    if (!team || !brief) return null;
    const members: Member[] = [];
    for (const entry of [...team.members].sort(
      (a, b) => Number(b.agentId === team.leadId) - Number(a.agentId === team.leadId),
    )) {
      const b = c.bots.find((bot) => bot.agent.id === entry.agentId);
      if (!b) return null;
      members.push(member(b, entry.role));
    }
    return {
      kind: k,
      members,
      goal: brief.goal,
      outcome: brief.outcome,
      askBefore: brief.askBefore,
    };
  }
  const plan = resolveWorkspace(c.index?.methods ?? [], id);
  if (!plan.ok) return null;
  const members: Member[] = [],
    assignments: number[] = [];
  const parallel: { step: number; member: number; instruction: string }[] = [];
  if (withTeam) {
    const byAgent = new Map<string, number>();
    const add = (id: string, role: string, instruction: string) => {
      const known = byAgent.get(id);
      if (known !== undefined) return known;
      const bot = c.bots.find(
        (b) =>
          b.projectId === c.projectId &&
          b.agent.id === id &&
          b.agent.enabled &&
          !b.agent.archivedAt,
      );
      if (!bot) throw Error("agent");
      const i = members.length;
      byAgent.set(id, i);
      const profile = member(bot, bot.agent.config.role || role);
      members.push({ ...profile, instructions: profile.instructions.trim() || instruction });
      return i;
    };
    for (const [i, stage] of plan.stages.entries()) {
      assignments.push(add(stage.agentId, stage.role ?? "", stage.instruction));
      for (const role of stage.specialists ?? []) {
        const actor = add(role.agentId, role.agentName, role.instruction);
        parallel.push({ step: i, member: actor, instruction: role.instruction });
      }
    }
  }
  return {
    ...(withTeam
      ? { crew: { members, assignments, ...(parallel.length ? { parallel } : {}) } }
      : {}),
    kind: k,
    steps: plan.stages.map((s) => ({
      name: s.name,
      role: s.role ?? "",
      inputs: s.inputs ?? "",
      instruction: s.instruction,
      checks: s.checks,
      stopWhen: s.stopWhen,
    })),
  };
}
export function Publish({
  context,
  labels,
  host,
  onPublished,
  connect,
}: {
  context: StoreContext;
  labels: Record<Kind, string>;
  host: string;
  onPublished: (offer: Offer) => void;
  connect: () => void;
}) {
  const gt = useGT();
  const [kind, pick] = useState<Kind>("workspace"),
    [object, select] = useState(""),
    [title, rename] = useState(""),
    [description, describe] = useState("");
  const [endpoint, setEndpoint] = useState(""),
    [service, setService] = useState("");
  const [mode, price] = useState<Price["mode"]>("free"),
    [amount, setAmount] = useState(""),
    [checkout, setCheckout] = useState("");
  const [error, warn] = useState(""),
    [busy, wait] = useState(false),
    [approved, confirm] = useState(false),
    [key, auth] = useState("");
  const [review, check] = useState<{ item: Package; price: Price } | null>(null);
  const [saved, done] = useState(false);
  const [withTeam, includeTeam] = useState(false);
  const lock = useRef(false);
  const options = choices(context, kind);
  function preview() {
    warn("");
    done(false);
    confirm(false);
    try {
      const cents = Number(amount.replace(",", ".")) * 100;
      if (mode !== "free" && !/^\d{1,5}([.,]\d{1,2})?$/.test(amount)) throw Error();
      const p = parsePrice(
        mode === "free" ? { mode } : { mode, cents: Math.round(cents), checkout },
      );
      try {
        const item = parsePackage({
          title,
          description,
          product: source(context, kind, object, service, endpoint, withTeam),
        });
        check({ item, price: p });
      } catch {
        warn(
          gt`Check for missing fields, long text, private paths, email addresses or secrets. Only public HTTPS connector addresses without parameters are accepted.`,
        );
      }
    } catch {
      warn(gt`Enter a positive price in USD and a checkout link from one of the listed providers.`);
    }
  }
  async function submit() {
    if (!review || !approved || !host || !key.trim() || lock.current) return;
    lock.current = true;
    wait(true);
    warn("");
    try {
      const item = await publish(host, key.trim(), review.item, review.price);
      auth("");
      onPublished(item);
    } catch (e) {
      warn(
        e instanceof StoreFailure && e.status === 409
          ? gt`You already have an offer with this title. Check your listings before publishing again.`
          : gt`Publication failed. Check the registry and the seller key.`,
      );
    } finally {
      lock.current = false;
      wait(false);
    }
  }
  const field = "block space-y-1.5 text-[13px] font-medium";
  return (
    <section className="space-y-5">
      {review ? (
        <>
          <header>
            <h2 className="text-xl font-semibold">{review.item.title}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{review.item.description}</p>
          </header>
          <p className="text-[13px] leading-relaxed text-muted-foreground">{gt`Review the entire package below. Names and instructions can contain confidential material. Chats, memory, attachments, billing keys and access grants are not copied. Nested stages are expanded in order.`}</p>
          <Contents product={review.item.product} />
          {review.price.mode !== "free" && (
            <p className="select-text break-all text-sm">
              USD {(review.price.cents / 100).toFixed(2)} ·{" "}
              {review.price.mode === "monthly" ? gt`Monthly` : gt`One time`} ·{" "}
              {review.price.checkout}
            </p>
          )}
          <Check
            value={approved}
            onChange={confirm}
            label={gt`I can share these materials and have removed all client and private details.`}
          />
          {host ? (
            <label className={field}>
              <span>
                {gt`Seller key`} · {host}
              </span>
              <Input
                autoComplete="off"
                type="password"
                value={key}
                onChange={(e) => auth(e.target.value)}
              />
            </label>
          ) : (
            <p className="text-sm text-muted-foreground">{gt`Connect a shared store to publish. A free package can also be shared directly as a file.`}</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                check(null);
                warn("");
                auth("");
              }}
            >{gt`Edit`}</Button>
            {review.price.mode === "free" && (
              <Button
                variant="outline"
                disabled={!approved || busy}
                onClick={() => {
                  try {
                    saveFile(review.item);
                    done(true);
                  } catch {
                    warn(gt`Could not export this file.`);
                  }
                }}
              >
                {saved ? <CheckIcon /> : <DownloadIcon />}
                {gt`Export package`}
              </Button>
            )}
            {host ? (
              <Button disabled={!approved || busy || !key.trim()} onClick={() => void submit()}>
                {gt`Publish`}
                <ArrowUpRightIcon />
              </Button>
            ) : (
              <Button onClick={connect}>{gt`Connect store`}</Button>
            )}
          </div>
        </>
      ) : (
        <>
          <header>
            <h2 className="text-xl font-semibold">{gt`Publish to the store`}</h2>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{gt`Turn a setup from your project into a package someone else can review and install.`}</p>
          </header>
          <div className="flex flex-wrap gap-1">
            {kinds.map((k) => (
              <Button
                variant={k === kind ? "secondary" : "ghost"}
                size="sm"
                key={k}
                onClick={() => {
                  pick(k);
                  includeTeam(false);
                  select("");
                  rename("");
                  warn("");
                }}
              >
                {labels[k]}
              </Button>
            ))}
          </div>
          {kind === "mcp" ? (
            <div className="space-y-3">
              <label className={field}>
                <span>{gt`Connector ID`}</span>
                <Input
                  value={service}
                  maxLength={64}
                  placeholder="notion"
                  onChange={(e) => setService(e.target.value)}
                />
              </label>
              <label className={field}>
                <span>{gt`Public HTTPS endpoint`}</span>
                <Input
                  value={endpoint}
                  placeholder="https://mcp.notion.com/mcp"
                  onChange={(e) => setEndpoint(e.target.value)}
                />
              </label>
            </div>
          ) : options.length ? (
            <div className="grid gap-2 text-[13px] font-medium">
              <span>
                {gt`From this project`} · {context.projectName}
              </span>
              <Choice
                label={gt`Choose what to publish`}
                options={options}
                value={object || null}
                onChange={(id) => {
                  select(id);
                  includeTeam(false);
                  rename((options.find((o) => o.id === id)?.name ?? "").slice(0, 120));
                }}
              />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{gt`Create and save an item in this project first.`}</p>
          )}
          {kind === "workspace" && object && (
            <div className="space-y-1.5">
              <Check
                value={withTeam}
                onChange={includeTeam}
                label={gt`Include the team and its stage assignments`}
              />
              <p className="text-xs leading-relaxed text-muted-foreground">{gt`This shares the assigned agents’ names, roles and instructions. Review them before sharing. Leave this off to share only the steps.`}</p>
            </div>
          )}
          <label className={field}>
            <span>{gt`Title`}</span>
            <Input maxLength={120} value={title} onChange={(e) => rename(e.target.value)} />
          </label>
          <label className={field}>
            <span>{gt`Description`}</span>
            <Textarea
              maxLength={750}
              rows={3}
              value={description}
              onChange={(e) => describe(e.target.value)}
              placeholder={gt`What will the buyer get?`}
            />
          </label>
          <div className="flex flex-wrap gap-1">
            {(["free", "once", "monthly"] as const).map((m) => (
              <Button
                key={m}
                size="sm"
                variant={m === mode ? "secondary" : "ghost"}
                onClick={() => price(m)}
              >
                {m === "free" ? gt`Free` : m === "once" ? gt`One time` : gt`Monthly`}
              </Button>
            ))}
          </div>
          {mode !== "free" && (
            <div className="space-y-3">
              <label className={field}>
                <span>{gt`Price in USD`}</span>
                <Input
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </label>
              <label className={field}>
                <span>{gt`Seller checkout URL`}</span>
                <Input
                  type="url"
                  value={checkout}
                  onChange={(e) => setCheckout(e.target.value)}
                  placeholder="https://buy.stripe.com/…"
                />
              </label>
              <p className="text-[13px] leading-relaxed text-muted-foreground">{gt`Use a matching price on Stripe, Gumroad, Lemon Squeezy, Payhip, Hotmart or Boosty. Handle payments and refunds there. After verifying each payment, send a code from My listings. A monthly code unlocks downloads for one month. Installed copies remain available.`}</p>
            </div>
          )}
          <Button
            disabled={!title.trim() || !description.trim() || (kind !== "mcp" && !object)}
            onClick={preview}
          >
            {gt`Preview`}
            <ChevronRightIcon />
          </Button>
        </>
      )}
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

export function Seller({ host, refresh }: { host: string; refresh: () => void }) {
  const gt = useGT();
  const [key, auth] = useState(""),
    [items, list] = useState<Offer[] | null>(null),
    [id, setId] = useState("");
  const [busy, working] = useState(false),
    [receipt, ref] = useState(""),
    [confirmed, confirm] = useState(false),
    [message, notify] = useState(""),
    [code, deliver] = useState("");
  const item = items?.find((i) => i.id === id);
  const [ask, verify] = useState<"withdraw" | "revoke" | null>(null);
  function reset() {
    deliver("");
    notify("");
    ref("");
    confirm(false);
    verify(null);
  }
  async function run(action: "list" | "issue" | "revoke" | "withdraw") {
    if (busy || !key.trim() || !host || (action === "issue" && (!confirmed || !receipt.trim())))
      return;
    working(true);
    notify("");
    deliver("");
    try {
      if (action === "list") {
        const fetched = await offers(host, key.trim());
        list(fetched);
        setId(fetched[0]?.id ?? "");
        reset();
        return;
      }
      const code = await manage(host, key.trim(), id, action, receipt);
      reset();
      if (action === "issue") {
        deliver(code);
        notify(gt`Send this private code to the buyer. It is shown only once.`);
      }
      if (action === "withdraw") {
        list(items?.filter((i) => i.id !== id) ?? []);
        setId("");
        refresh();
        notify(gt`Offer removed from the catalog.`);
      }
      if (action === "revoke") notify(gt`This code can no longer download the package.`);
    } catch (e) {
      notify(
        e instanceof StoreFailure && e.status === 409
          ? gt`A code has already been issued for this payment.`
          : gt`Check the seller key, payment reference and connection.`,
      );
    } finally {
      working(false);
      verify(null);
    }
  }
  return (
    <div className="space-y-5 text-sm">
      <h2 className="text-xl font-semibold">{gt`My listings`}</h2>
      <p className="text-muted-foreground">{host}</p>
      <label className="block space-y-2">
        <span>{gt`Seller key`}</span>
        <Input
          type="password"
          autoComplete="off"
          value={key}
          disabled={busy}
          onChange={(e) => {
            auth(e.target.value);
            list(null);
            reset();
          }}
        />
      </label>
      {!items ? (
        <Button
          disabled={busy || !key.trim()}
          onClick={() => void run("list")}
        >{gt`My listings`}</Button>
      ) : !items.length ? (
        <p>{gt`No listings yet.`}</p>
      ) : (
        <Choice
          label={gt`Choose a listing`}
          options={items.map((x) => ({ id: x.id, name: x.title }))}
          value={id || null}
          onChange={(v) => {
            if (!busy) {
              setId(v);
              reset();
            }
          }}
        />
      )}
      {item && (
        <fieldset className="min-w-0 space-y-4" disabled={busy}>
          <p className="text-muted-foreground">{item.description}</p>
          {item.price.mode !== "free" && (
            <>
              <p>
                {item.price.mode === "monthly" ? gt`Monthly` : gt`One time`} · USD{" "}
                {(item.price.cents / 100).toFixed(2)} · {new URL(item.price.checkout).host}
              </p>
              <label className="block space-y-2">
                <span>{gt`Payment reference, without personal details`}</span>
                <Input
                  value={receipt}
                  maxLength={120}
                  onChange={(e) => {
                    ref(e.target.value);
                    confirm(false);
                    verify(null);
                  }}
                />
              </label>
              <Check
                value={confirmed}
                onChange={confirm}
                label={gt`I verified this payment with my checkout provider.`}
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  disabled={!confirmed || !receipt.trim()}
                  onClick={() => void run("issue")}
                >{gt`Issue access code`}</Button>
                <Button
                  variant="ghost"
                  disabled={!receipt.trim()}
                  onClick={() => verify("revoke")}
                >{gt`Revoke code`}</Button>
              </div>
            </>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => verify("withdraw")}
          >{gt`Unpublish`}</Button>
          {ask && (
            <div className="flex gap-2">
              <Button onClick={() => void run(ask)}>
                {ask === "withdraw" ? gt`Confirm removal` : gt`Confirm revocation`}
              </Button>
              <Button variant="ghost" onClick={() => verify(null)}>{gt`Cancel`}</Button>
            </div>
          )}
        </fieldset>
      )}
      {message && <p role="status">{message}</p>}
      {code && <code className="block select-all rounded-md bg-muted p-3 break-all">{code}</code>}
    </div>
  );
}
