import { useState } from "react";
import { useGT } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import type { WorkspaceMethod, WorkspaceStage, WorkspaceStep } from "@t3tools/tasks-contracts/v1";
import { DialogPanel } from "../../../../apps/web/src/components/ui/dialog.tsx";
import { Choice } from "./Fields.tsx";

type StarterStage = Omit<WorkspaceStage, "agentId"> & { agentId: null };
export interface WorkspaceStarter {
  readonly name: string;
  readonly steps: readonly (StarterStage | Extract<WorkspaceStep, { kind: "include" }>)[];
}
const stage = (
  content: Omit<StarterStage, "kind" | "agentId" | "templates" | "review" | "stopWhen"> & {
    stopWhen?: string;
    review?: boolean;
  },
): StarterStage => ({
  kind: "stage",
  agentId: null,
  templates: [],
  review: true,
  stopWhen: "",
  ...content,
});

// Starting points are plain, editable methods. No sample customers, files,
// capabilities or preselected people. Includes always use a real shared ID.
function useStarters(shared: string | null) {
  const gt = useGT();
  const documents = gt`Read-only document viewer and spreadsheet tools`;
  const cite = gt`Extract facts and cite the page or row for each one`;
  const table = gt`Spreadsheet tools in read-only mode`;
  const invoice: WorkspaceStarter = {
    name: gt`Invoice reconciliation`,
    steps: [
      stage({
        name: gt`Prepare the ledgers`,
        instruction: gt`List each invoice and payment separately with the original reference, party, currency, amount, date and source. Report unreadable entries instead of filling gaps.`,
        checks: gt`Count rows and total each currency separately. Mark duplicates, refunds and reversals. Keep invoice totals separate from bank movements.`,
        skills: gt`Ledger extraction and duplicate detection`,
        tools: documents,
        example: gt`Reference, counterparty, date, amount, currency, file and row.`,
        review: false,
      }),
      stage({
        name: gt`Match payments to invoices`,
        instruction: gt`Match by reference, payer and currency. Show each allocation with both sources, including split payments. Keep confirmed matches separate from exceptions. Never post entries or initiate payments.`,
        checks: gt`Do not reuse a payment. For each invoice show the amount due, applied payments and remaining balance. Reconcile control totals by currency.`,
        stopWhen: gt`If amounts disagree, evidence is missing or multiple matches are possible, show the disputed rows and ask the owner which allocation to use.`,
        skills: gt`Payment allocation and balance checks`,
        tools: table,
        example: gt`Invoice reference, amount due, bank rows, amount applied, difference, reason for review.`,
      }),
      stage({
        name: gt`Prepare a reconciliation statement`,
        instruction: gt`Prepare a draft for the owner using only reviewed allocations. List matched and outstanding amounts by currency with references to both ledgers. Keep unresolved items separate.`,
        checks: gt`Recalculate totals and make sure every approved allocation appears once. Do not send the statement or change accounting records.`,
        skills: gt`Control totals and exception reporting`,
        tools: table,
        example: gt`Currency, invoiced, applied, outstanding, unmatched payments and sources.`,
      }),
    ],
  };
  const authority: WorkspaceStarter = {
    name: gt`Authority to act`,
    steps: [
      stage({
        name: gt`Verify representation`,
        instruction: gt`Identify each party, representative, proposed act and supporting authority from the supplied records. Quote the clause that establishes the scope of authority. Separate facts from questions for counsel.`,
        checks: gt`Compare identifiers, signatories, dates, expiry, transaction limits, delegation rights and required consents. State the date of the evidence and any limits on verification.`,
        stopWhen: gt`Ask counsel if a date, party, signature or permission is missing, inconsistent or outside the documented scope. Cite both sources when they disagree.`,
        skills: gt`Compare mandates, resolutions and powers of attorney`,
        tools: documents,
        example: gt`Representative, authorized act, exact clause, validity, limits and open questions.`,
      }),
    ],
  };
  const preparation = (instruction: string, checks: string) =>
    stage({
      name: gt`Collect the records`,
      instruction,
      checks,
      skills: cite,
      tools: documents,
      example: gt`Record, party, date, page, missing information and who can provide it.`,
      review: false,
    });
  const include = { kind: "include" as const, id: shared ?? "" };
  const housing: WorkspaceStarter = {
    name: gt`Home purchase`,
    steps: [
      preparation(
        gt`Prepare an index of the documents supplied for the sale. List the parties, the property and any missing records for counsel.`,
        gt`Separate originals from drafts. Check document dates, ownership evidence and the parties named in each record.`,
      ),
      include,
      stage({
        name: gt`Check the property details`,
        instruction: gt`Compare the title record, property description and draft agreement. Report the address, registry number, floor area and stated encumbrances with the page for each value.`,
        checks: gt`Compare units and the definition of area before comparing numbers. Show conflicting values side by side. Do not silently select a preferred value.`,
        stopWhen: gt`If the area, address or registration number differs, stop. Ask counsel which source controls and give both file names, pages and values.`,
        skills: gt`Compare property records and units of measure`,
        tools: documents,
        example: gt`Field, registry value and page, draft value and page, difference, question for counsel.`,
      }),
      stage({
        name: gt`Review the terms`,
        instruction: gt`Summarize price, payment dates, transfer, contingencies and approvals. Flag any requested term missing from the source documents.`,
        checks: gt`Compare the payment schedule with the price. Confirm who must act at each step and identify unsupported dates.`,
        skills: cite,
        tools: documents,
        example: gt`Term, agreed wording, evidence and unresolved choices.`,
      }),
      stage({
        name: gt`Draft the agreement`,
        instruction: gt`Prepare a draft for counsel from the supplied template, approved facts and decisions. Keep unknown fields clearly marked. Do not sign, file or send it.`,
        checks: gt`Cross-check party names, authority, property details, amounts, dates and references. Attach a list of any fields counsel must complete.`,
        skills: gt`Draft from a template and cross-check references`,
        tools: documents,
        example: gt`Draft agreement followed by outstanding questions and source references.`,
      }),
    ],
  };
  const insolvency = (business: boolean): WorkspaceStarter => ({
    name: business ? gt`Corporate insolvency` : gt`Personal insolvency`,
    steps: [
      preparation(
        business
          ? gt`List the company records, directors, resolutions and creditor statements provided for preliminary review.`
          : gt`Index personal debt records, creditor statements, property and income evidence provided for preliminary review.`,
        business
          ? gt`Verify the entity identifier, document dates, reporting period and the source of each balance.`
          : gt`Check identity and statement dates. Distinguish the individual's obligations from joint and disputed debts.`,
      ),
      include,
      stage({
        name: gt`Prepare the case summary`,
        instruction: business
          ? gt`Prepare a draft schedule of corporate debts, securities and disputes. Separate company obligations from guarantees by individuals.`
          : gt`Prepare a draft schedule of debts, assets and disputed balances. Separate personal, joint and guaranteed obligations.`,
        checks: gt`Compare dates and currencies, flag duplicate claims, and provide a source for each balance. Present uncertainties for legal review. Do not file documents.`,
        stopWhen: gt`Escalate conflicting balances, unsupported claims or missing authority to counsel with references.`,
        skills: cite,
        tools: documents,
        example: gt`Claimant, basis, balance, date, source, dispute and requested evidence.`,
      }),
    ],
  });
  return { invoice, authority, services: [housing, insolvency(false), insolvency(true)] };
}

