import { useEffect, useRef, useState, type RefObject } from "react";
import { useGT } from "gt-react";
import { SearchIcon, XIcon } from "lucide-react";
import { Kbd } from "../../../../apps/web/src/components/ui/kbd.tsx";
import { Skeleton } from "../../../../apps/web/src/components/ui/skeleton.tsx";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  Popover,
  PopoverPopup,
  PopoverTrigger,
} from "../../../../apps/web/src/components/ui/popover.tsx";

type SearchProps = { query: string; search: (value: string) => void };
function SearchBox({
  query,
  search,
  field,
  dismiss,
}: { field: RefObject<HTMLInputElement | null>; dismiss?: () => void } & SearchProps) {
  const gt = useGT();
  return (
    <div
      role="search"
      data-work-search={dismiss ? "sheet" : "field"}
      className={
        dismiss
          ? "flex h-10 items-center gap-2 px-2.5 text-muted-foreground"
          : "group/search flex h-7 w-44 min-w-24 items-center gap-1.5 rounded-lg bg-muted/60 px-2 text-muted-foreground ring-foreground/10 focus-within:bg-background focus-within:ring-1 @max-[38rem]/tasks-header:hidden"
      }
    >
      <label className="flex min-w-0 flex-1 items-center gap-1.5">
        <SearchIcon className="size-3.5 shrink-0" />
        <input
          ref={field}
          type="search"
          aria-keyshortcuts="/"
          aria-label={gt`Search`}
          value={query}
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              if (query) search("");
              else if (dismiss) dismiss();
              else e.currentTarget.blur();
            } else if (e.key === "Enter" && dismiss) {
              e.preventDefault();
              dismiss();
            }
          }}
          placeholder={gt`Search`}
          className="w-full min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none [&::-webkit-search-cancel-button]:hidden"
        />
      </label>
      {query ? (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={gt`Clear search`}
          onClick={() => {
            search("");
            field.current?.focus();
          }}
        >
          <XIcon />
        </Button>
      ) : (
        !dismiss && (
          <Kbd className="hidden bg-transparent text-[11px] group-focus-within/search:invisible @min-[44rem]/tasks-header:inline-flex">
            /
          </Kbd>
        )
      )}
    </div>
  );
}

export function WorkSearch(props: SearchProps) {
  const gt = useGT();
  const field = useRef<HTMLInputElement>(null);
  const compact = useRef<HTMLInputElement>(null);
  const [open, show] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- route the bare slash to this surface, never to an editor or through a popup.
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        e.key !== "/" ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        e.isComposing ||
        e.defaultPrevented ||
        !field.current
      )
        return;
      if (
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable ||
          e.target.closest(
            'input,textarea,select,[role="textbox"],[role="combobox"],[role="searchbox"],[role="slider"],.xterm',
          ))
      )
        return;
      if (
        document.querySelector('[aria-modal="true"],[role="menu"],[role="listbox"],[role="dialog"]')
      )
        return;
      e.preventDefault();
      if (!field.current.getClientRects().length) {
        show(true);
        return;
      }
      field.current.focus();
      field.current.select();
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  const name = props.query ? gt`Search` + " · " + props.query : gt`Search` + "  /";
  return (
    <>
      <SearchBox {...props} field={field} />
      <Popover open={open} onOpenChange={show}>
        <PopoverTrigger
          render={
            <Button
              size="icon-sm"
              variant={props.query ? "secondary" : "ghost"}
              className="relative @min-[38rem]/tasks-header:hidden"
              aria-keyshortcuts="/"
              aria-label={name}
              title={name}
            />
          }
        >
          <SearchIcon />
          {props.query && (
            <span className="absolute end-1 top-1 size-1.5 rounded-full bg-primary" />
          )}
        </PopoverTrigger>
        <PopoverPopup
          padding="none"
          align="end"
          className="w-72 max-w-[calc(100vw-2rem)]"
          initialFocus={() => {
            compact.current?.select();
            return compact.current;
          }}
        >
          <SearchBox {...props} field={compact} dismiss={() => show(false)} />
        </PopoverPopup>
      </Popover>
    </>
  );
}

export function WorkLoading() {
  const gt = useGT();
  return (
    <div
      role="status"
      aria-label={gt`Loading…`}
      className="aleph-staged mx-5 min-w-0 flex-1 space-y-5 overflow-hidden pt-4 opacity-65"
    >
      {[54, 39, 62, 47].map((size) => (
        <div key={size} className="flex items-center gap-3">
          <Skeleton shape="pill" className="size-5" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton style={{ width: size + "%" }} className="h-2.5" />
            <Skeleton style={{ width: Math.round(size * 0.65) + "%" }} className="h-2" />
          </div>
        </div>
      ))}
    </div>
  );
}
