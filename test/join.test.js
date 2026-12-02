#!/usr/bin/env node
// Plan 0.4.0 item 0 (app/join.js): T adopt, /ddashboard:dashboard join, adopt "auto", DDASH_OFF and non-interactive
// runs, /clear re-binding. Hooks run in-process; the server is faked by server.pid = this process.
// Run: node test/join.test.js
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const BOARD = fs.mkdtempSync(path.join(os.tmpdir(), 'ddash-join-'));
const CWD = fs.mkdtempSync(path.join(os.tmpdir(), 'ddash-join-proj-')); // not a git repo: project key = the path
process.env.DDASH_BOARD_DIR = BOARD;
process.env.DDASH_PORT = '7362';
process.env.DDASH_ORCA = '0';
process.env.DDASH_WINDOW = '0';
process.env.CLAUDE_CONFIG_DIR = BOARD;
delete process.env.DDASH_NAME;

const hooks = require('../plugin/scripts/app/hooks');
const join = require('../plugin/scripts/app/join');
const team = require('../plugin/scripts/team');
const sessions = require('../plugin/scripts/store/sessions');
const storeInbox = require('../plugin/scripts/store/inbox');
const appProjects = require('../plugin/scripts/app/projects');
const domRules = require('../plugin/scripts/domain/rules');
const { readJson, writeJson } = require('../plugin/scripts/core/fsx');
const { paths } = require('../plugin/scripts/core/paths');

