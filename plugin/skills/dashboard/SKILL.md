---
name: dashboard
description: Report this project's Claude session results as cards on a local dashboard (http://127.0.0.1:7357) and take instructions from dashboard replies. Use when the user turns the dashboard on (/ddashboard:dashboard), adds a team with this session as its lead (/ddashboard:dashboard team, or team <name>; a bare team is named team1, team2, ...), removes its team (/ddashboard:dashboard solo), joins a team as a member (/ddashboard:dashboard join <team>), or turns it off (/ddashboard:dashboard off).
---

# ddashboard

The hooks have already turned the dashboard on or off and set the mode. Check the `[ddashboard]` instructions in your context and only do the following.

1. If the instructions are present, tell the user the dashboard URL (and the mode or team, if it changed) in one line, then run the wait command from the instructions in the background. When a team was added, also say in one line its name, the member runner and where its files are (all three are in the hook output).
2. If they are missing (you invoked this skill yourself), run `node "<this skill's base directory>/../../scripts/control.js" start` and tell the user to type `/ddashboard:dashboard` once to connect this session.
3. For an `off` request, report the result in one line.

Read the dashboard page (`<base directory>/../../scripts/web/`: `index.html`, `style.css`, `*.mjs`) only when the user asks to change the dashboard UI. Don't read it otherwise.
