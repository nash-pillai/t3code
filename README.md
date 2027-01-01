<p align="center">
  <a href="https://t3.codes">
    <img src="./assets/prod/t3-black-web-icon-192x192.png" width="80" height="80" alt="T3 Code logo" />
  </a>
</p>

<h1 align="center">T3 Code</h1>

<p align="center">The open-source control plane for coding agents.</p>

<p align="center">
  <a href="https://t3.codes/download"><strong>Download</strong></a> ·
  <a href="https://apps.apple.com/us/app/t3-code-remote-claude-more/id6787819824">iOS</a> ·
  <a href="https://play.google.com/store/apps/details?id=com.t3tools.t3code">Android</a> ·
  <a href="https://app.t3.codes">Web</a> ·
  <a href="./docs/README.md">Docs</a> ·
  <a href="https://discord.gg/jn4EGJjrvv">Discord</a>
</p>

<p align="center">
  <a href="https://t3.codes">
    <img src="./.github/readme/hero.webp" width="100%" alt="T3 Code on desktop with a finished Claude thread, next to the phone app asking to approve a command from Codex" />
  </a>
</p>

T3 Code runs the coding agents on your machine and gives them one fast interface. Start a thread at your desk, then approve the next step from your phone.

It works with Claude Code, Codex, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, GitHub Copilot, and any [ACP](./docs/user/providers-acp.md) agent. If an agent is set up on your computer, T3 Code can control it.

## Fork customizations

