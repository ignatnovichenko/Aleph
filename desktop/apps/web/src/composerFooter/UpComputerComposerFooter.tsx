import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import { PaperclipIcon, PlusIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { T, useGT } from "gt-react";

import { CompactComposerControlsMenu } from "../components/chat/CompactComposerControlsMenu";
import { ComposerControlIcon, ComposerSelectControl } from "../components/chat/ComposerControl";
import type { RuntimeModeOption } from "../components/chat/ComposerFooterControls";
import { runtimeModeConfig } from "../components/chat/runtimeModeConfig";
import { useComposerMenuProps } from "../components/chat/composerEventScope";
import { useComposerMenuState } from "../components/chat/useComposerMenuState";
import { resolveRestingComposerControlsLayout } from "../components/composerFooterLayout";
import { Select, SelectItem, SelectPopup } from "../components/ui/select";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { observeResize } from "../lib/observeResize";
import { cn } from "../lib/utils";
import { useCompactComposerActionsWidth } from "./compactComposer";
import { measureComposerFooterControls } from "./composerFooterMeasurement";
import {
  COMPOSER_CONTROL_ICON_TRIGGER_CLASS,
  COMPOSER_CONTROL_ROW_CLASS,
  COMPOSER_CONTROL_SEPARATOR_CLASS,
  COMPOSER_CONTROL_TEXT_TRIGGER_CLASS,
  COMPOSER_FOOTER_PADDING_CLASS,
} from "./composerLookStyles";

export interface UpComputerComposerFooterProps {
  /** Upstream's hidden file input and the click that opens it, or null without attachments. */
  attach: { input: ReactNode; open: () => void } | null;
  /**
   * Upstream's model picker, labelled "Provider · Model" by `ComposerFooterModelPicker`. It also
   * carries effort and context, after the model name and in its popup.
   */
  modelPicker: ReactNode;
  /** Upstream's "Open provider settings" control, shown instead of the controls when set. */
  providerUnavailableControl: ReactNode;
  providerManagesAccess?: boolean;
  runtimeMode: RuntimeMode;
  runtimeModeOptions: ReadonlyArray<RuntimeModeOption>;
  onRuntimeModeChange: (mode: RuntimeMode) => void;
  /** Upstream's context ring and send, stop and queue actions. */
  primaryActions: ReactNode;
  /** The compact row (`isComposerCompact`): only the paperclip and actions show, over the prompt. */
  compact?: boolean;
  className?: string | undefined;
}

/**
 * The compact row keeps the footer laid out at its full width, so folding is
 * already measured when it expands, and lays it over the prompt: everything
 * but the paperclip and the actions is hidden and lets clicks reach the prompt.
 */
const COMPACT_FOOTER_CLASS =
  "pointer-events-none absolute inset-px z-10 px-2.25 pb-0 dark:px-2.25 dark:pb-0 [&_[data-chat-composer-footer-controls]>*:not([data-composer-footer-attach])]:invisible [&_[data-composer-footer-attach]]:pointer-events-auto [&_[data-chat-composer-actions]]:pointer-events-auto";

const ICON_ONLY_BLOCK_CLASS =
  "[&_[data-composer-control-label]]:pointer-events-none [&_[data-composer-control-label]]:invisible [&_[data-composer-control-label]]:absolute [&_[data-composer-control-label]]:w-max [&_[data-composer-control-label]]:max-w-none [&_[data-composer-control-compact-icon]]:[visibility:inherit] [&_[data-composer-control-compact-icon]]:relative";

function FooterSeparator() {
  if (import.meta.env.VITE_ALEPH_DISTRIBUTION === "1") return null;
  return (
    <span
      aria-hidden="true"
      data-composer-footer-separator=""
      className={COMPOSER_CONTROL_SEPARATOR_CLASS}
    />
  );
}

/** V1's paperclip: opens upstream's file input and keeps the prompt focused. */
function AttachControl(props: { open: () => void }) {
  const gt = useGT();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            data-composer-footer-attach=""
            data-track="composer.attach"
            aria-label={gt`Attach files`}
            className={COMPOSER_CONTROL_ICON_TRIGGER_CLASS}
            onPointerDown={(event) => event.preventDefault()}
            onClick={props.open}
          />
        }
      >
        {import.meta.env.VITE_ALEPH_DISTRIBUTION === "1" ? (
          <PlusIcon aria-hidden="true" className="size-5" strokeWidth={1.6} />
        ) : (
          <PaperclipIcon aria-hidden="true" className="size-4" />
        )}
      </TooltipTrigger>
      <TooltipPopup side="top">
        <T>Attach files</T>
      </TooltipPopup>
    </Tooltip>
  );
}

