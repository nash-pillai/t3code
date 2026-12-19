import { Link } from "@tanstack/react-router";
import { formatCount, formatUsd } from "@t3tools/shared/usageFormat";
import type { UsageThreadTotals, ThreadModelTotals } from "@t3tools/shared/usageMerge";
import { T, useLocale, useGT } from "gt-react";
import { ArrowDownIcon, ArrowUpIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";
import { Button, InlineButton } from "../ui/button";

type Metric = "tokens" | "cost";
type Amounts = UsageThreadTotals | ThreadModelTotals;

function unknownCost(row: Amounts) {
  return row.records > 0 && row.unpricedRecords >= row.records;
}

function AmountCells({ row, metric }: { readonly row: Amounts; readonly metric: Metric }) {
  const locale = useLocale();
  return (
    <>
      <td className={metric === "tokens" ? "font-medium text-foreground" : undefined}>
        {formatCount(row.totalTokens, locale)}
      </td>
      <td>{formatCount(row.inputTokens, locale)}</td>
      <td>{formatCount(row.cachedInputTokens, locale)}</td>
      <td>{formatCount(row.outputTokens, locale)}</td>
      <td className={metric === "cost" ? "font-medium text-foreground" : undefined}>
        {unknownCost(row) ? <T>Unavailable</T> : formatUsd(row.costUsd, locale)}
        {!unknownCost(row) && row.unpricedRecords > 0 ? (
          <span className="block text-xs text-muted-foreground">
            <T>Partial estimate</T>
          </span>
        ) : null}
      </td>
    </>
  );
}

function ThreadRow({
  row,
  metric,
  compare,
}: {
  readonly row: UsageThreadTotals;
  readonly metric: Metric;
  readonly compare: (a: Amounts, b: Amounts) => number;
}) {
  const [expanded, setExpanded] = useState(false);
  const gt = useGT();
  const target = row.target;
  return (
    <>
      <tr className="border-b border-border hover:bg-muted/30">
        <th scope="row" className="text-left font-normal">
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={gt`Model breakdown`}
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              <ChevronRightIcon className={expanded ? "rotate-90" : undefined} />
            </Button>
            {target ? (
              <div className="min-w-0">
                <Link
                  to="/$environmentId/$threadId"
                  params={{ environmentId: target.environmentId, threadId: target.threadId }}
                  className="block max-w-80 whitespace-normal break-words font-medium text-foreground hover:underline"
                >
                  {target.title.trim() || gt`Open thread`}
                </Link>
                <span className="block max-w-80 truncate text-xs text-muted-foreground">
                  {target.label}
                </span>
              </div>
            ) : (
              <T>Unattributed</T>
            )}
          </div>
        </th>
        <AmountCells row={row} metric={metric} />
      </tr>
      {expanded
        ? [...row.models.entries()]
            .sort((a, b) => compare(a[1], b[1]))
            .map(([key, model]) => (
              <tr key={key} className="border-b border-border/60 bg-muted/25 text-xs">
                <th scope="row" className="text-left font-normal">
                  <span className="block max-w-80 whitespace-normal break-words pl-8">
                    {model.model} · {model.provider}
                  </span>
                </th>
                <AmountCells row={model} metric={metric} />
              </tr>
            ))
        : null}
    </>
  );
}

export function UsageThreadBreakdown({
  rows,
  metric,
}: {
  readonly rows: readonly UsageThreadTotals[];
  readonly metric: Metric;
}) {
  const [descending, setDescending] = useState(true);
  const gt = useGT();
  function compare(a: Amounts, b: Amounts) {
    if (metric === "cost" && unknownCost(a) !== unknownCost(b)) return unknownCost(a) ? 1 : -1;
    return (
      (descending ? -1 : 1) *
      (metric === "tokens" ? a.totalTokens - b.totalTokens : a.costUsd - b.costUsd)
    );
  }
  const sortHeader = (column: Metric, label: string) =>
    column === metric ? (
      <th scope="col" aria-sort={descending ? "descending" : "ascending"}>
        <InlineButton onClick={() => setDescending(!descending)}>
          {label}
          {descending ? <ArrowDownIcon className="size-3" /> : <ArrowUpIcon className="size-3" />}
        </InlineButton>
      </th>
    ) : (
      <th scope="col">{label}</th>
    );
  return (
    <>
      <div className="overflow-x-auto">
        <table
          aria-label={gt`Usage by thread`}
          className="w-full text-right text-sm whitespace-nowrap text-muted-foreground tabular-nums [&_td]:px-3 [&_th]:px-3 [&_th]:py-2"
        >
          <thead className="text-xs [&_th]:font-normal">
            <tr className="border-b border-border">
              <th scope="col" className="w-full text-left">
                <T>Thread</T>
              </th>
              {sortHeader("tokens", gt`Total tokens`)}
              <th scope="col">
                <T>Input</T>
              </th>
              <th scope="col">
                <T>Cached input</T>
              </th>
              <th scope="col">
                <T>Output</T>
              </th>
              {sortHeader("cost", gt`Est. API cost`)}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-6 text-center">
                  <T>No usage in this period</T>
                </td>
              </tr>
            ) : null}
            {[...rows].sort(compare).map((row) => (
              <ThreadRow
                key={
                  row.target
                    ? JSON.stringify([row.target.environmentId, row.target.threadId])
                    : "unattributed"
                }
                row={row}
                metric={metric}
                compare={compare}
              />
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        <T>Input includes cache writes. Cached reads are counted separately.</T>
      </p>
    </>
  );
}