The [desktop branch](https://github.com/nash-pillai/t3code/tree/desktop) ships a custom Linux desktop build based on T3 Code v0.1.18.

### Threads, composer, and shortcuts

- **Active-thread actions.** Snooze, rename, archive, and delete from the command palette or assign a keybinding to each. The snooze shortcut opens the same preset menu as the palette, including the custom-time option.
- **Thread-only switcher.** Search threads in a dedicated palette with recent threads shown first. Type `@` to complete filters from the keyboard. Combine project and model filters with `@archived` to find archived threads or `@all` to search both active and archived threads. The default is `Ctrl+Alt+K` on Linux and Windows and `Cmd+Option+K` on macOS.
- **Command palette ranking.** Frequently used actions appear higher in the palette.
- **Bulk archive.** Shift-click to select a range of threads, then archive the selection.
- **Settings shortcuts.** Bind any Settings page directly. Opening Keybindings this way focuses its filter.
- **Attach files and cycle speed.** Open the composer file picker or cycle through the service tiers supported by the selected model with bindable commands.
- **Prompt stashes.** Save a draft in the current thread or the global stash. Global entries created in a saved thread link back to it.

### Imports and scheduling

- **Selective Codex thread import.** Choose conversations to import, retain their available message history, and preserve the original last-message times.
- **Codex Desktop schedule import.** Preview daily, weekly, and simple interval tasks from `automation.toml` files. Review each task's prompt, schedule, and destination thread before saving.
- **Missed runs.** Recurring fixed-time tasks can opt in to one catch-up run after downtime. A pending one-time task runs when the scheduler comes back online.
- **Schedule a prompt once.** Right-click Send, Steer, or Queue, or assign the **Composer: Schedule for Later** shortcut. Pick a time with the calendar or type a phrase such as `tmr 3pm`, `in 45 hours`, or `Friday at 11`. The time preview follows the app's clock format preference.

### Providers, chat, and usage

- **Shared-history account switching.** Switch between compatible Codex accounts in the same native conversation. The destination waits for the outgoing app-server to release the writer lock. A retry can recover the original owner after a failed release.
- **Cursor command shell.** Set `SHELL` per Cursor account to choose the shell used for agent commands. Accounts with the same shell share an SDK worker.
- **Cursor account switching.** Set the same **Native session group** on Grok Build accounts in **Settings → Providers** to continue the same native conversation when you switch accounts. The selected account handles new turns. A blank group keeps the account separate.
- **Credit balances.** Show **Credits** in Usage → Limits and retain the latest reported balance when the same Codex account is pooled across machines.
- **Usage by thread.** In the Cost and Tokens breakdowns, sort linked threads by usage and expand each for its per-model totals. See input, cached input, output, estimated API-equivalent cost, and unattributed usage under the active time, environment, and provider filters.
- **Codex memory sources.** Render Codex memory citations as readable source details on desktop, web, and mobile.
- **Codex response annotations.** Render clickable quote chips with the selected text, user comment, and source navigation. This includes imported conversations when the original local transcript can resolve the annotation.
- **File-link labels.** Keep the author’s Markdown link label when it points to a local file, including code-formatted text inside an explicit link.
- **Expandable context handoffs.** Open a timeline row to read or copy the delivered payload, roles, and included and omitted counts. Older records identify reconstructed payloads and show delivery status when the exact payload is unavailable.

### Desktop browser and Linux packaging

- **Browser extensions.** Install compatible extensions such as Dark Reader from the Chrome Web Store or import them from a local Chromium profile. Manage them in Settings and open their toolbar popups. Extension data is scoped to each non-incognito profile.
- **1Password and content blocking.** Native messaging supports the 1Password desktop integration when the browser executable is trusted. Classic uBlock Origin can block requests in direct desktop previews.
- **XDG paths.** Use the standard Linux config, data, state, and cache locations. The desktop profile uses the XDG data directory and backend recovery uses the XDG state directory. The server supports existing `~/.t3` homes and explicit `T3CODE_HOME` overrides.
- **Custom AppImage packaging.** The Linux build has a NixOS-compatible launcher, retains its existing desktop profile identity, and includes the public T3 Connect configuration needed for relay sign-in and guest links.

### Mobile

- **Codex provider settings.** Edit the selected host's Codex home, shadow home, and launch arguments from mobile settings.
- **Search beside New Thread.** The separate custom Android build puts Search beside the compose button at the bottom of the Threads page and receives signed updates through a private F-Droid repository.

## What you get

- **Your subscriptions.** T3 Code does not resell tokens. It drives the agents you are already signed in to.
- **Every agent in one place.** Change models in the middle of a thread. Let Claude hand a task to Codex.
- **Desktop, web, and phone.** One server, and every client shows the same threads. There are apps for iOS and Android.
- **Remote ready.** Run agents on any machine. Connect over your local network, Tailscale, or [T3 Connect](./docs/user/remote-access.md).
- **Git built in.** Each thread can work in its own worktree. Review the diff, then commit, push, and open a pull request with one button.
- **Fast.** Performance is a feature here. We measure it, and we treat a dropped frame as a bug.
- **Open.** Source code is MIT licensed. If you don't like something, fork it under your own branding (see [Trademarks and forks](#trademarks-and-forks)).

## Install

### Desktop app

[Download T3 Code](https://t3.codes/download) for macOS, Windows, or Linux. You can also use a package manager:

| Platform       | Command                                                              |
| -------------- | -------------------------------------------------------------------- |
| macOS          | `brew install --cask t3-code`                                        |
| Windows        | `winget install T3Tools.T3Code` or `scoop install extras/t3code`     |
| Arch Linux     | `yay -S t3code-bin`                                                  |
| Nix            | `nix profile add github:NixOS/nixpkgs/nixos-unstable#t3code`         |
| Debian, Ubuntu | `.deb` from [Releases](https://github.com/pingdotgg/t3code/releases) |

If you haven't added the Extras bucket, run `scoop bucket add extras` before installing with Scoop.

### Command line

This installs the `t3` command. Run `t3` to start the server and open the web app.

```bash
curl -fsSL https://t3.codes/install.sh | sh
```

On Windows, in PowerShell:

```powershell
irm https://t3.codes/install.ps1 | iex
```

To try it once without an install, run `npx t3@latest`.

### Phone

Get the app from the [App Store](https://apps.apple.com/us/app/t3-code-remote-claude-more/id6787819824) or [Google Play](https://play.google.com/store/apps/details?id=com.t3tools.t3code). Then follow [remote access](./docs/user/remote-access.md) to connect it to your computer.

### Sign in to an agent

T3 Code needs one agent that is installed and signed in. For example, install [Claude Code](https://claude.com/product/claude-code) and run `claude auth login`, or install [Codex CLI](https://developers.openai.com/codex/cli) and run `codex login`.

[Provider setup](./docs/user/install.md#providers) has the steps for each agent. [Install T3 Code](./docs/user/install.md) covers nightly builds, AppImage, WSL, and NixOS.

## "Wait, what are you selling me?"

Nothing. We built T3 Code because we wanted the best possible development experience with agents. We were inspired by existing solutions like the Codex desktop app, Conductor, Claude Desktop and Cursor Glass, but none met our bar.

We wanted something performant, remote-ready, and truly open. If we ever go the wrong direction, we want you to have everything you need to fork the source code and build the tool that you want, under your own name and branding.

## Documentation

- [Install and first run](./docs/user/install.md)
- [Remote access from a phone or another machine](./docs/user/remote-access.md)
- [Permission modes](./docs/user/permission-modes.md)
- [Source control](./docs/user/source-control.md)
- [Connect outside agents over MCP](./docs/user/outside-agents.md)
- [FAQ](./docs/user/faq.md)

[All docs](./docs/README.md) has the full list.

## Contributing

We have limited review capacity. Small, focused fixes are the most likely to be merged. Features need an approved discussion first.

- Read [CONTRIBUTING.md](./CONTRIBUTING.md) before you report a bug or open a pull request.
- Put feature requests in [Ideas](https://github.com/pingdotgg/t3code/discussions/categories/ideas).
- Build from source with the [development runbook](./docs/operations/00_development.md#first-checkout). The [architecture overview](./docs/internals/01_architecture.md) explains how it works.
- Get help in [Discord](https://discord.gg/jn4EGJjrvv).

## License

The source code in this repository is licensed under the [MIT License](./LICENSE).

## Trademarks and forks

The MIT license applies **only to the source code**. It does not grant any rights to T3 Tools, Inc.'s trademarks, branding, or trade dress, including the **T3 Code** name, wordmark, logos, and application icons.

If you fork, redistribute, or build on T3 Code's source code:

- **Use your own branding.** Replace the T3 Code name, wordmark, logos, and application icons in any public fork, redistributed build, website, package, or app store listing.
- **Be explicitly clear that your project is unofficial.** Do not use the T3 Code name, wordmark, logo, or branding in your own projects without making it unmistakably clear that your project is unofficial and not affiliated with or endorsed by T3 Tools, Inc.

Using our name, wordmark, logo, or branding in a way that suggests official status or affiliation is trademark infringement and unlawful. **Any project indicating or implying that it is an official version of T3 Code when it is not will be pursued to the full extent of the law.**

See [TRADEMARK.md](./TRADEMARK.md) for the full trademark and branding policy.
