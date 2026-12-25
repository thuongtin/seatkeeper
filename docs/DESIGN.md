# Design

## Scope

Several Claude accounts on one computer: add, remove, switch, pin, measure, forecast, attribute sessions, and leave no trace after removal. Out of scope: SSH hosts, Windows, automatic switching when a limit is reached.

## Parts

| Part | Job |
| --- | --- |
| `src/worker.mjs` | Connects Orca (panel requests, launch hook, commands, status bar) to the core |
| `src/core/app.mjs` | All operations and the snapshot the panels draw |
| `src/core/vault.mjs` | Tokens at rest |
| `src/core/settings-files.mjs` | Reads and changes Claude Code's `settings.json` files |
| `src/core/owner.mjs` | Asks Orca which bot made a workspace, with a time limit |
| `src/core/runtime.mjs` | Finds programs that can run the launcher's script, by trying them |
| `src/core/launches.mjs` | Reads the notes the launcher leaves when it could not apply a pin |
| `src/core/route.mjs`, `launch-command.mjs` | Which pin a launch falls under, and how it is applied |
| `src/shim/` | Optional launcher for sessions Orca's hook does not cover |
| `src/core/sessions.mjs` | Running sessions and the account of each |
| `src/core/queue.mjs` | Restarts that wait for a chat to finish |
| `src/core/measure.mjs`, `usage.mjs`, `forecast.mjs` | Readings, their state, and the forecast |
| `src/core/avatars.mjs` | Pictures of bots |
| `src/core/folders.mjs` | Folder names for a path being typed in the pin dialog |
| `ui/suggest.mjs`, `ui/combobox.mjs` | What a typed text matches, and the field that lists it |
| `ui/cta.mjs`, `ui/icons.mjs` | Every button: its look, and its working, done and failed states, which outlive a redraw |
| `ui/` | Panel and manager. They receive fingerprints and numbers, never tokens |

**Switching** writes `env.CLAUDE_CODE_OAUTH_TOKEN` in `~/.claude/settings.json` and in every `claude-profiles/*/home/settings.json` of Orca. All files are parsed before the first write, and a failed write puts back the earlier ones. Other settings are kept.

**Pinning** adds `--settings <private file>` to the launch. Claude Code keeps only the last `--settings`, so an existing one is merged into the private file. A launch command that needs a real shell to understand is left alone, and the session is then reported as off its pin. Order: bot, then the deepest pinned folder, then the same Git repository, then the bot that made the workspace.

**A bot's workers** inherit its pin through `botOwner`, which Orca records when a bot makes a workspace. A workspace made by one of its workers has no `botOwner`, but its `lineage` names the workspace that worker ran in, so the launcher goes up from there. Only links with origin `orchestration` count: a person who nests one workspace under another has not said who works in it. A project pin beats it because someone chose it for that place, while inheritance is only a default. The plugin API does not show `botOwner`, so the `orca` command is asked for `worktree list` (0.08 s on one Mac with 170 workspaces): at launch only if the session has no pin of its own and some bot is pinned, for the list of sessions at most every 10 seconds. After 1.5 seconds, or on any error, the last answer is used (`owners.json`, see below). Without one the launch goes on without a pin and leaves a note. When the list cannot be read, such a session is not judged and a waiting restart stays in the queue, because it would otherwise look like one on a removed pin. `orca bot work list` also names work in places the bot did not make, but takes 0.6 s per bot and does not say which process belongs to it.

**The launcher** (`bin/claude`) runs `bin/decide.mjs` with the first program in `bin/runtimes` that gives a proper answer, then `node` from `PATH`. The answer is one line starting with `seatkeeper:`, so anything else shows that the program is no good, whatever its exit code. A program that hangs is ended after 6 seconds. The worker writes `runtimes` after running the script with each candidate: the helper programs inside Orca, its own program, and Node.js in the usual folders. It does so at every start, and again when a launch has failed since. When none works the old list stays, the panel turns red, and the trial is repeated every minute. Orca's main program is not a candidate, because it would open a window if it ever stopped acting as Node.

**Notes** are files in `~/.config/seatkeeper/launches` (0600), named after the process id, which becomes the one of Claude Code. They hold one fixed word (`no-runtime`, `routes`, `pin-file`, `settings`, `owner-unknown`, `other`), never an error text, which could quote a token. A note belongs to a session if the process id matches and it was written around its start. Failures of the last day count until the launcher is repaired.

