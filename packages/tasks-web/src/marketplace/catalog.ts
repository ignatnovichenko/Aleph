import { useGT } from "gt-react";
import {
  format,
  parsePackage,
  parseOffer,
  parseProduct,
  webUrl,
  maxBytes,
  type Package,
  type Price,
  type Offer,
  type Listing,
} from "./offers.ts";

export function useCatalog() {
  const gt = useGT();
  const analyst = {
    name: gt`Evidence analyst`,
    role: gt`Check facts against primary sources`,
    instructions: gt`List the claims that affect the decision. For each claim cite the exact source and its date. Mark conflicts and missing evidence separately. Return a short note in the owner's language. Do not send anything externally.`,
  };
  const writer = {
    name: gt`Briefing editor`,
    role: gt`Turn findings into a decision brief`,
    instructions: gt`Compare the available options, cost, deadline and risk. Lead with the decision required, then explain its consequences. Identify uncertain figures and avoid publishing the draft.`,
  };
  const reviewer = {
    name: gt`Independent reviewer`,
    role: gt`Challenge a recommendation`,
    instructions: gt`Read the request and original sources. Derive a conclusion independently. Compare with the draft only after that. Flag problems that could change the decision and cite the relevant source. Never approve on behalf of the owner.`,
  };
  const builtin = (
    id: string,
    title: string,
    description: string,
    product: Package["product"],
  ): Listing => ({
    id,
    title,
    description,
    product,
    kind: product.kind,
    price: { mode: "free" },
    author: "Lab One",
  });
  return [
    builtin(
      "proposal",
      gt`Client proposal`,
      gt`Turn a request and approved terms into a proposal ready for review.`,
      {
        kind: "workspace",
        crew: { members: [analyst, writer], assignments: [0, 1] },
        steps: [
          {
            name: gt`Check the commitments`,
            role: analyst.name,
            instruction: gt`Compare the request with the current price list, delivery dates and applicable conditions. List anything the team has not confirmed.`,
            inputs: gt`Customer request and approved terms`,
            checks: gt`Every promise has a source and an owner.`,
            stopWhen: gt`Price or delivery dates conflict.`,
          },
          {
            name: gt`Prepare the proposal`,
            role: writer.name,
            instruction: gt`Explain the proposed result, price and timeline. Separate agreed terms from open questions and leave the document in draft.`,
            inputs: gt`Verified commitments and document template`,
            checks: gt`The draft contains only verified commitments.`,
            stopWhen: gt`Wait for approval before sending anything.`,
          },
        ],
      },
    ),
    builtin("analyst", analyst.name, gt`Find the evidence behind a decision and surface gaps.`, {
      kind: "agent",
      member: analyst,
    }),
    builtin(
      "briefing",
      gt`Decision team`,
      gt`An editor, a researcher and an independent reviewer prepare one recommendation.`,
      {
        kind: "team",
        members: [writer, analyst, reviewer],
        goal: gt`Evaluate a decision and the trade-offs.`,
        outcome: gt`One recommendation with sources, alternatives and unresolved questions.`,
        askBefore: gt`Ask before committing funds, contacting anyone or making an external change.`,
      },
    ),
    builtin(
      "notion",
      gt`Notion connector`,
      gt`Connect to Notion’s hosted MCP server. You sign in with your own account.`,
      { kind: "mcp", name: "notion", url: "https://mcp.notion.com/mcp" },
    ),
    builtin(
      "reviewer",
      reviewer.name,
      gt`Check a finished answer independently before acting on it.`,
      { kind: "agent", member: reviewer },
    ),
    builtin(
      "research",
      gt`Compare suppliers`,
      gt`Prepare a comparable shortlist from several quotes.`,
      {
        kind: "workspace",
        crew: { members: [analyst, reviewer], assignments: [0, 1] },
        steps: [
          {
            name: gt`Normalize the quotes`,
            role: analyst.name,
            instruction: gt`Extract units, delivery terms, recurring charges, support and tax from each quote. Link to the original paragraph.`,
            inputs: gt`Supplier quotes and purchasing requirements`,
            checks: gt`Use the same time period and units for every total.`,
            stopWhen: gt`The available quotes do not cover the same scope.`,
          },
          {
            name: gt`Review the shortlist`,
            role: reviewer.name,
            instruction: gt`Recalculate the totals, identify risks and present the strongest two options with a clear rationale.`,
            inputs: gt`Comparable quotes and the original terms`,
            checks: gt`Verify the total cost, currency and cancellation terms independently.`,
            stopWhen: gt`Leave the purchasing decision to the owner.`,
          },
        ],
      },
    ),
    builtin(
      "github",
      gt`GitHub connector`,
      gt`Add GitHub’s remote MCP server. Review permissions before signing in.`,
      { kind: "mcp", name: "github", url: "https://api.githubcopilot.com/mcp/" },
    ),
  ];
}

export class StoreFailure extends Error {
  constructor(readonly status: number) {
    super(String(status));
  }
}
async function request(
  host: string,
  path: string,
  body?: object,
  key?: string,
): Promise<Record<string, unknown>> {
  const base = webUrl(host, "registry");
  const res = await fetch(base + "/v1/" + path, {
    method: body ? "POST" : "GET",
    referrerPolicy: "no-referrer",
    redirect: "error",
    cache: "no-store",
    credentials: "omit",
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(key ? { Authorization: "Bearer " + key } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(12500),
  });
  if (!res.ok || !res.body) throw new StoreFailure(res.status);
  const reader = res.body.getReader(),
    decoder = new TextDecoder();
  let text = "",
    size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if ((size += value.length) > 2_000_000) {
        await reader.cancel();
        throw new Error("Too large");
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(text + decoder.decode());
}
export async function offers(host: string, key?: string): Promise<Offer[]> {
  const data = await request(host, key ? "mine" : "catalog", key ? {} : undefined, key);
  if (!Array.isArray(data.items) || data.items.length > 200) throw Error("catalog");
  return data.items.map(parseOffer);
}
export async function download(host: string, offer: Offer, code: string) {
  const data = await request(host, "download", { id: offer.id, code: code.trim() });
  const product = parseProduct(data.product);
  if (product.kind !== offer.kind) throw Error("changed");
  return product;
}
export async function publish(host: string, key: string, item: Package, price: Price) {
  return parseOffer(await request(host, "publish", { item, price }, key));
}
export async function manage(
  host: string,
  key: string,
  id: string,
  action: "issue" | "revoke" | "withdraw",
  receipt: string,
) {
  const data = await request(
    host,
    action,
    { id, receipt: receipt.trim(), confirmed: action === "issue" },
    key,
  );
  if (action !== "issue") return "";
  if (typeof data.code !== "string" || !/^[-_a-zA-Z0-9]{43}$/.test(data.code))
    throw Error("invalid code");
  return data.code;
}
export function saveFile(input: Package) {
  const item = parsePackage(input);
  const blob = new Blob([JSON.stringify({ format, item })], { type: "application/json" });
  if (blob.size > maxBytes + 2048) throw Error("size");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = item.title.replace(/[^\p{L}\p{N} _.-]/gu, "_").slice(0, 66) + ".aleph.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
