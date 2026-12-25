# Seatkeeper

An Orca plugin that works with Claude Code, for people with more than one Claude account. See the real limits of each account, switch with one click, pin an account to a bot or a project, and see which account every running session is on.

![The Usage, Sessions and Pins tabs of the panel](assets/screenshots/panel.png)

![The manager](assets/screenshots/manager-light.png)

> **Early release.** It has been tried with real accounts on a few computers only, and not every action. See [Known limits](#known-limits) and [Before you use it](#before-you-use-it) first.

## What it does

- **Switch.** New Claude Code sessions use the chosen account, in your terminal and in Orca's Claude profiles. Running sessions that follow `settings.json` move over at their next request.
- **Pin.** Keep a bot or a project folder on one account. A project pin also covers the repository's worktrees, wherever they are stored. Workers a pinned bot starts in a workspace it made use the bot's account too, in any project, and so do the workers they start. When pinning, type to find a bot or project by name or path, with or without accents, or type a path starting with `~/` or `/` to browse folders. The account list shows what is left of each limit, and **Change** on a pin moves it to another account.
- **Read usage.** 5-hour and 7-day limits, plus any other limit the service reports, with the time left until each reset. Some accounts report no 5-hour limit; the panel then says "not reported". **Refresh** takes a new reading of one account, **Refresh all** of every account, and each shows when its numbers were read.
- **Forecast.** Whether a limit may run out before its reset, as a range based on your own readings. With too few readings it says so instead of guessing.
- **Check.** Each running session shows its bot's picture and the account it uses. A session on the wrong one is marked, with the reason and a way to fix it.

The panel has four tabs: **Usage**, **Accounts**, **Sessions** and **Pins**. A red number on a tab counts what needs fixing there. The arrow keys move between tabs.

Each button shows when it is working, when it is done, and when it failed. The amber one is the fix to make first.

## When a session is on the wrong account

A session keeps the settings it started with, so one that was running before you set a pin does not follow it. The Sessions tab says why, and offers one step for each, or **Restart all** for every chat at once:

| Session | Step |
| --- | --- |
| Orca chat, idle | **Restart** ends its idle process. The conversation stays, and your next message continues it on the right account |
| Orca chat, working | **Restart when idle** leaves it alone until it has finished and no command of its own is running, then does the same. Checked once a minute. **Cancel restart** takes it back |
| Terminal | Type `/exit`, then run the `claude --resume` command shown |

Nothing is restarted unless you choose it. A waiting restart is kept when the plugin or Orca restarts. It is then checked again, and dropped if its session has ended, has changed, or is already on the right account. Timers a chat has set for itself end with its process.

## Requirements

Orca 1.4.300 or later, and Claude Code. Local sessions only: SSH hosts are not covered.

| System | What works |
| --- | --- |
| macOS | Everything |
| Linux | Everything that can be tested without a desktop. On an Orca server without a desktop, use the [command line](#orca-servers-without-a-desktop) |
| Windows | Accounts, switching, usage, forecast and the list of sessions. No pins, no launcher and no restart button for chats. Claude Code must be the native install (`claude.exe`), not the npm one |

## Start

1. Run `claude setup-token` in a terminal and sign in to the account you want to add.
2. Open the Seatkeeper panel, choose **Add account** and paste the token.
3. For the patch bay and the history charts, create a **Seatkeeper Manager** file from Orca's New File menu.

Setup tokens last one year. Sessions that use one have no Remote Control and no claude.ai connectors. Choose `/login` in the panel to go back to your normal sign-in.

Pins apply to Claude terminals Orca starts. Bots, chat sessions and resumed sessions need the launcher: install it from the manager, then set its path as the Claude command in Orca's settings.

When more than one pin could apply, the first of these decides:

1. The pin of the bot, for the bot's own chats.
2. A pinned project: the deepest pinned folder holding the session, then the same repository.
3. The pin of the bot that made the workspace.
4. No pin: the shared account.

The Sessions tab shows which one it was. For the third, the launcher asks Orca who made the workspace, which takes about a tenth of a second. If Orca does not answer within 1.5 seconds, the launcher uses what Orca said before about that workspace, as long as it is still the same folder. If nothing is known, the session starts on the shared account, and the Sessions tab then marks it.

The launcher never keeps Claude Code from starting. If it cannot apply a pin, the session starts on the shared account, the panel shows a red "Pins are not applied" with a **Repair** button, and the Sessions tab gives the reason. The launcher needs a program that can run JavaScript: it uses one inside Orca, or Node.js 22 or later. Each one is tried when the plugin starts, and passed over at a launch if it no longer works.

If you already have a launcher folder early on your `PATH`, you can link to it instead: `ln -s ~/.config/seatkeeper/bin/claude <folder>/claude`.

### Orca servers without a desktop

An Orca server started without a desktop does not run plugins, so there is no panel. The same accounts, switching and readings are available as a command. It needs Node.js 22 or later:

```sh
git clone https://github.com/thuongtin/seatkeeper ~/.local/share/seatkeeper
node ~/.local/share/seatkeeper/src/cli.mjs --help
```

`import` takes in an import file (see below), `status` shows the accounts and running sessions, `usage` reads the limits, `switch <name>` changes the shared account, and `remove-all` restores the settings and deletes everything. Readings are taken only when you ask. Tokens are kept in `~/.config/seatkeeper/vault`. On a computer where the plugin runs, use its panel instead.

### Moving in from another tool

Leave a file named `import.json` in `~/.config/seatkeeper` (on Windows `%USERPROFILE%\.config\seatkeeper`) with mode 600. Within a minute Seatkeeper deletes it, checks each token, and writes what it did to `import-result.json`, without tokens. All fields are optional:

```json
{
  "accounts": [{ "name": "Work", "token": "sk-ant-oat01-..." }],
  "pins": [{ "kind": "project", "target": "/path/to/project", "account": "Work" }],
  "switchTo": "Work",
  "launcher": true
}
```

Create the file with `umask 077` so it is never readable by others, and turn the other tool off first: two launchers should not run together. If one account fails, no pin or switch is made.

## Cost of a reading

A reading asks your own Claude Code to answer one tiny Haiku prompt, which counts towards that account's usage. In the latest check (Claude Code 2.1.357), a reading used 440 input and 4 output tokens; an earlier version used about 4,700 in total. Automatic readings run only for accounts with an active session, every 15 minutes by default. An idle account is read only when you ask, because a request starts its 5-hour window. **Refresh** and **Refresh all** do the same for the accounts you choose, idle ones included.

After a try, the same account can be refreshed again in 30 seconds. If a refresh fails, the old numbers stay, marked "at least" (`≥`) with the time they were read.

There is no free way to get these numbers with a setup token: Claude Code's own `/usage` shows no plan limits for one.

## Where tokens are kept

| Place | When | Protection |
| --- | --- | --- |
| Orca's encrypted secrets | Always, if the computer has a key store | Encrypted with the system key store |
| `~/.config/seatkeeper/vault` | Only if it has none | Readable by your user only (0600) |
| Claude Code's `settings.json` files | For the account in use | Plain text, 0600. This is how Claude Code reads it |
| `~/.config/seatkeeper/pins` and `merged` | For pinned accounts | Plain text, 0600 |

On Windows there are no such modes. The files have the permissions of your user folder, which other users cannot read by default, but administrators can.

Tokens are never sent to the panel or written to the log. Anyone who can read your files as your user, including programs you run, can read the plain text ones. The plugin makes no network requests of its own and has no tracking.

## Remove

Before uninstalling, open the manager and choose **Restore settings and remove all data**. It puts back the token each settings file held before the first switch, and deletes everything the plugin saved. A file another tool has changed since is left alone. If you use the launcher, clear the Claude command in Orca's settings first.

## Known limits

- **Tried with real accounts on a few computers only.** On one Mac, with four accounts: importing, reading usage, the shared account, pins on bots, projects and worktrees, and the launcher from Orca chats, Orca terminals and a plain terminal.
- **Not yet tried with real accounts:** changing the shared account to a different one, replacing a token, removing an account, and removing the plugin. These were tested with invented tokens only.
- **A bot's account follows the workspaces it and its workers made.** If the workspace of the worker in between is removed, the link to the bot is lost. A worker it starts in a folder or workspace someone else made uses that place's own pin or the shared account. A chat you open yourself in a workspace a bot made uses the bot's account.
- **On Windows** a running chat cannot be asked to close, only cut off, so Seatkeeper does not offer to restart it.
- **Usage figures rely on an undocumented event** in Claude Code's output (`rate_limit_event`). A Claude Code update can change or remove it, and readings would then fail.
- **The forecast has only been checked on simulated data.** There its 80% range held in 82 to 85% of cases. It has not been compared with real accounts.

## Before you use it

Seatkeeper is an independent project. It is not made by, affiliated with or endorsed by Anthropic. Claude is a trademark of Anthropic.

Anthropic's [legal terms for Claude Code](https://code.claude.com/docs/en/legal-and-compliance) say developers may not "collect, store, or intermediate Claude.ai credentials or session tokens". Seatkeeper stores setup tokens on your own computer and runs only the unmodified Claude Code, but the terms do not say clearly whether that is allowed. Using it may put your accounts at risk. Read the terms and decide for yourself.

## Development

```sh
orca plugin validate .
orca plugin test .
node scripts/demo.mjs /tmp/seatkeeper-demo light   # a copy with invented data, for screenshots
```

How each number is produced is in [docs/DESIGN.md](docs/DESIGN.md). MIT licence.