**Remembered owners** are in `owners.json`: folder, bot, and the folder's inode and creation time, which tell a workspace from a later one at the same path. A repository further in is not covered by the entry of the folder around it. Orca's answer always comes first and replaces the file.

**Restarting a chat** sends SIGTERM to the Claude Code process of one Orca chat. Orca keeps the conversation and starts a new process at the next message, through the launcher, which applies the pin. Before the signal the session must still be on the wrong account, have the same process id and start time, have been idle for 20 seconds, and have no shell command running. Otherwise it waits and is checked again every minute. Orca has no plugin call for this. Tried on Orca 1.4.317 with one real idle chat, by sending the signal by hand: it continued on the pinned account and remembered its earlier turn. A message sent in the instant between the last check and the signal could be cut off.

**Waiting restarts** are kept in `~/.config/seatkeeper/restarts.json` (0600): process id, start time and conversation id, no titles. The file is the only copy and is read at every check, so an update or a restart of Orca loses nothing. All three values must still match, and the session must still need the restart, or the entry is dropped. An entry stays while its process runs but its record cannot be read. It is taken out before the signal is sent, so a crash at that moment loses one restart and never repeats it. Entries that cannot be read are dropped at the next check, and the log says so.

**Bot pictures** are read from `avatar.png` in the bot's own folder in `~/.orca/bots`, only when shown. The panel shrinks each one and keeps it in memory. Nothing is copied to disk. Without a picture, the first letter is shown.

**Buttons** are coloured by meaning. Text contrast is at least 4.5:1 in every state, light and dark.

| Look | Meaning |
| --- | --- |
| Filled amber | Puts right what is wrong. At most one on a screen |
| Amber tint | The same for one session |
| Black or white | Main step when nothing is wrong |
| The account's colour | Switches to that account |
| Red text, filled red | Removes something; the filled one is the last step, in a dialog |
| Grey | Everything else |

**Suggestions in the pin dialog.** Matching ignores case and accents (and reads đ as d), and every typed word must be in the name or the path. A text that was neither picked nor starts with `~/` or `/` is refused, so nothing is pinned by guess. A typed path is stored as before and passes the same checks. For folders, the worker returns names only: it reads no file, stops after 50 names, 5,000 entries or 1.5 seconds, and reports a failure without the error. Hidden folders appear once a dot is typed. A plugin worker is a full Node program, so this needs no further permission.

**Starting the plugin changes nothing on disk.** Files change only after an action in the panel.

## Every number

| Shown | Source | Accuracy and missing data |
| --- | --- | --- |
| Usage % | `rate_limit_event` in the output of one `claude -p` request made with that account's token | The service's own number, in steps of about 1%. Correct at the time of the reading. That event is not documented by Anthropic, so it can change |
| `≥ 20%` | The same, read more than 60 minutes ago, or a newer try failed | Usage only grows inside a window, so an old reading is a lower bound |
| "Updated 10:42" | When the numbers shown were read (`readAt`) | A failed try does not change it. An answer without any limit counts as a failed try |
| No value after a reset | The reset time has passed with no newer reading | The new window has not been read, so no number is shown |
| Reset countdown | `resetsAt` of the same event, minus this computer's clock | To the second at the source, shown to the minute. A wrong system clock shifts it |
| "Not reported" | The reading holds no such limit | Shown as an empty bar without a number. It does not mean 0% |
| High, Near limit | 75% and 90% of the latest reading | Fixed thresholds of this plugin, not of Anthropic |
| Account of a session | The process's start arguments, then the settings file it follows | Certain for pins and `settings.json`. "Probably" if a custom `--settings` file changed after launch. "Unknown" for `/login` or a shell variable: other processes' environments are not read |
| Running sessions | `sessions/<pid>.json`, checked against the process list by start time | A reused process id is not counted |
| Forecast | The account's own readings in the current window | See below |

Limits other than 5-hour and 7-day appear only when the service reports them.

## Forecast

Needed before anything is shown:

| Window | Readings (steps between them) | Time covered | Newest reading | History used |
| --- | --- | --- | --- | --- |
| 5-hour | 5 (4) | 30 min | under 30 min old | last 2.5 h |
| Others | 9 (8) | 24 h | under 6 h old | last 72 h |

