// Joining a team no matter who started the session (plan 0.4.0 item 0):
// - adoptSession: a lead takes a running session of its project as a member (T adopt <sid|prefix>)
// - joinTeam: a session joins a team by name (/ddashboard:dashboard join <team> [role])
// - autoJoin: an untagged new session joins the project's only team when that team has adopt: "auto"
// - rebindCleared: after /clear (SessionStart source=clear) the new session id takes over the old record's place
//   in its team (lead or member), when both run in the same Claude process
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

// Opt-out (DDASH_OFF=1) and non-interactive runs: `claude -p` hooks see CLAUDE_CODE_ENTRYPOINT=sdk-cli (the Agent
// SDKs use sdk-ts / sdk-py), an interactive session sees cli. Spawned members are `claude -p` too, so callers only
// skip sessions that are not registered or tagged already.
const optedOut = () => config.get('DDASH_OFF');
const nonInteractive = () => /^sdk-/i.test(String(process.env.CLAUDE_CODE_ENTRYPOINT || ''));

// The Claude process a hook runs under: CLAUDE_PID from the hook environment (no process table scan), else searched.
const hookClaudePid = () => Number(process.env.CLAUDE_PID) || findClaudePid(process.ppid);

// The fields that make a session a member of the team led by lead. joined: its next prompt gets the member rules.
const memberFields = (role, lead) => ({
  kind: 'member', role, lead, stay: true, joined: true, pending: undefined, group: undefined,
  ...(config.get('DDASH_NAME') ? {} : { name: role }),
});

const cleanRole = (role) => String(role || '').trim().slice(0, 40) || 'member';

// Why session s cannot become a member of team t (led by t.team.lead) in project p, or ''.
function refusal(s, p, t, { steal = false } = {}) {
  const led = teamOfLead(p, s.session_id);
  if (led) return `that session leads team ${led.name}; a lead cannot join a team`;
  const role = teamRole(s, p);
  if (role === 'member' && s.lead === t.team.lead) return `that session is already a member of team ${t.name}`;
  if (role === 'member' && !steal) return `that session is a member of team ${teamOfSession(s, p).name}`;
  return '';
}

const joinedReport = (sid, role, team) => ({
  type: 'report', from: sid, role, status: 'review', title: `${role} (${sid.slice(0, 8)}) joined team ${team}; give it work with T send`,
});

// T adopt: the lead adopts a running session of its project by full id or id prefix (at least 4 characters).
// Returns { sid, role, team }; throws a one-line Error.
function adoptSession(leadSid, target, { role } = {}) {
  const sessions = sessionsStore.read();
  const lead = own(sessions, leadSid);
  if (!lead) throw new Error(`unknown session ${leadSid}. Pass your own session ID (it is in your [ddashboard] instructions).`);
  const p = own(readProjects(), lead.project_key);
  const t = teamOfLead(p, leadSid);
  if (!t) throw new Error('you are not the lead of a team in this project.');
  const k = String(target || '').trim().toLowerCase();
  if (k.length < 4) throw new Error('adopt needs a session id (or its first 4+ characters).');
  const live = Object.values(sessions).filter((s) => s.project_key === lead.project_key && !isEnded(s) && s.session_id !== leadSid);
  const exact = live.filter((s) => s.session_id.toLowerCase() === k);
  const list = exact.length ? exact : live.filter((s) => s.session_id.toLowerCase().startsWith(k));
  if (!list.length) throw new Error(`no running session ${target} in this project (the dashboard lists them).`);
  if (list.length > 1) throw new Error(`${target} matches ${list.length} sessions; give more of the id.`);
  const s = list[0];
  const why = refusal(s, p, t);
  if (why) throw new Error(why);
  const r = cleanRole(role);
  sessionsStore.patch(s.session_id, memberFields(r, leadSid));
  return { sid: s.session_id, role: r, team: t.name };
}

// /ddashboard:dashboard join <team> [role], typed in the session. The session must be registered.
// Returns { ok, team, role, already } or { ok: false, error }.
function joinTeam(sid, key, name, role) {
  const p = own(readProjects(), key);
  const s = sessionsStore.get(sid);
  if (!s) return { ok: false, error: 'this session is not registered' };
  const names = Object.keys(teamsOf(p));
  const team = name && sameName(teamsOf(p), name);
  if (!team) {
    const list = names.length ? `teams: ${names.sort().join(', ')}` : 'it has no teams';
    return { ok: false, error: `${name ? `no team "${name}" in this project` : 'join needs a team name'} (${list})` };
  }
  const t = { name: team, team: p.teams[team] };
  if (teamOfLead(p, sid)) return { ok: false, error: `this session leads team ${teamOfLead(p, sid).name}; a lead cannot join a team` };
  const r = cleanRole(role);
  if (teamRole(s, p) === 'member' && s.lead === t.team.lead) return { ok: true, team, role: s.role || r, already: true };
  sessionsStore.patch(sid, memberFields(r, t.team.lead));
  inbox.deliver(t.team.lead, joinedReport(sid, r, team));
  return { ok: true, team, role: r };
}

// adopt: "auto" on the project's only team: an untagged, registered session that is outside every team joins it.
// Returns the team name or ''.
function autoJoin(sid, p) {
  const teams = Object.entries(teamsOf(p));
  if (teams.length !== 1 || teams[0][1]?.adopt !== 'auto') return '';
  const [team, t] = teams[0];
  const s = sessionsStore.get(sid);
  if (!s || !t.lead || teamRole(s, p) !== 'outside' || s.former_lead) return '';
  sessionsStore.patch(sid, memberFields('member', t.lead));
  inbox.deliver(t.lead, joinedReport(sid, 'member', team));
  return team;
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
      const old = Object.values(sessions)
        .filter((s) => s.project_key === key && s.session_id !== newSid && Number(s.claude_pid) === pid && !s.replaced_by
          && (!isEnded(s) || s.end_reason === 'exit'))
        .sort((a, b) => String(b.last_seen).localeCompare(String(a.last_seen)))[0];
      const role = old ? teamRole(old, p) : '';
      if (role !== 'lead' && role !== 'member') return null;
      const ts = new Date().toISOString();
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
  inbox.move(r.old, newSid);
  if (r.end.ok) try { lifecycle.runEffects(r.end); } catch { /* best effort */ }
  return { old: r.old, role: r.role, team: r.team };
}

const clearedText = (r) => `[ddashboard] After /clear this session keeps its place: ${r.role === 'lead' ? 'lead' : 'member'} of team "${r.team}" (was ${r.old}); its pending messages moved here.\n`;

module.exports = { optedOut, nonInteractive, hookClaudePid, memberFields, adoptSession, joinTeam, autoJoin, setAutoAdopt, rebindCleared, clearedText };
