import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { findForMessageMatch, openThreadFindOnQuery } from "./chat/threadFindStore";
import {
  filterSearchableThreads,
  groupProjectIdsByEnvironment,
  leadFor,
  nextShownOrder,
  type EnvironmentThreadSearchMatch,
  type ShownOrder,
  type ThreadSearchScope,
} from "@t3tools/client-runtime/state/thread-search";
import {
  foldSearchQuery,
  isMessageWordMatch,
  PALETTE_MESSAGE_LIMIT,
  pickedQuery,
  rankMessageMatches,
} from "@t3tools/shared/paletteSearch";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import * as Atom from "effect/reactivity/Atom";
import { ArchiveIcon, MessageSquareIcon } from "lucide-react";
import { createContext, use, useState } from "react";
import { useGT, useMessages } from "gt-react";

import {
  applyProviderInstanceSettings,
  deriveProviderInstanceEntries,
  type ProviderInstanceEntry,
} from "../providerInstances";
import { presentThreadShell, scopeProject } from "@t3tools/client-runtime/state/shell";
import { useArchivedThreadSnapshots } from "../lib/archivedThreadsState";
import { readThreadShell, usePaletteThreadShells } from "../state/entities";
import { useEnvironments } from "../state/environments";
import { environmentPresentations } from "../state/presentation";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { useThreadSearch } from "../state/queries";
import { primaryServerProvidersAtom } from "../state/server";
import { threadEnvironment } from "../state/threads";
import { useStableCallback } from "../hooks/useStableCallback";
import { useAtomCommand } from "../state/use-atom-command";
import { buildThreadRouteParams } from "../threadRoutes";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import type { SidebarThreadSummary } from "../types";
import { buildThreadActionItems, ITEM_ICON_CLASS } from "./CommandPalette.logic";
import {
  threadFilterValuesEqual,
  type ThreadFilterOption,
  type ThreadSwitcherFilters,
} from "./CommandPaletteThreadFilters.logic";
import { useEnvironmentLookups, useProjectLookups } from "./CommandPaletteLookups";
import { ThreadCommandSubtitle } from "./ThreadCommandSubtitle";
import {
  ThreadRowLeadingStatus,
  ThreadRowTrailingStatus,
  ThreadSearchPullRequestNumber,
} from "./ThreadStatusIndicators";
import { threadOpens } from "~/state/threadOpens";

const NO_PROJECT_FILTER = "none";
const NO_FILTER_OPTIONS: ReadonlyArray<ThreadFilterOption> = [];

type PaletteProviderEntry = Pick<
  ProviderInstanceEntry,
  "driverKind" | "displayName" | "acpRegistryAgentId" | "acpRegistryIconUrl"
>;

function sameProviderEntries(
  left: ReadonlyMap<string, PaletteProviderEntry>,
  right: ReadonlyMap<string, PaletteProviderEntry>,
): boolean {
  if (left.size !== right.size) return false;
  for (const [key, entry] of left) {
    const other = right.get(key);
    if (
      other === undefined ||
      other.driverKind !== entry.driverKind ||
      other.displayName !== entry.displayName ||
      other.acpRegistryAgentId !== entry.acpRegistryAgentId ||
      other.acpRegistryIconUrl !== entry.acpRegistryIconUrl
    ) {
      return false;
    }
  }
  return true;
}

// Only what a thread row shows of its provider, so a status push that leaves those alone
// does not rebuild every row.
const providerEntryByEnvironmentAndInstanceIdAtom = Atom.make((get) => {
  const primaryEnvironmentId = get(primaryEnvironmentIdAtom);
  const providersByEnvironment = get(environmentPresentations.providersByEnvironmentAtom);
  const entries = new Map<string, PaletteProviderEntry>();
  for (const [environmentId, presentation] of get(environmentPresentations.presentationsAtom)) {
    const derived = deriveProviderInstanceEntries(
      providersByEnvironment.get(environmentId) ??
        (environmentId === primaryEnvironmentId ? get(primaryServerProvidersAtom) : []),
    );
    const serverConfig = presentation.serverConfig;
    for (const entry of serverConfig
      ? applyProviderInstanceSettings(derived, serverConfig.settings, null)
      : derived) {
      entries.set(`${environmentId}:${entry.instanceId}`, {
        driverKind: entry.driverKind,
        displayName: entry.displayName,
        acpRegistryAgentId: entry.acpRegistryAgentId,
        acpRegistryIconUrl: entry.acpRegistryIconUrl,
      });
    }
  }
  return entries;
}).pipe(Atom.withEquality(sameProviderEntries), Atom.withLabel("command-palette:provider-entries"));

