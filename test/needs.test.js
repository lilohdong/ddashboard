#!/usr/bin/env node
// Needs-you (0.4 W3): domain/needs rules, the Notification hook (app/needs), the Stop hook's needs_user flag, the
// needs record cleared by prompt/Stop/end, server-side needs in /api/state, and app/reply.replyTo (inbox or resume).
// Uses a temporary board dir; never touches ~/.ddashboard or port 7357. Run: node test/needs.test.js
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ddash-needs-'));
const BOARD = path.join(TMP, 'board');
process.env.DDASH_BOARD_DIR = BOARD;
process.env.DDASH_ORCA = '0';

const { needsYou, needsRecord, flagsUser } = require('../plugin/scripts/domain/needs');
const { transition } = require('../plugin/scripts/domain/session');
const needs = require('../plugin/scripts/app/needs');
const hooks = require('../plugin/scripts/app/hooks');
const { replyTo, routeOf, resumeHeadless } = require('../plugin/scripts/app/reply');
const cards = require('../plugin/scripts/app/cards');
const serverState = require('../plugin/scripts/app/server-state');
const sessions = require('../plugin/scripts/store/sessions');
const replies = require('../plugin/scripts/store/replies');
const storeInbox = require('../plugin/scripts/store/inbox');
const { writeJson } = require('../plugin/scripts/core/fsx');
const { paths } = require('../plugin/scripts/core/paths');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const NOW = () => new Date().toISOString();
const session = (sid, more = {}) => ({ session_id: sid, name: sid, cwd: TMP, project: 'proj', project_key: 'k', state: 'working', started: NOW(), last_seen: NOW(), ...more });
function reset(map = {}, projects = {}) {
  fs.rmSync(BOARD, { recursive: true, force: true });
  fs.mkdirSync(BOARD, { recursive: true });
  writeJson(paths.sessions, map);
  writeJson(paths.projects, projects);
  cards.reset();
}
const cardText = (c) => `\`\`\`card\n${JSON.stringify({ status: 'done', summary: ['a'], ...c })}\n\`\`\`\n`;
// A team project with lead L and member M.
const TEAM = { k: { cwd: TMP, name: 'proj', teams: { t1: { lead: 'L' } } } };
const teamSessions = () => ({ L: session('L', { kind: 'lead' }), M: session('M', { kind: 'member', lead: 'L', role: 'dev' }) });

test('domain: needsRecord keeps known types only and trims the message; flagsUser = member + blocked', () => {
  assert.equal(needsRecord('other'), null);
  const r = needsRecord('permission', { message: 'x'.repeat(1000), ts: 't' });
  assert.equal(r.type, 'permission');
  assert.equal(r.ts, 't');
  assert.equal(r.message.length, 300);
  assert.equal(flagsUser({ status: 'blocked' }, 'member'), true);
  assert.equal(flagsUser({ status: 'review' }, 'member'), false);
  assert.equal(flagsUser({ status: 'blocked' }, 'lead'), false);
});

test('domain: needsYou from cards (answered, archived, member reports, needs_user) and from the needs record', () => {
  const S = { A: session('A'), B: session('B'), C: session('C'), D: session('D'), E: session('E', { state: 'ended' }), F: session('F'), G: session('G') };
  S.G.needs = { type: 'permission', ts: 't', message: 'Bash' };
  const last = {
    A: { id: 'a', status: 'review' },
    B: { id: 'b', status: 'blocked' }, // answered below
    C: { id: 'c', status: 'blocked', via_lead: 'L' }, // a plain report: the lead's business
    D: { id: 'd', status: 'blocked', via_lead: 'L', needs_user: true },
    E: { id: 'e', status: 'blocked' }, // ended
    F: { id: 'f', status: 'review', archived: true },
    G: { id: 'g', status: 'done' },
  };
  const n = needsYou(S, last, [{ card_id: 'b' }]);
  assert.deepEqual(Object.keys(n).sort(), ['A', 'D', 'G']);
  assert.equal(n.A.reason, 'card');
  assert.equal(n.D.card_id, 'd');
  assert.deepEqual(n.G, { reason: 'permission', ts: 't', message: 'Bash' });
  // A wip folded into a review keeps the review outcome.
  assert.equal(needsYou({ X: session('X') }, { X: { id: 'x', status: 'wip', outcome: 'review' } }).X.status, 'review');
});

test('domain: prompt, stop and end clear the needs record', () => {
  const s = session('S', { needs: { type: 'permission' } });
  for (const [ev, ctx] of [['prompt', {}], ['stop', {}], ['end', { reason: 'exit' }]]) {
    const r = transition(s, ev, ctx);
    assert.ok(r.ok, ev);
    assert.equal('needs' in r.s, false, ev);
  }
});

