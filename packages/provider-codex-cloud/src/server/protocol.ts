import { makeProviderFailure } from "@t3tools/provider-core/server/failure";
import * as Schema from "effect/Schema";
import { CLOUD_DRIVER } from "../settings.ts";

const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256));
const Count = Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0));
const Item = Schema.Struct({
  id: Id,
  type: Schema.String,
  text: Schema.optional(Schema.String),
  phase: Schema.optional(Schema.NullOr(Schema.String)),
  status: Schema.optional(Schema.String),
  command: Schema.optional(Schema.String),
  aggregated_output: Schema.optional(Schema.String),
  exit_code: Schema.optional(Schema.NullOr(Schema.Int)),
  query: Schema.optional(Schema.String),
  tool: Schema.optional(Schema.String),
  server: Schema.optional(Schema.String),
  changes: Schema.optional(
    Schema.Array(Schema.Struct({ path: Schema.String, kind: Schema.String })),
  ),
  items: Schema.optional(
    Schema.Array(Schema.Struct({ text: Schema.String, completed: Schema.Boolean })),
  ),
});
export type CloudItem = typeof Item.Type;

const Event = Schema.Struct({
  type: Schema.String,
  thread_id: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
  error: Schema.optional(Schema.Struct({ message: Schema.String })),
  item: Schema.optional(Item),
  usage: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        input_tokens: Count,
        output_tokens: Count,
        cached_input_tokens: Schema.optional(Count),
        reasoning_output_tokens: Schema.optional(Count),
        cache_write_input_tokens: Schema.optional(Count),
      }),
    ),
  ),
});
export type CloudEvent = typeof Event.Type;
export const decodeEvent = Schema.decodeUnknownOption(Schema.fromJsonString(Event));

export function cloudArguments(input: {
  threadId?: string | undefined;
  environmentId: string;
  images: readonly string[];
}) {
  const args = ["exec", "--cloud", "--json", "--skip-git-repo-check"];
  if (input.threadId) args.push("resume", input.threadId);
  else if (input.environmentId) args.push("--env", input.environmentId);
  for (const image of input.images) args.push(`--image=${image}`);
  return [...args, "-"];
}

// Codex may include terminal output, account details and prompt fragments in its errors.
// Map known cases without copying the diagnostics into chat history or the event log.
export function cloudFailure(text: string) {
  const failure = (
    code: string,
    message: string,
    kind:
      | "usage_limit"
      | "permission_error"
      | "provider_error"
      | "validation_error"
      | "transport_error" = "provider_error",
  ) =>
    makeProviderFailure({
      driver: CLOUD_DRIVER,
      provider: "Codex Cloud",
      message,
      code,
      class: kind,
      retryable: false,
    });
  if (
    /waiting for approval|waiting for user input|interactive client|approval required/i.test(text)
  )
    return failure(
      "cloud_approval",
      "Open this chat in Codex Cloud to answer the pending question or approve the action.",
      "permission_error",
    );
  if (/already has an active turn|turn already in progress/i.test(text))
    return failure(
      "cloud_busy",
      "Codex Cloud is still working on the previous request. Check the chat in Codex before sending another one.",
    );
  if (/usage limit|rate limit|quota|out of credits|insufficient credits|\b429\b/i.test(text))
    return failure(
      "cloud_limit",
      "Codex Cloud usage limit reached. Check the allowance on your ChatGPT plan.",
      "usage_limit",
    );
  if (/sign in|credential expired|login|unauthorized|authentication|\b401\b/i.test(text))
    return failure(
      "cloud_login",
      "Run codex login on this computer and sign in with ChatGPT. Check that you selected the same account.",
      "permission_error",
    );
  if (
    /not supported by the cloud|unavailable with workload|cloud cannot enforce|production ChatGPT|not authorized|access denied|forbidden|\b403\b/i.test(
      text,
    )
  )
    return failure(
      "cloud_access",
      "Codex Cloud is unavailable for this account, workspace or configuration. Check your access in Codex.",
      "permission_error",
    );
  if (/environment|project not found/i.test(text))
    return failure(
      "cloud_environment",
      "Check the saved environment ID and your access to it in Codex Cloud.",
      "validation_error",
    );
  if (/too large|too long|exceed|size limit|\b413\b/i.test(text))
    return failure(
      "cloud_input_size",
      "Reduce the prompt or the size of the attached images and try again.",
      "validation_error",
    );
  if (/unexpected argument|unrecognized option|unknown option/i.test(text))
    return failure(
      "cloud_update",
      "Update Codex CLI to a version with codex exec --cloud (tested with 0.180.0).",
      "validation_error",
    );
  return failure(
    "cloud_uncertain",
    "Could not confirm the result. Check the conversation in Codex Cloud before retrying. The request may still be running.",
    "transport_error",
  );
}
