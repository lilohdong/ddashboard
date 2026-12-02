# Plan 0.4.0 (issue #6: lower the barrier to team mode)

Status: approved 2026-11-27; revised 2026-12-02 after the audit (master: "go with all recommendations"). Direction: stay a plugin; freeze orchestration, invest in observe/reply; join sessions no matter who spawned them.

## Items (verdict, change)
1. One-command start: bare `team` already creates `team1` (hooks.js:119, domain/team.js:284); fix docs. Add runner `auto` (orca if `orca.available()`, else headless; REVISED 2026-12-02: window is not part of auto, it stays an explicit runner), resolved at spawn in members.js pickRunner; unset runners = auto. Server caches orca availability for the UI.
2. Progressive disclosure: leadText omits Groups until the team has a group or `team.advanced`; shorter Handoff line; RULES_TEXT_VER 3. (suggest.js / group chip DROPPED 2026-12-02; groups parked.)
3. Needs-you: Stop hook flags a member's blocked card `needs_user` (shown in feed, counts as needs-you). New Notification hook (permission_prompt) sets session `needs`, cleared on next prompt/Stop/end; silent for unregistered sessions. needs-you computed server-side (domain/needs.js). New app/reply.js `replyTo` (inbox or `claude -p --resume`), the seam #7 extends.
4. Repo-clean default: team `docs_dir`; default `<worktree>/.ddashboard/teams/<team>/` + `.ddashboard/` in `<git-common-dir>/info/exclude`; opt-in `docs_location: "repo"` = docs/teams. Legacy teams keep docs/teams. First output names the folder. Not ~/.ddashboard (permission prompts, --add-dir).
5. Narrow default allow list: `Bash(node "<board>/bin/wait.js" *)`, `Bash(node "<board>/bin/team.js" *)` built in app/members.js. Projects with custom allowed_tools untouched.
6. Settings panel (web/render-settings.mjs): runners, model, permission_mode, allowed_tools, docs_location, keep_handoffs/notes_days defaults, global recent_days. Precedence env > settings > default; no bypassPermissions from UI; settings saves don't bump settings.ver.
7. README rework last (tagline A: "One plugin. Every Claude Code session, one inbox."; tool-agnostic; note: chat-style hosts like Orca bot -> solo mode, team mode needs a terminal): GIF on media branch, short solo section, team in 3 steps + one mermaid diagram; reference moves to docs/.

0. (W0, NEW 2026-12-02) Join + opt-out: `T adopt <sid|prefix>` (lead), `/ddashboard:dashboard join <team>` (in the session), optional per-team `adopt: "auto"` (untagged sessions in the project join the only team); `DDASH_OFF=1` and non-interactive entrypoints (verify `CLAUDE_CODE_ENTRYPOINT`) get no rules; SessionStart `source=clear` re-binds the new id to the old record's role when the Claude pid matches. Optional setting: auto-connect all projects.

## Hotfix 0.3.3 (before W0, from main)
- server.pid stores identity (start time) + version; serverPid() verifies identity; `off` never kills an unverified pid; control.start() restarts on version mismatch (audit 1, 5).
- readJson: only ENOENT means empty; other errors retry then throw, so update() never writes {} back; inbox take() must not lose a message on read failure (audit 2).
- proc/table.js alive(): EPERM = alive (audit 3).
- Tests for each.

## Guardrails for #7/#8
One replyTo use case; server-side needs; generic `needs` record; Claude flags stay in runners/claude-cmd.js and spawn.

## Workstreams (merge order, approved 2026-12-02: hotfix 0.3.3 -> W2 -> W1 -> W0 -> W3 -> v0.5 reply-to-ended-session (#7, extends W3 replyTo) -> split app/members.js (400-line rule for app/ and domain/; i18n exempt) -> W4 (reduced, may be parked) -> README + GIF; W0 is spawned when a slot frees)
- W0 join + opt-out + /clear (0)
- W1 team start + files (1 naming, 2 rules, 4)
- W2 runners + permissions (1 auto, 5)
- W3 needs-you (3)
- W4 settings panel only (6); no group chip

## Decisions (recommendation)
1. Team files default: worktree `.ddashboard/` via info/exclude.
2. Unset runner -> auto: yes, note in changelog.
3. Narrow npm to test/lint too; keep git.
4. Direct reply to a member does not wake the lead.
5. No bypassPermissions from UI.
6. Default team name stays team1.
7. ~~Group suggestion~~ dropped 2026-12-02.
8. Master records the GIF after W1-W3 merge.
