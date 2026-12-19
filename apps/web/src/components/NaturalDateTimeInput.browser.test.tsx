import type { TimestampFormat } from "@t3tools/contracts/settings";
import { useState } from "react";
import { describe, expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../test/render";
import { NaturalDateTimeInput } from "./NaturalDateTimeInput";

import "~/index.css";

// Wednesday, December 16, 2026, 14:30.
const now = () => new Date(2026, 11, 16, 14, 30);

function Harness({
  timestampFormat,
  initial = "",
  initialText,
  values,
}: {
  readonly timestampFormat: TimestampFormat;
  readonly initial?: string;
  readonly initialText?: string;
  readonly values: string[];
}) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <label htmlFor="run-at">Run on</label>
      <NaturalDateTimeInput
        id="run-at"
        value={value}
        timestampFormat={timestampFormat}
        now={now}
        {...(initialText === undefined ? {} : { initialText })}
        onValueChange={(next) => {
          values.push(next);
          setValue(next);
        }}
      />
      <button type="button" onClick={() => setValue("2027-01-05T08:00")}>
        Suggest
      </button>
    </>
  );
}

describe("NaturalDateTimeInput", () => {
  it("previews typed times on a 24-hour clock", async () => {
    const values: string[] = [];
    await using screen = await render(
      <Harness timestampFormat="24-hour" initialText="in 1 hour" values={values} />,
    );
    const input = screen.getByRole("textbox", { name: "Run on" });
    await expect.element(input).toHaveValue("in 1 hour");
    await expect.element(screen.getByText(/Wed.*Dec.*16.*15:30/)).toBeVisible();

    await userEvent.fill(input, "tmr 3pm");
    await expect.element(screen.getByText(/Thu.*Dec.*17.*15:00/)).toBeVisible();
    expect(screen.container.textContent).not.toMatch(/\bPM\b/i);
    expect(values.at(-1)).toBe("2026-12-17T15:00");

    await userEvent.fill(input, "friday at 11");
    await expect.element(screen.getByText(/Fri.*Dec.*18.*11:00/)).toBeVisible();
    expect(values.at(-1)).toBe("2026-12-18T11:00");

    await userEvent.fill(input, "whenever");
    await expect.element(input).toHaveAttribute("aria-invalid", "true");
    await expect.element(screen.getByText(/Try “tomorrow 3pm”/)).toBeVisible();
    expect(values.at(-1)).toBe("");
  });

  it("previews on a 12-hour clock and replaces text when the value is set from outside", async () => {
    const values: string[] = [];
    await using screen = await render(
      <Harness timestampFormat="12-hour" initial="2026-12-20T15:00" values={values} />,
    );
    const input = screen.getByRole("textbox", { name: "Run on" });
    await expect.element(input).toHaveValue("2026-12-20 3:00pm");
    await expect.element(screen.getByText(/Sun.*Dec.*20.*3:00\sPM/i)).toBeVisible();

    await userEvent.fill(input, "in 45 hours");
    await expect.element(screen.getByText(/Fri.*Dec.*18.*11:30\sAM/i)).toBeVisible();
    expect(values.at(-1)).toBe("2026-12-18T11:30");

    await screen.getByRole("button", { name: "Suggest" }).click();
    await expect.element(input).toHaveValue("2027-01-05 8:00am");
    await expect.element(screen.getByText(/Jan.*5.*2027.*8:00\sAM/i)).toBeVisible();
  });
});
