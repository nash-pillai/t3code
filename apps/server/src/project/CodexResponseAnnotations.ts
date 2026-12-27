import * as FileSystem from "effect/FileSystem";
import {
  ASSISTANT_CITATION_CONTEXT_LENGTH,
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
  ASSISTANT_CITATION_MAX_COMMENT_LENGTH,
  AssistantCitation,
  type CodexResponseAnnotation,
} from "@t3tools/contracts/assistantCitations";
import { MessageId, type EnvironmentId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type OrchestrationV2ProviderThread,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { type ServerSettings } from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { codexRolloutHome, findCodexRollout, codexRolloutLines } from "./CodexRollout.ts";

const isCitation = Schema.is(AssistantCitation);
class AnnotationReadError extends Schema.TaggedError<AnnotationReadError>()("AnnotationReadError", {
  cause: Schema.Defect(),
}) {}
const readError = (cause: unknown) => new AnnotationReadError({ cause });
const MAX_SOURCE_CHARS = 64 * 1024;
const MAX_ANNOTATIONS = 16;
const decodeAnnotations = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        id: Schema.optional(Schema.String),
        text: Schema.String,
        annotation: Schema.optional(Schema.String),
        source: Schema.Struct({
          messageId: Schema.String,
          startOffset: Schema.optional(Schema.Number),
          contentOffsets: Schema.optional(Schema.Struct({ startOffset: Schema.Number })),
        }),
      }),
    ),
  ),
);
const decodeMessage = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      type: Schema.Literal("response_item"),
      payload: Schema.Struct({
        type: Schema.Literal("message"),
        id: Schema.optional(Schema.String),
        role: Schema.Literals(["assistant", "user"]),
        content: Schema.Array(Schema.Struct({ text: Schema.optional(Schema.String) })),
      }),
    }),
  ),
);
type Entry = {
  id?: string;
  index: number;
  text: string;
  comment?: string;
  sourceId: string;
  source: string;
  start: number;
};

export async function indexCodexAnnotations(lines: AsyncIterable<string> | Iterable<string>) {
  const byId = new Map<string, Entry>();
  const byReply = new Map<string, Entry[]>();
  const sources = new Map<string, string>();
  let current: Entry[] = [];
  for await (const line of lines) {
    if (
      !line.includes('"response_item"') ||
      (!line.includes('"output_text"') && !line.includes('"input_text"'))
    )
      continue;
    const message = decodeMessage(line);
    if (Option.isNone(message)) continue;
    const { role, content, id } = message.value.payload;
    const text = content.map((part) => part.text ?? "").join("");
    if (role === "assistant") {
      if (id && text.length <= MAX_SOURCE_CHARS) sources.set(id, text);
      if (current.some((a) => !a.id) && text.includes(":codex-annotation{")) {
        if (id) byReply.set(id, current);
        byReply.set(text.trim(), current);
      }
      continue;
    }
    current = [];
    const block = /<response-annotations>\s*(\[[\s\S]*?\])\s*<\/response-annotations>/.exec(text);
    if (!block) continue;
    const parsed = decodeAnnotations(block[1]);
    if (Option.isNone(parsed)) continue;
    for (const [offset, item] of parsed.value.entries()) {
      const source = sources.get(item.source.messageId);
      if (
        !source ||
        !item.text.trim() ||
        item.text.length > ASSISTANT_CITATION_MAX_TEXT_LENGTH ||
        (item.annotation?.length ?? 0) > ASSISTANT_CITATION_MAX_COMMENT_LENGTH
      )
        continue;
      // Codex offsets can refer to rendered text rather than the original Markdown.
      const hint = item.source.contentOffsets?.startOffset ?? item.source.startOffset;
      const start =
        hint !== undefined && source.startsWith(item.text, hint) ? hint : source.indexOf(item.text);
      if (start < 0 || (hint !== start && source.indexOf(item.text, start + 1) >= 0)) continue;
      const entry = {
        ...(item.id ? { id: item.id } : {}),
        index: offset + 1,
        text: item.text,
        ...(item.annotation ? { comment: item.annotation } : {}),
        sourceId: item.source.messageId,
        source,
        start,
      };
      current.push(entry);
      if (item.id) byId.set(item.id, entry);
    }
  }
  return { byId, byReply };
}

