import {
  selectEnvironmentUsage,
  type EnvironmentUsageStatus,
} from "@t3tools/client-runtime/state/usage-selection";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { UsageDay, USAGE_CONTRACT_VERSION, type UsageBucket } from "@t3tools/contracts/usage";
import type { UsageThreadTotals } from "@t3tools/shared/usageMerge";
import { expect, it } from "vite-plus/test";
import { act, render } from "../../../test/render";
import { UsageThreadBreakdown } from "./UsageThreadBreakdown";
import "~/index.css";

const environmentId = EnvironmentId.make("host-a");

function row(
  title: string,
  totalTokens: number,
  costUsd: number,
  unpricedRecords = 0,
): UsageThreadTotals {
  const amounts = {
    totalTokens,
    inputTokens: totalTokens - 8,
    cachedInputTokens: 5,
    outputTokens: 3,
    costUsd,
    records: 2,
    unpricedRecords,
  };
  const split = {
    totalTokens: totalTokens / 2,
    inputTokens: amounts.inputTokens / 2,
    cachedInputTokens: 2,
    outputTokens: 2,
    records: 1,
  };
  return {
    ...amounts,
    target: {
      environmentId,
      label: "Laptop",
      threadId: ThreadId.make("import:codex:" + title),
      title,
    },
    models: new Map([
      [
        "a",
        {
          ...split,
          model: "first",
          provider: "codex",
          costUsd,
          unpricedRecords: Number(unpricedRecords === 2),
        },
      ],
      [
        "b",
        {
          ...split,
          model: "second",
          provider: "codex",
          cachedInputTokens: 3,
          outputTokens: 1,
          costUsd: 0,
          unpricedRecords: Number(unpricedRecords > 0),
        },
      ],
    ]),
  };
}

it("sorts by the active metric, shows price gaps, expands models and links to the right host", async () => {
  const rows = [
    row("MostTokens", 500, 1, 1),
    row("MostExpensive", 100, 5),
    row("Unknown", 200, 0, 2),
  ];
  await using screen = await render(<UsageThreadBreakdown rows={rows} metric="cost" />);
  const links = () => [...screen.container.querySelectorAll("tbody a")].map((a) => a.textContent);
  expect(links()).toEqual(["MostExpensive", "MostTokens", "Unknown"]);
  await expect.element(screen.getByText("Partial estimate")).toBeVisible();
  await expect.element(screen.getByText("Unavailable")).toBeVisible();
  await act(() =>
    (
      screen.getByRole("button", { name: "Model breakdown" }).first().element() as HTMLElement
    ).click(),
  );
  await expect.element(screen.getByText("first · codex")).toBeVisible();
  await expect.element(screen.getByText("second · codex")).toBeVisible();
  await act(() =>
    (
      screen.getByRole("button", { name: "Model breakdown" }).first().element() as HTMLElement
    ).click(),
  );
  expect(screen.container.querySelectorAll("tbody tr")).toHaveLength(3);
  await act(() =>
    (screen.getByRole("button", { name: "Est. API cost" }).element() as HTMLElement).click(),
  );
  expect(links()).toEqual(["MostTokens", "MostExpensive", "Unknown"]);
  await screen.rerender(<UsageThreadBreakdown key="tokens" rows={rows} metric="tokens" />);
  expect(links()).toEqual(["MostTokens", "Unknown", "MostExpensive"]);
  await act(() =>
    (screen.getByRole("link", { name: "MostTokens" }).element() as HTMLElement).click(),
  );
  await expect
    .poll(() => decodeURIComponent(screen.router?.state.location.pathname ?? ""))
    .toBe("/host-a/import:codex:MostTokens");
});

it("keeps only the selected host and visible providers in the thread view", () => {
  const day = UsageDay.make("2026-12-11");
  const amounts = {
    totals: {
      uncachedInputTokens: 3,
      cachedInputTokens: 2,
      cacheCreationTokens: 0,
      outputTokens: 5,
      reasoningTokens: 1,
    },
    costUsd: 1,
    records: 1,
    unpricedRecords: 0,
  };
  const cell = (provider: UsageBucket["provider"]): UsageBucket => ({
    ...amounts,
    provider,
    day,
    model: "test",
    sessions: 1,
    cacheSavingsUsd: 0,
    costSource: "modelPriced",
    threads: [{ ...amounts, thread: { threadId: ThreadId.make("id"), title: "Title" } }],
  });
  const host = (id: string): EnvironmentUsageStatus => ({
    environmentId: EnvironmentId.make(id),
    label: id,
    pinned: false,
    isPending: false,
    canReadDiagnostics: true,
    accessRequests: [],
    isConnected: true,
    error: null,
    summary: {
      contractVersion: USAGE_CONTRACT_VERSION,
      readAt: "2026-12-11T10:00:00Z",
      timeZone: "UTC",
      sinceDay: day,
      untilDay: day,
      buckets: [cell("codex"), cell("claude")],
      sources: (["codex", "claude"] as const).map((provider) => ({
        fingerprint: { provider, hostId: id, resolvedHomePath: "/home", volumeId: id },
        status: "ok",
        scannedFiles: 1,
        skippedFiles: 0,
        malformedRecords: 0,
        distinctSessions: 1,
        message: null,
      })),
      pricing: { status: "fresh", source: "litellm", fetchedAt: null, knownModels: 1 },
      scanDurationMs: 1,
    },
  });
  const { merged } = selectEnvironmentUsage(
    [host("host-a"), host("host-b")],
    new Set([environmentId]),
    new Set(["claude"]),
    true,
  );
  expect(merged.totalTokens).toBe(10);
  expect(merged.threads).toMatchObject([
    { target: { environmentId }, totalTokens: 10, costUsd: 1 },
  ]);
  expect([...merged.threads![0]!.models.values()].map((m) => m.provider)).toEqual(["codex"]);
});
