import type { ThreadArchiveScope } from "@t3tools/client-runtime/state/thread-search";

type FilterKind = "project" | "model";

export interface ThreadSwitcherFilters {
  readonly project: string;
  readonly model: string;
  readonly archive: ThreadArchiveScope;
}

interface FilterCompletion {
  readonly kind: FilterKind | "mention";
  readonly start: number;
  readonly value: string;
  readonly unclosedQuote: boolean;
}

export interface ThreadFilterOption {
  readonly value: string;
  readonly label: string;
  readonly description?: string;
}

export function parseThreadSwitcherQuery(query: string): {
  readonly text: string;
  readonly filters: ThreadSwitcherFilters;
  readonly completion: FilterCompletion | null;
} {
  const filters: { project: string; model: string; archive: ThreadArchiveScope } = {
    project: "",
    model: "",
    archive: "active",
  };
  let completion: FilterCompletion | null = null;
  let text = "";
  let end = 0;
  // Quoting keeps a project name with spaces in one token, including during completion.
  const tokens =
    /(?<!\S)(?:@?(project|model):(?:"((?:\\.|[^"\\])*)("|$)|([^\s"]*))|@([^\s]*))(?=\s|$)/giu;
  for (const match of query.matchAll(tokens)) {
    const kind = match[1]?.toLowerCase() as FilterKind | undefined;
    const value = match[2]?.replace(/\\(["\\])/gu, "$1") ?? match[4] ?? match[5] ?? "";
    const start = match.index;
    const tokenEnd = start + match[0].length;
    const mention = match[5]?.toLowerCase();
    if (mention === "archived" || mention === "all") {
      filters.archive = mention;
      text += query.slice(end, start);
      end = tokenEnd;
      continue;
    }
    if (kind === undefined && tokenEnd !== query.length) continue;
    text += query.slice(end, start);
    end = tokenEnd;
    if (kind !== undefined && value) filters[kind] = value;
    if (end === query.length) {
      completion = {
        kind: kind ?? "mention",
        start,
        value,
        unclosedQuote: match[2] !== undefined && match[3] !== '"',
      };
    }
  }
  return { text: (text + query.slice(end)).trim(), filters, completion };
}

export function threadFilterValuesEqual(left: string, right: string): boolean {
  return left.toLowerCase().normalize("NFC") === right.toLowerCase().normalize("NFC");
}

export function matchThreadFilterOptions(
  options: ReadonlyArray<ThreadFilterOption>,
  value: string,
): ThreadFilterOption[] {
  const words = value.toLowerCase().normalize("NFC").split(/\s+/u).filter(Boolean);
  return options
    .filter((option) => {
      const searchable = [option.label, option.description, option.value]
        .join(" ")
        .toLowerCase()
        .normalize("NFC");
      return words.every((word) => searchable.includes(word));
    })
    .slice(0, 8);
}

export function formatThreadFilter(kind: FilterKind, value: string): string {
  return `${kind}:${/[\s"\\]/u.test(value) ? JSON.stringify(value) : value}`;
}