// Cache only the targets of annotations, keyed by the revision of their session file.
const cache = new Map<string, ReturnType<typeof indexCodexAnnotations>>();
const loadIndex = Effect.fn("CodexResponseAnnotations.loadIndex")(function* (
  home: string,
  sessionId: string,
) {
  const absolute = yield* findCodexRollout(home, sessionId);
  if (!absolute) return;
  const fs = yield* FileSystem.FileSystem;
  const info = yield* fs.stat(absolute);
  if (info.type !== "File" || Option.isNone(info.mtime)) return;
  const key = `${absolute}\0${info.size}\0${info.mtime.value.getTime()}`;
  return yield* Effect.tryPromise({
    catch: readError,
    try: () => {
      const hit = cache.get(key);
      if (hit) return hit;
      if (cache.size >= 8) cache.delete(cache.keys().next().value!);
      const result = indexCodexAnnotations(codexRolloutLines(fs, absolute)).catch((error) => {
        cache.delete(key);
        throw error;
      });
      cache.set(key, result);
      return result;
    },
  });
});

type Reply = Pick<
  Extract<OrchestrationV2TurnItem, { type: "assistant_message" }>,
  "messageId" | "text" | "nativeItemRef"
>;
export function annotationsForReply(
  index: Awaited<ReturnType<typeof indexCodexAnnotations>>,
  reply: Reply,
  messages: readonly Reply[],
  threadId: ThreadId,
  environmentId: EnvironmentId,
) {
  const local = index.byReply.get(reply.nativeItemRef?.nativeId ?? reply.text.trim());
  const result: CodexResponseAnnotation[] = [];
  for (const match of reply.text.matchAll(/:codex-annotation\{([^}\n]{1,512})\}/g)) {
    const attrs = match[1]!;
    const id = /(?:^|\s)id="([^"]+)"/.exec(attrs)?.[1];
    const n = Number(/(?:^|\s)index="(\d+)"/.exec(attrs)?.[1]);
    const entry = id ? index.byId.get(id) : local?.find((a) => a.index === n && !a.id);
    if (!entry || entry.index !== n || result.some((a) => a.id === id && a.index === n)) continue;
    const source =
      messages.find(
        (m) => m.nativeItemRef?.driver === "codex" && m.nativeItemRef.nativeId === entry.sourceId,
      ) ?? messages.find((m) => !m.nativeItemRef && m.text.trim() === entry.source.trim());
    const { start, text } = entry;
    const end = start + text.length;
    const citation = {
      version: 1 as const,
      environmentId,
      threadId,
      messageId:
        source?.messageId ?? MessageId.make("message:provider:codex:native-item:" + entry.sourceId),
      start,
      end,
      text,
      ...(entry.comment ? { comment: entry.comment } : {}),
      prefix: entry.source.slice(Math.max(0, start - ASSISTANT_CITATION_CONTEXT_LENGTH), start),
      suffix: entry.source.slice(end, end + ASSISTANT_CITATION_CONTEXT_LENGTH),
    };
    if (!isCitation(citation)) continue;
    result.push({
      ...(id ? { id } : {}),
      index: n,
      citation,
      ...(source ? {} : { source: entry.source }),
    });
    if (result.length >= MAX_ANNOTATIONS) break;
  }
  return result;
}

export const resolveCodexResponseAnnotations = Effect.fn("CodexResponseAnnotations.resolve")(
  function* (input: {
    threadId: ThreadId;
    messageId: MessageId;
    environmentId: EnvironmentId;
    settings: ServerSettings;
    codexHome: string | undefined;
    providerThreads: ReadonlyArray<OrchestrationV2ProviderThread>;
    turnItems: ReadonlyArray<OrchestrationV2TurnItem>;
  }) {
    const messages = input.turnItems.filter((item) => item.type === "assistant_message");
    const reply = messages.find((item) => item.messageId === input.messageId);
    if (!reply?.text.includes(":codex-annotation{")) return [];
    const provider = input.providerThreads.find(
      (p) =>
        p.driver === "codex" &&
        p.appThreadId === input.threadId &&
        (reply.providerThreadId
          ? p.id === reply.providerThreadId
          : input.threadId ===
            "import:" + p.providerInstanceId + ":" + p.nativeThreadRef?.nativeId),
    );
    const sessionId = provider?.nativeThreadRef?.nativeId;
    if (!provider || !sessionId) return [];
    const sharedHomePath = yield* codexRolloutHome(provider, input.settings, input.codexHome);
    if (!sharedHomePath) return [];
    const index = yield* loadIndex(sharedHomePath, sessionId);
    return index
      ? annotationsForReply(index, reply, messages, input.threadId, input.environmentId)
      : [];
  },
);
