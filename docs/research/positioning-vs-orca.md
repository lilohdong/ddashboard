# Positioning (2026-12-02)

MASTER DECISION (2026-12-02): don't position against Orca or any other ADE. Orca is just one tool the user might pick. The pitch is "one plugin makes Claude Code better, wherever you run it (terminal, IDE, Orca, any ADE)". The comparison below is internal only.
Tagline (CHOSEN by master 2026-12-02, option A): "One plugin. Every Claude Code session, one inbox." / KO: "플러그인 하나로, 모든 Claude Code 세션을 한 화면에서."

## Internal comparison notes

Positioning: "ddashboard is the decision inbox for Claude Code: every session's result as a three-line card you can answer in one place, with no model tokens spent on reading them, inside Orca or without it."

Strengths:
1. Reading the results costs no model tokens. Hooks write the cards, so no coordinator model reads the output. "Supervise ten sessions without paying a manager model to read their output."
2. A decision inbox instead of a transcript. Each card gives status, a three-line summary and what to check, and a reply goes to that exact session. "Read three lines, reply once, move on."
3. Leads that run all day. Handoff before the context limit, shared memory, and member reports of three lines.
4. Agnostic and light. A plugin with no dependencies that runs fully locally, with or without Orca.

Where Orca wins, so we don't compete there:
- Mobile and remote steering, and push notifications.
- Agent CLIs other than Claude.
- The worktree and terminal lifecycle, the browser, SSH.
- Task DAGs and decision gates.
- Slack, GitHub and Linear bots, and automations.
- Search across transcripts, and rate-limit display.

Unverified: how many tokens Orca's coordinator spends, Orca's in-app UI for agents that need attention, and whether Orca has any lead context handoff.
Sources: github.com/stablyai/orca, orca CLI v1.4.283 help.