/**
 * The query thread rows match a pull request number against. A context, so typing re-renders
 * only the number, not every thread row.
 */
export const CommandPaletteThreadQueryContext = createContext("");

function PaletteThreadPullRequestNumber({ thread }: { thread: SidebarThreadSummary }) {
  return (
    <ThreadSearchPullRequestNumber
      thread={thread}
      query={use(CommandPaletteThreadQueryContext)}
      settled={thread.settledOverride === "settled"}
    />
  );
}

function useConnectedThreadSearch(
  query: string,
  projectIdsByEnvironment: ThreadSearchScope["projectIdsByEnvironment"],
) {
  const { environments } = useEnvironments();
  const { projectEnvironmentLocationById } = useEnvironmentLookups();
  const environmentIds: ReadonlyArray<EnvironmentId> = environments
    .filter((environment) => environment.connection.phase === "connected")
    .map((environment) => environment.environmentId);
  // The palette matches environment names when there are several; older rows must match the same.
  const environmentLabels =
    environments.length > 1
      ? Object.fromEntries(
          environmentIds.flatMap((environmentId) => {
            const label = projectEnvironmentLocationById.get(environmentId)?.label;
            return label === undefined || label === null ? [] : [[environmentId, label]];
          }),
        )
      : undefined;
  return useThreadSearch(environmentIds, query, {
    ...(environmentLabels === undefined ? {} : { environmentLabels }),
    ...(projectIdsByEnvironment === undefined ? {} : { projectIdsByEnvironment }),
  });
}

type PaletteActiveThread = {
  readonly environmentId: EnvironmentId;
  readonly id: ThreadId;
};

/**
 * Every visible thread as a palette item. Its own hook, so the rows are cached on the
 * threads alone and keep their identity while the query changes.
 */