Usage between readings is treated as a random walk with drift. For readings `u_i` at `t_i` covering time `S`, with `n` steps:

- rate `r = (u_last - u_first) / S`
- burst variance `v = sum((du_i - r dt_i)^2 / dt_i) / (n - 1)`
- after time `t`, expected growth is `r t`, with range `± k sqrt(v (t + t^2 / S)) + 0.01 t / S`

The `t^2 / S` term is the uncertainty of the rate itself, `k` is the two-sided 80% Student t value for `n - 1` degrees of freedom, and the last term covers the 1% rounding. The earliest and latest run-out times are where the upper and lower curves reach 100%. If the lower curve does not get there before the reset, the text is "may run out"; if the upper one does not either, "lasts".

If a number falls inside a window by more than 1.5 points, the service has corrected it, and the forecast starts again from there.

### Checked by simulation

Target 80%. Simulated accounts, not real ones:

| Quantity | Inside the range | Cases |
| --- | --- | --- |
| Usage at the reset, steady use | 85.2% | 2957 |
| Usage at the reset, bursts | 81.7% | 2497 |
| Run-out time | 82.7% | 1999 |

The first two leave out runs whose upper range reached 100%; the third leaves out cases already at 95% or more.

The forecast assumes the near future resembles the recent past. It knows nothing about nights, weekends or work about to start, so a 7-day range is less dependable than these figures suggest. It has not been compared with real accounts yet.

## Facts measured on Claude Code 2.1.356

Against a local stand-in server, with a separate home folder and invented tokens:

