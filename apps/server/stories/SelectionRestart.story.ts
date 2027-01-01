import { assert, describe, it } from "@effect/vitest";
import { TurnItemId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ProviderAdapterProtocolError } from "@t3tools/provider-core/server/ProviderAdapter";
import * as Effect from "effect/Effect";
import { Provider, Story, Thread } from "../testkit/story/Story.ts";
import { checkpointWorkspace } from "@t3tools/provider-testing/replayWorkspace";

describe("Spec: Selection Restart & Account Switches", () => {
  const primaryId = ProviderInstanceId.make("codex_primary");
  const shadowId = ProviderInstanceId.make("codex_shadow");
  const modelA = { instanceId: primaryId, model: "restart-model-a" };
  const modelB = { instanceId: primaryId, model: "restart-model-b" };

  it.effect("retries a failed selection restart session open before completing", () => {
    const story = Story.make({
      name: "selection-restart-retry-open",
      defaultModel: modelA,
      providers: {
        codex_primary: {
          driver: "codex",
          scriptOpenSession: true,
          planSelectionTransition: ({ current, target }) =>
            Effect.succeed(
              current.model === target.model
                ? { type: "apply_on_next_turn" }
                : { type: "restart_session" },
            ),
        },
      },
    });
    const t1 = Thread.ref("retry-open");
    return story(
      Story.when(Thread.create(t1)),
      Story.when(Thread.send(t1, "first")),
      Story.call(Provider.openSession, { threadId: t1, model: modelA.model }),
      Story.succeed(Provider.openSession),
      Story.turnStarts(t1, "first", { model: modelA.model }),

      // Restart active turn on model B: old turn interrupts, first replacement open fails,
      // outbox retry opens the replacement session cleanly and completes the run.
      Story.when(Thread.restart(t1, "second", { modelSelection: modelB })),
      Story.turnInterrupts(t1),
      Story.call(Provider.openSession, { threadId: t1, model: modelB.model }),
      Story.fail(Provider.openSession, Provider.openSessionError("simulated open failure")),
      Story.advance("10 seconds"),
      Story.call(Provider.openSession, { threadId: t1, model: modelB.model }),
      Story.succeed(Provider.openSession),
      Story.turnStarts(t1, "second", { model: modelB.model }),
      Story.emit(Provider.turnCompleted(t1)),

      Story.runs(t1, ["completed"]),
      Story.projection(t1, (p) => {
        assert.deepEqual(
          p.attempts.map((attempt) => attempt.status),
          ["superseded", "completed"],
        );
        assert.deepEqual(
          p.providerTurns.map((turn) => turn.status),
          ["interrupted", "completed"],
        );
        assert.isFalse(
          p.turnItems.some(
            (item) => item.type === "run_interrupt_request" || item.type === "run_interrupt_result",
          ),
        );
        assert.equal(p.runs.at(-1)?.modelSelection.model, modelB.model);
        assert.deepEqual(
          p.turnItems.flatMap((item) =>
            item.type === "user_message" && item.modelSwitch !== undefined
              ? [item.modelSwitch]
              : [],
          ),
          [{ from: modelA, to: modelB }],
        );
        const replacement = p.providerSessions.find((session) => session.model === modelB.model);
        assert.isDefined(replacement);
        assert.equal(p.providerThreads[0]?.providerSessionId, replacement.id);
        assert.notEqual(p.providerSessions[0]?.id, replacement.id);
      }),
    );
  });

  const accountSwitchModes = [
    "active",
    "pooled",
    "active-pooled",
    "separate-home",
    "cursor-shared",
    "cursor-active",
    "cursor-separate",
    "cursor-unavailable",
  ] as const;

  it.effect.each(accountSwitchModes)(
    "preserves native history only for compatible account switches (%s)",
    (mode) => {
      const active = mode === "active" || mode === "active-pooled" || mode === "cursor-active";
      const cursor = mode.startsWith("cursor-");
      const driver = cursor ? "cursor" : "codex";
      const firstAccountId = ProviderInstanceId.make("primary");
      const secondAccountId = ProviderInstanceId.make("shadow");
      const isolated = mode === "separate-home" || mode === "cursor-separate";
      const unavailable = mode === "cursor-unavailable";
      const pooled = mode === "pooled" || mode === "active-pooled";
      const capabilities = pooled
        ? {}
        : {
            sessions: {
              supportsMultipleProviderThreadsPerSession: false,
              supportsModelSwitchInSession: false,
            },
          };
      const primarySelection = { instanceId: firstAccountId, model: "gpt-5.4" };
      const shadowSelection = { instanceId: secondAccountId, model: "gpt-5.4" };
      const sharedKey = cursor ? "cursor:group:shared" : "codex:home:/shared";
      const story = Story.make({
        name: `account-switch-${mode}`,
        defaultModel: primarySelection,
        providers: {
          primary: {
            driver,
            capabilities,
            scriptResumeThread: true,
            continuationKey: isolated ? `${driver}:instance:primary` : sharedKey,
          },
          shadow: {
            driver,
            capabilities,
            scriptResumeThread: true,
            continuationKey: isolated ? `${driver}:instance:shadow` : sharedKey,
          },
        },
      });
      const { primary, shadow } = story.providers;
      const t1 = Thread.ref(`switch-${mode}`);
      let originalProviderThreadId = "";
      let originalSessionId = "";
      let originalNativeId: string | undefined;

      return story(
        Story.when(Thread.create(t1)),
        Story.when(Thread.send(t1, "first")),
        Story.turnStarts(t1, "first", { provider: primary }),
        ...(active ? [] : [Story.emit(Provider.turnCompleted(t1))]),
        Story.projection(t1, (p) => {
          const current = p.providerThreads.find((pt) => pt.id === p.thread.activeProviderThreadId);
          assert.isDefined(current);
          originalProviderThreadId = current.id;
          originalSessionId = current.providerSessionId ?? "";
          originalNativeId = current.nativeThreadRef?.nativeId ?? undefined;
          assert.isDefined(originalNativeId);
        }),

        ...(cursor && !active
          ? [
              Story.when(Thread.setModel(t1, shadowSelection)),
              Story.when(Thread.send(t1, "second")),
            ]
          : [
              Story.when(
                active
                  ? Thread.steer(t1, "second", { modelSelection: shadowSelection })
                  : Thread.send(t1, "second", { modelSelection: shadowSelection }),
              ),
            ]),
        ...(active ? [Story.turnInterrupts(t1, { provider: primary })] : []),
        ...(pooled
          ? [
              Story.call(primary.unloadThread, { threadId: t1, awaitClosed: true }),
              Story.succeed(primary.unloadThread),
            ]
          : []),

        ...(isolated
          ? [
              // Incompatible accounts start a separate native thread with handoff.
              Story.turnStarts(t1, /first[\s\S]*second/, { provider: shadow }),
              Story.emit(Provider.turnCompleted(t1)),
              Story.projection(t1, (p) => {
                const target = p.providerThreads.find(
                  (pt) => pt.id === p.thread.activeProviderThreadId,
                );
                assert.isDefined(target);
                assert.notEqual(target.id, originalProviderThreadId);
                assert.lengthOf(p.contextHandoffs, 1);
                assert.lengthOf(p.contextTransfers, 1);
                assert.deepEqual(
                  p.turnItems.flatMap((item) =>
                    item.type === "handoff" ? [item.contextHandoffId] : [],
                  ),
                  [p.contextHandoffs[0]!.id],
                );
              }),
            ]
          : unavailable
            ? [
                Story.call(shadow.resumeThread, { threadId: t1 }),
                Story.fail(
                  shadow.resumeThread,
                  new ProviderAdapterProtocolError({
                    driver: ProviderDriverKind.make("cursor"),
                    detail: "Local Cursor agent is unavailable",
                  }),
                ),
                Story.turnStarts(t1, /first[\s\S]*second/, { provider: shadow }),
                Story.emit(Provider.turnCompleted(t1)),
                Story.runs(t1, ["completed", "completed"]),
                Story.projection(t1, (p) => {
                  const target = p.providerThreads.find(
                    (pt) => pt.id === p.thread.activeProviderThreadId,
                  );
                  assert.equal(target?.providerInstanceId, secondAccountId);
                  assert.notEqual(target?.nativeThreadRef?.nativeId, originalNativeId);
                  assert.lengthOf(p.contextHandoffs, 1);
                  assert.isTrue(
                    p.turnItems.some(
                      (item) => item.type === "handoff" && item.title === "Recovered context",
                    ),
                  );
                  assert.lengthOf(p.providerTurns, 2);
                }),
              ]
            : [
                // Compatible accounts resume the native thread directly with no handoff,
                // then round-trips back to the original instance just as cleanly.
                Story.call(shadow.resumeThread, { threadId: t1 }),
                Story.succeed(shadow.resumeThread),
                Story.turnStarts(t1, "second", { provider: shadow }),
                Story.emit(Provider.turnCompleted(t1)),
                Story.projection(t1, (p) => {
                  const target = p.providerThreads.find(
                    (pt) => pt.id === p.thread.activeProviderThreadId,
                  );
                  assert.isDefined(target);
                  assert.equal(target.id, originalProviderThreadId);
                  assert.equal(target.providerInstanceId, secondAccountId);
                  assert.equal(target.nativeThreadRef?.nativeId, originalNativeId);
                  assert.notEqual(target.providerSessionId, originalSessionId);
                  assert.isEmpty(p.contextHandoffs);
                  assert.isEmpty(p.contextTransfers);
                }),

                Story.when(Thread.send(t1, "third", { modelSelection: primarySelection })),
                ...(pooled
                  ? [
                      Story.call(shadow.unloadThread, { threadId: t1, awaitClosed: true }),
                      Story.succeed(shadow.unloadThread),
                    ]
                  : []),
                Story.call(primary.resumeThread, { threadId: t1 }),
                Story.succeed(primary.resumeThread),
                Story.turnStarts(t1, "third", { provider: primary }),
                Story.emit(Provider.turnCompleted(t1)),
                Story.projection(t1, (p) => {
                  const returned = p.providerThreads.find(
                    (pt) => pt.id === p.thread.activeProviderThreadId,
                  );
                  assert.equal(returned?.id, originalProviderThreadId);
                  assert.equal(returned?.providerInstanceId, firstAccountId);
                  assert.equal(returned?.nativeThreadRef?.nativeId, originalNativeId);
                  assert.isEmpty(p.contextHandoffs);
                }),
              ]),
      );
    },
  );

  it.effect("retries the original writer after a limited run and a failed release", () => {
    const primarySelection = { instanceId: primaryId, model: "gpt-5.4" };
    const shadowSelection = { instanceId: shadowId, model: "gpt-5.4" };
    const account = {
      driver: "codex",
      scriptResumeThread: true,
      trackNativeWriter: true,
      continuationKey: "codex:home:/shared",
    };
    const story = Story.make({
      name: "account-switch-retry-source-writer",
      defaultModel: primarySelection,
      providers: { codex_primary: account, codex_shadow: account },
    });
    const { codex_primary: primary, codex_shadow: shadow } = story.providers;
    const thread = Thread.ref("limited-writer");
    const sibling = Thread.ref("other-thread-on-source");
    let originalNativeId: string | undefined;

    return story(
      Story.when(Thread.create(thread)),
      Story.when(Thread.send(thread, "original")),
      Story.turnStarts(thread, "original", { provider: primary }),
      Story.emit(Provider.turnCompleted(thread)),
      Story.when(Thread.create(sibling)),
      Story.when(Thread.send(sibling, "keep running")),
      Story.turnStarts(sibling, "keep running", { provider: primary }),
      Story.projection(thread, (p) => {
        const activeThread = p.providerThreads.find(
          (t) => t.id === p.thread.activeProviderThreadId,
        );
        originalNativeId = activeThread?.nativeThreadRef?.nativeId ?? undefined;
        assert.isDefined(originalNativeId);
      }),

      Story.when(Thread.send(thread, "limited")),
      Story.turnStarts(thread, "limited", { provider: primary }),
      Story.emit(
        Provider.turnFailed(thread, {
          message: "Usage limit reached",
          code: "usage_limit",
          class: "usage_limit",
        }),
      ),
      Story.when(Thread.send(thread, "switch", { modelSelection: shadowSelection })),
      Story.call(primary.unloadThread, { threadId: thread, awaitClosed: true }),
      Story.fail(
        primary.unloadThread,
        new ProviderAdapterProtocolError({
          driver: ProviderDriverKind.make("codex"),
          detail: "The app-server did not confirm the close",
        }),
      ),
      Story.runs(thread, ["completed", "failed", "failed"]),

      // The projected thread now points at shadow. Only the original live writer knows it
      // still owns the native conversation.
      Story.when(Thread.send(thread, "retry", { modelSelection: shadowSelection })),
      Story.call(primary.unloadThread, { threadId: thread, awaitClosed: true }),
      Story.succeed(primary.unloadThread),
      Story.call(shadow.resumeThread, { threadId: thread }),
      Story.succeed(shadow.resumeThread),
      Story.turnStarts(thread, /retry$/, { provider: shadow }),
      Story.emit(Provider.turnCompleted(thread)),
      Story.emit(Provider.turnCompleted(sibling)),
      Story.runs(sibling, ["completed"]),
      Story.projection(thread, (p) => {
        const active = p.providerThreads.find((t) => t.id === p.thread.activeProviderThreadId);
        assert.equal(active?.nativeThreadRef?.nativeId, originalNativeId);
        assert.equal(active?.providerInstanceId, shadowId);
        assert.isTrue(p.contextHandoffs.every((handoff) => handoff.transferId === null));
        assert.isEmpty(p.contextTransfers);
      }),
    );
  });

  it.effect("[#54516] retries the release after the old account keeps a steered thread", () => {
    const primarySelection = { instanceId: primaryId, model: "gpt-5.4" };
    const shadowSelection = { instanceId: shadowId, model: "gpt-5.4" };
    const account = {
      driver: "codex",
      scriptResumeThread: true,
      continuationKey: "codex:home:/shared",
    } as const;
    const story = Story.make({
      name: "account-switch-unreleased",
      defaultModel: primarySelection,
      providers: { codex_primary: account, codex_shadow: account },
    });
    const { codex_primary: primary, codex_shadow: shadow } = story.providers;
    const t1 = Thread.ref("switch-unreleased");
    return story(
      Story.when(Thread.create(t1)),
      Story.when(Thread.send(t1, "first")),
      Story.turnStarts(t1, "first", { provider: primary }),
      Story.when(Thread.restart(t1, "second", { modelSelection: shadowSelection })),
      Story.turnInterrupts(t1, { provider: primary }),
      Story.call(primary.unloadThread, { threadId: t1 }),
      Story.fail(
        primary.unloadThread,
        (call) =>
          new ProviderAdapterProtocolError({ driver: call.driver, detail: "thread not closed" }),
      ),
      Story.runs(t1, ["failed"]),

      Story.when(Thread.send(t1, "third", { modelSelection: shadowSelection })),
      Story.call(primary.unloadThread, { threadId: t1 }),
      Story.succeed(primary.unloadThread),
      Story.call(shadow.resumeThread, { threadId: t1 }),
      Story.succeed(shadow.resumeThread),
      // The failed run's message never reached a provider, so it goes along with this one.
      Story.turnStarts(t1, /second[\s\S]*third/, { provider: shadow }),
      Story.emit(Provider.turnCompleted(t1)),
      Story.runs(t1, ["failed", "completed"]),
      Story.projection(t1, (p) => {
        assert.lengthOf(p.providerThreads, 1);
        assert.equal(p.providerThreads[0]?.providerInstanceId, shadowId);
      }),
    );
  });
});

