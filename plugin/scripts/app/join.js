// Joining a team no matter who started the session (plan 0.4.0 item 0):
// - adoptSession: a lead takes a running session of its project as a member (T adopt <sid|prefix>)
// - joinTeam: a session joins a team by name (/ddashboard:dashboard join <team> [role])
// - autoJoin: an untagged new session joins the project's only team when that team has adopt: "auto"
// - rebindCleared: after /clear (SessionStart source=clear) the new session id takes over the old record's place
//   in its team (lead or member), when both run in the same Claude process
// - atStart / atPrompt / mayRegister: the hooks' gates for DDASH_OFF, claude -p and /clear
// Joined sessions are interactive (the user's own terminal), so they keep a wait command running (stay).
const config = require('../core/config');
const sessionsStore = require('../store/sessions');
const inbox = require('../store/inbox');
const { findClaudePid } = require('../proc/table');
const { isEnded } = require('../domain/session');
const { clearLeadContext } = require('../domain/lead-context');
const { own, sameName, teamsOf, hasTeams, teamOfLead, teamOfSession, teamRole } = require('../domain/team');
const lifecycle = require('./lifecycle');
const { readProjects, updateProjects } = require('./teams');
const { projectKey } = require('./projects');
const { registerSession } = require('./sessions');
const { injectRules } = require('./rules');

// Opt-out (DDASH_OFF=1) and non-interactive runs: `claude -p` hooks see CLAUDE_CODE_ENTRYPOINT=sdk-cli (the Agent
// SDKs use sdk-ts / sdk-py), an interactive session sees cli. Spawned members are `claude -p` too, so only sessions
// that are neither registered nor tagged are skipped.
const optedOut = () => config.get('DDASH_OFF');
const nonInteractive = () => /^sdk-/i.test(String(process.env.CLAUDE_CODE_ENTRYPOINT || ''));
// A first prompt may register a session by itself (no tag, no command).
const mayRegister = () => !optedOut() && !nonInteractive();
const OFF_TEXT = '[ddashboard] DDASH_OFF=1 is set for this session, so it stays off the dashboard. Start claude without it to connect.';

// The Claude process a hook runs under: CLAUDE_PID from the hook environment (no process table scan), else searched.
const hookClaudePid = () => Number(process.env.CLAUDE_PID) || findClaudePid(process.ppid);

// SessionStart, after the server and project checks. A registered session (known) goes on as usual (null); an
// unregistered one after /clear may take its old record's place (returns the text to print); otherwise DDASH_OFF
// and claude -p print nothing (''), anything else goes on (null).
function atStart(sid, cwd, source, known) {
  if (known) return null;
  if (source === 'clear') {
    const r = rebindCleared(sid, projectKey(cwd), hookClaudePid());
    if (r) {
      registerSession(sid, cwd);
      return clearedText(r) + injectRules(sid);
    }
  }
  return mayRegister() ? null : '';
}

// UserPromptSubmit: DDASH_OFF keeps an unregistered, untagged session off (the command says why). null: go on.
const atPrompt = (me, command, tag) => (me || tag || !optedOut() ? null : command ? OFF_TEXT : '');

// The fields that make a session a member of the team led by lead. joined: its next prompt gets the member rules.
const memberFields = (role, lead) => ({
  kind: 'member', role, lead, stay: true, joined: true, pending: undefined, group: undefined,
  ...(config.get('DDASH_NAME') ? {} : { name: role }),
});

const cleanRole = (role) => String(role || '').trim().slice(0, 40) || 'member';

// Why session s cannot become a member of team t (led by t.team.lead) in project p, or ''. steal: a member of
// another team may move (its own choice: join); adopt never takes another team's member.
function refusal(s, p, t, { steal = false } = {}) {
  const led = teamOfLead(p, s.session_id);
  if (led) return `that session leads team ${led.name}; a lead cannot join a team`;
  const role = teamRole(s, p);
  if (role === 'member' && s.lead === t.team.lead) return `that session is already a member of team ${t.name}`;
  if (role === 'member' && !steal) return `that session is a member of team ${teamOfSession(s, p).name}`;
  return '';
}

const report = (sid, role, title) => ({ type: 'report', from: sid, role, status: 'review', title });
const joinedReport = (sid, role, team) => report(sid, role, `${role} (${sid.slice(0, 8)}) joined team ${team}; give it work with T send`);

