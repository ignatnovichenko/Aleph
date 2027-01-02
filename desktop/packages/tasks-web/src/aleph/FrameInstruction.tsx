import { useMemo, useRef, useState } from "react";
import { useGT } from "gt-react";
import { useNavigate } from "@tanstack/react-router";
import { PrivateAreas, redact } from "./PrivateAreas.tsx";
import { ArrowUpRightIcon, PencilIcon, ShieldCheckIcon } from "lucide-react";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  ImageAnnotationOverlay,
  type EditedImage,
} from "../../../../apps/web/src/components/chat/ImageAnnotationOverlay.tsx";
import { ZoomableImageNaturalSize } from "../../../../apps/web/src/components/chat/ZoomableImage.tsx";
import { useComposerDraftStore } from "../../../../apps/web/src/composerDraftStore.ts";
import { readComposerImageBytes } from "../../../../apps/web/src/components/chat/composerAttachmentFiles.ts";
import { readFileAsDataUrl, dataUrlToFile } from "../../../../apps/web/src/lib/imageCompression.ts";
import { randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { createComputerUseWebRpcClient } from "../../../computer-use-web/src/rpc/computerUseRpcClient.ts";
import { SpokenNote } from "./Station.tsx";
import { holds, type Binding, type Sample } from "./ScreenHistory.tsx";

export type Moment = { sample: Sample; trail: string; correction: boolean };
export function FrameInstruction({
  binding,
  moment,
  close,
}: {
  binding: Binding;
  moment: Moment;
  close: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { display, environmentId, projectId } = binding;
  const [masking, protect] = useState(false);
  const [drawing, draw] = useState(true);
  const [note, write] = useState("");
  const [pending, wait] = useState(false);
  const [error, warn] = useState("");
  const [dirty, setDirty] = useState(false);
  const [edited, change] = useState<EditedImage>();
  const [saving, save] = useState(false);
  const lock = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const [confirm, ask] = useState(false);
  const time = new Date(moment.sample.at).toLocaleTimeString();
  const file = useMemo(
    () => edited?.file ?? dataUrlToFile(moment.sample.image, "aleph-desktop.jpg", "image/jpeg"),
    [edited, moment],
  );
  const src = edited?.src ?? moment.sample.image;
  const target = scopeThreadRef(environmentId, ThreadId.make(display.thread));
  const go = () =>
    void navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId, threadId: target.threadId },
    });
  const [occupied, busy] = useState(false);
  const compose = async () => {
    if (lock.current || drawing || masking) return;
    lock.current = true;
    wait(true);
    warn("");
    busy(false);
    try {
      await readComposerImageBytes(file);
      const live = await createComputerUseWebRpcClient(environmentId).screen({ kind: "list" });
      if (!root.current) return;
      const desk = live.items.find((d) => holds(d, display));
      if (
        !desk ||
        (moment.correction && (!desk.manual || desk.controlVersion !== display.controlVersion))
      ) {
        warn(gt`Desktop ownership changed. Check the current screen before sharing.`);
        return;
      }
      const store = useComposerDraftStore.getState();
      const draft = store.getComposerDraft(target);
      if (
        draft &&
        (draft.prompt.trim() ||
          draft.files.length ||
          draft.images.length ||
          draft.reviewComments.length ||
          draft.previewAnnotations.length ||
          draft.persistedAttachments.length ||
          draft.terminalContexts.length ||
          draft.environmentContexts.length ||
          draft.threadContexts.length)
      ) {
        busy(true);
        warn(gt`Your existing draft is still in the chat. Finish it first.`);
        return;
      }
      const prompt = [
        gt`Desktop snapshot` + " · " + display.name + " · " + time,
        moment.correction
          ? gt`Revisit this point. Check what already happened before continuing. Do not repeat external actions or overwrite later changes.`
          : gt`Use my marks on the attached snapshot. Check the current screen first, since it may have changed.`,
        moment.trail,
        note.trim(),
      ]
        .filter(Boolean)
        .join("\n\n");
      const image = {
        type: "image" as const,
        id: randomUUID(),
        file,
        name: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        previewUrl: src,
      };
      if (!store.addImage(target, image)) {
        warn(gt`Cannot attach this frame. Check that the chat is available.`);
        return;
      }
      store.setPrompt(target, prompt);
      const persisted = await store
        .appendPersistedAttachments(
          target,
          [image],
          [
            {
              id: image.id,
              name: file.name,
              mimeType: file.type,
              sizeBytes: file.size,
              dataUrl: src,
            },
          ],
        )
        .catch(() => false);
      if (!root.current) return;
      if (!persisted) {
        busy(true);
        warn(
          gt`The draft is in the chat, but the image has not been saved to disk. Check it before closing Aleph.`,
        );
        return;
      }
      go();
    } catch {
      warn(gt`Could not prepare your message. Your marks are still here.`);
    } finally {
      lock.current = false;
      wait(false);
    }
  };
  if (masking)
    return (
      <PrivateAreas
        image={src}
        apply={async (boxes) => {
          const flattened = await redact(file, boxes);
          change(flattened);
          protect(false);
          draw(false);
          ask(false);
          warn("");
          setDirty(false);
          return true;
        }}
        cancel={() => protect(false)}
      />
    );
  return (
    <div ref={root} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
        <div>
          <span className="font-medium">{display.name}</span>{" "}
          <span className="text-muted-foreground">
            · {time} · {moment.correction ? gt`Desktop control paused` : gt`Snapshot only`}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Button
            size="sm"
            variant="ghost"
            disabled={pending || saving || (dirty && drawing)}
            title={dirty && drawing ? gt`Save your marks first` : undefined}
            onClick={() => protect(true)}
          >
            <ShieldCheckIcon />
            {gt`Hide private areas`}
          </Button>
          {!drawing && (
            <Button
              size="sm"
              variant="ghost"
              disabled={pending}
              onClick={() => {
                draw(true);
                setDirty(false);
                ask(false);
              }}
            >
              <PencilIcon />
              {gt`Draw on image`}
            </Button>
          )}
          <Button
            size="sm"
            variant={confirm ? "outline" : "ghost"}
            disabled={saving || pending}
            onClick={() => {
              if (!confirm && (dirty || edited || note.trim())) ask(true);
              else close();
            }}
          >
            {confirm ? gt`Discard changes` : gt`Cancel`}
          </Button>
        </div>
      </div>
      <div className={drawing ? "pt-[104px] sm:pt-[80px] lg:pt-[53px]" : ""}>
        <div className="relative mx-auto aspect-[8/5] w-full max-w-[max(390px,calc(155dvh-580px))] rounded-lg bg-muted ring-1 ring-border">
          <img
            alt={gt`Desktop snapshot`}
            className="size-full select-none rounded-lg object-contain"
            src={src}
            draggable={false}
          />
          {drawing && (
            <ZoomableImageNaturalSize value={{ width: 1280, height: 800 }}>
              <ImageAnnotationOverlay
                target={{
                  file,
                  name: file.name,
                  mimeType: file.type,
                  save: async (f) => ({ file: f, src: await readFileAsDataUrl(f) }),
                }}
                onSaved={(next) => {
                  change(next);
                  draw(false);
                  save(false);
                  ask(false);
                }}
                onExit={() => draw(false)}
                onStatusChange={(status) => {
                  setDirty(status.dirty);
                  save(status.saving);
                }}
              />
            </ZoomableImageNaturalSize>
          )}
        </div>
      </div>
      {!drawing && (
        <div className="mx-auto max-w-3xl space-y-2">
          <SpokenNote
            environmentId={environmentId}
            projectId={projectId}
            label={gt`Explain your marks by text or voice`}
            text={note}
            setText={write}
            rows={2}
          />
          {moment.trail && (
            <details className="text-xs text-muted-foreground">
              <summary>{gt`Included activity`}</summary>
              <p className="mt-1 whitespace-pre-line">{moment.trail}</p>
            </details>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
              {occupied && <Button size="sm" variant="ghost" onClick={go}>{gt`Open chat`}</Button>}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <p className="min-w-[220px] flex-1 text-xs text-muted-foreground">
              {gt`Review the full frame and note in this chat before sending.`}{" "}
              {display.manual && gt`Only you can return desktop control.`}
            </p>
            <Button
              size="sm"
              onClick={() => void compose()}
              disabled={pending || (!edited && !note.trim())}
            >
              {gt`Review in chat`}
              <ArrowUpRightIcon />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
