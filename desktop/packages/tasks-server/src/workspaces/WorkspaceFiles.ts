import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  AgentChatFileAttachment,
  ChatAttachmentId,
  getProviderAttachmentLimitError,
} from "@t3tools/contracts/chatAttachment";
import {
  TaskError,
  WorkspaceSkill,
  type TaskAgent,
  type Task,
  WorkspaceFile,
} from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { workspaceDigest } from "./WorkspaceProof.ts";
import type * as SqlClient from "effect/sql/SqlClient";
import { ServerConfig } from "../../../../apps/server/src/extensionApi.ts";
import {
  attachmentFileExtension,
  createAttachmentId,
  resolveAttachmentPath,
} from "../../../../apps/server/src/attachmentStore.ts";
import {
  attachmentIsPendingUpload,
  claimPendingAttachments,
  releaseClaimedAttachments,
} from "../../../../apps/server/src/orchestration-v2/AttachmentClaims.ts";
import { DocumentText } from "../../../../apps/server/src/provider/DocumentText.ts";
import { makeWorkspaceSkills } from "./WorkspaceSkills.ts";
import { isWorkspaceQuestion } from "./WorkspaceGuard.ts";

const decodeSkill = Schema.decodeEffect(Schema.fromJsonString(WorkspaceSkill));
const isAttachment = Schema.is(AgentChatFileAttachment);
const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Array(WorkspaceFile)));
const missing = () =>
  new TaskError({
    code: "workspace_file",
    message: "A workspace file is unavailable. Reattach the original file.",
  });

/** One durable copy per submitted file. Never accept a raw path, attachment
 * belonging to a chat or file from another case as a fresh grant. */