const KEY = appProjects.projectKey(CWD);
const NOW = () => new Date().toISOString();
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const ENV_KEYS = ['DDASH_OFF', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_PID'];

function session(sid, extra = {}) {
  return { session_id: sid, name: sid, cwd: CWD, project: 'proj', project_key: KEY, state: 'idle', last_seen: NOW(), rules_ver: 1, text_ver: domRules.RULES_TEXT_VER, ...extra };
}

// teams: { Alpha: 'L1', ... }; env: the hook environment for this case.
function reset({ teams = { Alpha: 'L1' }, sessions: map = {}, env = {} } = {}) {
  fs.rmSync(BOARD, { recursive: true, force: true });
  fs.mkdirSync(BOARD, { recursive: true });
  const p = { since: NOW(), cwd: CWD, name: 'proj', mode: Object.keys(teams).length ? 'team' : 'solo', mode_ver: 1, teams: {} };
  for (const [name, lead] of Object.entries(teams)) p.teams[name] = { lead, worktree: CWD.replace(/\\/g, '/'), groups: {} };
  writeJson(paths.projects, { [KEY]: p });
  writeJson(paths.sessions, map);
  writeJson(paths.serverPid, { pid: process.pid }); // hooks treat the server as running
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.CLAUDE_CODE_ENTRYPOINT = 'cli';
  Object.assign(process.env, env);
}
const setTeam = (name, fields) => {
  const all = readJson(paths.projects, {});
  Object.assign(all[KEY].teams[name], fields);
  writeJson(paths.projects, all);
};
const project = () => readJson(paths.projects, {})[KEY];
const inbox = (sid) => { try { return fs.readdirSync(paths.inbox(sid)).filter((f) => f.endsWith('.json')).map((f) => readJson(path.join(paths.inbox(sid), f), null)); } catch { return []; } };

// --- (a) T adopt ---

test('T adopt: by prefix, default role member; the session gets the member rules on its next prompt', async () => {
  reset({ sessions: { L1: session('L1', { kind: 'lead' }), 'abcd-1234': session('abcd-1234') } });
  const r = team.main(['L1', 'adopt', 'abcd']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Adopted abcd-1234 as member in team Alpha/);
  const s = sessions.get('abcd-1234');
  assert.equal(s.kind, 'member');
  assert.equal(s.lead, 'L1');
  assert.equal(s.stay, true);
  assert.equal(s.joined, true);
  const out = (await hooks.onPrompt({ session_id: 'abcd-1234', cwd: CWD, prompt: 'next' })).stdout;
  assert.match(out, /You were added to a team as a member/);
  assert.match(out, /You are a team member\. Role: member/);
  assert.equal(sessions.get('abcd-1234').joined, undefined);
  assert.equal((await hooks.onPrompt({ session_id: 'abcd-1234', cwd: CWD, prompt: 'again' })).stdout, ''); // once
});

test('T adopt: --role; refuses self, short or unknown ids, ambiguous prefixes, other leads, ended sessions', () => {
  reset({
    teams: { Alpha: 'L1', Beta: 'lead-2' },
    sessions: {
      L1: session('L1', { kind: 'lead' }), 'lead-2': session('lead-2', { kind: 'lead' }),
      'aaaa-1': session('aaaa-1'), 'aaaa-2': session('aaaa-2'), 'dead-1': session('dead-1', { state: 'ended', ended: NOW() }),
      'beta-m': session('beta-m', { kind: 'member', lead: 'lead-2', role: 'x' }),
    },
  });
  assert.match(team.main(['L1', 'adopt', 'aaaa-1', '--role', 'qa']).out, /as qa in team Alpha/);
  assert.equal(sessions.get('aaaa-1').role, 'qa');
  assert.match(team.main(['L1', 'adopt', 'aaaa-1']).out, /already a member of team Alpha/);
  assert.match(team.main(['L1', 'adopt', 'aaa']).out, /first 4\+ characters/);
  assert.match(team.main(['L1', 'adopt', 'aaaa']).out, /matches 2 sessions/); // aaaa-1 and aaaa-2
  assert.match(team.main(['L1', 'adopt', 'L1xx']).out, /no running session/);
  assert.match(team.main(['L1', 'adopt', 'dead-1']).out, /no running session/);
  assert.match(team.main(['L1', 'adopt', 'lead-2']).out, /leads team Beta/);
  assert.match(team.main(['L1', 'adopt', 'beta-m']).out, /member of team Beta/);
  assert.match(team.main(['aaaa-2', 'adopt', 'aaaa-1']).out, /not the lead/);
  assert.equal(team.main(['L1', 'adopt', 'beta-m']).code, 1);
});

// --- (b) /ddashboard:dashboard join <team> ---

test('join: the session becomes a member of the named team (any case) and the lead is told', async () => {
  reset({ sessions: { L1: session('L1', { kind: 'lead' }) } });
  const out = (await hooks.onPrompt({ session_id: 'J1', cwd: CWD, prompt: '/ddashboard:dashboard join alpha reviewer' })).stdout;
  assert.match(out, /joined team "Alpha" as reviewer/);
  assert.match(out, /You are a team member\. Role: reviewer/);
  const s = sessions.get('J1');
  assert.deepEqual([s.kind, s.lead, s.role, s.stay, s.joined], ['member', 'L1', 'reviewer', true, undefined]);
  const msgs = inbox('L1');
  assert.equal(msgs.length, 1);
  assert.match(msgs[0].title, /reviewer \(J1\) joined team Alpha/);
  assert.match((await hooks.onPrompt({ session_id: 'J1', cwd: CWD, prompt: '/ddashboard:dashboard join Alpha' })).stdout, /already a member of team "Alpha"/);
});

test('join: refuses an unknown team (lists the teams) and a lead', async () => {
  reset({ sessions: { L1: session('L1', { kind: 'lead' }) } });
  const out = (await hooks.onPrompt({ session_id: 'J2', cwd: CWD, prompt: '/ddashboard:dashboard join Gamma' })).stdout;
  assert.match(out, /Not joined: no team "Gamma" in this project \(teams: Alpha\)/);
  assert.equal(sessions.get('J2').kind, undefined);
  const lead = (await hooks.onPrompt({ session_id: 'L1', cwd: CWD, prompt: '/ddashboard:dashboard join Alpha' })).stdout;
  assert.match(lead, /Not joined: this session leads team Alpha/);
  assert.equal(sessions.get('L1').kind, 'lead');
  assert.match((await hooks.onPrompt({ session_id: 'J2', cwd: CWD, prompt: '/ddashboard:dashboard join' })).stdout, /join needs a team name/);
  assert.equal(inbox('L1').length, 0);
});

// --- (c) adopt: "auto" ---

test('adopt auto: an untagged new session joins the only team; T adopt --auto on|off', async () => {
  reset({ sessions: { L1: session('L1', { kind: 'lead' }) } });
  assert.match(team.main(['L1', 'adopt', '--auto', 'on']).out, /new untagged sessions of this project join/);
  assert.equal(project().teams.Alpha.adopt, 'auto');
  const out = (await hooks.onPrompt({ session_id: 'N1', cwd: CWD, prompt: 'hello' })).stdout;
  assert.match(out, /You are a team member\. Role: member/);
  assert.equal(sessions.get('N1').lead, 'L1');
  assert.equal(inbox('L1').length, 1);
  // A tagged session still follows its tag.
  sessions.update((m) => { m.T1 = session('T1', { pending: true, kind: 'member', state: 'working' }); });
  await hooks.onPrompt({ session_id: 'T1', cwd: CWD, prompt: '[ddash role=qa lead=L1 stay=0] go' });
  assert.equal(sessions.get('T1').role, 'qa');
  assert.equal(sessions.get('T1').stay, false);
  assert.match(team.main(['L1', 'adopt', '--auto', 'off']).out, /no longer join/);
  assert.equal(project().teams.Alpha.adopt, undefined);
  assert.match((await hooks.onPrompt({ session_id: 'N2', cwd: CWD, prompt: 'hello' })).stdout, /outside every team/);
  assert.match(team.main(['L1', 'adopt', '--auto', 'maybe']).out, /needs on or off/);
});

test('adopt auto: ignored when the project has more than one team', async () => {
  reset({ teams: { Alpha: 'L1', Beta: 'L2' }, sessions: { L1: session('L1', { kind: 'lead' }), L2: session('L2', { kind: 'lead' }) } });
  assert.match(team.main(['L1', 'adopt', '--auto', 'on']).out, /not now: the project has other teams/);
  const out = (await hooks.onPrompt({ session_id: 'N3', cwd: CWD, prompt: 'hello' })).stdout;
  assert.match(out, /outside every team/);
  assert.equal(sessions.get('N3').kind, undefined);
});

// --- (d) opt-out and non-interactive runs ---

test('DDASH_OFF=1: no rules, not registered (SessionStart, first prompt); the command says why', async () => {
  reset({ teams: {}, env: { DDASH_OFF: '1' } });
  assert.equal((await hooks.onSessionStart({ session_id: 'X1', cwd: CWD, source: 'startup' })).stdout, '');
  assert.equal((await hooks.onPrompt({ session_id: 'X1', cwd: CWD, prompt: 'hi' })).stdout, '');
  assert.match((await hooks.onPrompt({ session_id: 'X1', cwd: CWD, prompt: '/ddashboard:dashboard' })).stdout, /DDASH_OFF=1 is set/);
  assert.equal(sessions.get('X1'), undefined);
  process.env.DDASH_OFF = '0'; // 0 is off
  assert.match((await hooks.onSessionStart({ session_id: 'X1', cwd: CWD, source: 'startup' })).stdout, /Session ID: X1/);
});

test('DDASH_OFF=1 never strands a registered or tagged session; sessions the dashboard starts drop it', async () => {
  reset({ sessions: { L1: session('L1', { kind: 'lead' }), M1: session('M1', { kind: 'member', role: 'dev', lead: 'L1', pending: true, state: 'working' }) }, env: { DDASH_OFF: '1' } });
  assert.match((await hooks.onSessionStart({ session_id: 'M1', cwd: CWD, source: 'startup' })).stdout, /You are a team member\. Role: dev/);
  sessions.update((m) => { m.L1.rules_ver = 0; }); // a registered lead still gets its rule updates
  assert.match((await hooks.onPrompt({ session_id: 'L1', cwd: CWD, prompt: 'go on' })).stdout, /you are the lead of team "Alpha"/);
  await hooks.onPrompt({ session_id: 'T1', cwd: CWD, prompt: '[ddash role=qa lead=L1] go' });
  assert.equal(sessions.get('T1').kind, 'member');
  const { claudeEnv } = require('../plugin/scripts/runners/claude-cmd');
  assert.equal(claudeEnv().DDASH_OFF, undefined);
});

test('claude -p (CLAUDE_CODE_ENTRYPOINT=sdk-cli): not registered by itself; spawned members and tags still work', async () => {
  reset({ teams: {}, env: { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' } });
  assert.equal((await hooks.onSessionStart({ session_id: 'P1', cwd: CWD, source: 'startup' })).stdout, '');
  assert.equal((await hooks.onPrompt({ session_id: 'P1', cwd: CWD, prompt: 'summarize' })).stdout, '');
  assert.equal(sessions.get('P1'), undefined);
  // A registered session resumed with claude -p (a member resumed headless, a dashboard reply) keeps working.
  sessions.update((m) => { m.R1 = session('R1'); });
  assert.match((await hooks.onSessionStart({ session_id: 'R1', cwd: CWD, source: 'resume' })).stdout, /Session ID: R1/);
  // The explicit command still connects.
  assert.match((await hooks.onPrompt({ session_id: 'P2', cwd: CWD, prompt: '/ddashboard:dashboard' })).stdout, /Session ID: P2/);
  // A spawned (pre-registered) member in a team project gets its start text at SessionStart.
  reset({ sessions: { L1: session('L1', { kind: 'lead' }), M9: session('M9', { kind: 'member', role: 'dev', lead: 'L1', pending: true, state: 'working' }) }, env: { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' } });
  assert.match((await hooks.onSessionStart({ session_id: 'M9', cwd: CWD, source: 'startup' })).stdout, /You are a team member\. Role: dev/);
  // An interactive session is registered as before.
  process.env.CLAUDE_CODE_ENTRYPOINT = 'cli';
  assert.match((await hooks.onPrompt({ session_id: 'I1', cwd: CWD, prompt: 'hi' })).stdout, /Session ID: I1/);
});

// --- (e) /clear ---

test('/clear: a lead keeps its team under the new id (members, inbox move; old record ended)', async () => {
  reset({
    sessions: {
      L1: session('L1', { kind: 'lead', claude_pid: process.pid, state: 'working' }),
      M1: session('M1', { kind: 'member', role: 'dev', lead: 'L1' }),
      O1: session('O1', { claude_pid: process.pid, last_seen: '2000-01-01T00:00:00.000Z' }), // older record, same pid
    },
    env: { CLAUDE_PID: String(process.pid) },
  });
  storeInbox.deliver('L1', { type: 'report', from: 'M1', role: 'dev', status: 'done', title: 'x' });
  const out = (await hooks.onSessionStart({ session_id: 'L2', cwd: CWD, source: 'clear' })).stdout;
  assert.match(out, /After \/clear this session keeps its place: lead of team "Alpha" \(was L1\)/);
  assert.match(out, /you are the lead of team "Alpha"/);
  assert.match(out, /wait\.js" L2/);
  assert.equal(project().teams.Alpha.lead, 'L2');
  const s = sessions.get('L2');
  assert.deepEqual([s.kind, s.claude_pid, s.cleared_from, s.state], ['lead', process.pid, 'L1', 'idle']);
  assert.equal(sessions.get('M1').lead, 'L2');
  const old = sessions.get('L1');
  assert.deepEqual([old.state, old.end_reason, old.cleared_to, old.kind], ['ended', 'exit', 'L2', undefined]);
  assert.equal(inbox('L1').length, 0);
  assert.equal(inbox('L2').length, 1);
});

test('/clear: a member keeps role, lead and stay; works after its SessionEnd (old record already ended)', async () => {
  reset({ sessions: { L1: session('L1', { kind: 'lead' }), M1: session('M1', { kind: 'member', role: 'dev', lead: 'L1', stay: true, claude_pid: process.pid }) }, env: { CLAUDE_PID: String(process.pid) } });
  await hooks.onSessionEnd({ session_id: 'M1', reason: 'clear' });
  assert.equal(sessions.get('M1').end_reason, 'exit');
  const out = (await hooks.onSessionStart({ session_id: 'M2', cwd: CWD, source: 'clear' })).stdout;
  assert.match(out, /member of team "Alpha" \(was M1\)/);
  assert.match(out, /You are a team member\. Role: dev/);
  const s = sessions.get('M2');
  assert.deepEqual([s.kind, s.lead, s.role, s.stay, s.name], ['member', 'L1', 'dev', true, 'M1']);
  assert.equal(sessions.get('M1').cleared_to, 'M2');
});

test('/clear: another pid, a solo or outside session, or a handoff-replaced lead behaves as before', async () => {
  reset({ sessions: { L1: session('L1', { kind: 'lead', claude_pid: 1 }), O1: session('O1', { claude_pid: 2 }) }, env: { CLAUDE_PID: '3' } });
  assert.equal((await hooks.onSessionStart({ session_id: 'C1', cwd: CWD, source: 'clear' })).stdout, ''); // team mode: deferred to the first prompt
  assert.equal(project().teams.Alpha.lead, 'L1');
  process.env.CLAUDE_PID = '2'; // the outside session's process: not a team role
  assert.equal((await hooks.onSessionStart({ session_id: 'C2', cwd: CWD, source: 'clear' })).stdout, '');
  assert.equal(sessions.get('O1').state, 'idle');
  // A lead replaced by a handoff is not revived through /clear.
  reset({ sessions: { L1: session('L1', { kind: 'lead', claude_pid: 5 }), L0: session('L0', { claude_pid: 6, state: 'ended', end_reason: 'handoff', replaced_by: 'L1' }) }, env: { CLAUDE_PID: '6' } });
  assert.equal((await hooks.onSessionStart({ session_id: 'C3', cwd: CWD, source: 'clear' })).stdout, '');
  assert.equal(project().teams.Alpha.lead, 'L1');
  // Solo project: registered with the solo rules as before.
  reset({ teams: {}, sessions: { S1: session('S1', { claude_pid: 9 }) }, env: { CLAUDE_PID: '9' } });
  assert.match((await hooks.onSessionStart({ session_id: 'C4', cwd: CWD, source: 'clear' })).stdout, /Session ID: C4/);
  assert.equal(sessions.get('C4').cleared_from, undefined);
});

test('/clear: a record already re-bound (cleared_to) or ended over a minute ago is not taken again', async () => {
  const long = new Date(Date.now() - join.CLEAR_WINDOW_MS - 1000).toISOString();
  reset({
    sessions: {
      L1: session('L1', { kind: 'lead' }),
      M1: session('M1', { kind: 'member', role: 'dev', lead: 'L1', claude_pid: process.pid, state: 'ended', ended: long, end_reason: 'exit' }),
      M2: session('M2', { kind: 'member', role: 'qa', lead: 'L1', claude_pid: process.pid, state: 'ended', ended: NOW(), end_reason: 'exit', cleared_to: 'M3' }),
    },
    env: { CLAUDE_PID: String(process.pid) },
  });
  assert.equal(join.rebindCleared('M9', KEY, process.pid), null);
  assert.equal(sessions.get('M9'), undefined);
});

test('join: a member of another team moves; both leads get a report', async () => {
  reset({ teams: { Alpha: 'L1', Beta: 'lead-2' }, sessions: { L1: session('L1', { kind: 'lead' }), 'lead-2': session('lead-2', { kind: 'lead' }), M1: session('M1', { kind: 'member', role: 'dev', lead: 'L1' }) } });
  assert.match((await hooks.onPrompt({ session_id: 'M1', cwd: CWD, prompt: '/ddashboard:dashboard join Beta' })).stdout, /joined team "Beta"/);
  assert.equal(sessions.get('M1').lead, 'lead-2');
  assert.match(inbox('L1')[0].title, /left your team for team Beta/);
  assert.match(inbox('lead-2')[0].title, /joined team Beta/);
});

test('hookClaudePid reads CLAUDE_PID; nonInteractive only for sdk-* entrypoints', () => {
  process.env.CLAUDE_PID = '1234';
  assert.equal(join.hookClaudePid(), 1234);
  for (const [ep, want] of [['cli', false], ['sdk-cli', true], ['sdk-ts', true], ['claude-vscode', false], ['', false]]) {
    process.env.CLAUDE_CODE_ENTRYPOINT = ep;
    assert.equal(join.nonInteractive(), want, ep);
  }
});

(async () => {
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`ok   ${t.name}`); } catch (err) { failed++; console.log(`FAIL ${t.name}\n     ${err.stack || err}`); }
  }
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  for (const d of [BOARD, CWD]) try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* busy on Windows */ }
  process.exitCode = failed ? 1 : 0;
})();
