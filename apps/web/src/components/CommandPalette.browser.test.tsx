import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { openCommandPalette, openCommandPaletteSubmenu } from "../commandPaletteBus";
import { useCommandPaletteStore } from "../commandPaletteStore";
import { LAST_USED_PROJECT_STORAGE_KEY } from "../hooks/useHandleNewThread";
import { removeLocalStorageItem } from "../hooks/useLocalStorage";
import { installCommandPaletteCommands } from "../shortcuts/commandPaletteCommands";
import { makeThreadFixture } from "../test-fixtures";
import type { Project, Thread } from "../types";
import { CommandPalette } from "./CommandPalette";
import { COMMAND_PALETTE_ACTION_USE_KEY } from "./CommandPalette.logic";
import { buildThreadActionPaletteItem } from "./CommandPaletteThreadActions";

const entities = vi.hoisted(() => ({
  projects: [] as ReadonlyArray<Project>,
  threads: [] as ReadonlyArray<Thread>,
  activeThread: undefined as Thread | undefined,
  handleNewThread: vi.fn(async () => undefined),
}));
vi.mock("../state/server", async (original) => {
  const actual = await original<typeof import("../state/server")>();
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@t3tools/shared/keybindings");
  const { THREAD_JUMP_KEYBINDING_COMMANDS } = await import("@t3tools/contracts");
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
vi.mock("../state/entities", async (original) => ({
  ...(await original<typeof import("../state/entities")>()),
  useProjects: () => entities.projects,
  usePaletteThreadShells: () => entities.threads,
  readVisibleThreadShells: () => entities.threads,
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
  entities.handleNewThread.mockClear();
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
    await expect.element(firstAction).toHaveTextContent("New thread in Acme");
    await userEvent.keyboard("{ArrowDown}{Escape}");
    await expect.element(input).not.toBeInTheDocument();
    openCommandPalette({});
    await expect.element(firstAction).toHaveTextContent("New thread in Acme");
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect.element(page.getByPlaceholder("Search...")).toHaveFocus();
    await userEvent.keyboard("{Escape}{Escape}");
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

    await userEvent.keyboard("{ArrowDown}{Enter}");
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
});
