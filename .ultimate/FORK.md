# Fork

This repository is a personal fork of Ultimate. `origin` is the fork, and `main` is the fork's line.

Upstream: https://github.com/HazAT/ultimate (remote `upstream`). To bring it in, fetch `upstream` and merge
`upstream/main` into `main` with an ordinary merge: never rebase, reset or force push. Keep each divergence small and
isolated so these merges stay cheap, and add a section below for every local change.

## Local divergences

One `###` section per divergence, named after the change, with three fields: **Touches** (the files and areas it
changes), **Why**, and **Upstream** (`local-only`, `candidate` or `given back as PR #N`). Add new sections at the end,
so branches adding divergences in parallel do not edit the same lines.

### Supervisor network flags

- Touches: `bin/ultimate.ts`, `server/main.ts`, `extensions/instance/server.ts`, `extensions/diff/panel.solid.tsx` (comment ids without
  `crypto.randomUUID`, missing on plain-HTTP LAN pages; on upstream's Diff tab since the 2026-12-11 merge removed
  Review),
  `test/e2e/supervisor-*` (since the 2026-11-28 merge `launch`/`fixture` take `{ args, prepare }`, upstream's
  `prepare` beside the fork's flags). The 2026-12-19 merge keeps the LAN-safe comment IDs on the grouped Diff tab.
- Why: `--host`/`--allowed-origin` for private-network access (since the 2026-11-24 merge listed in upstream's
  `--help` usage), `--proxy-origin` for a loopback TLS reverse proxy (HTTP
  and SSE; no HMR socket)
- Upstream: candidate

### voice-chatgpt extension

- Touches: `extensions/voice-chatgpt/`, `extensions/dictation/` (upstream renamed `voice` to `dictation` in the
  2026-11-25 merge; the fork's `api.ts` with the `dictation.transcriber` point, `refs.ts` `secret`, and in upstream's
  `button.solid.tsx` the status re-check on extension or login changes and opening Secrets only for a named `secret`),
  `shared/extension-api.ts`, voice tests. Since the 2026-11-17 merge, `extensions/dictation/server.ts` reads the key with upstream's shared
  `openaiSecretOrNonOAuthKey` from `lib/openai.ts`; the fork keeps only its `VoiceHost` type with `want`. Since the 2026-11-28 merge upstream picks a transcriber in
  `lib/transcribe.ts` (a local `dictation.command`, else an OpenAI API key; side chat uses it too). The fork's
  `dictation.transcriber` point sits between them in `extensions/dictation/server.ts` (`provided`): a local command
  still wins, then the point, then the key. Upstream removed side chat in the 2026-12-11 merge (threads replace it),
  so only `voice-chatgpt` stays in `defaultOff`
- Why: Dictation through the ChatGPT (openai-codex) subscription
- Upstream: candidate

### Copilot model families

- Touches: none in the repository: `~/.ultimate/settings.json` on the machine that has Copilot
- Why: Run the lead, review and fast families on GitHub Copilot models there; the project's `.ultimate/settings.json`
  keeps main's
- Upstream: local-only

### upstream-sync extension

- Touches: `extensions/upstream-sync/`, `test/e2e/upstream-sync.test.ts`, `.ultimate/skills/merge-upstream/`
- Why: `↓ N upstream` item compares main with `upstream/main`, and Update with @ultimate merges it; update stays on
  origin, as upstream ships it. Its check waits up to 2 min for the clone-wide `ultimate-update.lock` instead of
  skipping, because update ticks on the same 5-minute beat and would otherwise win every tick after a restart
- Upstream: local-only

### Register publishes proxy origin

- Touches: `extensions/cloud/server.ts`, `extensions/cloud/README.md`, `extensions/cloud/test/cloud-api.test.ts`,
  `.ultimate/lan-https.md`
- Why: Without Tailscale, backups register the HTTPS `--proxy-origin` so other Ultimates find LAN-hosted ones; Caddy
  setup in `lan-https.md`
- Upstream: candidate

### Caddy hosting extension

- Touches: `extensions/caddy/`, `test/caddy.test.ts`, `.ultimate/lan-https.md`
- Why: Hosting panel: tick each Ultimate to serve it on its own port of one domain through one extension-run Caddy
  (DNS-01 or own cert)
- Upstream: candidate

### Per-project services

- Touches: `scripts/setup-machine.ts`, `scripts/reset.ts`, `bin/ultimate.ts` (exit 3), `docs/running.md`, `test/setup-machine.test.ts`,
  `test/e2e/supervisor-process.test.ts`
- Why: `ultimate@<home>.service` template per project with a fixed port in `<home>/service.env`, migrating
  `ultimate.service`; no retry loop. On macOS, one LaunchAgent per project and optionally an independent
  autossh forward per HTTPS port (see `.ultimate/mac-satellite.md`).
- Upstream: candidate

### Service buttons in Hosting

- Touches: `extensions/caddy/` (`service` action, panel row buttons)
- Why: Start, Stop (never itself) or Install as service per project from the Hosting panel; rides with the Caddy
  extension
- Upstream: candidate

### Exec facade

- Touches: `extensions/exec/`, `server/harness.ts`, `server/extensions.ts` and `server/actions.ts` (`execution`: env
  and run, actions' `ctx.exec`), `lint/ultimate.ts` + `vite.config.ts` (`no-unrouted-exec`; skips
  `extensions/*/test/**`, which upstream moved tests into), `docs/extensions/actions.md` (`ctx.exec`, where commands
  run) + `docs/extensions/core-tier.md` (exec in layer 1) + `skills/write-extension/`, `lib/git.ts` (`gitWith`),
  `lib/process-group.ts` (`runGroup` start), routed callers in workspaces, review, lineage, prompt, coding-tools,
  subagents, cloud, setup, onboarding, `extensions/info/` (Execution section), `shared/protocol.ts` and
  `server/system.ts` (`execution.kind` removed), `extensions/coding-tools/server.ts` (`prepareBash` takes the routed
  `git` for upstream's worktree-scoped hooks), `extensions/review/server.ts` (upstream's branch fallback in `target`
  through `exec.git`), `vite.config.ts` host-local allowlist (`extensions/sounds/command.ts`: upstream's narrator
  command plays on the machine running Ultimate, 2026-11-16 merge), `extensions/coding-tools/background.ts` (upstream's
  `bash` `background: true` starts through `exec.start`, so it runs where the working directory lives, 2026-11-17
  merge), `server/harness.ts` default runner and `extensions/exec/exec.ts` local `env` (upstream's work cgroup:
  local agent tool processes spawn through `workSpawn` so they land in the capped `work` cgroup, 2026-11-18 merge),
  `extensions/info/panel.solid.tsx` (the Execution section re-applied on upstream's Solid Info panel, 2026-11-20
  merge), `vite.config.ts` host-local allowlist (`extensions/antigravity/`: upstream's provider runs the
  `agy` CLI login on the machine running Ultimate, like Claude Code, 2026-11-22 merge), `extensions/lineage/catchup.ts`
  (upstream's untracked-file `ls-files` in `changedFiles` routed through `exec.git`, and
  `extensions/coding-tools/background.ts` keeps upstream's `dropHostNodeEnv` through `exec.start`, 2026-11-23 merge;
  `extensions/workspaces/` takes upstream's `serializeSourceWrites` queue for lander checkouts and discard with
  `exec.git`, and `server/actions.ts` keeps the routed `actionExec(run, cwd, signal)` beside upstream's `by`; the
  `vite.config.ts` host-local allowlist gains `extensions/acp/` (upstream's `agy acp` session over stdio pipes, like
  the Antigravity login), 2026-11-26 merge;
  `extensions/subagents/server.ts` keeps its stop-time `git diff` on the `Exec` service, dropping upstream's
  `lib/exec.ts` import, second 2026-11-23 merge), `vite.config.ts` host-local allowlist (`extensions/video/server.ts`:
  upstream's ffmpeg/ffprobe on uploaded videos in Ultimate's own home, 2026-11-24 merge; `lib/machine.ts` runs
  `scutil` for this machine's own name and stays local; 2026-11-28 merge: upstream's `refFiles` in `lib/git.ts` takes the
  `Git` to run like `isolatable`, so `extensions/prompt/server.ts`'s clone-head memo reads through `exec.git`, and
  `lib/transcribe.ts`'s local `dictation.command` spawns on the machine running Ultimate, where the microphone's
  recording is; 2026-12-02 merge: `runGroup` in `lib/process-group.ts` takes upstream's `onStderr` beside the fork's
  `start`, so callers name where it runs: upstream's `tester` extension runs its test commands and snapshot `git`
  through `exec.start`/`exec.run`, the lander's stale-ref diff reads through `exec.git`, upstream's `antigravity` tool
  starts `agy -p` with a local `spawnGroup` (host-local allowlist, like `acp`), and `lint/ultimate.ts` no longer bans
  importing `runGroup`, which spawns only through the `start` it is given; second 2026-12-02 merge: upstream's
  lander-bypass refusal in `extensions/workspaces/workspaces.ts` reads the project's top level through `exec.git`;
  2026-12-05 merge: `gitWith` in `lib/git.ts` takes upstream's timeout message and `slowGitTimeoutMs`, the lander's
  `rewriteTree` and `addCheckout` keep `exec.git` with upstream's slow timeout, and `extensions/review/diff.ts` takes
  upstream's `inWorkTree` early return before its routed `exec.git`; second 2026-12-05 merge: upstream's `antigravity` tool now delegates through `acp` sessions instead of spawning `agy -p`, so the fork's local `spawnGroup` there is gone and `extensions/antigravity/` leaves the host-local allowlist; 2026-12-07 merge: `server/extensions.ts` `close()` keeps running every facet's cleanups before any dispose, under upstream's new teardown step names; 2026-12-08 merge: upstream's isolated-start refusal in `extensions/subagents/server.ts` checks `isolatable` through `exec.git`; 2026-12-09 merge: upstream's `checkoutIn` in `extensions/tester/server.ts` (a `cd <checkout> &&` test command) reads `git rev-parse --show-toplevel` through `exec.run`; 2026-12-10 merge: upstream's `ignoring(isExitCode(1))` and `inWorkTree` guards are kept on the routed `exec.git` calls (`lib/git.ts` `isolatable`, `extensions/review/`, `extensions/workspaces/workspaces.ts`, `extensions/lineage/`, `extensions/coding-tools/server.ts`, `extensions/prompt/server.ts`), and `extensions/acp/` leaves the host-local allowlist with the folder; 2026-12-11 merge (v2): review, info, lineage catch-up/rewind and onboarding's git setup are gone upstream, so their routed calls went with them; upstream's new `extensions/diff/` reads its diffs through `exec.run`/`exec.git` and a historic image through `exec.start` (binary stdout), `extensions/tester/` routes upstream's check-cache `cleanHead` and `contains` through `exec.git`, `contains` in `lib/git.ts` takes the `Git` to run like `isolatable`, `listWorktrees` in `extensions/workspaces/tree.ts` takes the `ExecService` (and the fork's own lander `contains` is gone), the lander's `runCheck`, `landerCheckout`, `mergeIntoIntegration` and push go through `exec`, and the project-level `.ultimate/extensions/diff-scan` tool diffs through `host.need(Exec).git`; host-local and allowlisted: `extensions/launcher/` (starts Ultimate supervisors and `git clone`/`init`s new project folders on this machine) and `lib/packages.ts` (the lander's `pnpm install` into Ultimate's own clone); the Info panel's Execution section went with `extensions/info/`, so where a conversation's commands run is read through exec's `target` action only)
  The 2026-12-18 merge routes the worktree's new `rev-parse --verify --quiet <target>@{upstream}` through
  `exec.git` too, beside the routed `rev-list` calls counting unlanded work and checking remote branches. The 2026-12-19 merge
  uses `exec.git` for the lander's new submission-tip containment check and `exec.start` for `runGroup` with
  upstream's run marker and `unset NODE_ENV` in the check shell. The marker travels through `start` with the
  environment; upstream's Linux `/proc` cleanup covers the host, not a separate SSH machine. No new host-local
  spawn or allowlist entry. `no-unrouted-exec` also matches the new `@ultimate/lib/` names.