export function WorkspaceStarters({
  methods,
  open,
}: {
  readonly methods: readonly WorkspaceMethod[];
  readonly open: (starter: WorkspaceStarter | null) => void;
}) {
  const gt = useGT();
  const [chosen, setChosen] = useState<string | null>(null);
  const shared = methods.find((m) => m.id === chosen);
  const { invoice, authority, services } = useStarters(shared?.id ?? null);
  const row = (item: WorkspaceStarter | null, subtitle: string, disabled = false) => (
    <button
      key={item?.name ?? "empty"}
      type="button"
      disabled={disabled}
      onClick={() => open(item)}
      className="flex items-center justify-between gap-2 rounded-md p-2 text-start hover:bg-accent disabled:opacity-50 focus-visible:outline-ring"
    >
      <span className="min-w-0">
        <span className="block font-medium">{item?.name ?? gt`Start from scratch`}</span>
        <span className="block text-xs text-muted-foreground">{subtitle}</span>
      </span>
      <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );
  return (
    <DialogPanel className="space-y-4 text-sm">
      <p className="text-xs text-muted-foreground">{gt`Choose a starting point, edit the steps and assign your own bots before saving.`}</p>
      <div className="flex flex-col divide-y">
        {row(null, gt`Define your own steps and review rules.`)}
        {row(invoice, gt`Prepare two ledgers, investigate differences and draft a statement.`)}
        {row(authority, gt`Save this check once and include it in multiple services.`)}
      </div>
      <div className="space-y-2 border-t pt-3">
        <h3 className="font-medium">{gt`Services with a shared check`}</h3>
        <p className="text-xs text-muted-foreground">{gt`Save the authority check first or choose an existing workspace. Each service links to the same method. Your case documents stay separate.`}</p>
        {methods.length ? (
          <Choice
            label={gt`Choose the shared check`}
            value={shared?.id ?? null}
            options={methods.map((m) => ({ id: m.id, name: m.name + " · v" + m.version }))}
            onChange={setChosen}
          />
        ) : null}
        <div className="flex flex-col divide-y">
          {services.map((service) =>
            row(
              service,
              service.steps
                .map((s) => (s.kind === "stage" ? s.name : (shared?.name ?? authority.name)))
                .join(" → "),
              !shared,
            ),
          )}
        </div>
      </div>
    </DialogPanel>
  );
}
