import * as NodeStream from "@effect/platform-node/NodeStream";
import type { OrchestrationV2ProviderThread } from "@t3tools/contracts/orchestrationV2";
import { CodexSettings, type ServerSettings } from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as NodeSqlite from "node:sqlite";
import * as NodeZlib from "node:zlib";
import { resolveCodexHomeLayout } from "../provider/Drivers/CodexHomeLayout.ts";

class CodexRolloutReadError extends Schema.TaggedError<CodexRolloutReadError>()(
  "CodexRolloutReadError",
  { cause: Schema.Defect() },
) {}

const decodeSettings = Schema.decodeOption(CodexSettings);

export const codexRolloutHome = Effect.fn("codexRolloutHome")(function* (
  provider: OrchestrationV2ProviderThread,
  settings: ServerSettings,
  codexHome: string | undefined,
) {
  const instance = settings.providerInstances[provider.providerInstanceId];
  if (instance ? instance.driver !== "codex" : provider.providerInstanceId !== "codex") return;
  const config = decodeSettings(instance?.config ?? {});
  if (Option.isNone(config)) return;
  const override = instance?.environment?.findLast((v) => v.name === "CODEX_HOME")?.value;
  const home = typeof override === "string" ? override : codexHome;
  const { sharedHomePath } = yield* resolveCodexHomeLayout(
    home && !config.value.homePath.trim() && !config.value.shadowHomePath.trim()
      ? { ...config.value, homePath: home }
      : config.value,
  );
  return sharedHomePath;
});

export const findCodexRollout = Effect.fn("findCodexRollout")(function* (
  home: string,
  sessionId: string,
) {
  if (!/^[\da-f-]{36}$/i.test(sessionId)) return;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = yield* Effect.try({
    catch: (cause) => new CodexRolloutReadError({ cause }),
    try: () => {
      const db = new NodeSqlite.DatabaseSync(path.join(home, "state_5.sqlite"), { readOnly: true });
      try {
        return db.prepare("SELECT rollout_path FROM threads WHERE id = ?").get(sessionId)
          ?.rollout_path;
      } finally {
        db.close();
      }
    },
  });
  if (typeof file !== "string") return;
  const absolute = yield* fs.realPath(file);
  if (
    !new RegExp(`-${sessionId}(?:_[a-f0-9-]{36})?[.]jsonl(?:[.]zst)?$`, "i").test(
      path.basename(absolute),
    )
  )
    return;
  const root = yield* fs.realPath(home);
  if (
    !["sessions", "archived_sessions"].some((dir) =>
      absolute.startsWith(path.join(root, dir) + path.sep),
    )
  )
    return;
  return absolute;
});

export function codexRolloutLines(fs: FileSystem.FileSystem, absolute: string) {
  const bytes = fs.stream(absolute);
  const stream = absolute.endsWith(".zst")
    ? bytes.pipe(NodeStream.pipeThroughSimple(() => NodeZlib.createZstdDecompress()))
    : bytes;
  return stream.pipe(Stream.decodeText(), Stream.splitLines, Stream.toAsyncIterable);
}
