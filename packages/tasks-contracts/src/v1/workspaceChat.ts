import {
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts/baseSchemas";
import { AgentChatFileAttachment } from "@t3tools/contracts/chatAttachment";
import * as Schema from "effect/Schema";
import { TaskAgentId, TaskAgentRunId } from "./agents.ts";
import { TaskId } from "./tasks.ts";

const Key = TrimmedNonEmptyString.check(Schema.isPattern(/^[a-zA-Z0-9_-]{8,100}$/));
const Body = TrimmedNonEmptyString.check(Schema.isMaxLength(4000));
// A direct exchange cannot be opened as an editable workspace or addressed by a model.
const QuestionRoom = Schema.Union([
  Key,
  TrimmedNonEmptyString.check(Schema.isPattern(/^@ask-[0-9a-f]{32}$/)),
]);
const Room = Schema.Struct({
  projectId: ProjectId,
  methodId: QuestionRoom,
  caseId: Schema.NullOr(Key),
});
export type WorkspaceRoom = typeof Room.Type;
const Quote = Schema.Struct({
  taskId: TaskId,
  runId: TaskAgentRunId,
  version: IsoDateTime,
  text: Body,
});
const Member = Schema.Struct({
  agentId: TaskAgentId,
  assignedAt: Schema.NullOr(IsoDateTime),
  grantId: Schema.NullOr(Key),
  leadRevision: Schema.NullOr(NonNegativeInt),
  role: Schema.String,
  caseFiles: Schema.Array(NonNegativeInt),
});
export type WorkspaceMember = typeof Member.Type;
const Target = Schema.Struct({
  agentId: TaskAgentId,
  agentUpdatedAt: IsoDateTime,
  grantId: Schema.NullOr(Key),
  leadRevision: Schema.NullOr(NonNegativeInt),
});
export type WorkspaceRecipient = typeof Target.Type;
const Snapshot = Schema.Struct({
  versions: Schema.Array(Schema.Struct({ id: Key, version: PositiveInt })),
  caseRevision: Schema.NullOr(PositiveInt),
});
const Post = Schema.Struct({
  kind: Schema.Literal("post"),
  id: Key,
  text: Body,
  snapshot: Snapshot,
  recipients: Schema.Array(Target).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
  summarize: Schema.NullOr(Target),
  files: Schema.Array(AgentChatFileAttachment),
  caseFiles: Schema.Array(NonNegativeInt),
  quote: Schema.NullOr(Quote),
});
export type WorkspacePost = typeof Post.Type;
// This draft contains references selected by the server, not arbitrary team
// instructions or client-provided work item identifiers. No file handoff.
export const ProposeConsultation = Schema.Struct({
  methodId: Schema.NullOr(Key),
  recipientIds: Schema.Array(TaskAgentId).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
  question: Body,
  reason: TrimmedNonEmptyString.check(Schema.isMaxLength(600)),
});
export type ProposeConsultation = typeof ProposeConsultation.Type;
const NamedTarget = Schema.Struct({ ...Target.fields, name: Schema.String, role: Schema.String });
export const WorkspaceConsultation = Schema.Struct({
  id: Key,
  createdAt: IsoDateTime,
  question: Body,
  reason: ProposeConsultation.fields.reason,
  recipients: Schema.Array(NamedTarget).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
  directThreadId: Schema.NullOr(ThreadId),
  // Legacy direct proposals remain draft-only. New ones also pin the supervisor
  // who may receive the answer if the human chooses an isolated consultation.
  directLead: Schema.optional(NamedTarget),
  workspace: Schema.NullOr(
    Schema.Struct({
      methodId: Key,
      name: Schema.String,
      snapshot: Snapshot,
      lead: NamedTarget,
    }),
  ),
});
export type WorkspaceConsultation = typeof WorkspaceConsultation.Type;
export const WorkspaceChatRequest = Schema.Struct({
  ...Room.fields,
  action: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("read"),
      before: Schema.optional(PositiveInt),
      only: Schema.optional(Key),
      summaryOnly: Schema.optional(Schema.Boolean),
    }),
    Post,
    Schema.Struct({ kind: Schema.Literal("approve"), id: Key, threadId: ThreadId }),
    Schema.Struct({ kind: Schema.Literal("stop"), id: Key }),
  ]),
});
export type WorkspaceChatRequest = typeof WorkspaceChatRequest.Type;
const Answer = Schema.Struct({
  taskId: TaskId,
  agentId: TaskAgentId,
  name: Schema.String,
  final: Schema.Boolean,
  state: Schema.Literals([
    "waiting",
    "queued",
    "running",
    "answered",
    "attention",
    "failed",
    "stopped",
    "changed",
  ]),
  shortened: Schema.optional(Schema.Boolean),
  text: Schema.NullOr(Schema.String),
  runId: Schema.NullOr(TaskAgentRunId),
  version: Schema.NullOr(IsoDateTime),
});
export type WorkspaceAnswer = typeof Answer.Type;
const Exchange = Schema.Struct({
  id: Key,
  seq: PositiveInt,
  text: Body,
  at: IsoDateTime,
  quote: Schema.NullOr(Quote),
  phase: Schema.Literals(["consulting", "posted", "stopped", "changed"]),
  files: Schema.Array(Schema.String),
  answers: Schema.Array(Answer),
});
export type WorkspaceExchange = typeof Exchange.Type;
export const WorkspaceChat = Schema.Struct({
  name: Schema.String,
  caseName: Schema.NullOr(Schema.String),
  snapshot: Snapshot,
  members: Schema.Array(Member),
  caseFiles: Schema.Array(Schema.String),
  history: Schema.Array(Exchange),
  more: Schema.Boolean,
  writable: Schema.Boolean,
});
export type WorkspaceChat = typeof WorkspaceChat.Type;