- Why: Core-tier service running project and worktree commands where their directory lives; `exec.protocol` point for
  remote targets (pod-local proof). The give-back set includes 21b7d4cc: each protocol's `describe` and exec's
  `target` action, so the Info panel shows where a conversation's commands run. Extension actions' `ctx.exec` runs
  through the service too, and lint keeps extension code (a project's own included) from spawning past it
- Upstream: candidate

### check-extensions extension

- Touches: `extensions/check-extensions/`, `test/e2e/check-extensions.test.ts`, `docs/extensions/places.md` +
  `docs/extensions/example-app.md` (checking other projects' extensions), `docs/extensions/actions.md` (stale
  fail-closed `ctx.exec` text removed), `skills/write-extension/`. The 2026-12-19 merge keeps the tool beside upstream's `@ultimate/`
  public imports and the shell checker's private-import diagnostics.
- Why: `check_extensions` tool: format, lint and type-check any project's `.ultimate/extensions/` with the clone's
  config from Ultimate's own process. Upstream's `scripts/check-extension.ts` (2026-11-23 merge) only type-checks from
  a shell; Robert kept ours (card 633), and `places.md` names both
- Upstream: candidate

### SSH exec extension

- Touches: `extensions/ssh-exec/`, `extensions/setup/` (`SSH exec` area), `shared/extension-api.ts` (`defaultOff`),
  `test/e2e/ssh-exec.test.ts`. The 2026-12-18 setup changes keep the SSH area beside updated model diagnostics
- Why: Off-by-default `ssh` protocol for `exec.protocol`: a root's commands run on an SSH target sharing its files
  (pod-local toolchain container)
- Upstream: candidate

### Remote SSH conversations and retained jobs

- Touches: `package.json` + `pnpm-lock.yaml` (`@earendil-works/pi-env`), `lib/ssh-route.shared.ts`,
  `extensions/ssh-exec/` (folder picker, pins, remote tools, retained terminals), `extensions/exec/` (route reservation,
  remote assignment contract), `extensions/messages/`, `extensions/lineage/`, `extensions/subagents/` (branch and
  child handoffs), `extensions/status-line/`, `extensions/coding-tools/` (remote Bash, logs, lifecycle, hints),
  `extensions/tester/` (refuse host test cache), `extensions/attachments/` (inline images only), `test/exec.test.ts`,
  `test/e2e/ssh-exec.test.ts`, `test/web/composer.test.solid.tsx`, README and docs.
- Why: SSH folders without a shared mount. Remote work edits directly and never falls back to local after a restart.
  Pi's kept PTYs let a job survive network loss and host restarts without a second process manager.
- Upstream: candidate

### Lifecycle extension

- Touches: `extensions/lifecycle/`, `extensions/automations/` (`AutomationsService.wakes`: each enabled schedule's next
  fire), `shared/extension-api.ts` (`defaultOff`), `test/lifecycle.test.ts`. Upstream's v2 automations (2026-12-11
  merge) only wake on schedules, events and context thresholds, with no scripts and no `idleFor`, so `scripts` left the
  state and the action reports only schedules besides Pi's sleeps; the `ultimate-k8s` operator's `scripts` check reads
  an absent field. The 2026-12-19 merge keeps `wakes` alongside prompt automations; upstream's v2 filter
  removes legacy string prompts, not the new prompt objects.