export const makeWorkspaceFiles = Effect.gen(function* () {
  const lookupSkill = yield* makeWorkspaceSkills;
  const config = yield* Effect.serviceOption(ServerConfig);
  const documents = yield* Effect.serviceOption(DocumentText);
  const storage = yield* Effect.serviceOption(FileSystem.FileSystem);
  const release = (paths: readonly string[]) =>
    Option.isSome(storage)
      ? releaseClaimedAttachments(paths).pipe(
          Effect.provideService(FileSystem.FileSystem, storage.value),
        )
      : Effect.void;
  const digest = Effect.fn("WorkspaceFiles.digest")(function* (
    fs: FileSystem.FileSystem,
    path: string,
  ) {
    const hash = workspaceDigest();
    yield* fs.stream(path).pipe(
      Stream.runForEach((chunk) =>
        Effect.sync(() => {
          hash.update(chunk);
        }),
      ),
    );
    return hash.digest("hex");
  }, Effect.mapError(missing));
  const claim = Effect.fn("WorkspaceFiles.claim")(function* (
    owner: string,
    files: readonly WorkspaceFile[],
  ): Effect.fn.Return<
    { readonly files: readonly WorkspaceFile[]; readonly paths: readonly string[] },
    TaskError
  > {
    if (!files.length) return { files, paths: [] as readonly string[] };
    if (Option.isNone(config) || Option.isNone(storage) || !files.every(attachmentIsPendingUpload))
      return yield* missing();
    const result = yield* claimPendingAttachments({ threadId: owner, attachments: files }).pipe(
      Effect.provideService(ServerConfig, config.value),
      Effect.provideService(FileSystem.FileSystem, storage.value),
      Effect.provideService(
        DocumentText,
        Option.getOrElse(documents, () => ({ ensure: () => Effect.void })),
      ),
      Effect.mapError(missing),
    );
    const kept: WorkspaceFile[] = result.attachments.flatMap((file) =>
      file.type === "file" ? [{ ...file, type: "file" as const }] : [],
    );
    if (kept.length !== files.length) {
      yield* release(result.claimedPaths);
      return yield* missing();
    }
    const attachmentsDir = config.value.attachmentsDir;
    const fs = storage.value;
    const stamped = yield* Effect.forEach(
      kept,
      (file) =>
        Effect.gen(function* () {
          const path = resolveAttachmentPath({ attachmentsDir, attachment: file });
          if (!path) return yield* missing();
          return { ...file, contentDigest: yield* digest(fs, path) };
        }),
      { concurrency: 1 },
    ).pipe(Effect.onError(() => release(result.claimedPaths)));
    return { files: stamped, paths: result.claimedPaths };
  });

  // Materialize the exact text that the owner selected. This runs before
  // entering the write transaction. The caller rechecks the selected source
  // revisions in that transaction and releases all files on a lost race.
  const capture = Effect.fn("WorkspaceFiles.capture")(function* (
    owner: string,
    sources: readonly { readonly name: string; readonly text: string }[],
  ) {
    const paths: string[] = [];
    if (!sources.length) return { paths, files: [] as WorkspaceFile[] };
    if (Option.isNone(config) || Option.isNone(storage)) return yield* missing();
    const fs = storage.value;
    const attachmentsDir = config.value.attachmentsDir;
    let size = 0;
    const files = yield* Effect.forEach(
      sources,
      ({ name, text }) =>
        Effect.gen(function* () {
          const id = createAttachmentId(owner, attachmentFileExtension(name));
          const bytes = new TextEncoder().encode(text);
          size += bytes.byteLength;
          if (!id || !text.trim() || bytes.byteLength > 2_000_000 || size > 8_000_000)
            return yield* missing();
          const file: WorkspaceFile = {
            id: ChatAttachmentId.make(id),
            type: "file",
            name,
            sizeBytes: bytes.byteLength,
            mimeType: "text/plain",
            contentDigest: workspaceDigest().update(bytes).digest("hex"),
          };
          const path = resolveAttachmentPath({ attachmentsDir, attachment: file });
          if (!path || !isAttachment(file)) return yield* missing();
          yield* fs.makeDirectory(attachmentsDir, { recursive: true, mode: 0o700 });
          yield* fs.writeFile(path, bytes, { flag: "wx", mode: 0o600 });
          paths.push(path);
          return file;
        }),
      { concurrency: 1 },
    ).pipe(
      Effect.onError(() => release(paths)),
      Effect.mapError(missing),
    );
    return { paths, files };
  });

  // Give an agent a thread-owned copy. A provider editing it cannot overwrite
  // a template or another recipient's copy via this handoff.
  const deliver = Effect.fn("WorkspaceFiles.deliver")(function* (
    sql: SqlClient.SqlClient,
    task: Task,
    agent: TaskAgent,
    threadId: ThreadId,
  ) {
    type Delivery = {
      files: string;
      brief: string;
      name: string | null;
      body: string | null;
      skill: string | null;
    };
    const [stage] = isWorkspaceQuestion(task.id)
      ? yield* sql<Delivery>`SELECT w.files_json AS files,w.brief,'specialist-answers.md' AS name,w.answer_file AS body,NULL AS skill
        FROM aleph_current_respondents a JOIN aleph_respondents w ON w.task_id=a.task_id
        WHERE a.task_id=${task.id} AND a.agent_id=${agent.id} AND w.agent_updated_at=${agent.updatedAt}
          AND a.project_id=${task.projectId} AND w.sent=1 AND w.description=${task.description}`
      : yield* sql<Delivery>`SELECT w.files_json AS files,w.brief,w.handoff_name AS name,w.handoff_body AS body,
       CASE WHEN json_type(c.snapshot_json,'$.parallel') IS NULL THEN
          json_extract(c.snapshot_json,'$.stages['||json_extract(c.header_json,'$.current')||'].skill') END AS skill
       FROM aleph_case_tasks w JOIN aleph_cases c ON c.id=w.case_id
         AND (c.task_id=w.task_id OR EXISTS (
           SELECT 1 FROM json_each(c.snapshot_json,'$.parallel') p
           WHERE json_extract(p.value,'$.taskId')=w.task_id AND json_extract(p.value,'$.agentId')=w.agent_id
         ))
       WHERE w.task_id=${task.id} AND w.agent_id=${agent.id} AND w.agent_updated_at=${agent.updatedAt}
         AND c.phase='running'
    AND NOT EXISTS(SELECT 1 FROM aleph_task_input_changes x WHERE x.task_id=w.task_id) AND c.project_id=${task.projectId} AND w.description=${task.description}`;
    if (!stage) return yield* missing();
    const skill = stage.skill
      ? yield* lookupSkill(task.projectId, agent, yield* decodeSkill(stage.skill), true)
      : undefined;
    const files = yield* decode(stage.files);
    if (!files.length && !stage.body)
      return {
        brief: stage.brief,
        attachments: [] as WorkspaceFile[],
        skill,
        paths: [] as string[],
      };
    if (Option.isNone(config) || Option.isNone(storage)) return yield* missing();
    const dir = config.value.attachmentsDir;
    const fs = storage.value;
    const paths: string[] = [];
    const generated: WorkspaceFile[] = [];
    if (stage.body && stage.name) {
      const id = createAttachmentId(threadId, "md");
      if (!id) return yield* missing();
      const bytes = new TextEncoder().encode(stage.body);
      const attachment: WorkspaceFile = {
        type: "file",
        id: ChatAttachmentId.make(id),
        name: stage.name,
        mimeType: "text/markdown",
        sizeBytes: bytes.byteLength,
      };
      const path = resolveAttachmentPath({ attachmentsDir: dir, attachment });
      if (
        !path ||
        !isAttachment(attachment) ||
        getProviderAttachmentLimitError([...files, attachment])
      )
        return yield* missing();
      paths.push(path);
      yield* fs.writeFile(path, bytes, { flag: "wx", mode: 0o600 }).pipe(
        Effect.onError(() => release(paths)),
        Effect.mapError(missing),
      );
      generated.push(attachment);
    }
    const attachments = yield* Effect.forEach(
      files,
      (file) =>
        Effect.gen(function* () {
          const id = createAttachmentId(threadId, attachmentFileExtension(file.name));
          if (!id) return yield* missing();
          const copy = { ...file, id: ChatAttachmentId.make(id) };
          const from = resolveAttachmentPath({ attachmentsDir: dir, attachment: file });
          const to = resolveAttachmentPath({ attachmentsDir: dir, attachment: copy });
          if (!from || !to) return yield* missing();
          const entry = yield* fs.stat(from);
          if (
            Number(entry.size) !== file.sizeBytes ||
            entry.type !== "File" ||
            (yield* fs.realPath(from)) !== from
          )
            return yield* missing();
          paths.push(to);
          yield* fs.copyFile(from, to);
          // Check the bytes that will actually reach this thread, not
          // only the source path and size before an asynchronous copy.
          if (file.contentDigest && (yield* digest(fs, to)) !== file.contentDigest)
            return yield* missing();
          if (Option.isSome(documents)) {
            const extracted = yield* documents.value.ensure(to);
            if (extracted && extracted !== to) paths.push(extracted);
          }
          return copy;
        }),
      { concurrency: 1 },
    ).pipe(
      Effect.onError(() => release(paths)),
      Effect.mapError(missing),
    );
    return { brief: stage.brief, attachments: [...attachments, ...generated], skill, paths };
  });
  // Only a previously claimed case file reaches this boundary. Use Up's
  // existing text extraction for documents, never a path from the requester.
  const sourceText = Effect.fn("WorkspaceFiles.sourceText")(function* (file: WorkspaceFile) {
    if (Option.isNone(config) || Option.isNone(storage)) return yield* missing();
    const fs = storage.value;
    const path = resolveAttachmentPath({
      attachmentsDir: config.value.attachmentsDir,
      attachment: file,
    });
    if (!path) return yield* missing();
    const source = yield* fs.stat(path);
    if (
      source.type !== "File" ||
      Number(source.size) !== file.sizeBytes ||
      (yield* fs.realPath(path)) !== path
    )
      return yield* missing();
    if (file.contentDigest && (yield* digest(fs, path)) !== file.contentDigest)
      return yield* missing();
    const extension = attachmentFileExtension(file.name);
    const extracted = /^\.(txt|md|markdown|json|jsonl|csv|tsv|log|xml|yml|yaml)$/iu.test(extension)
      ? path
      : Option.isSome(documents)
        ? yield* documents.value.ensure(path)
        : undefined;
    if (!extracted || (yield* fs.realPath(extracted)) !== extracted) return yield* missing();
    const info = yield* fs.stat(extracted);
    if (info.type !== "File" || Number(info.size) > 256_000) return yield* missing();
    const text = yield* fs.readFileString(extracted);
    if (!text.trim() || text.includes("\0") || text.includes("\ufffd")) return yield* missing();
    return text.replace(/\r\n?/gu, "\n");
  }, Effect.mapError(missing));
  return { claim, capture, release, deliver, lookupSkill, sourceText };
});