function useThreadActionItems(input: {
  readonly activeThread: PaletteActiveThread | null;
  readonly runThread: (thread: SidebarThreadSummary) => Promise<void>;
  readonly filters: ThreadSwitcherFilters | null;
}) {
  const { activeThread, runThread, filters } = input;
  const messages = useMessages();
  const gt = useGT();
  const liveThreads = usePaletteThreadShells();
  const { environments } = useEnvironments();
  const archiveScope = filters?.archive ?? "active";
  const archive = useArchivedThreadSnapshots(
    archiveScope === "active"
      ? []
      : environments
          .filter((environment) => environment.connection.phase === "connected")
          .map((environment) => environment.environmentId),
  );
  const archivedThreads = archive.snapshots.flatMap(({ environmentId, snapshot }) =>
    snapshot.threads.map((thread) => presentThreadShell(environmentId, thread)),
  );
  const threads =
    archiveScope === "active"
      ? liveThreads
      : archiveScope === "archived"
        ? archivedThreads
        : [...liveThreads, ...archivedThreads];
  const { projectEnvironmentLocationById } = useEnvironmentLookups();
  const providerEntryByEnvironmentAndInstanceId = useAtomValue(
    providerEntryByEnvironmentAndInstanceIdAtom,
  );
  const { projectByKey: liveProjects, projectIconFallbacksByKey } = useProjectLookups();
  const projectByKey =
    archive.snapshots.length === 0
      ? liveProjects
      : new Map([
          ...archive.snapshots.flatMap(({ environmentId, snapshot }) =>
            snapshot.projects.map(
              (project) =>
                [`${environmentId}:${project.id}`, scopeProject(environmentId, project)] as const,
            ),
          ),
          ...liveProjects,
        ]);
  const matchesProject = (key: string) => {
    if (!filters?.project) return true;
    const project = projectByKey.get(key);
    return project?.isScratch
      ? threadFilterValuesEqual(filters.project, NO_PROJECT_FILTER)
      : threadFilterValuesEqual(filters.project, key) ||
          (project !== undefined && threadFilterValuesEqual(filters.project, project.title));
  };
  const projectIdsByEnvironment = filters?.project
    ? groupProjectIdsByEnvironment(
        [...projectByKey].flatMap(([key, project]) =>
          matchesProject(key)
            ? [{ environmentId: project.environmentId, projectId: project.id }]
            : [],
        ),
      )
    : undefined;
  const filteredThreads =
    filters?.project || filters?.model
      ? threads.filter((thread) => {
          const { instanceId, model } = thread.modelSelection;
          return (
            matchesProject(`${thread.environmentId}:${thread.projectId}`) &&
            (!filters.model ||
              threadFilterValuesEqual(filters.model, model) ||
              threadFilterValuesEqual(filters.model, `${instanceId}/${model}`))
          );
        })
      : threads;
  const threadItems = buildThreadActionItems(
    {
      threads: filteredThreads,
      archiveScope,
      ...(projectEnvironmentLocationById.size > 1
        ? {
            environmentLabelOf: (thread: (typeof threads)[number]) =>
              projectEnvironmentLocationById.get(thread.environmentId)?.label ?? null,
          }
        : {}),
      ...(activeThread ? { activeThread } : {}),
      projectByKey,
      icon: <MessageSquareIcon className={ITEM_ICON_CLASS} />,
      renderLeadingContent: (thread) =>
        thread.archivedAt === null ? (
          <ThreadRowLeadingStatus thread={thread} />
        ) : (
          <ArchiveIcon
            className="size-3.5 text-muted-foreground"
            aria-label={gt`Archived thread`}
          />
        ),
      renderTrailingContent: (thread) => (
        <>
          <PaletteThreadPullRequestNumber thread={thread} />
          <ThreadRowTrailingStatus thread={thread} />
        </>
      ),
      renderDescription: (thread, { projectTitle }) => {
        const projectKey = `${thread.environmentId}:${thread.projectId}`;
        const modelInstanceId =
          thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId;
        const providerEntry =
          providerEntryByEnvironmentAndInstanceId.get(
            `${thread.environmentId}:${modelInstanceId}`,
          ) ?? null;
        return (
          <ThreadCommandSubtitle
            project={projectByKey.get(projectKey) ?? null}
            projectIconFallbacks={projectIconFallbacksByKey.get(projectKey) ?? []}
            projectTitle={projectTitle ?? null}
            environmentLabel={
              projectEnvironmentLocationById.get(thread.environmentId)?.label ??
              gt({ context: "machine location" })`Remote`
            }
            branch={thread.branch}
            worktreePath={thread.worktreePath}
            isCurrent={
              thread.id === activeThread?.id && thread.environmentId === activeThread.environmentId
            }
            driverKind={providerEntry?.driverKind ?? null}
            providerDisplayName={
              thread.runtime?.providerName ?? providerEntry?.displayName ?? modelInstanceId
            }
            acpRegistryAgentId={providerEntry?.acpRegistryAgentId}
            acpRegistryIconUrl={providerEntry?.acpRegistryIconUrl}
          />
        );
      },
      runThread,
    },
    messages,
  );
  function threadFilterOptions(): {
    projects: ReadonlyArray<ThreadFilterOption>;
    models: ReadonlyArray<ThreadFilterOption>;
  } {
    const titleCounts = new Map<string, number>();
    for (const project of projectByKey.values()) {
      if (project.isScratch) continue;
      const title = project.title.toLowerCase().normalize("NFC");
      titleCounts.set(title, (titleCounts.get(title) ?? 0) + 1);
    }
    const projects = [...projectByKey].flatMap(([key, project]) => {
      if (project.isScratch) return [];
      const title = project.title.toLowerCase().normalize("NFC");
      const machine = projectEnvironmentLocationById.get(project.environmentId)?.label;
      return [
        {
          value: titleCounts.get(title) === 1 && title !== NO_PROJECT_FILTER ? project.title : key,
          label: project.title,
          ...(machine && projectEnvironmentLocationById.size > 1 ? { description: machine } : {}),
        },
      ];
    });
    if ([...projectByKey.values()].some((project) => project.isScratch)) {
      projects.push({ value: NO_PROJECT_FILTER, label: gt`No project` });
    }
    const models = new Map<string, ThreadFilterOption>();
    for (const thread of filterSearchableThreads(threads, archiveScope)) {
      const { instanceId, model } = thread.modelSelection;
      const value = `${instanceId}/${model}`;
      if (models.has(value)) continue;
      const entry = providerEntryByEnvironmentAndInstanceId.get(
        `${thread.environmentId}:${instanceId}`,
      );
      models.set(value, {
        value,
        label: model,
        description: entry?.displayName ?? instanceId,
      });
    }
    return {
      projects: projects.sort((a, b) => a.label.localeCompare(b.label)),
      models: [...models.values()].sort((a, b) => a.label.localeCompare(b.label)),
    };
  }

  const options =
    filters === null
      ? { projects: NO_FILTER_OPTIONS, models: NO_FILTER_OPTIONS }
      : threadFilterOptions();
  return { threadItems, projectIdsByEnvironment, archive, ...options };
}

/**
 * Every visible thread as a palette item, plus, for a non-empty
 * `threadSearchQuery`, the threads whose messages match, best first.
 */