// Inside the sessions lock: check session sid against team t, then make it a member. Returns { error } or
// { from: the lead of the team it left, or '' }.
function makeMember(sessions, sid, p, t, role, opts) {
  const s = own(sessions, sid);
  if (!s) return { error: 'that session is not registered' };
  const why = refusal(s, p, t, opts);
  if (why) return { error: why };
  const from = teamRole(s, p) === 'member' ? s.lead : '';
  for (const [k, v] of Object.entries(memberFields(role, t.team.lead))) {
    if (v === undefined) delete s[k];
    else s[k] = v;
  }
  return { from };
}

// T adopt: the lead adopts a running session of its project by full id or id prefix (at least 4 characters).
// Returns { sid, role, team }; throws a one-line Error.
function adoptSession(leadSid, target, { role } = {}) {
  const k = String(target || '').trim().toLowerCase();
  if (k.length < 4) throw new Error('adopt needs a session id (or its first 4+ characters).');
  const projects = readProjects();
  const r = cleanRole(role);
  const out = sessionsStore.update((sessions) => {
    const lead = own(sessions, leadSid);
    if (!lead) return { error: `unknown session ${leadSid}. Pass your own session ID (it is in your [ddashboard] instructions).` };
    const p = own(projects, lead.project_key);
    const t = teamOfLead(p, leadSid);
    if (!t) return { error: 'you are not the lead of a team in this project.' };
    const live = Object.values(sessions).filter((s) => s.project_key === lead.project_key && !isEnded(s) && s.session_id !== leadSid);
    const exact = live.filter((s) => s.session_id.toLowerCase() === k);
    const list = exact.length ? exact : live.filter((s) => s.session_id.toLowerCase().startsWith(k));
    if (!list.length) return { error: `no running session ${target} in this project (the dashboard lists them).` };
    if (list.length > 1) return { error: `${target} matches ${list.length} sessions; give more of the id.` };
    const sid = list[0].session_id;
    const m = makeMember(sessions, sid, p, t, r);
    return m.error ? m : { sid, role: r, team: t.name };
  });
  if (out.error) throw new Error(out.error);
  return out;
}

// /ddashboard:dashboard join <team> [role], typed in the session. The session must be registered. A member of
// another team moves and its previous lead is told. Returns { ok, team, role, already } or { ok: false, error }.
function joinTeam(sid, key, name, role) {
  const p = own(readProjects(), key);
  const names = Object.keys(teamsOf(p));
  const team = name && sameName(teamsOf(p), name);
  if (!team) {
    const list = names.length ? `teams: ${names.sort().join(', ')}` : 'it has no teams';
    return { ok: false, error: `${name ? `no team "${name}" in this project` : 'join needs a team name'} (${list})` };
  }
  const t = { name: team, team: p.teams[team] };
  const r = cleanRole(role);
  const out = sessionsStore.update((sessions) => {
    const s = own(sessions, sid);
    if (s && teamRole(s, p) === 'member' && s.lead === t.team.lead) return { already: true, role: s.role || r };
    return makeMember(sessions, sid, p, t, r, { steal: true });
  });
  if (out.error) return { ok: false, error: out.error.replace(/^that session/, 'this session') };
  if (out.already) return { ok: true, team, role: out.role, already: true };
  inbox.deliver(t.team.lead, joinedReport(sid, r, team));
  if (out.from) inbox.deliver(out.from, report(sid, r, `${r} (${sid.slice(0, 8)}) left your team for team ${team} (it typed join)`));
  return { ok: true, team, role: r };
}

const joinNote = (r) => (!r.ok ? `Not joined: ${r.error}.\n`
  : r.already ? `This session is already a member of team "${r.team}".\n`
  : `This session joined team "${r.team}" as ${r.role}; its cards now go to the team's lead.\n`);