- Why: Off-by-default `state` action: whether anything runs and when the instance must wake, for an operator that
  scales idle instances to zero
- Upstream: candidate

### Chromium sandbox hint

- Touches: `extensions/browser/server.ts` (`sandboxHint`), `extensions/browser/README.md`,
  `extensions/browser/test/browser-binary.test.ts`. With upstream's 2026.12.1 video recording, `sandboxHint` still
  handles launch failures before Playwright creates the recording context on the host. The 2026-12-18 merge keeps
  the hint and its tests alongside upstream's removal of the macOS Google Chrome fallback
- Why: A launch that fails with "No usable sandbox" names `ULTIMATE_CHROMIUM_SANDBOX=0` and that it leaves the
  container as the only boundary. Upstream added its own hint for "Chromium sandboxing failed" (Ubuntu AppArmor) in the
  2026-12-09 merge; `sandboxHint` matches both texts and carries upstream's wording beside the container boundary
- Upstream: candidate

### Brave search extension

- Touches: `extensions/brave/`, `shared/extension-api.ts` (`defaultOff`), `test/brave.test.ts`
- Why: Off-by-default `web_search` through Brave's LLM Context API instead of parallel (only one on); search card
  copied from parallel, no `web_fetch`
- Upstream: candidate

### Plannotator extension

