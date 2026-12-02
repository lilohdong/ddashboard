# Lead handoff #009 (2026-12-02)

Previous lead: `e5f5733e-74e6-469d-b7ce-2d0cf7b8e217`, handed off at the context limit. Read `docs/teams/skill-ddashboard/lead-rules.md` first. Its Product principles section is new (light plugin, tool-agnostic, freeze orchestration). The plan is `docs/plan-0.4.0.md`, revised today and also on `notes`.

## 1. Decisions made today (all by the master; already written into the plan, lead-rules and notes)

- ddashboard stays a **plugin, never an app**, and stays light. Positioning is tool-agnostic; tagline A is "One plugin. Every Claude Code session, one inbox." The comparison with Orca is internal only: `docs/research/positioning-vs-orca.md` on notes.
- We don't adapt to chat-style hosts like the Orca bot. Its lead handoff breaks the bot's home chat, because the bot binds one chat to one session. The README will say "solo mode there; team mode in a terminal".
- The audit recommendations are all approved:
  - a 0.3.3 hotfix
  - a new **W0**: join from any session, opt-out, /clear handling
  - auto runner = orca, else headless; window is explicit only
  - groups and the suggestion chip are parked
- New order: hotfix 0.3.3 → W2 (merged) → W1 → W0 → W3 → **v0.5 reply to ended sessions** → split app/members.js (400-line rule for app/ and domain/; i18n is exempt) → W4 settings panel (reduced, may be parked) → README + GIF.
- Git Flow stays: main and develop are fast-forward only.

## 2. Hotfix 0.3.3: waiting for the master's test

- Branch `hotfix/0.3.3`, pushed and at ba5dcbf. Its commits: 6dc9ced EPERM alive; 5d2f541 + 834ff3a strict read on update paths, corrupt JSON heals into a `.corrupt` copy, inbox take is safe; 527ad73 server identity and version check, restart when the running server is older; ba5dcbf bumps to 0.3.3 (marketplace.json, plugin.json, both README badges).
- Review passed: 290/290 tests (0.3.2 had 282) and no trailers. main is an ancestor of the branch.
- The branch is checked out in the worktree `M:/orca/claude-team-dashboard/.claude/worktrees/agent-ad42e0ec17e2620d6`, left over from the subagent. Use it, or remove it after release.
- **The RC is installed and running on 7357** from `~/.claude/plugins/cache/ddashboard/ddashboard/0.3.3-rc`; server.pid shows version 0.3.3. The master is testing. When the master says "릴리스":
  1. Fast-forward main to hotfix/0.3.3: `git push origin origin/hotfix/0.3.3:refs/heads/main`.
  2. Tag v0.3.3 and create the GitHub Release.
  3. Run `claude plugin marketplace update ddashboard && claude plugin update ddashboard@ddashboard`, then restart from the installed dir.
  4. Delete the rc dir.
  5. **Develop already contains W2**, so do not fast-forward it. Cherry-pick the 5 hotfix commits onto develop instead, with no merge commit. Expect conflicts in the version files (keep 0.3.3) and possibly in hooks.js.
- Known minor follow-ups, left for later: hook events are skipped during the ~3 s restart window; an old server that is too busy for the 1.5 s ping can produce a false "could not start".

## 3. v0.4 workstreams

| WS | Member (sid) | Branch | Port | State |
|---|---|---|---|---|
| W2 runners + permissions | ended | feature/0.4-runners | | **merged** into develop (f5d914c) |
| W1 team start + files | w1-team `aabd0328-bc97-422c-a944-f25482e20592` (orca) | feature/0.4-team-start → rebasing into the NEW branch `feature/0.4-team-start-r` | 7361 | Review passed (288/288). It was told to rebase onto develop (conflicts: rules.js → RULES_TEXT_VER 4 and keep `--auto`; rules.test SNAPSHOT; import lines in members.js:26 and server-state.js:13) and to fix: team-add output shows what auto resolves to; the first group bumps only its own team, if that's cheap; drop or document team.advanced; stale docs/teams comments. Waiting for its report. Then review the new branch, fast-forward develop, and end it. |
| W0 join + opt-out + /clear | w0-join `8def99e3-b7ea-456c-b420-fb4507d8b6f8` (orca) | feature/0.4-join (its own worktree, from develop f5d914c) | 7362 | Started. Scope: `T adopt`, `/ddashboard:dashboard join <team>`, per-team `adopt:"auto"`, `DDASH_OFF=1` plus skipping non-interactive entrypoints (it checks CLAUDE_CODE_ENTRYPOINT), and rebinding the role on SessionStart source=clear when the pid matches. It uses RULES_TEXT_VER 5 and will need a rebase after W1. |
| W3 needs-you | not spawned | | 7363 | After W1 merges (it shares hooks.js) |
| v0.5 reply to ended sessions (#7) | later | | | After W3, extends its replyTo |

Keep at most 2 members at a time (memory).

## 4. Open items

1. **Memory analysis was requested by the master and is unfinished.** The subagent's report was lost in the handoff, so rerun it as a general-purpose subagent. What to cover: usage per process; growth with 1k/10k/50k cards on its own server (DDASH_PORT=7365, temp board); unbounded caches and files; ranked savings. Measurements taken before the hotfix (working set / private MB): server 60.7/40.2; each orca-launch.js wrapper ~45/21, one per orca-runner session; wait.js 51.8/21.3. So every connected session costs ~21 MB private for its waiter, plus ~21 MB for an orca wrapper. A stray wait.js for an unknown session `fd9fa06f…` was alive; check whether it is orphaned. Report to the master as a card (key `memory`).
2. The auto-mode classifier blocks restarting the live server on 7357 and any instruction that includes a force-push, **even when the master approved it on the dashboard**. Ask the master to run the command themselves with `! <cmd>` in the lead terminal. For rebased member branches, use a new branch name instead of force-pushing.
3. Promotion (key `promo`): post to GeekNews only after the master says "게시" (the account can post from about 2026-12-03). Recommended: wait for the v0.4 GIF, then use tagline A.
4. The wait command sometimes exits with code 1 and no output; restarting it fixes that. Old cache dirs 0.1.0/0.2.0/0.3.1 still exist.
5. Old items still open: the exp-a/b/c worktrees, the stale qa brief, and scoping the server sweep.
