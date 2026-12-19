import { expect, it } from "@effect/vitest";
import { matchCodexHandoff } from "./CodexHandoffTranscript.ts";

const mode = "injected" as const;
const coverage =
  "Context handoff (delta_since_target_last_seen):\nProvider context handoff. Covered app runs: 139-143.";
const saved = {
  mode,
  includedItems: 2,
  omittedItems: 105,
  items: [
    { role: "user" as const, text: coverage },
    { role: "user" as const, text: "[Historical user; item=prompt]\nhello" },
    {
      role: "assistant" as const,
      text: "[Historical assistant; item=activity]\nCommand: git status",
    },
  ],
};
const header = {
  role: "user" as const,
  text: coverage + "\nSelected 2 intact items; omitted 109 items. Historical material is context.",
};
const record = ({ role, text }: (typeof saved.items)[number]) =>
  JSON.stringify({
    type: "response_item",
    payload: {
      type: "message",
      role,
      content: [{ type: role === "user" ? "input_text" : "output_text", text }],
    },
  });
async function* lines(...items: (typeof saved.items)[number][]) {
  for (const item of items) yield record(item);
}

it("recovers the final header and counts from the matching delivered messages", async () => {
  expect(await matchCodexHandoff(lines(header, ...saved.items.slice(1)), saved)).toEqual({
    ...saved,
    omittedItems: 109,
    items: [header, ...saved.items.slice(1)],
  });
});

it("ignores a quoted header, reordered items, and partial sequences", async () => {
  expect(
    await matchCodexHandoff(
      lines(
        { role: "assistant", text: header.text },
        ...saved.items.slice(1),
        header,
        saved.items[2]!,
        saved.items[1]!,
        header,
        saved.items[1]!,
      ),
      saved,
    ),
  ).toBeUndefined();
});
