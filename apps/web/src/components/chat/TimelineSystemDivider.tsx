import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

import { ChevronRightIcon } from "lucide-react";
import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { WorkLogButton, WorkLogRow } from "./WorkLog";

export function TimelineSystemDivider(props: {
  readonly label: string;
  readonly detail?: ReactNode | null;
  readonly centerDetail?: boolean;
  readonly tone?: "neutral" | "danger";
  readonly icon?: LucideIcon;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
  readonly disclosure?:
    | {
        readonly expanded: boolean;
        readonly controls: string;
        readonly toggle: () => void;
      }
    | undefined;
}) {
  const Icon = props.icon;
  const danger = props.tone === "danger";
  // The slot stays without an icon so the text lines up with the work rows.
  const icon = (
    <span
      className={cn(
        "flex size-4 items-center justify-center",
        danger ? "text-destructive" : "text-icon-muted",
      )}
    >
      {props.disclosure === undefined ? (
        Icon ? (
          <Icon aria-hidden className="block size-4 shrink-0 stroke-2" />
        ) : null
      ) : (
        <ChevronRightIcon
          aria-hidden
          className={cn("size-3 shrink-0", props.disclosure.expanded && "rotate-90")}
        />
      )}
    </span>
  );
  const inlineDetail = props.detail != null && typeof props.detail !== "string";
  const label = (
    <span
      className={cn(
        "flex min-w-0 flex-wrap gap-1.5",
        props.centerDetail ? "items-center" : "items-baseline",
        danger && "text-destructive",
        props.onAction && !danger && "group-hover/timeline-row:text-foreground",
      )}
    >
      {props.disclosure === undefined ? (
        <span className="max-w-full shrink-0">{props.label}</span>
      ) : (
        <button
          type="button"
          aria-expanded={props.disclosure.expanded}
          aria-controls={props.disclosure.controls}
          onClick={props.disclosure.toggle}
          className="inline-flex max-w-full shrink-0 cursor-pointer items-center gap-1.5 rounded-sm hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          {Icon ? <Icon aria-hidden className="size-3 shrink-0" /> : null}
          {props.label}
        </button>
      )}
      {props.detail ? (
        <span
          className={cn(
            "min-w-0 opacity-70",
            inlineDetail ? "inline-flex items-center" : "truncate",
          )}
        >
          {props.detail}
        </span>
      ) : null}
    </span>
  );

  return (
    <div className="py-1">
      {props.onAction ? (
        <SharedTooltipTrigger
          render={
            <WorkLogButton
              aria-label={props.actionLabel}
              onClick={props.onAction}
              icon={icon}
              label={label}
              wrapLabel
            />
          }
          label={props.actionLabel}
        />
      ) : (
        <WorkLogRow icon={icon} label={label} wrapLabel />
      )}
    </div>
  );
}