- Touches: `extensions/plannotator/`, `extensions/caddy/` (`api.ts`, `CaddyApi.publish`), `agents/ultimate.md`
  (tool), `shared/extension-api.ts` (`defaultOff`), `vite.config.ts` (host-local), `test/caddy.test.ts`,
  `test/e2e/plannotator.test.ts`. The 2026-12-18 merge keeps both review tools beside upstream's `watch_video`
- Why: Off-by-default `review_with_plannotator`: a pinned Plannotator on one or more repositories, published through
  Caddy on the LAN domain; the user's feedback returns as input
- Upstream: local-only

### Machine-independent test fixtures

- Touches: `extensions/workspaces/test/e2e/workspaces.test.ts`, `test/e2e/supervisor-helpers.ts`,
  `extensions/instance/test/instance-previews.test.ts`
- Why: Git shim resolves git from `PATH`; the supervisor fixture reads the local URL; `fixture()` takes `{ args, prepare }`, so upstream's stalled-teardown supervisor tests pass `prepare` (2026-12-07 merge)
- Upstream: local-only

### Mermaid extension

- Touches: `extensions/mermaid/`, `package.json` + `pnpm-lock.yaml` (`mermaid`). Since the 2026-11-28 merge (upstream's
  `*.web.ts`/`*.shared.ts` browser file names, no `tsconfig.web.json`) Mermaid sits in `draw.web.ts`.
  Upstream's Markdown renderer became Solid in the 2026-11-20 merge, so `codeBlocks` renderers are Solid components:
  the diagram is `diagram.solid.tsx` (theme read from the `dark` class on `<html>`), Mermaid itself sits in `draw.ts` (`draw.web.ts` since
  the 2026-11-28 merge), loaded with the first diagram, and `ui.solid.tsx` re-exports `draw` and `token` for the architect. Since the
  2026-11-23 merge (upstream's Solid-only core) the facet is `web.solid.tsx`
- Why: `mermaid` code blocks in messages draw as diagrams in the theme's colours, Mermaid loaded with the first one
- Upstream: candidate

### Architect extension

- Touches: `extensions/architect/` (with `agents/architect.md`, and `recipient.solid.tsx`, the recipient picker it
  took over when upstream removed Review in the 2026-12-11 merge), `extensions/mermaid/ui.solid.tsx`,
  `extensions/diff/ui.solid.tsx` (`revealInDiff`: a changed source opens unfolded in the branch's Diff tab),
  `shared/extension-api.ts`
  (`defaultOff`), `test/architect.test.ts`. Its refs and props use upstream's branded `ConversationId` (2026-11
  merge). Since the 2026-11-22 merge a source chip opens Review with upstream's `review:open` page event (upstream
  dropped `openReview`). Since the 2026-11-23 merge the whole extension is Solid (`*.solid.tsx`, kit controls,
  an `architect:open` page event for its chips; Discard and Delete comment carry `data-agent-confirm`). Since the
  2026-11-26 merge `extensions/architect/api.ts` declares `requires` for upstream's `declared-requires` lint; since the
  2026-12-11 merge that is `['mermaid', 'diff']`. v2 has no roots, so only conversation 1 is refused as "not a
  branch", and sent comments record `steer`/`prompt` (upstream dropped the `review` input kind))
- Why: Off-by-default Architecture tab: an architect agent draws a branch's architectural change as Mermaid versions;
  the user's comments on parts go to the coordinator as input
- Upstream: local-only

### Push iPhone install hint

- Touches: `extensions/push/notifications.solid.tsx` (`blocked`: Share, Add to Home Screen; upstream moved the chip to
  Solid in the 2026-11-20 merge)
- Why: iOS only receives pushes once installed to the home screen; upstream's message does not say how. The fork's
  `getNotifications` guard and its test were dropped in the 2026-11 merge: upstream's `hasPushSupport` check (32e64840)
  covers it
- Upstream: candidate

### Fork code under upstream's code rules

- Touches: every fork-only extension and fork hunk in `bin/`, `lib/`, `scripts/`, `server/`, `shared/`
- Why: Upstream turned on `no-comments`, `no-raw-timer`, `no-silent-catch` and `replay-safe-by-name` for all product
  code and dropped every `oxlint-disable`. The 2026-11 merge removed the fork's comments (the why of each now lives in
  this file and the commits), moved timers onto `lib/timers.ts`, named swallowed errors from `lib/errors.ts`, spread
  `readOnly`/`safeToRerun` on fork tools, and replaced two architect `exhaustive-deps` disables with `useEffectEvent`.
  The 2026-11-16 merge brought `no-unowned-work`: fork fire-and-forget work is named with `rebuiltOnOpen` (usage
  history, Plannotator sweep, ssh-exec first checks) or `inProcess` (preview route and Plannotator decision after
  their process exits, ssh-exec recheck). The 2026-11-23 merge brought upstream's Solid-only core
  (`ui-framework-boundaries`: no React in `extensions/`): every fork facet (architect, usage, caddy, cache-warming,
  brave, upstream-sync, plannotator, check-extensions, mermaid) is now `web.solid.tsx` on the ui-sdk kit, with no lint
  exception, and the fork's contracts are `ui.solid.tsx` (exec, mermaid, review). A later 2026-11-23 merge dropped
  React and its compat layer completely (`extensions/sidebar/ui.tsx` removed), dropped per-file
  `/** @jsxImportSource @solidjs/web */` pragmas (now in `tsconfig.web.json`), and moved release cleanups onto
  `host.onOpen(opened => opened.defer(...))`. The 2026-12-10 merge moved `no-raw-timer`, `replay-safe-by-name` and
  `no-local-test-polling` to ast-grep (`lint/ast-grep/`) and added `no-empty-fallback`: fork git reads that expect a
  miss name it (`ignoring(isExitCode(1))` in upstream-sync and plannotator), the Lavish health probe uses `meansNone`,
  and the architect brief and upstream-sync's remote URL read let their errors through. New fork code follows the same rules