export function useCommandPaletteThreadItems(input: {
  readonly activeThread: PaletteActiveThread | null;
  readonly threadSearchQuery: string;
  readonly hasInteractedWithResults?: boolean;
  readonly filters: ThreadSwitcherFilters | null;
}) {
  const { activeThread, threadSearchQuery, hasInteractedWithResults = false, filters } = input;
  const messages = useMessages();
  const navigate = useNavigate();
  const visitThread = useAtomCommand(threadEnvironment.visit, { reportFailure: false });
  // Ranking is relative to when the palette opened, so rows do not reorder as time passes.
  const [now] = useState(() => Date.now());
  // Rows already shown keep their places when a slower environment answers.
  const [shownOrder, setShownOrder] = useState<ShownOrder | null>(null);
  // Reads the query when picked, so the rows need not be rebuilt on every keystroke.
  const runThread = useStableCallback(async (thread: SidebarThreadSummary) => {
    // A pick sends its open with the query, always, so the server records
    // it; the thread view then skips its own open. The open thread is no pick.
    const isOpen =
      activeThread?.environmentId === thread.environmentId && activeThread.id === thread.id;
    if (threadSearchQuery.trim().length > 0 && !threadSearchQuery.startsWith(">") && !isOpen) {
      threadOpens.claim(thread.environmentId, thread.id, Date.now());
    }
    if (
      threadSearchQuery.trim().length > 0 &&
      !threadSearchQuery.startsWith(">") &&
      thread.lastVisitedAt !== undefined &&
      !isOpen
    ) {
      void visitThread({
        environmentId: thread.environmentId,
        input: {
          threadId: thread.id,
          // The palette's rows hold `updatedAt` through streaming ticks.
          visitedAt:
            readThreadShell(scopeThreadRef(thread.environmentId, thread.id))?.updatedAt ??
            thread.updatedAt,
          opened: true,
          searchQuery: pickedQuery(threadSearchQuery),
        },
      });
    }
    await navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
    });
  });
  const { threadItems, projects, models, projectIdsByEnvironment, archive } = useThreadActionItems({
    activeThread,
    runThread,
    filters,
  });
  const messageSearch = useConnectedThreadSearch(
    filters?.archive === "archived" ? "" : threadSearchQuery,
    projectIdsByEnvironment,
  );

  const itemByValue = new Map(threadItems.map((item) => [item.value, item]));
  const itemForMatch = (match: EnvironmentThreadSearchMatch) =>
    itemByValue.get(`thread:${match.environmentId}:${match.threadId}`);
  const rankedMessageItems = rankMessageMatches(
    messageSearch.matches,
    (match) => itemForMatch(match)?.threadSearch,
    foldSearchQuery(threadSearchQuery),
    now,
    { withoutTitleMatches: true },
  ).flatMap((match) => {
    const item = itemForMatch(match);
    if (!item) return [];
    // The snippet replaces the project line, so a message row is as tall as a title row.
    const { description: _description, ...rest } = item;
    return [
      {
        ...rest,
        // When the matching message was written, not when the thread last moved.
        ...(match.messageCreatedAt
          ? { timestamp: formatRelativeTimeLabel(match.messageCreatedAt, messages) }
          : {}),
        threadContentMatch: {
          source: match.source,
          snippet: match.snippet,
          query: messageSearch.query,
          quality: match.quality,
        },
        // Opens the thread with find on the word at the matched message, so it is in view.
        run: async () => {
          await item.run();
          openThreadFindOnQuery(
            scopedThreadKey(scopeThreadRef(match.environmentId, match.threadId)),
            findForMessageMatch(match, messageSearch.query),
          );
        },
      },
    ];
  });

  const messageItemByValue = new Map(rankedMessageItems.map((item) => [item.value, item]));
  const order = nextShownOrder(
    shownOrder,
    filters === null
      ? messageSearch.query
      : JSON.stringify([messageSearch.query, filters.project, filters.model, filters.archive]),
    rankedMessageItems.map((item) => item.value),
    PALETTE_MESSAGE_LIMIT,
    {
      locked: hasInteractedWithResults || messageSearch.isSettled,
      canLead: (value) => {
        const item = messageItemByValue.get(value);
        return !item?.secondary && isMessageWordMatch(item?.threadContentMatch.quality);
      },
    },
  );
  if (order !== shownOrder) setShownOrder(order);
  const threadMessageItems = order.keys
    .slice(0, order.shown)
    .flatMap((value) => messageItemByValue.get(value) ?? []);

  return {
    threadItems,
    projectOptions: projects,
    modelOptions: models,
    threadMessageItems,
    leadingMessageValue: leadFor(order, threadSearchQuery),
    now,
    isSearchPending: messageSearch.isPending,
    isSearchFailed: messageSearch.failed,
    isArchiveLoading: archive.isLoading,
    isArchiveFailed: archive.error !== null,
  };
}