test('onNotification: a registered session gets the needs record; unregistered, ended or other types: nothing', async () => {
  reset({ S: session('S'), E: session('E', { state: 'ended', ended: NOW() }) });
  const before = fs.readFileSync(paths.sessions, 'utf8');
  assert.deepEqual(await needs.onNotification({ session_id: 'NOPE', notification_type: 'permission_prompt' }), { stdout: '' });
  assert.deepEqual(await needs.onNotification({ session_id: 'E', notification_type: 'permission_prompt' }), { stdout: '' });
  assert.deepEqual(await needs.onNotification({ session_id: 'S', notification_type: 'idle_prompt' }), { stdout: '' });
  assert.equal(fs.readFileSync(paths.sessions, 'utf8'), before); // nothing written
  assert.equal(fs.existsSync(paths.inbox('NOPE')), false);
  await needs.onNotification({ session_id: 'S', notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' });
  const s = sessions.get('S');
  assert.equal(s.needs.type, 'permission');
  assert.match(s.needs.message, /permission to use Bash/);
});

test('needs record: cleared by the next prompt, Stop and SessionEnd hooks', async () => {
  reset({ S: session('S') });
  const set = () => needs.onNotification({ session_id: 'S', notification_type: 'permission_prompt' });
  await set();
  await hooks.onPrompt({ session_id: 'S', cwd: TMP, prompt: 'go on' });
  assert.equal(sessions.get('S').needs, undefined);
  await set();
  await hooks.onStop({ session_id: 'S', cwd: TMP, last_assistant_message: 'ok' });
  assert.equal(sessions.get('S').needs, undefined);
  await set();
  await hooks.onSessionEnd({ session_id: 'S' });
  assert.equal(sessions.get('S').needs, undefined);
  assert.equal(sessions.get('S').state, 'ended');
});

test('onStop: a member\'s blocked card is flagged needs_user, shown in the feed and counts as needs-you', async () => {
  reset(teamSessions(), TEAM);
  await hooks.onStop({ session_id: 'M', cwd: TMP, last_assistant_message: cardText({ status: 'blocked', title: 'which db?' }) });
  let st = serverState.build();
  const c = st.cards.find((x) => x.title === 'which db?');
  assert.ok(c, 'shown in the feed although reports are hidden');
  assert.equal(c.via_lead, 'L');
  assert.equal(c.needs_user, true);
  assert.equal(st.needs.M.reason, 'card');
  assert.equal(st.needs.M.card_id, c.id);
  // The lead still gets it as a report.
  assert.equal(storeInbox.take('L').length, 1);
  // A plain member report is neither in the feed nor needs-you.
  await hooks.onStop({ session_id: 'M', cwd: TMP, last_assistant_message: cardText({ status: 'review', title: 'ready' }) });
  st = serverState.build();
  assert.equal(st.cards.some((x) => x.title === 'ready'), false);
  assert.equal(st.needs.M, undefined);
  // Answering a needs_user card clears it.
  reset(teamSessions(), TEAM);
  await hooks.onStop({ session_id: 'M', cwd: TMP, last_assistant_message: cardText({ status: 'blocked', title: 'which db?' }) });
  const id = serverState.build().needs.M.card_id;
  assert.equal(replyTo('M', { text: 'postgres', card_id: id }, { live: { waiting: true } }).via, 'inbox');
  assert.equal(serverState.build().needs.M, undefined);
});

test('replyTo: inbox for a live session (the lead is not woken), refusals for empty/unknown/ended', () => {
  reset(teamSessions(), TEAM);
  const r = replyTo('M', { text: ' hi ', card_id: 'c1', card_title: 'T' }, { live: { waiting: false } });
  assert.equal(r.ok, true);
  assert.equal(r.via, 'inbox');
  const msgs = storeInbox.take('M');
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].text, 'hi');
  assert.equal(msgs[0].type, 'reply');
  assert.equal(storeInbox.take('L').length, 0);
  assert.equal(replies.recent(10).at(-1).id, r.id);
  assert.equal(replyTo('M', { text: '  ' }).code, 'empty');
  assert.equal(replyTo('NOPE', { text: 'x' }).status, 404);
  sessions.patch('M', { state: 'ended', ended: NOW() });
  assert.equal(replyTo('M', { text: 'x' }).code, 'session_ended');
});