- `env.CLAUDE_CODE_OAUTH_TOKEN` in `settings.json` wins over the process environment, and `--settings` wins over both.
- A running session picks up a new token in `settings.json` at its next request. It does not pick up changes in a `--settings` file, and removing the token does not make it forget it.
- An invalid token gives 401. A reached limit gives 429 and still reports the windows.
- An API key, `ANTHROPIC_AUTH_TOKEN`, `apiKeyHelper` or a cloud provider wins over a setup token ([order](https://code.claude.com/docs/en/authentication)). The panel warns when one is set.

## Tested, and not

Automated tests use throwaway home folders and invented tokens. The real worker and panel were also run together in Orca with a stand-in `claude` and a separate home: add, refuse a bad token, switch, pin, remove everything. Settings returned to their first content and no token appeared in the log. A settings file that was readable by others before the first switch stays at 0600 after removal.

Tried on one Mac with four real accounts (0.1.1): import, usage readings (same percentages and reset times as another tool showed), bot, project and worktree pins, and the launcher linked from a folder on `PATH`. The account of each new session was confirmed by the reset time the service returned.

Not tried with real accounts: changing the shared account to a different one, replacing a token, removing an account, and removing the plugin. Not tried at all: the launcher set as Orca's Claude command, Linux, and Orca without a key store outside unit tests.

`orca plugin shot --theme` has no effect while Orca's window is visible. The screenshots come from `scripts/demo.mjs`, which uses invented data and sets Orca's default light or dark colours itself.

Lesson: manifest `capabilities` are objects (`{ "kind": "workspace:read" }`), not strings. Run `orca plugin validate .` after each manifest edit.

### Lessons from 0.1.1

- `orca plugin dev request` refuses installed plugins, and a development copy has separate secrets. An installed copy can only be filled from its panel, so the import file exists. Tokens never pass through command arguments, which `ps` shows.
- The launcher looked for its files beside `$0`. Linked from another folder it could not find them, and it could have picked its own link as the real Claude Code. It now follows links and compares files, not folders.

### Lessons from 0.2.0

- Five sessions were reported on the wrong account after the first real import. All five reports were right: they had started before the pins existed. Two corrected themselves when they ended or were started again.

### Lessons from 0.2.1

- Three of the four real accounts showed no 5-hour limit. One raw reading of one of them contained only `seven_day`, and every stored reading of the other two has the same gap, so nothing was lost on the way. The reset times had been in the data from the start; the account rows did not show them.

### Lessons from 0.2.2

- After "Restart all" had put every session in the queue, the button stayed on the page with nothing left to do. It is kept while it shows its result, and nothing drew the page again afterwards. The page is now drawn when a result ends. The earlier check missed it because its invented sessions did not change after the click.

### Lessons from 0.2.3

- Updating to 0.2.2 lost three waiting restarts, because the list was only in memory. Anything a person has asked for and that has not happened yet belongs on disk.

### Lessons from 0.3.0

- An Orca server without a desktop (`orcad`) lists and installs plugins but never starts their workers, and has no panel. It also ships without the files `orca plugin test` needs. The command line entry exists for such servers; it uses the same core and the file vault, and refuses accounts whose tokens the plugin keeps in Orca's secrets, which it cannot read.
- To run the tests there, copy `app.asar.unpacked/resources/plugins/declarative` from a desktop Orca and run `node --import <folder>/orca-test-register.mjs --test "test/*.test.ts"`. The same works on Windows, where the register file must be given as a `file://` address.
- Windows has no `exec`, no SIGTERM and other quoting rules, so pins, the launcher and chat restarts are refused there rather than half done. Modes do not exist either; the import file relies on the permissions of the user's folder.
- A test that raced two workers for one restart passed alone and failed once on a busy computer. It now follows which worker ended the process instead of counting on timing.

### Lessons from 0.4.0

- The launcher is a copy in `~/.config/seatkeeper/bin`, so an update of the plugin did not reach it. The worker now compares the copy at its first check and brings it up to date.
- Reading `botOwner` alone was not enough. The first real test worker was started by another worker, and its workspace had no `botOwner`. 0.4.1 follows the parent workspace. A dry run on workspaces made by bots themselves had not shown this.

### Lessons from 0.5.0

- Where a refresh can get its number was checked with a real setup token on Claude Code 2.1.357. `claude -p "/usage"` answers without plan limits. The control request `get_usage` answers `rate_limits_available: false`. The address Claude Code uses for its own usage page is undocumented and answered 429, so it is not used. One tiny Haiku request returns the limits as the service sent them with that answer, so it stays the only source.
- Pressing again within 30 seconds of the last try sends nothing (`COOLDOWN` in `app.mjs`). The pause is in the core, so it also holds for the command line and for a second window.
- `check.at` is the time of the last try, not of the numbers. Showing it as "Read ..." would have made old numbers look new after a failure.

### Lessons from 0.5.1

- Every pin was lost for half an hour on 2026-12-24. Orca 1.4.321 runs plugin workers in `Resources/runtime/bun-aot/orca-runtime`, a compiled program that refuses scripts (`Unknown command`, exit code 1). The worker had written its own `process.execPath` as the launcher's program without trying it, and the launcher hid the error. Never assume that the program running the plugin can run another script. Try it, and check the answer, not only the exit code.
- Falling back in silence was the larger mistake. Starting without the pin is right, but it has to be visible. The old text for such sessions blamed Orca for not answering in time, which was a guess. The launcher now writes down why.
- Tests used the Node running them as the launcher's program, so they could not see this. They now include programs that refuse scripts and that hang.
- Not tried: a Linux desktop where Orca is compiled this way and Node.js is not installed. The panel would then turn red and ask for Node.js.

## Publishing

Checked 2026-12-23. Sources: [add a plugin](https://orca.dev/plugins/add/), [listing policy](https://github.com/stablyai/orca/blob/main/docs/reference/plugin-listing-policy.md), and `orca skills get orca-plugin-authoring`.

There is no form and no review queue. Orca's catalogue finds a public GitHub repository that has:

1. `orca-plugin.json` at its root and a licence.
2. The topic `orca-plugin`.
3. A version tag such as `v0.1.0`. A version cannot be changed once seen.

It is usually listed within an hour if validation and safety checks pass, labelled "Community · unreviewed" and "Full access". Status: `orca.dev/plugins/<owner>/<repo>`. Refused: forks, archived repositories, executables, archives, symlinks, reserved names, obfuscated code, tracking, and posing as a brand.

Images: icon square PNG from 128 px, up to 256 KB; cover 1600x1000, up to 1 MB; up to 6 screenshots from 1280x800, up to 1.5 MB each.

**Known risk.** Anthropic's [legal page](https://code.claude.com/docs/en/legal-and-compliance) says developers may not "collect, store, or intermediate Claude.ai credentials or session tokens". This plugin stores setup tokens on the user's own computer and only runs the unmodified Claude Code. Whether that is allowed is not clear from the text. The README tells users so before they start.
