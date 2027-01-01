import { namedRows } from "../aleph/namedRows.ts";
import { SharedTooltipTrigger } from "../../../../apps/web/src/components/ui/shared-tooltip.tsx";
import { useWorkChoice, useWorkScroll } from "../aleph/WorkPosition.tsx";
import { quickLook } from "../aleph/QuickLook.tsx";
import { useEffect, useRef, useState } from "react";
import { useGT } from "gt-react";
import * as Schema from "effect/Schema";
import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  ChevronRightIcon,
  CloudIcon,
  DownloadIcon,
  LayersIcon,
  PlugIcon,
  PlusIcon,
  UploadIcon,
  UsersRoundIcon,
} from "lucide-react";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Input } from "../../../../apps/web/src/components/ui/input.tsx";
import { useLocalStorage } from "../../../../apps/web/src/hooks/useLocalStorage.ts";
import { readLocalApi } from "../../../../apps/web/src/localApi.ts";
import { BotAvatar } from "../bots/botData.tsx";
import { useTasksWebAccess } from "../environmentApi.ts";
import { Contents, Install, type StoreContext } from "./Install.tsx";
import { Publish, Seller } from "./Publish.tsx";
import { useCatalog, download, offers, StoreFailure } from "./catalog.ts";
import {
  decodeFile,
  maxBytes,
  webUrl,
  kinds,
  type Listing,
  type Price,
  type Kind,
} from "./offers.ts";

