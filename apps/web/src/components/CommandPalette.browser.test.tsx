import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";
import {
  EnvironmentId,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { openCommandPalette, openCommandPaletteSubmenu } from "../commandPaletteBus";
import { useCommandPaletteStore } from "../commandPaletteStore";
import { LAST_USED_PROJECT_STORAGE_KEY } from "../hooks/useHandleNewThread";
import { removeLocalStorageItem } from "../hooks/useLocalStorage";
import { installCommandPaletteCommands } from "../shortcuts/commandPaletteCommands";
import type { ArchivedSnapshotEntry } from "@t3tools/client-runtime/state/threads";
import * as DateTime from "effect/DateTime";
import { makeThreadProjectionFixture, makeThreadFixture } from "../test-fixtures";
import type { Project, Thread } from "../types";
import { CommandPalette } from "./CommandPalette";
import { COMMAND_PALETTE_ACTION_USE_KEY, filterCommandPaletteGroups } from "./CommandPalette.logic";
import { buildThreadActionPaletteItem } from "./CommandPaletteThreadActions";

const entities = vi.hoisted(() => ({
  projects: [] as ReadonlyArray<Project>,
  threads: [] as ReadonlyArray<Thread>,
  activeThread: undefined as Thread | undefined,
  archive: null as ArchivedSnapshotEntry | null,
  handleNewThread: vi.fn(async () => undefined),
  preloadThreadPullRequestsPanel: vi.fn(),
}));
vi.mock("./CommandPalette.logic", { spy: true });
vi.mock("./chat/rightPanelSurfacePreload", async (original) => ({
  ...(await original<typeof import("./chat/rightPanelSurfacePreload")>()),
  preloadThreadPullRequestsPanel: entities.preloadThreadPullRequestsPanel,
}));
vi.mock("../state/server", async (original) => {
  const actual = await original<typeof import("../state/server")>();
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@t3tools/shared/keybindings");
  const { THREAD_JUMP_KEYBINDING_COMMANDS } = await import("@t3tools/contracts/keybindings");
  // The default jump bindings are desktop-only; these hold in the browser too.
  const jumpBindings = compileResolvedKeybindingsConfig(
    THREAD_JUMP_KEYBINDING_COMMANDS.map((command, index) => ({
      key: `mod+${index + 1}`,
      command,
    })),
  );
  return { ...actual, primaryServerKeybindingsAtom: Atom.make(jumpBindings) };
});
vi.mock("../hooks/useHandleNewThread", async (original) => {
  const actual = await original<typeof import("../hooks/useHandleNewThread")>();
  return {
    ...actual,
    useHandleNewThread: () => ({
      ...actual.useHandleNewThread(),
      activeThread: entities.activeThread,
      handleNewThread: entities.handleNewThread,
    }),
  };
});
vi.mock("../state/environments", async (original) => {
  const actual = await original<typeof import("../state/environments")>();
  return {
    ...actual,
    useEnvironments: () => {
      const state = actual.useEnvironments();
      return entities.archive === null
        ? state
        : {
            ...state,
            environments: [
              {
                environmentId: entities.archive.environmentId,
                label: "Local",
                connection: { phase: "connected" },
                entry: { target: { _tag: "PrimaryConnectionTarget" } },
                serverConfig: null,
              },
            ],
          };
    },
  };
});
vi.mock("../lib/archivedThreadsState", async (original) => ({
  ...(await original<typeof import("../lib/archivedThreadsState")>()),
  useArchivedThreadSnapshots: (ids: readonly EnvironmentId[]) => ({
    snapshots:
      entities.archive && ids.includes(entities.archive.environmentId) ? [entities.archive] : [],
    error: null,
    isLoading: false,
    refresh: () => undefined,
  }),
}));
vi.mock("../state/entities", async (original) => ({
  ...(await original<typeof import("../state/entities")>()),
  useProjects: () => entities.projects,
  usePaletteThreadShells: () => entities.threads,
  readVisibleThreadShells: () => entities.threads,
  useServerConfigs: () =>
    new Map([[EnvironmentId.make("local"), { environment: { capabilities: {} } }]]),
}));

function setup(state: Partial<typeof entities> = {}) {
  // Earlier browser test files share this origin's localStorage; a remembered project
  // that is not listed here hides the default "New thread in <project>" row.
  removeLocalStorageItem(LAST_USED_PROJECT_STORAGE_KEY);
  removeLocalStorageItem(COMMAND_PALETTE_ACTION_USE_KEY);
  useCommandPaletteStore.setState(useCommandPaletteStore.getInitialState(), true);
  entities.projects = state.projects ?? [];
  entities.threads = state.threads ?? [];
  entities.activeThread = state.activeThread;
  entities.archive = state.archive ?? null;
  entities.handleNewThread.mockClear();
  entities.preloadThreadPullRequestsPanel.mockClear();
}

function setupThreadWithLinkedPullRequest() {
  const thread = makeThreadFixture({
    environmentId: EnvironmentId.make("local"),
    pullRequests: [
      {
        host: "github.com",
        repository: "acme/app",
        number: 1,
        url: "https://github.com/acme/app/pull/1",
        source: "manual",
        linkedAt: "2026-03-01T00:00:00.000Z",
        snapshot: null,
        stack: null,
      },
    ],
  });
  setup({ threads: [thread], activeThread: thread });
}

function makeProject(title: string): Project {
  return {
    id: ProjectId.make(title),
    environmentId: EnvironmentId.make("local"),
    title,
    workspaceRoot: `/work/${title}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-03-01T00:00:00.000Z",
    updatedAt: "2026-03-01T00:00:00.000Z",
    scripts: [],
  };
}

/** Newest first, so `alpha N` is the Nth search result. */
function makeSearchableThreads(count: number) {
  return Array.from({ length: count }, (_, index) =>
    makeThreadFixture({
      id: ThreadId.make(`alpha-${index}`),
      environmentId: EnvironmentId.make("local"),
      title: `alpha ${index}`,
      updatedAt: new Date(Date.UTC(2026, 2, 1, 0, count - index)).toISOString(),
    }),
  );
}

describe("CommandPalette open intents", () => {
  it("remembers an action selected with the keyboard or mouse across palette openings", async () => {
    setup({ projects: [makeProject("Acme")] });
    using _storedUses = {
      [Symbol.dispose]: () => removeLocalStorageItem(COMMAND_PALETTE_ACTION_USE_KEY),
    };
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
    const input = page.getByPlaceholder("Search commands, projects, and threads...");
    const firstAction = page.getByRole("option").first();
    const projectPicker = page.getByRole("option", { name: /^New thread in\.\.\./ });

    openCommandPalette({});
    await expect.element(input).toHaveFocus();
    await expect.element(firstAction).toHaveTextContent("New thread in Acme");
    await userEvent.keyboard("{ArrowDown}{Escape}");
    await expect.element(input).not.toBeInTheDocument();
    openCommandPalette({});
    await expect.element(input).toHaveFocus();
    await expect.element(firstAction).toHaveTextContent("New thread in Acme");
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect.element(page.getByPlaceholder("Search...")).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(input).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(input).not.toBeInTheDocument();

    openCommandPalette({});
    await expect.element(firstAction).toHaveTextContent("New thread in...");
    await projectPicker.click();
    await expect.element(page.getByPlaceholder("Search...")).toHaveFocus();
    expect(JSON.parse(localStorage.getItem(COMMAND_PALETTE_ACTION_USE_KEY) ?? "{}")).toEqual({
      "action:new-thread-in": 2,
    });
  });

  it("opens the snooze submenu directly and runs the selected preset", async () => {
    setup();
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
    const run = vi.fn(async () => undefined);
    const snooze = buildThreadActionPaletteItem(
      {
        id: "snooze",
        label: "Snooze",
        icon: "clock",
        children: [
          { id: "snooze:tomorrow", label: "Tomorrow" },
          { id: "snooze:custom", label: "Custom…" },
        ],
      },
      run,
    );
    if (snooze?.kind !== "submenu") throw new Error("Expected a snooze submenu");
    openCommandPaletteSubmenu(snooze);

    await expect.element(page.getByPlaceholder("Search...")).toHaveFocus();
    await expect.element(page.getByRole("option", { name: "Tomorrow" })).toBeVisible();
    await expect.element(page.getByRole("option", { name: "Custom…" })).toBeVisible();
    expect(run).not.toHaveBeenCalled();

    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(run).toHaveBeenCalledExactlyOnceWith("snooze:tomorrow"));
  });

  it("switches threads from a dedicated shortcut and closes with Escape", async () => {
    const project = makeProject("Acme");
    const thread = makeThreadFixture({
      id: ThreadId.make("acme-thread"),
      environmentId: project.environmentId,
      projectId: project.id,
      title: "Acme thread",
    });
    setup({ projects: [project], threads: [thread] });
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    await using screen = await render(<CommandPalette>{null}</CommandPalette>, { router: "/" });
    const keybindings = compileResolvedKeybindingsConfig([
      { key: "mod+k", command: "commandPalette.toggle" },
      { key: "mod+alt+k", command: "threadPicker.toggle" },
    ]);
    using commands = new DisposableStack();
    commands.defer(
      installCommandPaletteCommands(screen.router!, { keybindings: () => keybindings }),
    );

    const shortcut = "{Control>}{Alt>}k{/Alt}{/Control}";
    await userEvent.keyboard(shortcut);
    const input = page.getByPlaceholder("Search threads");
    await expect.element(input).toHaveFocus();
    await expect.element(page.getByRole("option", { name: /^Acme thread/ })).toBeVisible();

    await input.fill("Acme");
    await expect.element(page.getByRole("option", { name: /^Acme thread/ })).toBeVisible();
    expect(page.getByRole("option").all()).toHaveLength(1);

    await userEvent.keyboard("{Escape}");
    expect(useCommandPaletteStore.getState()).toMatchObject({ open: false, mode: "threads" });

    await userEvent.keyboard(shortcut);
    await input.fill("Acme thread");
    await expect.element(page.getByRole("option", { name: /^Acme thread/ })).toBeVisible();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => screen.router!.state.location.pathname).toBe("/local/acme-thread");
  });

  it("completes project and provider-qualified model tags with the keyboard", async () => {
    const north = makeProject("Website redesign");
    const south = makeProject("Mobile app");
    function sample(project: Project, id: string, title: string, instance: string, model: string) {
      const thread = makeThreadFixture({
        environmentId: project.environmentId,
        projectId: project.id,
        id: ThreadId.make(id),
        title,
        modelSelection: { instanceId: ProviderInstanceId.make(instance), model },
        createdAt: "2026-12-25T00:00:00.000Z",
      });
      return thread;
    }
    setup({
      projects: [north, south],
      threads: [
        sample(north, "dashboard", "Review dashboard layout", "codex-personal", "gpt-6.2-sol"),
        sample(north, "onboarding", "Refine onboarding copy", "codex-personal", "gpt-6.2-sol"),
        sample(north, "tokens", "Update design tokens", "codex-work", "gpt-6.2-sol"),
        sample(south, "navigation", "Fix tab navigation", "codex-personal", "gpt-6.2-sol"),
      ],
    });
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    await using screen = await render(<CommandPalette>{null}</CommandPalette>, { router: "/" });
    using commands = new DisposableStack();
    commands.defer(
      installCommandPaletteCommands(screen.router!, {
        keybindings: () =>
          compileResolvedKeybindingsConfig([{ key: "mod+alt+k", command: "threadPicker.toggle" }]),
      }),
    );
    await userEvent.keyboard("{Control>}{Alt>}k{/Alt}{/Control}");
    const input = page.getByPlaceholder("Search threads");
    await expect.element(input).toHaveFocus();
    await userEvent.type(input, "@website");
    await expect.element(page.getByRole("option", { name: /^Website redesign/ })).toBeVisible();
    await userEvent.keyboard("{ArrowDown}{Tab}");
    const projectTag = 'project:"Website redesign" ';
    await expect.element(input).toHaveValue(projectTag);
    await expect.element(input).toHaveFocus();
    await expect
      .element(page.getByRole("option", { name: /^Fix tab navigation/ }))
      .not.toBeInTheDocument();
    await userEvent.type(input, "model:sol");
    const personal = page.getByRole("option", { name: /^gpt-6.2-sol.*codex-personal/ });
    await expect.element(personal).toBeVisible();
    await userEvent.keyboard("{ArrowDown}");
    await userEvent.keyboard("{Enter}");
    const combined = `${projectTag}model:codex-personal/gpt-6.2-sol `;
    await expect.element(input).toHaveValue(combined);
    await expect.element(input).toHaveFocus();
    await expect
      .element(page.getByRole("option", { name: /^Update design tokens/ }))
      .not.toBeInTheDocument();
    await expect
      .element(page.getByRole("option", { name: /^Fix tab navigation/ }))
      .not.toBeInTheDocument();
    await expect
      .element(page.getByRole("option", { name: /^Refine onboarding copy/ }))
      .toBeVisible();
    await userEvent.type(input, "dashboard");
    await expect
      .element(page.getByRole("option", { name: /^Refine onboarding copy/ }))
      .not.toBeInTheDocument();
    await expect
      .element(page.getByRole("option", { name: /^Review dashboard layout/ }))
      .toBeVisible();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => screen.router!.state.location.pathname).toBe("/local/dashboard");
  });

  it("combines archived and all scopes with title, project, and model filters", async () => {
    const project = makeProject("Acme");
    const environmentId = project.environmentId;
    const archivedId = ThreadId.make("archived-release");
    const archived = {
      ...makeThreadProjectionFixture().thread,
      projectId: project.id,
      id: archivedId,
      title: "Archived release notes",
      archivedAt: DateTime.makeUnsafe("2026-11-01T00:00:00Z"),
      activeRunId: null,
      latestRunId: null,
      status: "idle" as const,
      pendingRuntimeRequest: null,
      latestVisibleMessage: null,
      latestUserMessageAt: null,
      hasActionableProposedPlan: false,
      itemCount: 0,
      visibleItemCount: 0,
    };
    setup({
      projects: [project],
      threads: [
        makeThreadFixture({
          id: ThreadId.make("current-release"),
          projectId: project.id,
          environmentId,
          title: "Current release notes",
        }),
        makeThreadFixture({
          id: ThreadId.make("other-release"),
          projectId: project.id,
          environmentId,
          title: "Other release notes",
          modelSelection: { instanceId: ProviderInstanceId.make("claude"), model: "sonnet" },
        }),
      ],
      archive: {
        environmentId,
        snapshot: {
          schemaVersion: PositiveInt.make(1),
          snapshotSequence: NonNegativeInt.make(0),
          projects: [],
          threads: [archived],
        },
      },
    });
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    await using screen = await render(<CommandPalette>{null}</CommandPalette>, { router: "/" });
    using commands = new DisposableStack();
    commands.defer(
      installCommandPaletteCommands(screen.router!, {
        keybindings: () =>
          compileResolvedKeybindingsConfig([{ key: "mod+alt+k", command: "threadPicker.toggle" }]),
      }),
    );

    await userEvent.keyboard("{Control>}{Alt>}k{/Alt}{/Control}");
    const input = page.getByPlaceholder("Search threads");
    const archivedRow = page.getByRole("option", { name: /Archived release notes/ });
    const currentRow = page.getByRole("option", { name: /^Current release notes/ });
    const otherRow = page.getByRole("option", { name: /^Other release notes/ });
    await expect.element(currentRow).toBeVisible();
    await expect.element(archivedRow).not.toBeInTheDocument();

    await input.fill("@arch");
    await expect.element(page.getByRole("option", { name: "Archived threads" })).toBeVisible();
    await userEvent.keyboard("{Tab}");
    await expect.element(input).toHaveValue("@archived ");
    await input.fill("release project:Acme @ARCHIVED model:codex/gpt-5.4");
    await expect.element(archivedRow).toBeVisible();
    await expect.element(currentRow).not.toBeInTheDocument();

    await input.fill("@all release project:Acme model:codex/gpt-5.4");
    await expect.element(archivedRow).toBeVisible();
    await expect.element(currentRow).toBeVisible();
    await expect.element(otherRow).not.toBeInTheDocument();
    await input.fill("@archived release");
    await expect.element(archivedRow).toBeVisible();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => screen.router!.state.location.pathname).toBe("/local/archived-release");
  });

  it("opens a searched project's latest listed thread, not a newer subagent, delegated task, or parked thread", async () => {
    const environmentId = EnvironmentId.make("local");
    const projectId = ProjectId.make("acme");
    const parentId = ThreadId.make("parent");
    const delegatedId = ThreadId.make("delegated");
    setup({
      projects: [
        {
          id: projectId,
          environmentId,
          title: "Acme",
          workspaceRoot: "/work/acme",
          repositoryIdentity: null,
          defaultModelSelection: null,
          createdAt: "2026-03-01T00:00:00.000Z",
          updatedAt: "2026-03-01T00:00:00.000Z",
          scripts: [],
        },
      ],
      threads: [
        makeThreadFixture({
          id: parentId,
          environmentId,
          projectId,
          latestUserMessageAt: "2026-03-02T00:00:00.000Z",
        }),
        makeThreadFixture({
          id: ThreadId.make("subagent"),
          environmentId,
          projectId,
          updatedAt: "2026-03-03T00:00:00.000Z",
          lineage: {
            rootThreadId: parentId,
            parentThreadId: parentId,
            relationshipToParent: "subagent",
          },
        }),
        makeThreadFixture({
          id: delegatedId,
          environmentId,
          projectId,
          latestUserMessageAt: "2026-03-04T00:00:00.000Z",
          delegatedFrom: {
            environmentId,
            threadId: parentId,
            title: "Parent",
          },
        }),
        makeThreadFixture({
          id: ThreadId.make("settled"),
          environmentId,
          projectId,
          latestUserMessageAt: "2026-03-05T00:00:00.000Z",
          settledOverride: "settled",
        }),
        makeThreadFixture({
          id: ThreadId.make("snoozed"),
          environmentId,
          projectId,
          latestUserMessageAt: "2026-03-06T00:00:00.000Z",
          snoozedUntil: "2999-01-01T00:00:00.000Z",
        }),
      ],
    });
    await using screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({ query: "Acme" });
    await page.getByRole("option", { name: /Acme/ }).first().click();

    await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/local/parent"));
  });

  it("numbers filtered New thread in... rows from 1 and jumps to them", async () => {
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    setup({ projects: [makeProject("server"), makeProject("lima")] });
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({ open: "new-thread-in" });
    await userEvent.fill(page.getByPlaceholder("Search..."), "li");
    await expect.element(page.getByRole("option", { name: /server/ })).not.toBeInTheDocument();
    await expect.element(page.getByRole("option", { name: /lima/ })).toMatchTextContent("Ctrl1");
    await userEvent.keyboard("{Control>}1{/Control}");

    await vi.waitFor(() =>
      expect(entities.handleNewThread).toHaveBeenCalledWith({
        environmentId: EnvironmentId.make("local"),
        projectId: ProjectId.make("lima"),
      }),
    );
  });

  it("lets Shift+Home and Shift+End select text in the search input", async () => {
    setup({ projects: [makeProject("server"), makeProject("lima")] });
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({ query: "lima" });
    const input = page.getByRole("combobox");
    await expect.element(input).toHaveValue("lima");
    await expect.element(page.getByRole("option", { name: /lima/ }).first()).toBeVisible();
    const element = input.element() as HTMLInputElement;
    element.setSelectionRange(4, 4);

    await userEvent.keyboard("{Shift>}{Home}{/Shift}");
    expect([element.selectionStart, element.selectionEnd]).toEqual([0, 4]);

    element.setSelectionRange(0, 0);
    await userEvent.keyboard("{Shift>}{End}{/Shift}");
    expect([element.selectionStart, element.selectionEnd]).toEqual([0, 4]);
  });

  it("shows the environment label on scratch threads without a project", async () => {
    const environmentId = EnvironmentId.make("remote");
    setup({
      projects: [],
      threads: [
        makeThreadFixture({
          id: ThreadId.make("scratch-thread"),
          environmentId,
          projectId: ProjectId.make("missing-scratch-project"),
          title: "Scratchpad investigation",
          branch: null,
        }),
      ],
    });
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({ query: "Scratchpad" });

    const option = page.getByRole("option", { name: /Scratchpad investigation/ });
    await expect.element(option).toBeVisible();
    await expect.element(option.getByText("Remote")).toBeVisible();
  });

  it("preloads the linked items panel when hover after typing highlights its row", async () => {
    setupThreadWithLinkedPullRequest();
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({});
    await userEvent.fill(page.getByRole("combobox"), "linked");
    const option = page.getByRole("option", { name: /Show linked items/ });
    await option.hover();

    await expect.element(option).toHaveAttribute("data-highlighted");
    expect(entities.preloadThreadPullRequestsPanel).toHaveBeenCalled();
  });

  it("highlights the first row after typing, and one ArrowDown reaches and preloads the second", async () => {
    setupThreadWithLinkedPullRequest();
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({});
    await userEvent.fill(page.getByRole("combobox"), "stack");
    const rows = page.getByRole("option");
    await expect.element(rows.nth(1)).toMatchTextContent("Show linked items");
    await expect.element(rows.first()).toHaveAttribute("data-active");
    expect(entities.preloadThreadPullRequestsPanel).not.toHaveBeenCalled();
    await userEvent.keyboard("{ArrowDown}");

    await expect.element(rows.nth(1)).toHaveAttribute("data-active");
    await expect.element(rows.first()).not.toHaveAttribute("data-active");
    expect(entities.preloadThreadPullRequestsPanel).toHaveBeenCalled();
  });

  it("moves the highlight without filtering again, and Enter opens the row it reached", async () => {
    setup({ threads: makeSearchableThreads(20) });
    await using screen = await render(<CommandPalette>{null}</CommandPalette>);

    // Typing would leave a debounced message search to land among the moves.
    openCommandPalette({ query: "alpha" });
    const rows = page.getByRole("option", { name: /alpha/ });
    // The first move also records that the user reached the results.
    await rows.nth(1).hover();
    await expect.element(rows.nth(1)).toHaveAttribute("data-active");

    const filterPasses = vi.mocked(filterCommandPaletteGroups);
    filterPasses.mockClear();
    await rows.nth(2).hover();
    await expect.element(rows.nth(2)).toHaveAttribute("data-active");
    await userEvent.keyboard("{ArrowDown>15/}");

    const active = page.getByRole("option", { name: /alpha 17/ });
    await expect.element(active).toHaveAttribute("data-active");
    await expect.element(active).toBeInViewport();
    expect(document.querySelectorAll('[role="option"][data-active]')).toHaveLength(1);
    expect(filterPasses.mock.calls.length, "redundant palette filter passes").toBe(0);

    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/local/alpha-17"));
  });
});
