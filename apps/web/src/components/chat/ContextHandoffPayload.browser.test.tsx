import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type OrchestrationV2HandoffDetail } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { expect, it } from "vite-plus/test";

import { act, render } from "../../../test/render";
import { ContextHandoffPayload } from "./ContextHandoffPayload";
import { HandoffRow } from "./V2LifecycleRow";
import "~/index.css";

function row(detail: OrchestrationV2HandoffDetail) {
  return (
    <HandoffRow
      environmentId={EnvironmentId.make("test")}
      endpoints={{
        from: [{ instanceId: ProviderInstanceId.make("claude") }],
        to: { instanceId: ProviderInstanceId.make("codex"), model: undefined },
      }}
      providers={[]}
      renderDetails={() => <ContextHandoffPayload detail={detail} />}
    />
  );
}

it("keeps the timeline label and discloses the ordered native history and counts", async () => {
  await using screen = await render(
    row({
      fidelity: "recorded",
      status: "injected",
      payload: {
        mode: "injected",
        includedItems: 2,
        omittedItems: 109,
        items: [
          { role: "user", text: "Provider context handoff. Covered app runs: 139-143." },
          { role: "user", text: "Schedule for later" },
          { role: "assistant", text: "Command: vp test\nExit code: 0" },
        ],
      },
    }),
  );
  const toggle = screen.getByRole("button", { name: "Context handoff", exact: true });
  await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
  expect(screen.container.querySelectorAll("pre")).toHaveLength(0);
  await act(() => (toggle.element() as HTMLButtonElement).click());
  await expect.element(toggle).toHaveAttribute("aria-expanded", "true");
  expect([...screen.container.querySelectorAll("pre")].map((pre) => pre.textContent)).toEqual([
    "Provider context handoff. Covered app runs: 139-143.",
    "Schedule for later",
    "Command: vp test\nExit code: 0",
  ]);
  await expect.element(screen.getByText("Included: 2 · Omitted: 109")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Copy handoff payload" })).toBeVisible();
  await act(() => (toggle.element() as HTMLButtonElement).click());
  await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
  expect(screen.container.querySelectorAll("pre")).toHaveLength(0);
});

it("keeps the inline prompt separate and labels a historical reconstruction", async () => {
  await using screen = await render(
    <ContextHandoffPayload
      detail={{
        fidelity: "recorded",
        status: "inline",
        payload: {
          mode: "inline",
          context: "Context handoff\nHistorical output",
          userPrompt: "Continue from here",
          includedItems: 1,
          omittedItems: 2,
        },
      }}
    />,
  );
  expect([...screen.container.querySelectorAll("pre")].map((pre) => pre.textContent)).toEqual([
    "Context handoff\nHistorical output",
    "Continue from here",
  ]);
  await screen.rerender(
    <ContextHandoffPayload
      detail={{
        fidelity: "reconstructed",
        status: "inline",
        payload: {
          mode: "inline",
          context: "Reconstructed history",
          includedItems: 1,
          omittedItems: 2,
        },
      }}
    />,
  );
  await expect
    .element(screen.getByText("Reconstructed from the saved selection.", { exact: false }))
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Copy reconstruction" })).toBeVisible();
  await screen.rerender(
    <ContextHandoffPayload detail={{ fidelity: "metadata", status: "unconfirmed" }} />,
  );
  await expect.element(screen.getByText("Delivery unconfirmed")).toBeVisible();
  expect(screen.container.querySelectorAll("pre")).toHaveLength(0);
});