/**
 * Fit the controls into their row: measure natural widths, then drop trailing
 * labels and move trailing blocks into the overflow menu, as V1's footer did.
 */
interface ComposerFooterControlsLayout {
  readonly hiddenCount: number;
  readonly iconOnlyCount: number;
}

function measureFooterRow(
  row: HTMLDivElement,
  setLayout: (
    update: (current: ComposerFooterControlsLayout) => ComposerFooterControlsLayout,
  ) => void,
) {
  const measurement = measureComposerFooterControls(row);
  setLayout((current) => {
    const next = resolveRestingComposerControlsLayout({
      ...measurement,
      hostWidth: row.clientWidth,
      previous: { ...current, visible: true },
    });
    const iconOnlyCount = next.iconOnlyCount ?? 0;
    return next.hiddenCount === current.hiddenCount && iconOnlyCount === current.iconOnlyCount
      ? current
      : { hiddenCount: next.hiddenCount, iconOnlyCount };
  });
}

function useComposerFooterControlsLayout() {
  const [layout, setLayout] = useState<ComposerFooterControlsLayout>({
    hiddenCount: 0,
    iconOnlyCount: 0,
  });

  // Measure on attachment before the first paint, including in pop-out windows.
  const [attachRow] = useState(() => (row: HTMLDivElement | null) => {
    if (!row) return;
    const fonts = row.ownerDocument.fonts;
    const measure = () => measureFooterRow(row, setLayout);
    let stopObserving = () => {};
    const observeControls = () => {
      stopObserving();
      stopObserving = observeResize(
        [
          row,
          ...row.querySelectorAll<HTMLElement>(
            "[data-composer-footer-block], [data-composer-control-label], [data-chat-provider-model-picker-label]",
          ),
        ],
        measure,
      );
      measure();
    };
    observeControls();
    const mutations = new MutationObserver(observeControls);
    mutations.observe(row, { childList: true, subtree: true, characterData: true });
    fonts?.addEventListener("loadingdone", measure);
    return () => {
      stopObserving();
      mutations.disconnect();
      fonts?.removeEventListener("loadingdone", measure);
    };
  });

  return { attachRow, ...layout };
}

/** Keep the same icon and restrictions in the menu and its compact trigger. */
function AccessControl(props: {
  runtimeMode: RuntimeMode;
  options: ReadonlyArray<RuntimeModeOption>;
  hidden: boolean;
  onChange: (mode: RuntimeMode) => void;
}) {
  const gt = useGT();
  const floatingLayerProps = useComposerMenuProps();
  const [open, setOpen] = useComposerMenuState(props.hidden);
  const option = props.options.find((candidate) => candidate.mode === props.runtimeMode);
  const label = option?.label ?? props.runtimeMode;
  const Icon = option?.icon ?? runtimeModeConfig[props.runtimeMode].icon;
  // Both stay mounted: the footer's measurement reads the label's width while
  // the selected mode icon stands in for it (`data-composer-block-icon-only`).
  return (
    <Tooltip>
      <Select
        open={open}
        onOpenChange={setOpen}
        value={props.runtimeMode}
        onValueChange={(value) => {
          if (value) props.onChange(value);
        }}
      >
        <TooltipTrigger
          render={
            <ComposerSelectControl
              className={COMPOSER_CONTROL_TEXT_TRIGGER_CLASS}
              data-composer-shortcut="composer.mode"
              data-composer-footer-access={props.runtimeMode}
              aria-label={gt`Access: ${{ mode: label }}`}
              data-track="composer.runtime_mode"
            />
          }
        >
          <span
            data-composer-control-compact-icon
            className="pointer-events-none invisible absolute"
          >
            <ComposerControlIcon icon={Icon} />
          </span>
          <span data-composer-control-label>{label}</span>
        </TooltipTrigger>
        <SelectPopup alignItemWithTrigger={false} {...floatingLayerProps}>
          {props.options.map((candidate) => {
            const OptionIcon = candidate.icon;
            return (
              <SelectItem
                key={candidate.mode}
                value={candidate.mode}
                disabled={candidate.disabledReason !== undefined}
                hideIndicator
                className="min-w-64"
              >
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                    <OptionIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    {candidate.label}
                  </span>
                  <span className="text-muted-foreground text-xs leading-4">
                    {candidate.disabledReason ?? candidate.description}
                  </span>
                </div>
              </SelectItem>
            );
          })}
        </SelectPopup>
      </Select>
      <TooltipPopup side="top">
        {option?.disabledReason ?? option?.description ?? label}
      </TooltipPopup>
    </Tooltip>
  );
}