- Upstream: local-only

### Cache warming per agent

- Touches: `extensions/keep-warm/` (exactly PR #410's version: per-conversation `keep-warm.ping` tasks, lifetime from
  `promptCache`, idle transcript `ok` pings, mid-run one-token replay kept in memory only, the `@ultimate` and
  `branch` chips, README, tests), `lib/agents.ts` (`cache:` definition field), `extensions/subagents/` (`CachePolicy`
  type, save, Prompt cache field in the Agents editor, test), `agents/ultimate.md` and `agents/coordinator.md`
  (`cache:` defaults), `test/ui-changed.test.ts` (`set { id, warm }`). Since the 2026-11-28 merge `extensions/keep-warm/`
  is the PR branch's rebased version (`d80aa8ad`: `due.shared.ts`, `duration.shared.ts`, upstream's single tsconfig),
  with `beforeCompact` returning Pi 1.7.0's tagged `{ kind: 'summary', summary }`
- Why: one warmer for @ultimate and branch coordinators on any cache lifetime, configured per agent and overridden
  per conversation from its chip, so 5-minute caches such as Copilot's stay warm idle and through long tool runs.
  Since 2026-11-26 the fork runs PR #410's code as is; the fork's own `extensions/cache-warming` is gone (no
  per-chat overrides existed to migrate) and `keep-warm` is on by default again, as upstream has it.
  Upstream cut keep-warm in v2 (e758434c, merged 2026-12-11) and lists `keep-warm.ping` among the task kinds its v2
  migration aborts; the fork keeps the extension and takes `keep-warm.ping` out of `DELETED_MAIN_TASK_KINDS`
  (`lib/v2-migration.ts`), so a running pinger survives the migration. `test/ui-changed.test.ts` keeps its
  keep-warm case
- Upstream: given back as PR #410 (https://github.com/HazAT/ultimate/pull/410; supersedes closed #275), still open
  after upstream's cut
  Upstream brought back a smaller keep-warm in the 2026-12-13 merge (0dc0655c, cb988656: @ultimate only, Claude Code
  hour-long caches, a `keep-warm.renew` task and a `keep-warm.ping` Activity event). The fork kept its own
  extension and added the same `PingEvent` to `refs.ts`, emitted after each ping, so upstream's Activity rows work.
  The 2026.12.1 merge keeps the coordinator's `cache` default and the subagents' `cache` field alongside upstream's
  tester instructions and start cards. The 2026-12-18 merge retains `cache` in agent definitions and the editor's
  save action alongside upstream's model fallback warnings and resident retirement