function Mark({ entry }: { entry: Listing }) {
  if (entry.kind === "agent")
    return (
      <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted/60">
        <BotAvatar
          id={entry.id}
          appearance={
            entry.id === "analyst"
              ? { color: "purple", shape: "diamond", accessory: "none" }
              : { color: "teal", shape: "drop", accessory: "none" }
          }
          state="idle"
          size={27}
        />
      </div>
    );
  const Icon =
    entry.kind === "team" ? UsersRoundIcon : entry.kind === "mcp" ? PlugIcon : LayersIcon;
  const color =
    entry.kind === "team"
      ? "bg-orange-500/10 text-orange-600 dark:text-orange-400"
      : entry.kind === "mcp"
        ? "bg-muted text-foreground/80"
        : entry.id === "research"
          ? "bg-violet-500/10 text-violet-500"
          : "bg-blue-500/10 text-blue-500";
  return (
    <div className={"flex size-10 shrink-0 items-center justify-center rounded-xl " + color}>
      <Icon className="size-[21px] stroke-[1.7]" />
    </div>
  );
}
function PriceTag({ price }: { price: Price }) {
  const gt = useGT();
  return (
    <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-[12px] font-medium tabular-nums">
      {price.mode === "free"
        ? gt`Free`
        : new Intl.NumberFormat(undefined, {
            style: "currency",
            currency: "USD",
            minimumFractionDigits: 0,
            maximumFractionDigits: 2,
          }).format(price.cents / 100)}
      {price.mode === "monthly" && " / " + gt`month`}
    </span>
  );
}
// A listing from a registry stays a listing until a person asks to
// download it. Previewing it never contacts a seller or runs a connector.
function Summary({ entry, host }: { entry: Listing; host: string }) {
  const gt = useGT();
  const product = entry.product;
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <Mark entry={entry} />
        <div className="min-w-0 flex-1 text-[13px]">
          <p dir="auto" className="font-medium wrap-anywhere">
            {entry.author}
          </p>
          <p dir="auto" className="text-xs wrap-anywhere text-muted-foreground">
            {product ? gt`Local package` : host}
          </p>
        </div>
        <PriceTag price={entry.price} />
      </div>
      <p className="text-sm leading-6 wrap-anywhere" dir="auto">
        {entry.description}
      </p>
      {product ? (
        <Contents product={product} />
      ) : (
        <p className="border-t pt-3 text-xs leading-5 text-muted-foreground">{gt`Open the listing to download and review its contents.`}</p>
      )}
    </div>
  );
}
function Ingredients({ entry }: { entry: Listing }) {
  const gt = useGT(),
    p = entry.product;
  if (!p) return null;
  const detail =
    p.kind === "workspace"
      ? gt`Steps` +
        " · " +
        p.steps.length +
        (p.crew ? "   /   " + gt`Agents` + " · " + p.crew.members.length : "")
      : p.kind === "team"
        ? gt`Agents` + " · " + p.members.length
        : p.kind === "mcp"
          ? new URL(p.url).hostname
          : p.member.role;
  const crew = p.kind === "workspace" ? p.crew?.members : p.kind === "team" ? p.members : undefined;
  return (
    <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
      {crew && (
        <span className="flex -space-x-1.5" aria-hidden>
          {namedRows(crew.slice(0, 4)).map(({ value: person, key }) => (
            <span
              className="grid size-5 place-items-center rounded-full bg-background ring-1 ring-border"
              key={key}
            >
              <BotAvatar appearance={null} id={"store:" + person.name} size={14} state="idle" />
            </span>
          ))}
        </span>
      )}
      <span className="min-w-0 flex-1 truncate tabular-nums" dir="auto">
        {detail}
      </span>
    </span>
  );
}
function Detail({ host, offer, context }: { host: string; offer: Listing; context: StoreContext }) {
  const gt = useGT();
  const [product, put] = useState(offer.product),
    [code, enter] = useState(""),
    [busy, wait] = useState(false),
    [error, notify] = useState("");
  const price = offer.price;
  const load = async () => {
    wait(true);
    notify("");
    try {
      const item = await download(host, offer, code);
      put(item);
      enter("");
    } catch (e) {
      notify(
        e instanceof StoreFailure && e.status === 403
          ? gt`This access code is invalid or has expired. Contact the seller.`
          : gt`Could not retrieve this package. Refresh the store and try again.`,
      );
    } finally {
      wait(false);
    }
  };
  return (
    <section className="space-y-5">
      <header className="flex items-start gap-3">
        <Mark entry={offer} />
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold wrap-anywhere">{offer.title}</h2>
          <p className="text-[13px] text-muted-foreground">
            {offer.author} · {offer.product ? gt`Local package` : host}
          </p>
        </div>
        <PriceTag price={price} />
      </header>
      <p className="text-sm leading-relaxed wrap-anywhere">{offer.description}</p>
      {product ? (
        <Install context={context} title={offer.title} product={product} />
      ) : (
        <>
          {price.mode !== "free" && (
            <div className="space-y-4 border-y py-5 text-sm">
              <p>{gt`The seller handles payment, billing and refunds. Confirm the price and subscription terms on their checkout page. The seller sends your access code after verifying payment.`}</p>
              {price.mode === "monthly" && (
                <p className="text-muted-foreground">{gt`Each monthly payment gives one month of downloads from the date the code is issued. Installed copies remain available. Cancel with the seller.`}</p>
              )}
              <Button
                onClick={() =>
                  void readLocalApi()
                    ?.shell.openExternal(price.checkout)
                    .catch(() => notify(gt`Could not open this link.`))
                }
              >
                {gt`Open checkout`} · {new URL(price.checkout).host}
                <ArrowUpRightIcon />
              </Button>
              <label className="block space-y-2">
                <span>{gt`Access code from the seller`}</span>
                <Input
                  type="password"
                  autoComplete="off"
                  value={code}
                  maxLength={100}
                  onChange={(e) => enter(e.target.value)}
                />
              </label>
            </div>
          )}
          <Button
            variant={price.mode === "free" ? "default" : "outline"}
            disabled={busy || (price.mode !== "free" && !code.trim())}
            onClick={() => void load()}
          >
            <DownloadIcon />
            {gt`Get package for review`}
          </Button>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </>
      )}
    </section>
  );
}
type View = "home" | "connect" | "seller" | "publish" | Listing;
export default function Store({ context, search }: { context: StoreContext; search: string }) {
  const gt = useGT();
  const builtin = useCatalog();
  const canEdit = useTasksWebAccess(context.environmentId).canMutateAgents;
  const labels = { workspace: gt`Workspaces`, agent: gt`Agents`, team: gt`Teams`, mcp: "MCP" };
  const [tab, go] = useState<View>("home"),
    [filter, pick] = useWorkChoice<Kind | "all">("store:kind", "all");
  const [viewHost, at] = useState("");
  const scroll = useWorkScroll(
    typeof tab === "string" ? "store:" + tab : "store:package:" + tab.id,
  );
  const [storedHost, setHost] = useLocalStorage("aleph:marketplace:host", "", Schema.String);
  let host = "";
  if (storedHost) {
    try {
      host = webUrl(storedHost, "registry");
    } catch {
      // Ignore invalid or obsolete endpoints and keep the built-in catalog available.
    }
  }
  const [address, change] = useState(host),
    [catalog, display] = useState<{ host: string; entries: Listing[]; cycle: number } | null>(null);
  const [error, warn] = useState(""),
    [busy, wait] = useState(false),
    [cycle, refresh] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const [connected, showConnected] = useState(false);
  const show = (v: View) => {
    if (typeof v === "object") at(host);
    go(v);
    warn("");
  };
  const [backLink, origin] = useState<"publish" | "home">("home");
  const connect = () => {
    origin(tab === "publish" ? "publish" : "home");
    change(host);
    show("connect");
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- invalidate a remote catalog and discard the response when the user changes marketplace.
  useEffect(() => {
    let active = true;
    if (!host) return;
    void offers(host).then(
      (entries) => {
        if (active) display({ host, entries, cycle });
      },
      () => {
        if (active) display({ host: "", entries: [], cycle });
      },
    );
    return () => {
      active = false;
    };
  }, [host, cycle]);
  async function link() {
    wait(true);
    warn("");
    try {
      const url = webUrl(address, "registry");
      const result = await offers(url);
      display({ host: url, entries: result, cycle });
      setHost(url);
      show(backLink);
      showConnected(true);
    } catch {
      warn(
        gt`Could not connect. Enter an Aleph store HTTPS address or http://127.0.0.1:7731 for a local store.`,
      );
    } finally {
      wait(false);
    }
  }
  async function file(f: File) {
    try {
      if (f.size > maxBytes + 2048) throw Error();
      const pkg = decodeFile(await f.text());
      show({
        ...pkg,
        id: "import",
        author: gt`Imported file`,
        price: { mode: "free" },
        kind: pkg.product.kind,
      });
    } catch {
      warn(
        gt`Choose an Aleph store package without credentials, private paths or unsupported fields.`,
      );
    }
  }
  const remote = catalog?.host === host ? (catalog?.entries ?? []) : [];
  const found = [...remote, ...builtin].filter((o) =>
    [
      o.title,
      o.description,
      o.author,
      labels[o.kind],
      ...(o.product?.kind === "workspace"
        ? o.product.steps.flatMap((s) => [s.name, s.role])
        : o.product?.kind === "team"
          ? o.product.members.flatMap((m) => [m.role, m.name])
          : []),
    ]
      .join(" ")
      .toLocaleLowerCase()
      .includes(search.trim().toLocaleLowerCase()),
  );
  const visible = found.filter((o) => filter === "all" || filter === o.kind);
  const content =
    typeof tab === "object" ? (
      !tab.product && viewHost !== host ? (
        <p
          role="alert"
          className="text-sm text-muted-foreground"
        >{gt`The store changed. Return to the catalog and reopen this listing.`}</p>
      ) : (
        <Detail host={viewHost} offer={tab} context={context} />
      )
    ) : tab === "publish" ? (
      <Publish
        context={context}
        host={host}
        labels={labels}
        connect={connect}
        onPublished={(item) => {
          refresh((n) => n + 1);
          display({
            host,
            cycle: cycle + 1,
            entries: [item, ...remote.filter((x) => x.id !== item.id)],
          });
          pick("all");
          show(item);
        }}
      />
    ) : tab === "seller" ? (
      <Seller host={host} refresh={() => refresh((n) => n + 1)} />
    ) : tab === "connect" ? (
      <div className="space-y-4 text-sm">
        <h2 className="text-xl font-semibold">{gt`Connect store`}</h2>
        <p className="text-muted-foreground">{gt`Built-in products and package files work offline. To share listings across devices, enter your store operator’s address. Only connect to a store you trust.`}</p>
        <label className="block space-y-2">
          <span>{gt`Store address`}</span>
          <Input
            type="url"
            disabled={busy}
            placeholder="https://store.example.com"
            value={address}
            onChange={(e) => change(e.target.value)}
          />
        </label>
        <div className="flex gap-2">
          <Button
            disabled={busy || !address.trim()}
            onClick={() => void link()}
          >{gt`Connect`}</Button>
          {!!host && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                setHost("");
                change("");
                show("home");
                showConnected(false);
              }}
            >{gt`Disconnect`}</Button>
          )}
        </div>
        <p className="text-[13px] text-muted-foreground">{gt`The registry provides listings, seller keys and access codes. Your model credentials and project files stay on this device.`}</p>
      </div>
    ) : null;
  return (
    <div
      ref={scroll}
      className="aleph-surface aleph-scroll min-h-0 flex-1 overflow-y-auto px-4 pb-12 sm:px-6"
      key={host + ":" + (typeof tab === "object" ? tab.id : tab)}
    >
      <div
        className={
          "aleph-reveal mx-auto space-y-5 pt-4 " + (tab === "home" ? "max-w-4xl" : "max-w-2xl")
        }
      >
        {tab === "home" ? (
          <>
            <header className="flex flex-wrap items-center gap-2">
              <div className="me-auto flex items-center gap-2">
                <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">{gt`Beta`}</span>
                <Button size="sm" variant="ghost" onClick={connect}>
                  <CloudIcon />
                  {host ? new URL(host).hostname : gt`Connect store`}
                </Button>
              </div>
              {canEdit && !!host && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => show("seller")}
                >{gt`My listings`}</Button>
              )}
              <input
                ref={input}
                hidden
                type="file"
                accept=".json,application/json"
                onChange={(e) => {
                  const f = e.currentTarget.files?.[0];
                  e.currentTarget.value = "";
                  if (f) void file(f);
                }}
              />
              <Button variant="outline" size="sm" onClick={() => input.current?.click()}>
                <UploadIcon />
                {gt`Import package`}
              </Button>
              {canEdit && (
                <Button size="sm" onClick={() => show("publish")}>
                  <PlusIcon />
                  {gt`Publish`}
                </Button>
              )}
            </header>
            <div className="aleph-scroll flex items-center gap-1 overflow-x-auto border-b pb-2.5">
              {(["all", ...kinds] as const).map((k) => (
                <Button
                  aria-pressed={filter === k}
                  key={k}
                  size="sm"
                  variant={filter === k ? "secondary" : "ghost"}
                  onClick={() => pick(k)}
                >
                  {k === "all" ? gt`All` : labels[k]}
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {k === "all" ? found.length : found.filter((o) => o.kind === k).length}
                  </span>
                </Button>
              ))}
              {host && (
                <Button
                  className="ms-auto"
                  size="sm"
                  variant="ghost"
                  onClick={() => refresh((n) => n + 1)}
                >{gt`Refresh store`}</Button>
              )}
            </div>
            {host && catalog?.cycle === cycle && catalog.host === "" && (
              <p className="text-sm text-muted-foreground">{gt`The shared store is offline. Built-in packages are still available.`}</p>
            )}
            {connected && host === catalog?.host && (
              <p className="text-xs text-muted-foreground">
                {gt`Connected`} · {host}
              </p>
            )}
            <div className="@container">
              <div className="grid gap-x-8 gap-y-0 @2xl:grid-cols-2">
                {visible.map((entry) => (
                  <button
                    type="button"
                    className="aleph-row group flex min-w-0 gap-3.5 rounded-xl border-b border-border/45 px-2 py-4 text-start hover:bg-foreground/[0.035] focus-visible:ring-1 focus-visible:ring-ring"
                    key={(entry.product ? "local" : "remote") + entry.id}
                    {...quickLook({
                      kind: "resource",
                      id: "store:" + (entry.product ? "local" : host) + ":" + entry.id,
                      title: entry.title,
                      version: JSON.stringify([
                        entry.title,
                        entry.description,
                        entry.price,
                        entry.author,
                      ]),
                      caption: labels[entry.kind],
                      preview: <Summary entry={entry} host={host} />,
                      action: gt`Open listing`,
                      open: () => show(entry),
                    })}
                    onClick={() => show(entry)}
                  >
                    <Mark entry={entry} />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-baseline gap-1.5">
                        <SharedTooltipTrigger
                          label={entry.title}
                          render={
                            <span className="line-clamp-2 min-w-0 flex-1 text-[15px] font-medium leading-5 tracking-tight">
                              {entry.title}
                            </span>
                          }
                        />
                        <PriceTag price={entry.price} />
                      </div>
                      <p className="line-clamp-2 text-[13px] leading-5 text-muted-foreground wrap-anywhere">
                        {entry.description}
                      </p>
                      <div className="pt-1">
                        <Ingredients entry={entry} />
                      </div>
                      <div className="flex items-center gap-1.5 pt-1 text-xs text-muted-foreground">
                        <span className="truncate">
                          {entry.author} · {labels[entry.kind]}
                          {!entry.product && " · " + new URL(host).hostname}
                        </span>
                        <ChevronRightIcon className="ms-auto size-3.5 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
            {!visible.length && (
              <div className="flex flex-col items-center gap-3 py-6 text-sm text-muted-foreground">
                <p>{gt`No matches`}</p>
                {filter !== "all" && found.length > 0 && (
                  <Button size="sm" variant="outline" onClick={() => pick("all")}>
                    {gt`Show all`} · {found.length}
                  </Button>
                )}
              </div>
            )}
          </>
        ) : (
          <>
            <Button variant="ghost" disabled={busy} size="sm" onClick={() => show("home")}>
              <ArrowLeftIcon />
              {gt`Store`}
            </Button>
            {content}
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