// adopt: "auto" on the project's only team: an untagged, registered session that is outside every team joins it.
// Returns the team name or ''.
function autoJoin(sid, p) {
  const teams = Object.entries(teamsOf(p));
  if (teams.length !== 1 || teams[0][1]?.adopt !== 'auto' || !teams[0][1].lead) return '';
  const t = { name: teams[0][0], team: teams[0][1] };
  const ok = sessionsStore.update((sessions) => {
    const s = own(sessions, sid);
    if (!s || teamRole(s, p) !== 'outside' || s.former_lead) return false;
    return !makeMember(sessions, sid, p, t, 'member').error;
  });
  if (!ok) return '';
  inbox.deliver(t.team.lead, joinedReport(sid, 'member', t.name));
  return t.name;
}

// T adopt --auto on|off: the lead's team takes new untagged sessions of the project (only while it is the only team).
function setAutoAdopt(leadSid, on) {
  const lead = sessionsStore.get(leadSid);
  if (!lead) throw new Error(`unknown session ${leadSid}.`);
  return updateProjects((projects) => {
    const t = teamOfLead(own(projects, lead.project_key), leadSid);
    if (!t) throw new Error('you are not the lead of a team in this project.');
    if (on) t.team.adopt = 'auto';
    else delete t.team.adopt;
    return { team: t.name, auto: Boolean(on), teams: Object.keys(projects[lead.project_key].teams).length };
  });
}

// An ended old record is taken only this soon after it ended (its SessionEnd runs just before the new SessionStart),
// and only once (cleared_to).
const CLEAR_WINDOW_MS = 60000;
const clearable = (s, now) => !s.replaced_by && !s.cleared_to
  && (!isEnded(s) || (s.end_reason === 'exit' && now - Date.parse(s.ended) < CLEAR_WINDOW_MS));

// What the new session copies from the old record.
const KEEP = ['kind', 'role', 'lead', 'stay', 'group', 'name', 'runner', 'orca', 'headless', 'spawn', 'claude_pid', 'cwd', 'branch', 'project', 'project_key'];

// /clear: newSid starts in the same Claude process (pid) as a lead or member of this project. The new id takes its
// place: same team (projects lead, members' lead), its inbox; the old record ends (exit) and its wait command
// stops (the new rules start one for the new id). Returns { old, role, team } or null (behave as before).
function rebindCleared(newSid, key, pid) {
  if (!(pid > 0)) return null;
  const r = updateProjects((projects) => {
    const p = own(projects, key);
    if (!hasTeams(p)) return null;
    return sessionsStore.update((sessions) => {
      if (own(sessions, newSid)) return null;
      const now = Date.now();
      const old = Object.values(sessions)
        .filter((s) => s.project_key === key && s.session_id !== newSid && Number(s.claude_pid) === pid && clearable(s, now))
        .sort((a, b) => String(b.last_seen).localeCompare(String(a.last_seen)))[0];
      const role = old ? teamRole(old, p) : '';
      if (role !== 'lead' && role !== 'member') return null;
      const ts = new Date(now).toISOString();
      const next = { session_id: newSid, cleared_from: old.session_id }; // registerSession sets its state
      for (const k of KEEP) if (old[k] !== undefined) next[k] = old[k];
      sessions[newSid] = next;
      const t = teamOfSession(old, p);
      if (role === 'lead') {
        t.team.lead = newSid;
        clearLeadContext(next);
        delete old.kind;
        for (const s of Object.values(sessions)) if (s.kind === 'member' && s.lead === old.session_id) s.lead = newSid;
      }
      const end = lifecycle.applyIn(sessions, old.session_id, 'end', { reason: 'exit', ts });
      old.cleared_to = newSid;
      return { old: old.session_id, role, team: t.name, end };
    });
  });
  if (!r) return null;
  // Stop the old wait command before the messages move, so it cannot take one meanwhile. New messages already go to
  // newSid (routing reads the records changed above).
  if (r.end.ok) try { lifecycle.runEffects(r.end); } catch { /* best effort */ }
  inbox.move(r.old, newSid);
  return { old: r.old, role: r.role, team: r.team };
}

const clearedText = (r) => `[ddashboard] After /clear this session keeps its place: ${r.role === 'lead' ? 'lead' : 'member'} of team "${r.team}" (was ${r.old}); its pending messages moved here.\n`;

module.exports = {
  optedOut, nonInteractive, mayRegister, atStart, atPrompt, hookClaudePid, memberFields, adoptSession, joinTeam, joinNote,
  autoJoin, setAutoAdopt, rebindCleared, clearedText, CLEAR_WINDOW_MS,
};