- Follow-up: keep `extensions/keep-warm/` identical to the PR branch `give-back/cache-warming`: a fix goes into the
  PR branch first, then here. If upstream merges #410, the divergence ends. If upstream changes keep-warm
  meanwhile, resolve towards #410 and update the PR. Its screenshots live on the fork's `pr-assets/keep-warm`
  branch, which must stay. The 2026-12-19 merge keeps the fork's per-agent warmer unchanged, not upstream's
  `keep-warm.schedule`/`renew`. Follow up on #410: compare renewal after terminating tools and the 2× one-hour
  write price (upstream #807) with our scheduling and `cacheWrite1h` accounting.

### Projects rail over Caddy

- Touches: `extensions/projects/` (`refs.ts` `served`, `links.ts`, `server.ts` wants `CaddyApi`, `web.tsx` label),
  `extensions/caddy/` (`CaddyApi.served()`); the label lives in upstream's Solid `rail.solid.tsx` since the 2026-11-20
  merge
- Why: Upstream's rail links other Ultimates only over loopback or on their Tailscale port, so on a page served by
  the fork's Caddy hosting (`https://<domain>:<port>`) every other project was greyed out "not on the tailnet".
  Caddy now names each routed project's origin, and the rail links there when the page's host matches; the dimmed
  label says "not served on this address". Since the 2026-11-29 merge (upstream's remote-machine rows) `links.web.ts`
  checks `current` and `machine` first, then loopback, then the served origin, then the tailnet port; the rail shows
  upstream's "offline" beside the fork's label. Since the 2026-12-02 merge upstream's rail reads counts from the status
  action instead of `MessagesApi`, so `server.ts` only wants `CaddyApi`, and the dimmed label sits beside upstream's
  `waiting` count
- Upstream: candidate (a generic "served origins" field any reverse proxy could fill)

### Usage extension

- Touches: `extensions/usage/` (`server.ts` unsubscribes its `onCommit` observer via `opened.defer`; `busts.ts` keeps
  the `cacheBusts` helper upstream deleted from `lib/context-usage.shared.ts` in the 2026-12-13 merge), `lib/remote.ts`
  (`reachable` and `spokesOf`: every other instance this one reaches, once per address), `test/remote-spokes.test.ts`
- Why: Usage surface: list-price cost of this instance's model calls by day, cost type, cache rebuilds (with cause),
  role, model and branch (with cache hit rate and rebuilds), and the same for every other Ultimate it reaches (hub
  and spokes); spokes without the extension show their `pi.usage` totals. Today and custom date ranges (`frame.ts`,
  #40887) joined it in the 2026-11-23 merge, when the surface became Solid (`web.solid.tsx`; `frame.web.ts` since the 2026-11-28 merge)
- Upstream: local-only (written generically, so it could be given back)

### @ultimate routes forwarded insights

- Touches: `agents/ultimate.md` (one sentence in "Coordinators and messages")
- Why: A research handover or insight forwarded from another project or session sat as background instead of being
  acted on; @ultimate now routes it to a branch in the same turn and tells the user where it went
- Upstream: candidate

### Previews through Caddy

- Touches: `extensions/instance/` (`server.ts` start/stop/list publish through an optional `want(CaddyApi)`, `web.tsx`
  card; since the 2026-11-20 merge links in upstream's `link.solid.tsx`, the switcher in `switcher.solid.tsx`, and
  `onCaddy`/`reachable` in `previews.ts`, `refs.ts` `caddy`, README; since the 2026-11-21 merge the card's Caddy link
  sits in upstream's Solid `call.solid.tsx`; since the 2026-11-23 merge upstream's `web.solid.tsx` keeps the
  switcher on without `canFrameLoopbackPreviews`, and `switcher.solid.tsx` reads through `useExternal`), `extensions/caddy/` (`publishRoute`/`unpublishRoute`,
  README), `server/main.ts` (an unsupervised server honours `ULTIMATE_PROXY_ORIGIN`, beside upstream's SIGINT/SIGTERM
  handlers, which moved into that branch in the 2026-11-17 merge),
  `.ultimate/skills/preview-demo/`, `skills/ui-preview-round/SKILL.md`, `extensions/instance/test/e2e/instance.test.ts`.
  Since the 2026-11-16 merge, start writes upstream's crash pid file before publishing to Caddy, and stop unpublishes
  after the pid-file-aware `stopGroup`. Since the second 2026-12-02 merge `previewEnv` sets upstream's
  `PI_CODING_AGENT_DIR` (a preview's own Pi config) beside the fork's Caddy `port`. Since the 2026-12-05 merge the
  Caddy link and switcher sit on upstream's `previewFrameUrl` (tailnet framing): `reachable` is the fallback when no
  frame URL fits, the switcher lists a Caddy preview it cannot frame and opens it in a tab, `list` goes through
  upstream's `listedPreviews` with the `caddy` field, and `previewEnv` gets upstream's `parentOrigins`
- Why: Previews were reachable only on loopback, so their links were useless from other LAN devices. When the host
  project is served by Caddy, `instance start` and the preview demo publish the preview at
  `https://<domain>:9490–9499`, and that link is the one handed to the user; without Caddy nothing changes
- Upstream: local-only (Caddy is fork-only; the `server/main.ts` line is a candidate on its own)

### Upstream diagrams off

- Touches: `shared/extension-api.ts` (`diagrams` in `defaultOff`, so every Ultimate on this code base starts with it
  off; `extensions.enable` turns it back on)
- Why: upstream's `diagrams` (Unicode box-art via `lovely-mermaid`) claims the same `mermaid` code blocks as the
  fork's SVG `extensions/mermaid`, which the user approved; one renderer per job. `lovely-mermaid` stays installed
  but unused. Re-check on each merge whether upstream changed either renderer
- Upstream: local-only

### Cloud identity for any Git host

- Touches: `lib/project-identity.ts` (`remoteKey`; `projectIdentity` uses it, `projectKey`/`githubRepo` stay
  GitHub-only; since the 2026-12-02 merge it maps upstream's `github.com-<alias>` SSH host aliases to `github.com`),
  `test/cloud-identity.test.ts`, the "no Git host origin" wording in `extensions/cloud/` and `scripts/restore.ts`
  (upstream removed `extensions/dream/` in the 2026-12-11 merge)
- Why: projects whose origin is a Gitea/Forgejo or GitLab host get backed up as `<host>/<owner>/<repo>`; GitHub keys
  stay byte-identical
- Upstream: candidate

### Worker on the lead family

- Touches: `.ultimate/agents/worker.md` (`family: lead` in upstream's project overlay, 2026-11-26 merge; upstream
  deleted the overlay in the 2026-11-29 merge, so the fork kept it with only `family: lead`; upstream re-added it
  with a `skills:` list in the 2026-12-02 merge, which the fork keeps beside `family: lead`)
- Why: the user runs workers on the lead family; this was an untracked local override until upstream began tracking
  the overlay file
- Upstream: local-only

### Antigravity provider kept

- Touches: `extensions/antigravity-provider/` (restored from upstream's `fe1c9caa^`, its executable read from
  `ULTIMATE_AGY_COMMAND`), `shared/extension-api.ts` (`antigravity-provider` in `defaultOff`), `docs/settings.md`;
  the host-local exec allowlist in `vite.config.ts` names it. Upstream shipped its own `antigravity` task tool over
  `acp` from 2026-12-02 and removed both again in the 2026-12-10 merge (0c6c0488: its reviewer runs on Pi 1.9.0's
  `google-ai-ultra` provider instead), so the provider is now the fork's only Antigravity code. Its model provider id
  stays `antigravity`, so `antigravity/<model>` ids are unchanged. Turning it on takes `antigravity-provider` in
  `extensions.enable`
- Why: the user decided to keep running Gemini models from the `agy` login as normal Ultimate models (card 751,
  "Restore, separate account"). Wrapping `agy` this way is against Google's consumer terms, which is why upstream
  removed it; the user accepts that risk and runs it only with a separate Google account signed into `agy`, which can
  be suspended. Each upstream merge must re-check it against `agy` and relay changes (`agy -p`, `agy models`,
  `CLOUD_CODE_URL`, Code Assist frames)
- Upstream: local-only (never a give-back candidate)

### Standing lookup names discovery errors

- Touches: `extensions/subagents/server.ts` (`standing()` and `discoveryError`), `extensions/subagents/test/standing.test.ts`.
  Upstream now prunes retired residents on lookup and input (2026-12-18 merge); a failed discovery still reports
  the parse error before a missing-name result
- Why: A standing agent whose definition fails to parse (an unknown field from a newer core) was reported as
  `Unknown standing agent @x. Standing agents: none`; the lookup now throws the discovery error naming the file, the
  parse error and the fix
- Upstream: candidate

### Exec fails closed on a changed target

- Touches: `server/harness.ts` (environment cache keyed by the resolved target, `Execution.where`),
  `extensions/exec/exec.ts`, `extensions/exec/server.ts`, `extensions/exec/api.ts`, `extensions/exec/README.md`,
  `extensions/ssh-exec/README.md`, `test/exec.test.ts`
- Why: The harness cached each directory's environment by cwd for its lifetime, and exec resolved a root whose target
  was removed to `local`, so a reconfigured or removed ssh-exec target left the agent's tools on the old target while
  git and the lander's checks silently ran on the host. Decision D2 of the remote-exec direction
- Upstream: candidate

### Work home and background bash on SSH targets

- Touches: `server/harness.ts`, `server/extensions.ts` (`workHome`, `ULTIMATE_WORK_HOME`), `extensions/workspaces/`
  (worktrees, lander checkout, `lander-tmp` for non-local targets), `extensions/attachments/server.ts`,
  `extensions/coding-tools/` (commit-logs, background logs; background shell prints its own pid as the pgid),
  `extensions/instance/server.ts`, `scripts/reset.ts`, `test/e2e/ssh-exec.test.ts`, docs. Since the 2026-12-18 merge
  `extensions/attachments/` reads native audio from `workHome`, and `extensions/showme/` checks uploaded clips
  against `workHome/attachments` while browser recordings stay under `home/recordings`. In the 2026-12-19 merge
  `watch_video` moved to `extensions/video/` (required by ShowMe); both use `lib/watchable.ts` with the same
  two roots and symlink checks. Upload pieces, cancellation and startup cleanup all use `workHome`.
- Why: D5 of the execution-location decisions: files the execution environment must see at the same path live in an
  environment-owned folder, so remote-ssh's sync can cover it; SQLite, secrets and locks stay host-only. Background
  `bash` on an ssh-exec target logged to the host's home and named the local `ssh`'s pgid in its kill hint
- Upstream: candidate (the background bash fixes: target pgid and the log under a target-visible folder)

### Selection menu

- Touches: `extensions/selection-menu/` (new: an `overlay` slot, the quote format in `quote.web.ts`, its test, README)
- Why: Selecting text in a message should let you reply to exactly that part. A small menu with one item, Reply,
  quotes the selection into that chat's composer (main or side chat), ending with its `#conversation/entry` source
  link; a code-block selection is quoted as a fenced block. Desktop pointer only; Enter replies, Escape closes
- Upstream: candidate (squashed on `give-back/selection-reply`, refined on fork draft PR #4; upstream PR awaits the
  user's go)

### Lavish extension

- Touches: `extensions/lavish/`, `package.json` and `pnpm-lock.yaml` (`lavish-axi`, exact pin), `agents/ultimate.md`
  (tool, beside upstream's `watch_video` since the 2026-12-18 merge), `shared/extension-api.ts` (`defaultOff`),
  `vite.config.ts` (host-local)
- Why: Off-by-default `review_with_lavish`: an agent opens an HTML plan in a pinned, private Lavish (no telemetry,
  share or hooks), published through Caddy on the LAN domain; each batch of the user's notes returns as input
- Upstream: local-only

### Composer autocomplete

- Touches: `extensions/composer-complete/` (with its own `CompletionTriggers` web point for other extensions' triggers),
  `web/src/components/ui/trigger-menu.solid.tsx` (kit wrapper of ui-sdk's `TriggerMenu`), the `ComposerCompletion` web
  point in `web/src/sdk/types.ts` (exported from `hooks.ts` and `solid.ts`) rendered by `web/src/app/composer.solid.tsx`,
  and a `defaultPrevented` guard in `web/src/app/prompt-box.solid.tsx`. Since the 2026-12-11 merge side chat is gone;
  upstream's threads switch with a Tab shortcut that ui-sdk's shortcuts skip once the menu prevented the key, and
  `#` lists @ultimate plus in-flight branches without the roots filter (v2 has no roots; threads are `Unlisted`).
  Upstream's 2026.12.1 SDK no longer streams the root before selection; `ComposerCompletion` stays exported from
  both SDK entry points, alongside `FirstRunSetup` since the 2026-12-18 merge. The 2026-12-19 merge removes the
  fork's `#` trigger in favour of upstream's `extensions/sidebar/reference-picker.solid.tsx` with the fork's filter
  and test: only @ultimate and live branch coordinators. Upstream ranks working conversations first, omits the
  current conversation unless its ID prefix matches, inserts `@ultimate` or `#<id>`, and supports Ctrl/⌘-click
  on sidebar rows independently of the filter.
- Why: `/` suggests skills (`/skill:<name>`), `@` standing agents at the caret in the composer;
  other extensions add triggers or items through `CompletionTriggers`
- Upstream: candidate (refined on fork draft PR #3 `review/composer-complete`; squashed on `give-back/composer-complete`;
  the upstream PR awaits the user's go)

### Hands-free extension

- Touches: `extensions/hands-free/` (new: a `composer` renderer for the running pill, a `Dictation` provider that
  wraps dictation's mic with the start icon beside it, the loop in `loop.web.ts`, the `handover` action on classify,
  its test, README; listening while the agent works and optional headphone interruptions use the same contracts),
  and `web/src/sdk/client.ts` with its re-exports in `hooks.ts` and `solid.ts`
  (`holdBundleSwitch`, still exported alongside `FirstRunSetup` in the 2026-12-18 merge: a running loop holds the
  page on its web bundle, since a landing's reload ended a session
  mid-sentence; test in `test/web/client.test.ts`). The 2026.12.1 SDK drops `dismissMissingConversation`, not
  `holdBundleSwitch`; the bundle switch itself is unchanged. It uses dictation's `capture` and `transcribe`, and reads each answer through
  read-aloud's own message reading (`read`, `stop`), which one added export in `extensions/read-aloud/ui.solid.tsx`
  makes reachable. `extensions/read-aloud/speech.web.ts` and its test cover resuming at the current word or
  paused audio position; `extensions/dictation/ui.solid.tsx`, which upstream deleted as unused in the 2026-12-13 merge,
  stays as a short contract exporting only `capture`, `base64` and the `Recorded`, `Sink` and `Take` types; `test/e2e/disable-each.test.ts` lists it in `keptOff` under both. The 2026-12-19 merge
  adds upstream's OpenAI voice socket retry without changing `read`, `stop`, resume or the `holdBundleSwitch` exports.
- Why: v2 removed `voice-live` and side chat's voice turns, which were the user's keyboard-less loop on an iPad. Talk
  with pauses, hand over by voice ("your turn"), hear the answer, talk again. Replaces card 825's side-chat step 1
- Upstream: candidate (a give-back PR needs the user's go)

### Finite background jobs keep an idle instance awake

- Touches: `extensions/coding-tools/` (Bash `server` option, background registrations, launch identity and cleanup),
  `extensions/lifecycle/` (`state.active`), `test/e2e/ssh-exec.test.ts` (launch identity). The 2026-12-18 merge
  keeps `serverHint` alongside upstream's new refusal to kill PIDs from a lookup. The 2026-12-19 merge keeps the
  launch identity and `server` option alongside the new interruption hint; `runGroup` markers are for checks,
  not a replacement for the background job registry.
- Why: Background builds have no durable task, so an idle shutdown could kill them. Count them until they end,
  except explicit servers. Distinguish host launches even when a container reuses the PID so stale groups cannot
  keep an instance awake after restart.
- Upstream: candidate

### Private project secret requests

- Touches: `extensions/secret-request/` including its `@ultimate` tool overlay, and the fork's tool list assertion in
  `test/ultimate.test.ts`. The fixture includes `request_secrets` but omits upstream's
  `watch_video` (`video` is off there after the 2026-12-19 split from ShowMe) alongside Plannotator and Lavish; all three remain in `agents/ultimate.md`
- Why: Collect project credentials in a masked conversation and Inbox card, write them to the persistent project's
  ignored dotenv file and send only a receipt to the agent. Ultimate's global keys stay in Settings.
- Upstream: candidate (the destination check uses this fork's shared-files Exec routing)

### Direct links in the projects rail

- Touches: `extensions/projects/` (user settings, cached summary reads, rail and picker, tests and docs),
  `extensions/launcher/rail.solid.tsx` (refetch the same rail list after stopping a project). The 2026-12-19 merge
  keeps `projects.direct` and the `/_ultimate/rail` poll; upstream only changes touch-keyboard focus in the picker.
- Why: Link instances at independent HTTPS origins and show their waiting and working indicators without
  waking them through machine discovery, status actions or other consumers of `remotes`.
- Upstream: candidate

### Permanent loopback routes for satellites

- Touches: `extensions/caddy/`, `test/caddy.test.ts`, `extensions/projects/`, `lib/remote.ts`, `.ultimate/lan-https.md`,
  `.ultimate/mac-satellite.md`
- Why: Reserve HTTPS ports for reverse tunnels across restarts, require trusted peer IPs on all sites when doing so,
  show configured remotes when discovery has no tailnet ports, and report proxy failures without assuming Tailscale.
- Upstream: local-only for Caddy; the remote fallback and errors are candidates

### MCP OAuth sign-in

- Touches: `extensions/mcp/` (server, credential store, sign-in actions, shared server row, return dialog and tests).
  The 2026-12-18 merge adds upstream's required-argument check before a tool call, not a second sign-in flow. The 2026-12-19 merge
  shares upstream's `McpApi.call` implementation between extensions and the tool, including OAuth sign-in hints
  and revoked-grant handling, with one sealed trace and redaction of resolved secrets and OAuth tokens in returned text.
- Why: Use Pi’s MCP OAuth client with automatic HTTPS return on remote browsers and loopback or paste locally,
  without changing Ultimate’s request admission or requiring manually supplied tokens
- Upstream: candidate
