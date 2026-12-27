import type {
  OrchestrationV2HandoffPayload,
  OrchestrationV2ProviderThread,
} from "@t3tools/contracts/orchestrationV2";
import type { ServerSettings } from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { codexRolloutHome, codexRolloutLines, findCodexRollout } from "./CodexRollout.ts";

type Injection = Extract<OrchestrationV2HandoffPayload, { mode: "injected" }>;

class HandoffReadError extends Schema.TaggedError<HandoffReadError>()("HandoffReadError", {
  cause: Schema.Defect(),
}) {}

// Historical frames carry T3 item IDs in their text. Match the complete contiguous
// sequence before trusting the header. A mention of the handoff in a reply is insufficient.
export async function matchCodexHandoff(
  lines: AsyncIterable<string>,
  snapshot: Injection,
  signal?: AbortSignal,
): Promise<Injection | undefined> {
  const [header, ...history] = snapshot.items;
  if (!header || history.length === 0) return;
  const coverage = header.text.split("\n").slice(0, 2).join("\n");
  let candidate: { text: string; omittedItems: number } | undefined;
  let index = 0;
  for await (const line of lines) {
    if (signal?.aborted) return;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      candidate = undefined;
      continue;
    }
    const item = event?.payload;
    const content = item?.content;
    const text = content?.[0]?.text;
    if (
      event?.type !== "response_item" ||
      item?.type !== "message" ||
      content?.length !== 1 ||
      typeof text !== "string"
    ) {
      candidate = undefined;
      continue;
    }
    if (
      candidate &&
      item.role === history[index]?.role &&
      content[0].type === (item.role === "user" ? "input_text" : "output_text") &&
      text === history[index]?.text
    ) {
      index++;
      if (index === history.length) {
        return {
          ...snapshot,
          omittedItems: candidate.omittedItems,
          items: [{ role: "user", text: candidate.text }, ...history],
        };
      }
      continue;
    }
    candidate = undefined;
    const counts = /^Selected (\d+) intact items?; omitted (\d+) items?\./m.exec(text);
    const omittedItems = Number(counts?.[2]);
    if (
      item.role === "user" &&
      content[0].type === "input_text" &&
      text.startsWith(coverage + "\n") &&
      Number(counts?.[1]) === history.length &&
      Number.isSafeInteger(omittedItems)
    ) {
      candidate = { text, omittedItems };
      index = 0;
    }
  }
}

export const readCodexHandoff = Effect.fn("readCodexHandoff")(
  function* (input: {
    provider: OrchestrationV2ProviderThread;
    settings: ServerSettings;
    codexHome: string | undefined;
    payload: Injection;
  }) {
    const sessionId = input.provider.nativeThreadRef?.nativeId;
    if (!sessionId || input.provider.driver !== "codex") return;
    const home = yield* codexRolloutHome(input.provider, input.settings, input.codexHome);
    if (!home) return;
    const file = yield* findCodexRollout(home, sessionId);
    if (!file) return;
    const fs = yield* FileSystem.FileSystem;
    if ((yield* fs.stat(file)).type !== "File") return;
    return yield* Effect.tryPromise({
      try: (signal) => matchCodexHandoff(codexRolloutLines(fs, file), input.payload, signal),
      catch: (cause) => new HandoffReadError({ cause }),
    });
  },
  (effect) =>
    effect.pipe(
      Effect.timeoutOption("3 seconds"),
      Effect.map(Option.getOrUndefined),
      Effect.orElseSucceed(() => undefined),
    ),
);
