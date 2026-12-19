import type { TimestampFormat } from "@t3tools/contracts/settings";
import { T, useGT } from "gt-react";
import { useId, useState, type Ref } from "react";
import {
  naturalDateTimeText,
  parseNaturalDateTime,
  type NaturalDateTimeResult,
} from "../lib/naturalDateTime";
import { formatScheduledRunTime, resolveHour12 } from "../timestampFormat";
import { cn } from "~/lib/utils";
import { Input } from "./ui/input";

const currentTime = () => new Date();

interface State {
  readonly text: string;
  /** The `datetime-local` value this text last produced, or "" when it named no time. */
  readonly value: string;
  readonly result: NaturalDateTimeResult;
}

/**
 * A typed run time such as "tmr 3pm", "in 45 hours" or "friday at 11", previewed in the user's
 * 12- or 24-hour clock. Reports a `datetime-local` value, or "" while the text names no time.
 */
export function NaturalDateTimeInput({
  id,
  value,
  timestampFormat,
  now = currentTime,
  onValueChange,
  initialText,
  inputRef,
  disabled,
  className,
  previewClassName,
}: {
  readonly id?: string;
  readonly value: string;
  readonly timestampFormat: TimestampFormat;
  /** The clock that relative text such as "in 2 hours" counts from. */
  readonly now?: () => Date;
  readonly onValueChange: (value: string) => void;
  /** Text shown first instead of `value`, such as "in 1 hour". */
  readonly initialText?: string;
  readonly inputRef?: Ref<HTMLInputElement>;
  readonly disabled?: boolean;
  readonly className?: string;
  readonly previewClassName?: string;
}) {
  const gt = useGT();
  const hour12 = resolveHour12(timestampFormat);
  const previewId = useId();
  const parse = (text: string) => parseNaturalDateTime(text, now(), { hour12 });
  const [state, setState] = useState<State>(() => {
    const text = initialText ?? naturalDateTimeText(value, hour12);
    return { text, value, result: parse(text) };
  });
  // A value set from outside, such as a suggested next hour, replaces the typed text.
  if (value !== state.value) {
    const text = naturalDateTimeText(value, hour12);
    setState({ text, value, result: parse(text) });
  }

  const { result } = state;
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <Input
        ref={inputRef}
        id={id}
        type="text"
        nativeInput
        autoComplete="off"
        spellCheck={false}
        placeholder={gt`tomorrow 3pm, in 2 hours, fri at 11`}
        aria-describedby={previewId}
        aria-invalid={result.type === "invalid" || result.type === "nonexistent" || undefined}
        value={state.text}
        disabled={disabled}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => {
          const text = event.currentTarget.value;
          const next = parse(text);
          const nextValue = next.type === "ok" || next.type === "nonexistent" ? next.local : "";
          setState({ text, value: nextValue, result: next });
          if (nextValue !== value) onValueChange(nextValue);
        }}
      />
      <p
        id={previewId}
        aria-live="polite"
        className={cn(
          "text-xs",
          result.type === "invalid" || result.type === "nonexistent"
            ? "text-destructive"
            : "text-muted-foreground",
          previewClassName,
        )}
      >
        {result.type === "ok" ? (
          formatScheduledRunTime(result.date, timestampFormat, now())
        ) : result.type === "nonexistent" ? (
          <T>That time does not exist in your time zone.</T>
        ) : result.type === "invalid" ? (
          <T>Try “tomorrow 3pm”, “in 45 hours” or “friday at 11”.</T>
        ) : (
          <T>Type a time, such as “tomorrow 3pm”.</T>
        )}
      </p>
    </div>
  );
}