describe("Regressions: Selection Restart & Workspace Handoff", () => {
  const codexModel = {
    instanceId: ProviderInstanceId.make("codex"),
    model: "restart-model-a",
  };

  it.effect.each([{ mode: "pooled" }, { mode: "exclusive" }] as const)(
    "[#22971] [#39410] a workspace handoff on a $mode session resumes in the worktree",
    ({ mode }) =>
      Effect.gen(function* () {
        const cwd = yield* checkpointWorkspace(`story-handoff-${mode}`);
        const handoffCwd = yield* checkpointWorkspace(`story-handoff-${mode}-target`);
        const exclusive = mode === "exclusive";
        let nativeThreadId: string | undefined;
        const story = Story.make({
          name: `workspace-handoff-${mode}`,
          defaultModel: codexModel,
          providers: {
            codex: {
              driver: "codex",
              scriptResumeThread: true,
              capabilities: exclusive
                ? {
                    sessions: {
                      supportsMultipleProviderThreadsPerSession: false,
                      supportsModelSwitchInSession: false,
                    },
                  }
                : {},
            },
          },
        });
        const t1 = Thread.ref(`handoff-${mode}`);
        const handoffTool = {
          id: TurnItemId.make(`turn-item:handoff:${mode}:tool`),
          type: "dynamic_tool",
          toolName: exclusive ? "mcp__t3-code__t3_worktree_handoff" : "t3-code.t3_worktree_handoff",
          input: { branch: "repro-handoff" },
          output: null,
        } as const;

        yield* story(
          Story.when(Thread.create(t1, { worktreePath: cwd })),
          Story.when(Thread.send(t1, "move to a worktree")),
          Story.call(Provider.startTurn, { threadId: t1, text: "move to a worktree", cwd }),
          Story.succeed(Provider.startTurn),
          Story.emit(Provider.turnRunning(t1)),
          Story.projection(t1, (p) => {
            nativeThreadId = p.providerThreads[0]?.nativeThreadRef?.nativeId ?? undefined;
            assert.isDefined(nativeThreadId);
          }),
          Story.emit(Provider.turnItem(t1, { ...handoffTool, status: "running" })),

          // Handoff rebinds the thread's worktree and commits a queued continuation in one command.
          Story.when(
            Thread.updateMetadata(t1, {
              branch: "repro-handoff",
              worktreePath: handoffCwd,
              continuation: "resume",
            }),
          ),
          // Pooled sessions interrupt and unload the old turn; the server settles the handoff run as completed.
          ...(exclusive
            ? []
            : [
                Story.call(Provider.interruptTurn, { threadId: t1 }),
                Story.succeed(Provider.interruptTurn),
                Story.emit(Provider.turnItem(t1, { ...handoffTool, status: "interrupted" })),
                Story.emit(Provider.noWait(Provider.turnInterrupted(t1))),
                Story.call(Provider.unloadThread, { threadId: t1 }),
                Story.succeed(Provider.unloadThread),
              ]),
          Story.call(Provider.resumeThread, { threadId: t1, nativeThreadId: /^native:/ }),
          Story.succeed(Provider.resumeThread),
          Story.call(Provider.startTurn, {
            threadId: t1,
            text: /Handoff succeeded\..*If work remains, continue here\. Otherwise, confirm the move and stop\./,
            cwd: handoffCwd,
          }),
          Story.succeed(Provider.startTurn),
          Story.emit(Provider.turnRunning(t1)),
          Story.emit(Provider.turnCompleted(t1)),

          Story.runs(t1, ["completed", "completed"]),
          Story.projection(t1, (p) => {
            assert.equal(p.thread.worktreePath, handoffCwd);
            assert.deepEqual(
              p.turnItems.filter((item) => item.type === "user_message").map((item) => item.text),
              ["move to a worktree"],
            );
            assert.isTrue(
              p.turnItems.some(
                (item) => item.type === "notification" && item.summary === "Resumed thread",
              ),
            );
            assert.equal(p.runs[1]?.providerThreadId, p.runs[0]?.providerThreadId);
            assert.equal(p.providerThreads[0]?.nativeThreadRef?.nativeId, nativeThreadId);
            assert.isFalse(
              p.turnItems.some(
                (item) => item.type === "run_interrupt_result" || item.type === "error",
              ),
            );
            assert.equal(
              p.turnItems.find((item) => item.id === handoffTool.id)?.status,
              "completed",
            );
          }),
        );
      }),
  );

  it.effect("[#64083] a handoff that lands after Stop moves the thread without resuming it", () =>
    Effect.gen(function* () {
      const cwd = yield* checkpointWorkspace("story-handoff-stopped");
      const handoffCwd = yield* checkpointWorkspace("story-handoff-stopped-target");
      const story = Story.make({ name: "handoff-stopped-caller", defaultModel: codexModel });
      const t1 = Thread.ref("handoff-stopped-caller");
      yield* story(
        Story.when(Thread.create(t1, { worktreePath: cwd })),
        Story.when(Thread.send(t1, "move to a worktree")),
        Story.call(Provider.startTurn, { threadId: t1, cwd }),
        Story.succeed(Provider.startTurn),
        Story.emit(Provider.turnRunning(t1)),
        Story.when(Thread.interrupt(t1)),
        Story.call(Provider.interruptTurn, { threadId: t1 }),
        Story.when(Thread.updateMetadata(t1, { worktreePath: handoffCwd, continuation: "resume" })),
        Story.succeed(Provider.interruptTurn),
        Story.emit(Provider.turnInterrupted(t1)),
        Story.call(Provider.unloadThread, { threadId: t1 }),
        Story.succeed(Provider.unloadThread),
        Story.runs(t1, ["interrupted"]),
        Story.projection(t1, (p) => {
          assert.equal(p.thread.worktreePath, handoffCwd);
        }),
      );
    }),
  );

  it.effect(
    "[PR #27141] Stop during a restart interrupts the turn the restart could not stop",
    () => {
      const story = Story.make({ name: "stop-during-restart", defaultModel: codexModel });
      const t1 = Thread.ref("stop-during-restart");
      const softCancel = Story.tag("soft-cancel", Provider.interruptTurn);
      const hardStop = Story.tag("hard-stop", Provider.interruptTurn);

      return story(
        Story.runningTurn(t1, "first"),
        // Restart's soft interrupt hangs (wedged provider); user Stop sends requestRuntimeRestart=true.
        Story.when(Thread.restart(t1, "Are you still going?")),
        Story.call(softCancel, { threadId: t1 }),
        Story.when(Thread.interrupt(t1)),
        Story.call(hardStop, { threadId: t1, requestRuntimeRestart: true }),
        Story.succeed(hardStop),
        Story.emit(Provider.turnInterrupted(t1)),

        Story.runs(t1, ["interrupted"]),
        Story.projection(t1, (p) => {
          assert.deepEqual(
            p.providerTurns.map((turn) => turn.status),
            ["interrupted"],
          );
        }),
      );
    },
  );
});
