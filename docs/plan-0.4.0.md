# Plan 0.4.0 (issue #6: lower the barrier to team mode)

Status: proposed 2026-11-27, awaiting master approval.

## Items (verdict, change)
1. One-command start: bare `team` already creates `team1` (hooks.js:119, domain/team.js:284); fix docs. Add runner `auto` (orca if `orca.available()`, else window if `window.available()` (Windows always; macOS osascript; Linux x-terminal-emulator + display), else headless; master asked 2026-11-27 that a terminal window be part of auto), resolved at spawn in members.js pickRunner; unset runners = auto. Server caches orca availability for the UI.
2. Progressive disclosure: leadText omits Groups until the team has a group or `team.advanced`; shorter Handoff line; RULES_TEXT_VER 3. New domain/suggest.js (>=3 live members or lead ctx > 50% of handoff point) -> UI chip offers "+ group".
3. Needs-you: Stop hook flags a member's blocked card `needs_user` (shown in feed, counts as needs-you). New Notification hook (permission_prompt) sets session `needs`, cleared on next prompt/Stop/end; silent for unregistered sessions. needs-you computed server-side (domain/needs.js). New app/reply.js `replyTo` (inbox or `claude -p --resume`), the seam #7 extends.
4. Repo-clean default: team `docs_dir`; default `<worktree>/.ddashboard/teams/<team>/` + `.ddashboard/` in `<git-common-dir>/info/exclude`; opt-in `docs_location: "repo"` = docs/teams. Legacy teams keep docs/teams. First output names the folder. Not ~/.ddashboard (permission prompts, --add-dir).
5. Narrow default allow list: `Bash(node "<board>/bin/wait.js" *)`, `Bash(node "<board>/bin/team.js" *)` built in app/members.js. Projects with custom allowed_tools untouched.
6. Settings panel (web/render-settings.mjs): runners, model, permission_mode, allowed_tools, docs_location, keep_handoffs/notes_days defaults, global recent_days. Precedence env > settings > default; no bypassPermissions from UI; settings saves don't bump settings.ver.
7. README rework last: GIF on media branch, short solo section, team in 3 steps + one mermaid diagram; reference moves to docs/.

## Guardrails for #7/#8
One replyTo use case; server-side needs; generic `needs` record; Claude flags stay in runners/claude-cmd.js and spawn.

## Workstreams (merge order W2 -> W1 -> W3 -> W4 -> README)
- W1 team start + files (1 naming, 2 rules, 4)
- W2 runners + permissions (1 auto, 5)
- W3 needs-you (3)
- W4 settings + suggestions (6, 2 UI)

## Decisions (recommendation)
1. Team files default: worktree `.ddashboard/` via info/exclude.
2. Unset runner -> auto: yes, note in changelog.
3. Narrow npm to test/lint too; keep git.
4. Direct reply to a member does not wake the lead.
5. No bypassPermissions from UI.
6. Default team name stays team1.
7. Group suggestion at >=3 live members or lead ctx > 50% of handoff point.
8. Master records the GIF after W1-W3 merge.
