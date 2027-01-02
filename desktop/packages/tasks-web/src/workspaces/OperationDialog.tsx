import { type ReactNode, useEffect, useRef, useState } from "react";
import { useGT } from "gt-react";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogFooter,
} from "../../../../apps/web/src/components/ui/dialog.tsx";

export function OperationDialog({
  title,
  subject,
  error,
  pending,
  close,
  children,
  actions,
  step,
}: {
  title: string;
  subject: string;
  pending: boolean;
  close: () => void;
  error?: string | undefined;
  children: ReactNode;
  actions?: ReactNode;
  step?: string;
}) {
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !pending) close();
      }}
    >
      <DialogPopup bottomStickOnMobile className="sm:max-w-2xl" showCloseButton={!pending}>
        <DialogHeader>
          <DialogTitle className="pe-5">{title}</DialogTitle>
          <DialogDescription className="truncate">{subject}</DialogDescription>
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
        </DialogHeader>
        <DialogPanel key={step} className="space-y-3 text-sm">
          {children}
        </DialogPanel>
        {actions && <DialogFooter className="sm:flex-wrap">{actions}</DialogFooter>}
      </DialogPopup>
    </Dialog>
  );
}

export function useOperation() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const live = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A reply from a closed dialog must never open another case or replace a new project.
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  async function send<T>(run: () => Promise<T>, done: (data: T) => void, message: string) {
    if (lock.current || !live.current) return;
    lock.current = true;
    setPending(true);
    setError("");
    try {
      const result = await run();
      if (live.current) done(result);
    } catch {
      if (live.current) setError(message);
    } finally {
      lock.current = false;
      if (live.current) setPending(false);
    }
  }
  return { pending, error, setError, send };
}

export function ReviewPages<T>({
  items,
  children,
  size = 20,
}: {
  items: readonly T[];
  children: (items: readonly T[], start: number) => ReactNode;
  size?: number;
}) {
  const gt = useGT();
  const [page, setPage] = useState(0);
  const index = Math.min(page, Math.max(0, Math.ceil(items.length / size) - 1));
  const start = index * size;
  return (
    <div className="space-y-1">
      {items.length > size && (
        <div className="flex items-center justify-end gap-1">
          <span className="me-1 text-xs tabular-nums text-muted-foreground" aria-live="polite">
            {start + 1}–{Math.min(items.length, start + size)} / {items.length}
          </span>
          <Button
            size="icon-sm"
            variant="outline"
            aria-label={gt`Previous page`}
            disabled={index === 0}
            onClick={() => setPage(index - 1)}
          >
            <ChevronLeftIcon />
          </Button>
          <Button
            size="icon-sm"
            variant="outline"
            aria-label={gt`Next page`}
            disabled={start + size >= items.length}
            onClick={() => setPage(index + 1)}
          >
            <ChevronRightIcon />
          </Button>
        </div>
      )}
      {children(items.slice(start, start + size), start)}
    </div>
  );
}
