import type { ComponentProps } from "react";
import { ChevronDownIcon } from "lucide-react";
import { useGT } from "gt-react";

import { ProviderModelPicker } from "../components/chat/ProviderModelPicker";
import { productSurface } from "../product/productFlags";
import { cn } from "../lib/utils";
import { composerModelPickerLabel } from "./composerFooterSurface";
import { COMPOSER_MODEL_PICKER_TRIGGER_CLASS } from "./composerLookStyles";

/** Keep upstream's multi-model label. A single model includes its provider. */
export function ComposerFooterModelPicker(props: ComponentProps<typeof ProviderModelPicker>) {
  const gt = useGT();
  if (productSurface("composerFooter") !== "upcomputer") return <ProviderModelPicker {...props} />;
  const label = props.selectedModels === undefined ? composerModelPickerLabel(props, gt) : null;
  return (
    <ProviderModelPicker
      {...props}
      // Keep the popup anchored on the fixed edge of its trigger.
      popupAlign={import.meta.env.VITE_ALEPH_DISTRIBUTION === "1" ? "end" : "start"}
      {...(label === null ? {} : { triggerLabel: label })}
      triggerSuffix={
        import.meta.env.VITE_ALEPH_DISTRIBUTION === "1" ? (
          <>
            {props.triggerSuffix}
            <ChevronDownIcon
              aria-hidden="true"
              className="size-3.5 shrink-0 text-muted-foreground"
              strokeWidth={1.7}
            />
          </>
        ) : (
          props.triggerSuffix
        )
      }
      triggerClassName={cn(COMPOSER_MODEL_PICKER_TRIGGER_CLASS, props.triggerClassName, "ms-0")}
    />
  );
}