type FooterBlockId = "access";

/** Keep separators with their controls so they disappear on overflow. */
export function UpComputerComposerFooter(props: UpComputerComposerFooterProps) {
  const aleph = import.meta.env.VITE_ALEPH_DISTRIBUTION === "1";
  const { attachRow, hiddenCount, iconOnlyCount } = useComposerFooterControlsLayout();
  const [actions, setActions] = useState<HTMLDivElement | null>(null);
  useCompactComposerActionsWidth(actions, props.compact === true);
  // Keep the full-access warning visible when there is room.
  const blocks: FooterBlockId[] = props.providerManagesAccess ? [] : ["access"];
  const hiddenBlocks = new Set(blocks.slice(Math.max(0, blocks.length - hiddenCount)));
  const renderBlock = (id: FooterBlockId, content: ReactNode) => {
    const index = blocks.indexOf(id);
    const hidden = hiddenBlocks.has(id);
    const iconOnly =
      index >= blocks.length - iconOnlyCount || (aleph && props.runtimeMode !== "full-access");
    return (
      <div
        data-composer-footer-block={id}
        data-composer-block-icon-only={iconOnly ? "true" : "false"}
        aria-hidden={hidden || undefined}
        inert={hidden || undefined}
        className={cn(
          "flex w-max min-w-max shrink-0 items-center gap-0.5",
          hidden && "pointer-events-none invisible absolute",
          iconOnly && ICON_ONLY_BLOCK_CLASS,
        )}
      >
        {content}
      </div>
    );
  };

  return (
    <div
      data-chat-composer-footer="true"
      data-composer-footer-surface="upcomputer"
      data-composer-footer-compact={props.compact ? "true" : undefined}
      className={cn(
        "flex min-w-0 flex-nowrap items-center justify-between gap-2",
        COMPOSER_FOOTER_PADDING_CLASS,
        props.className,
        props.compact && COMPACT_FOOTER_CLASS,
      )}
    >
      <div
        ref={attachRow}
        data-chat-composer-controls="left"
        data-chat-composer-footer-controls="true"
        className={COMPOSER_CONTROL_ROW_CLASS}
      >
        {props.providerUnavailableControl ?? (
          <>
            {props.attach ? (
              <>
                {props.attach.input}
                <AttachControl open={props.attach.open} />
                <FooterSeparator />
              </>
            ) : null}
            {aleph ? null : props.modelPicker}
            {!props.providerManagesAccess &&
              renderBlock(
                "access",
                <>
                  <FooterSeparator />
                  <AccessControl
                    runtimeMode={props.runtimeMode}
                    options={props.runtimeModeOptions}
                    hidden={hiddenBlocks.has("access")}
                    onChange={props.onRuntimeModeChange}
                  />
                </>,
              )}
            {!props.providerManagesAccess && (
              <div
                data-composer-footer-overflow
                aria-hidden={hiddenBlocks.size === 0 || undefined}
                inert={hiddenBlocks.size === 0 || undefined}
                className={cn(
                  "flex shrink-0 items-center gap-0.5",
                  hiddenBlocks.size === 0 && "pointer-events-none invisible absolute",
                )}
              >
                <FooterSeparator />
                <CompactComposerControlsMenu
                  runtimeMode={props.runtimeMode}
                  runtimeModeOptions={props.runtimeModeOptions}
                  showPermissions
                  hidden={hiddenBlocks.size === 0}
                  triggerClassName={COMPOSER_CONTROL_ICON_TRIGGER_CLASS}
                  onRuntimeModeChange={props.onRuntimeModeChange}
                />
              </div>
            )}
            {aleph ? props.modelPicker : null}
          </>
        )}
      </div>
      <div
        ref={setActions}
        data-chat-composer-actions="right"
        data-chat-composer-transition-actions="true"
        className="flex shrink-0 flex-nowrap items-center justify-end gap-2"
      >
        {props.primaryActions}
      </div>
    </div>
  );
}