test('replyTo: a finished headless run is resumed with claude -p --resume and the reply as the prompt', () => {
  reset({ H: session('H', { kind: 'member', lead: 'L', headless: true, pid: 999999, state: 'idle', spawn: { model: 'opus', cwd: TMP } }) });
  assert.equal(routeOf(sessions.get('H'), { waiting: false, pidAlive: false }), 'resume');
  assert.equal(routeOf(sessions.get('H'), { waiting: true, pidAlive: false }), 'inbox');
  assert.equal(routeOf(sessions.get('H'), { waiting: false, pidAlive: true }), 'inbox');
  const calls = [];
  const r = replyTo('H', { text: 'go on', card_title: 'C' }, { live: { waiting: false, pidAlive: false }, run: (...a) => { calls.push(a); return 4242; } });
  assert.equal(r.via, 'resume');
  assert.equal(r.pid, 4242);
  const [sid, args, prompt, cwd] = calls[0];
  assert.equal(sid, 'H');
  assert.deepEqual(args, ['-p', '--resume', 'H', '--model', 'opus']);
  assert.match(prompt, /^\[Dashboard reply\]\n- \[card: C\] go on$/);
  assert.equal(cwd, TMP);
  assert.equal(sessions.get('H').state, 'working');
  assert.equal(sessions.get('H').pid, 4242);
  assert.equal(storeInbox.take('H').length, 0);
  assert.equal(replies.recent(10).at(-1).id, r.id);
});

test('resumeArgs: -p unless print is false, then the spawn options', () => {
  const { resumeArgs } = require('../plugin/scripts/runners/claude-cmd');
  assert.deepEqual(resumeArgs('S', { model: 'm' }), ['-p', '--resume', 'S', '--model', 'm']);
  assert.deepEqual(resumeArgs('S', {}, { print: false }), ['--resume', 'S']);
});

test('resumeHeadless: re-checked under the lock (busy -> the reply is queued), spawn failure and missing cwd refused', () => {
  const H = (more = {}) => session('H', { kind: 'member', lead: 'L', headless: true, pid: 999999, state: 'idle', spawn: { cwd: TMP }, ...more });
  const dead = { live: { waiting: false, pidAlive: false } };
  // Another process resumed it between the route check and the lock: canResume fails, nothing is spawned.
  reset({ H: H() });
  let ran = 0;
  const r = resumeHeadless('H', 'p', () => false, { run: () => ++ran });
  assert.equal(r.code, 'busy');
  assert.equal(ran, 0);
  // Two resumes in a row: the second sees the first one's pid (alive) and is busy.
  const first = resumeHeadless('H', 'p', (s) => routeOf(s, { waiting: false, pidAlive: s.pid === 4242 }) === 'resume', { run: () => 4242 });
  assert.equal(first.pid, 4242);
  const second = resumeHeadless('H', 'p', (s) => routeOf(s, { waiting: false, pidAlive: s.pid === 4242 }) === 'resume', { run: () => ++ran });
  assert.equal(second.code, 'busy');
  assert.equal(ran, 0);
  // replyTo with a resume that turns out busy queues the reply instead.
  // (the wait command starts between replyTo's route check and the lock).
  reset({ H: H() });
  let checks = 0;
  const live = { pidAlive: false, get waiting() { return checks++ > 0; } };
  const q = replyTo('H', { text: 'queued' }, { live, run: () => { throw new Error('must not run'); } });
  assert.equal(q.via, 'inbox');
  assert.equal(storeInbox.take('H')[0].text, 'queued');
  // Spawn failure (pid 0): an error, the session is left idle with its old pid.
  reset({ H: H() });
  const fail = replyTo('H', { text: 'x' }, { ...dead, run: () => 0 });
  assert.equal(fail.code, 'spawn_failed');
  assert.equal(sessions.get('H').state, 'idle');
  assert.equal(sessions.get('H').pid, 999999);
  assert.equal(storeInbox.take('H').length, 0);
  // No spawn.cwd and no session cwd: refused, never the server's directory.
  reset({ H: H({ spawn: {}, cwd: undefined }) });
  assert.equal(replyTo('H', { text: 'x' }, { ...dead, run: () => 1 }).code, 'no_cwd');
});

test('hook file: notification.js is wired in hooks.json and a real run for an unknown session prints nothing', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugin', 'hooks', 'hooks.json'), 'utf8'));
  const n = cfg.hooks.Notification[0];
  assert.equal(n.matcher, 'permission_prompt');
  assert.match(n.hooks[0].command, /scripts\/hooks\/notification\.js/);
  reset({});
  const r = spawnSync(process.execPath, [path.join(ROOT, 'plugin', 'scripts', 'hooks', 'notification.js')], {
    input: JSON.stringify({ session_id: 'NOPE', hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'm' }),
    env: { ...process.env, DDASH_BOARD_DIR: BOARD }, encoding: 'utf8',
  });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.deepEqual(JSON.parse(fs.readFileSync(paths.sessions, 'utf8')), {});
});

(async () => {
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`ok   ${t.name}`); } catch (err) { failed++; console.log(`FAIL ${t.name}\n     ${err.stack || err}`); }
  }
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* busy on Windows */ }
  process.exitCode = failed ? 1 : 0;
})();
