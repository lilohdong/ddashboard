# Lead handoff #008 (2026-12-02)

Previous lead: `0860161e-064b-48b9-b6d1-9025f6f966eb` (context limit). Read `docs/teams/skill-ddashboard/lead-rules.md` first (updated: plugin/ layout, media branch).

## 1. Where we are

- **0.3.2 is released.** main = develop = tag `v0.3.2` = a4b0de3, all pushed. GitHub Release v0.3.2 exists, and #5 is closed. Installed via `claude plugin update` into `~/.claude/plugins/cache/ddashboard/ddashboard/0.3.2`. The server on 7357 runs from there.
- The runtime is now in `plugin/` (marketplace source `./plugin`). The README images load from the orphan `media` branch (`en/`, `ko/` × light/dark). The screenshot scripts (run.mjs, seed.js, build-media.sh) are in the ended media member's scratchpad and may be gone; recreate them if needed.
- This worktree is on `release/0.3.2` (pushed; identical to main). Branch from `origin/develop` for new work.
- Roadmap (approved): #6 v0.4 → #7 v0.5 → #8. #8's scope is reduced to the adapter seam, a Claude adapter and a spec doc. There will be no Codex/Gemini adapters until the master can test them (they have neither CLI). A comment on #8 records this.

## 2. v0.4 (issue #6): in progress

The plan is approved: `docs/plan-0.4.0.md` (local, gitignored; also save it to `notes`). The master approved all 8 decisions as recommended, plus one change: the auto runner order is **orca → window (terminal window) → headless**.

Workstreams and merge order: W2 → W1 → W3 → W4 → README.

| WS | Member (sid) | Branch / worktree | Test port | State |
|---|---|---|---|---|
| W2 runners + permissions | w2-runner `8e479f17-cc1d-47d1-b9af-2160e311c242` | feature/0.4-runners, `../v04-w2` | 7360 | running, no report yet |
| W1 team start + files | w1-team `aabd0328-bc97-422c-a944-f25482e20592` | feature/0.4-team-start, `../v04-w1` | 7361 | running, no report yet |
| W3 needs-you (Notification hook, blocked member card shown to the master, replyTo) | not spawned | | | start after W2 + W1 are merged (W3 shares app/hooks.js with W1) |
| W4 settings panel + group suggestion | not spawned | | | start after W2 (shares domain/team.js) |
| README rework + GIF (the master records the GIF after W1–W3) | | | | last |

Held to 2 members at a time because the machine ran low on memory earlier (the harness reaped the wait command).

For each member report:
1. Have a general-purpose subagent review the branch against origin/develop, with tests and a trailer check.
2. Send any fixes back to the member.
3. Fast-forward develop with `git push origin origin/<branch>:refs/heads/develop`. If needed, have the member rebase first.
4. End the member and spawn the next one.

Give W3 and W4 the same common rules text as before: plan path, tests, no trailer, their own DDASH_PORT (7362/7363), kill only their own PIDs, push the branch, don't merge.

Release flow when everything is in: release/0.4.0 bumps marketplace.json + plugin/.claude-plugin/plugin.json + README badges → RC test (git archive HEAD:plugin into the cache dir `0.4.0-rc`, restart 7357 from it) → the master tests → the master says "릴리스" → ff main/develop, tag, GitHub Release, `claude plugin marketplace update ddashboard && claude plugin update ddashboard@ddashboard`, restart from the installed dir, delete the rc dir.

## 3. Promotion (card key `promo`)

- GeekNews (account aaa0903) can post from about 2026-12-03. Wait until the master says "게시", then post it as a "Show" post. The draft was approved earlier.
- The master posts the Reddit r/ClaudeAI post themselves (Claude in Chrome blocks reddit).
- awesome-claude-code: submit after traction, through the web issue form only.
- Consider waiting for the v0.4 GIF before promoting. Ask the master.

## 4. Open items

1. The wait command twice exited with code 1 and no output on 2026-12-02, right after a session resume or `/ddashboard:dashboard`. The same command run in the foreground waits normally. It may be killed by the prompt hook or the harness. Restarting it fixed it. Investigate if it repeats; it could be a 0.4 bug item.
2. The old plugin cache dirs 0.1.0/0.2.0/0.3.1 remain. Leave them unless asked.
3. From before: delete the exp-a/b/c worktrees and branches; refresh the stale qa group brief; scope the unscoped server sweep (no DDASH_BOARD_DIR) to its own board.
4. Save `docs/plan-0.4.0.md` and this file to `notes` (the lead-rules edit is already pushed there).
5. Leftover old ~/.ddashboard files (`cards.jsonl`, `*.bak-*`, `backup-0.2.0-*`) are harmless. The master was told they can be deleted.
