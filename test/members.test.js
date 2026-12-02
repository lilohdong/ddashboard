#!/usr/bin/env node
// app/members.js per runner (headless, orca, window) with fake claude / orca / window launchers, and the
// entry-point rule of step 9. Run: node test/members.test.js
// Uses a temporary board dir (DDASH_BOARD_DIR); never starts real claude, Orca terminals or windows.
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const BOARD = fs.mkdtempSync(path.join(os.tmpdir(), 'ddash-members-'));
const CWD = fs.mkdtempSync(path.join(os.tmpdir(), 'ddash-members-proj-')); // not a git repo: project key = the path
process.env.DDASH_BOARD_DIR = BOARD;
delete process.env.DDASH_NAME;
process.env.CLAUDE_CONFIG_DIR = BOARD;
process.env.DDASH_WINDOW = '0';
process.env.DDASH_ORCA = '0';

const ROOT = path.join(__dirname, '..');
const SCRIPTS = path.join(ROOT, 'plugin', 'scripts');
const { paths } = require(path.join(SCRIPTS, 'core', 'paths.js'));
const { readJson, writeJson, readJsonl } = require(path.join(SCRIPTS, 'core', 'fsx.js'));
const members = require(path.join(SCRIPTS, 'app', 'members.js'));
const { projectKey } = require(path.join(SCRIPTS, 'app', 'projects.js'));

const KEY = projectKey(CWD);
const slash = (p) => String(p).replace(/\\/g, '/');
const sessions = () => readJson(paths.sessions, {});

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

function reset(extra = {}) {
  fs.rmSync(BOARD, { recursive: true, force: true });
  fs.mkdirSync(BOARD, { recursive: true });
  writeJson(paths.projects, { [KEY]: { since: new Date().toISOString(), cwd: CWD, name: 'proj', mode: 'team', mode_ver: 1, teams: { Alpha: { lead: 'L1', worktree: slash(CWD), groups: {} } } } });
  const base = { cwd: CWD, project: 'proj', project_key: KEY, state: 'idle', last_seen: new Date().toISOString() };
  writeJson(paths.sessions, { L1: { ...base, session_id: 'L1', name: 'L1', kind: 'lead' }, ...extra });
  writeJson(paths.serverPid, { pid: process.pid });
}

const member = (sid, fields = {}) => ({
  session_id: sid, name: 'qa', cwd: CWD, project: 'proj', project_key: KEY, state: 'idle', last_seen: new Date().toISOString(),
  kind: 'member', role: 'qa', lead: 'L1', spawn: { permission_mode: 'auto', allowed_tools: [], cwd: CWD }, ...fields,
});

async function waitFor(file) {
  for (let i = 0; i < 100; i++) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { await new Promise((r) => setTimeout(r, 50)); }
  }
  throw new Error(`timed out waiting for ${file}`);
}

function fakeClaude() {
  const file = path.join(BOARD, 'fake-claude.js');
  fs.writeFileSync(file, `const fs = require('fs');
fs.writeFileSync(process.env.FAKE_OUT, JSON.stringify({ argv: process.argv.slice(2), input: fs.readFileSync(0, 'utf8') }));
`);
  process.env.DDASH_CLAUDE_BIN = file;
  process.env.FAKE_OUT = path.join(BOARD, `claude-${Date.now()}-${Math.random()}.json`);
}

const runnerAuto = require(path.join(SCRIPTS, 'app', 'runner-auto.js'));

function fakeOrca({ up = true, writable = true, repo = true } = {}) {
  runnerAuto.clear();
  process.env.FAKE_ORCA_REPO = repo ? '1' : '0';
  const file = path.join(BOARD, 'fake-orca.js');
  fs.writeFileSync(file, `const fs = require('fs');
const a = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_ORCA_LOG, JSON.stringify(a) + '\\n');
const out = (o) => console.log(JSON.stringify(o));
const cmd = a.slice(0, 2).join(' ');
if (a[0] === 'status') out({ ok: true, result: { runtime: { reachable: process.env.FAKE_ORCA_UP === '1' } } });
else if (cmd === 'worktree show') {
  if (process.env.FAKE_ORCA_UP === '1' && process.env.FAKE_ORCA_REPO !== '0') out({ ok: true, result: { worktree: { path: a[3].slice(5) } } });
  else { out({ ok: false, error: { code: 'selector_not_found', message: 'selector_not_found' } }); process.exit(1); }
} else if (cmd === 'terminal create' && process.env.FAKE_ORCA_FAIL === '1') { out({ ok: false, error: { message: 'no worktree' } }); process.exit(1); }
else if (cmd === 'terminal create') out({ ok: true, result: { terminal: { handle: 'term_fake', paneKey: 'p' } } });
else if (cmd === 'terminal show') out({ ok: true, result: { terminal: { handle: a[3], writable: process.env.FAKE_ORCA_WRITABLE === '1' } } });
else if (cmd === 'terminal send') out({ ok: true, result: { send: { accepted: true } } });
else if (cmd === 'terminal close') out({ ok: true, result: { closed: true } });
else { out({ ok: false }); process.exit(1); }
`);
  process.env.DDASH_ORCA = '';
  process.env.DDASH_ORCA_BIN = file;
  process.env.FAKE_ORCA_LOG = path.join(BOARD, 'orca.log');
  fs.rmSync(process.env.FAKE_ORCA_LOG, { force: true });
  process.env.FAKE_ORCA_UP = up ? '1' : '0';
  process.env.FAKE_ORCA_WRITABLE = writable ? '1' : '0';
}
const orcaCalls = () => readJsonl(process.env.FAKE_ORCA_LOG).map((a) => a.slice(0, 2).join(' '));
const orcaOff = () => { process.env.DDASH_ORCA = '0'; runnerAuto.clear(); };

function fakeWindow() {
  const file = path.join(BOARD, 'fake-window.js');
  fs.writeFileSync(file, `require('fs').writeFileSync(process.env.FAKE_WINDOW_OUT, JSON.stringify(process.argv.slice(2)));\n`);
  process.env.DDASH_WINDOW = '';
  process.env.DDASH_WINDOW_BIN = file;
  process.env.FAKE_WINDOW_OUT = path.join(BOARD, `window-${Date.now()}-${Math.random()}.json`);
}
const windowOff = () => { process.env.DDASH_WINDOW = '0'; delete process.env.DDASH_WINDOW_BIN; };

test('headless: spawn pre-registers the member and runs claude -p with the tag; a finished member is resumed on send', async () => {
  reset();
  fakeClaude();
  const r = members.spawnMember('L1', { role: 'qa', task: 'check it', runner: 'headless' });
  assert.equal(r.runner, 'headless');
  const s = sessions()[r.sid];
  assert.equal(s.kind, 'member');
  assert.equal(s.lead, 'L1');
  assert.equal(s.headless, true);
  const run = await waitFor(process.env.FAKE_OUT);
  assert.deepEqual(run.argv.slice(0, 3), ['-p', '--session-id', r.sid]);
  assert.match(run.input, /^\[ddash role=qa lead=L1 stay=0\] check it$/);

  // Finished (pid gone): send resumes it with --resume.
  writeJson(paths.sessions, { ...sessions(), [r.sid]: { ...sessions()[r.sid], pid: 0 } });
  fakeClaude();
  const sent = members.sendMember('L1', 'qa', 'again');
  assert.equal(sent.action, 'resumed');
  assert.equal(sent.runner, 'headless');
  const again = await waitFor(process.env.FAKE_OUT);
  assert.deepEqual(again.argv.slice(0, 3), ['-p', '--resume', r.sid]);
  assert.match(again.input, /^\[Lead instruction\]\nagain$/);
});

test('orca: spawn opens a terminal; send types into an idle one or queues for a working one; end closes it', () => {
  reset();
  fakeOrca();
  try {
    const r = members.spawnMember('L1', { role: 'fe', task: 'build', runner: 'orca' });
    assert.equal(r.terminal, 'term_fake');
    assert.equal(sessions()[r.sid].orca.handle, 'term_fake');
    assert.ok(orcaCalls().includes('terminal create'));

    writeJson(paths.sessions, { ...sessions(), [r.sid]: { ...sessions()[r.sid], state: 'idle' } }); // registered, idle at its prompt
    const typed = members.sendMember('L1', 'fe', 'next\nstep');
    assert.equal(typed.action, 'typed');
    assert.equal(typed.handle, 'term_fake');
    assert.ok(orcaCalls().includes('terminal send'));

    writeJson(paths.sessions, { ...sessions(), [r.sid]: { ...sessions()[r.sid], state: 'working' } });
    const queued = members.sendMember('L1', 'fe', 'later');
    assert.deepEqual([queued.action, queued.wake], ['queued', 'turn']);
    assert.equal(fs.readdirSync(paths.inbox(r.sid)).filter((f) => f.endsWith('.json')).length, 1);

    const end = members.endMember('L1', 'fe');
    assert.ok(!end.already);
    assert.ok(orcaCalls().includes('terminal close'));
    assert.equal(sessions()[r.sid].end_reason, 'stopped');
    assert.equal(members.endMember('L1', 'fe').already, true);
  } finally { orcaOff(); }
});

test('window: spawn opens a window through orca-launch; an ended window member is resumed in a new window', async () => {
  reset();
  fakeWindow();
  try {
    const r = members.spawnMember('L1', { role: 'be', task: 'api', runner: 'window' });
    assert.equal(r.runner, 'window');
    const [title, cwd, argvJson] = await waitFor(process.env.FAKE_WINDOW_OUT);
    assert.equal(title, 'be');
    assert.equal(cwd, CWD);
    const argv = JSON.parse(argvJson);
    assert.match(slash(argv[1]), /\/orca-launch\.js$/);
    const spec = JSON.parse(fs.readFileSync(argv[2], 'utf8'));
    assert.deepEqual(spec.args.slice(0, 2), ['--session-id', r.sid]);

    writeJson(paths.sessions, { ...sessions(), [r.sid]: { ...sessions()[r.sid], state: 'ended', ended: new Date().toISOString(), end_reason: 'exit' } });
    process.env.FAKE_WINDOW_OUT = path.join(BOARD, 'window-resume.json');
    const sent = members.sendMember('L1', 'be', 'more');
    assert.deepEqual([sent.action, sent.runner], ['resumed', 'window']);
    const again = JSON.parse(JSON.parse(fs.readFileSync(process.env.FAKE_WINDOW_OUT, 'utf8'))[2]);
    assert.deepEqual(JSON.parse(fs.readFileSync(again[2], 'utf8')).args.slice(0, 2), ['--resume', r.sid]);
  } finally { windowOff(); }
});

test('runners: a forced runner that cannot run is refused; a configured one falls back to headless with a note', () => {
  reset();
  orcaOff();
  windowOff();
  assert.throws(() => members.pickRunner('orca'), /Orca is not running/);
  assert.throws(() => members.pickRunner('window'), /turned off/);
  const p = members.pickRunner(undefined, 'orca');
  assert.equal(p.how, 'headless');
  assert.match(p.note, /configured runner orca is not available/);
  assert.equal(members.configuredRunner({ spawn: { runner_member: 'window' } }, 'member'), 'window');
  assert.equal(members.configuredRunner({ spawn: { runner_member: 'tmux' } }, 'member'), 'auto');
});

test('auto: unset or auto runners resolve at spawn time to orca, else headless (never window); never refused', () => {
  reset();
  const at = { cwd: CWD };
  assert.equal(members.configuredRunner({}, 'member'), 'auto');
  assert.equal(members.configuredRunner({ spawn: { runner_lead: 'auto' } }, 'lead'), 'auto');
  try {
    orcaOff(); windowOff();
    assert.deepEqual(members.pickRunner(undefined, 'auto', at), { how: 'headless', note: '' });
    assert.deepEqual(members.pickRunner('auto', 'auto', at), { how: 'headless', note: '' }); // forced auto is never refused
    assert.deepEqual(members.pickRunner(undefined, undefined, at), { how: 'headless', note: '' }); // no configured runner = auto
    fakeWindow(); // a terminal window could open: auto still does not use it
    assert.deepEqual(members.pickRunner(undefined, 'auto', at), { how: 'headless', note: '' });
    assert.equal(members.pickRunner('window').how, 'window'); // window stays an explicit runner
    fakeOrca({ up: false });
    assert.equal(members.pickRunner(undefined, 'auto', at).how, 'headless'); // Orca installed but not running
    fakeOrca({ up: true, repo: false });
    assert.deepEqual(members.pickRunner(undefined, 'auto', at), { how: 'headless', note: '' }); // repo unknown to Orca: quiet
    fakeOrca({ up: true });
    assert.equal(members.pickRunner(undefined, 'auto', at).how, 'orca');
    assert.equal(members.resolveAuto(CWD), 'orca');
    // The server's cached answer is used as is, with no orca call.
    fs.rmSync(process.env.FAKE_ORCA_LOG, { force: true });
    runnerAuto.clear();
    assert.equal(members.pickRunner(undefined, 'auto', { cwd: CWD, auto: 'headless' }).how, 'headless');
    assert.equal(members.pickRunner(undefined, 'auto', { cwd: CWD, auto: 'orca' }).how, 'orca');
    assert.deepEqual(readJsonl(process.env.FAKE_ORCA_LOG), []);
  } finally { orcaOff(); windowOff(); }
});

test('auto: spawn opens Orca when it knows the repo; an unknown repo goes headless quietly; a failed terminal falls back', async () => {
  reset();
  try {
    fakeOrca();
    const o = members.spawnMember('L1', { role: 'fe', task: 'build' });
    assert.deepEqual([o.runner, o.terminal, o.note], ['orca', 'term_fake', '']);
    assert.equal(sessions()[o.sid].runner, 'orca');

    fakeOrca({ repo: false });
    fakeClaude();
    const q = members.spawnMember('L1', { role: 'qa', task: 'check' });
    assert.deepEqual([q.runner, q.note], ['headless', '']);
    assert.ok(!orcaCalls().includes('terminal create'), 'no terminal tried');
    await waitFor(process.env.FAKE_OUT);

    fakeOrca();
    process.env.FAKE_ORCA_FAIL = '1'; // Orca knows the repo but refuses the terminal
    fakeClaude();
    const w = members.spawnMember('L1', { role: 'be', task: 'api', runner: 'auto' });
    assert.equal(w.runner, 'headless');
    assert.match(w.note, /^Orca could not open a terminal .*started headless instead/);
    assert.deepEqual([sessions()[w.sid].runner, sessions()[w.sid].headless], ['headless', true]);
    const run = await waitFor(process.env.FAKE_OUT);
    assert.deepEqual(run.argv.slice(0, 3), ['-p', '--session-id', w.sid]);
  } finally { delete process.env.FAKE_ORCA_FAIL; orcaOff(); windowOff(); }
});

test('auto: runner-auto asks Orca once per worktree and caches it; the server refresh runs async', async () => {
  try {
    fakeOrca();
    const shows = () => orcaCalls().filter((c) => c === 'worktree show').length;
    assert.equal(runnerAuto.cached(CWD), null); // nothing known yet; cached() never calls orca
    assert.equal(shows(), 0);
    assert.equal(runnerAuto.resolve(CWD), 'orca');
    assert.equal(runnerAuto.resolve(CWD), 'orca');
    assert.equal(shows(), 1, 'one orca call, then the cache');

    runnerAuto.clear();
    process.env.FAKE_ORCA_REPO = '0';
    let sync = true;
    const done = new Promise((r) => runnerAuto.refresh([CWD, CWD], () => r(sync)));
    sync = false;
    assert.equal(await done, false, 'refresh answers later, never inline');
    assert.equal(runnerAuto.cached(CWD), 'headless');
    assert.equal(shows(), 2, 'one call for the same worktree');
    await new Promise((r) => runnerAuto.refresh([CWD], r)); // fresh: no new call
    assert.equal(shows(), 2);

    orcaOff();
    assert.equal(runnerAuto.cached(CWD), 'headless'); // Orca turned off
  } finally { orcaOff(); windowOff(); }
});

test('permissions: the default allow list names the exact wait/team commands of the rules, git, npm test/lint', async () => {
  reset();
  const appRules = require(path.join(SCRIPTS, 'app', 'rules.js'));
  const proj = () => readJson(paths.projects, {})[KEY];
  const tools = members.spawnOptions(proj(), {}).allowed_tools;
  const wait = slash(paths.waitBin); // the board is a custom DDASH_BOARD_DIR here (a temp folder; backslashes on Windows)
  const teamBin = slash(paths.teamBin);
  assert.deepEqual(tools, [`Bash(node "${wait}" *)`, `Bash(node "${teamBin}" *)`, 'Bash(git *)', 'Bash(npm test*)', 'Bash(npm run test*)', 'Bash(npm run lint*)']);
  assert.ok(!tools.some((x) => x.includes(String.fromCharCode(92))), 'forward slashes only');
  assert.ok(!tools.includes('Bash(node *)') && !tools.includes('Bash(npm *)'));

  // Every node "<bin>" <sid> command in the lead's and a member's instructions is matched by one of the rules.
  const allows = (cmd) => tools.some((t) => { const m = t.match(/^Bash\((.*) \*\)$/); return m && cmd.startsWith(`${m[1]} `); });
  writeJson(paths.sessions, { ...sessions(), M1: member('M1') });
  const texts = [appRules.rulesFor(sessions().L1, proj()), appRules.rulesFor(sessions().M1, proj())].join('\n');
  const cmds = [...texts.matchAll(/node "[^"]+" \S+(?: [\w-]+)?/g)].map((m) => m[0]);
  assert.ok(cmds.some((c) => c.includes('/bin/wait.js')) && cmds.some((c) => c.includes('/bin/team.js')), cmds.join('\n'));
  for (const c of cmds) assert.ok(allows(c), `not allowed: ${c}`);
  assert.ok(!allows('node -e "1"') && !allows('node other.js'));

  // A spawned member gets them on its command line.
  fakeClaude();
  const r = members.spawnMember('L1', { role: 'qa', task: 'check', runner: 'headless' });
  const run = await waitFor(process.env.FAKE_OUT);
  const at = run.argv.indexOf('--allowedTools');
  assert.deepEqual(run.argv.slice(at + 1, at + 1 + tools.length), tools);
  assert.equal(sessions()[r.sid].spawn.allowed_tools.length, tools.length);
});

test('permissions: a project with its own allowed_tools keeps exactly that list', () => {
  reset();
  assert.deepEqual(members.spawnOptions({ spawn: { allowed_tools: ['Bash(make *)'] } }, {}).allowed_tools, ['Bash(make *)']);
  assert.deepEqual(members.spawnOptions({ spawn: { allowed_tools: [] } }, {}).allowed_tools, []);
  assert.deepEqual(members.spawnOptions({ spawn: { allowed_tools: 'Bash(make *)' } }, {}).allowed_tools, ['Bash(make *)']);
  const o = members.spawnOptions({ spawn: { permission_mode: 'acceptEdits', runner_member: 'orca' } }, { model: 'opus' });
  assert.deepEqual([o.permission_mode, o.model, o.allowed_tools.length], ['acceptEdits', 'opus', 6]);
});

test('list: a member whose Claude process is dead is marked ended (gone); others keep their state', () => {
  reset({ M1: member('M1', { claude_pid: 2147483646 }), M2: member('M2', { role: 'fe', headless: true }) });
  const rows = members.listMembers('L1');
  const by = Object.fromEntries(rows.map((r) => [r.s.session_id, r]));
  assert.equal(by.M1.state, 'ended');
  assert.equal(sessions().M1.end_reason, 'gone');
  assert.notEqual(by.M2.state, 'ended');
});

test('list: a lead with no members gets an empty list; a member or a plain session is told it is no lead', () => {
  const base = { cwd: CWD, project: 'proj', project_key: KEY, state: 'idle', last_seen: new Date().toISOString() };
  reset({ M1: member('M1'), S1: { ...base, session_id: 'S1', name: 'S1' } });
  writeJson(paths.sessions, { ...sessions(), M1: member('M1', { lead: 'L0' }) }); // L1 keeps no members
  assert.deepEqual(members.listMembers('L1'), []);
  assert.throws(() => members.listMembers('M1'), /is a member \(role qa\); only its lead \(L0\)/);
  assert.throws(() => members.listMembers('S1'), /not the lead of a team.*\/ddashboard:dashboard team/);
  const team = require(path.join(SCRIPTS, 'team.js'));
  const r = team.main(['S1', 'list']);
  assert.equal(r.code, 1);
  assert.match(r.out, /not the lead of a team/);
});

test('errors: unknown lead, a session that leads no team, an unknown member', () => {
  reset({ M1: member('M1') });
  assert.throws(() => members.spawnMember('nobody', { role: 'x', task: 'y' }), /unknown session nobody/);
  assert.throws(() => members.spawnMember('M1', { role: 'x', task: 'y' }), /not the lead of a team/);
  assert.throws(() => members.sendMember('L1', 'ghost', 'hi'), /no member "ghost"/);
  assert.throws(() => members.endMember('L1', 'ghost'), /no member "ghost"/);
});

test('entry points: team.js is a CLI over app/members; no entry point requires another', () => {
  const ENTRIES = ['team.js', 'control.js', 'wait-inbox.js', 'orca-launch.js', 'server.js'];
  const bad = [];
  for (const f of ENTRIES) {
    const text = fs.readFileSync(path.join(SCRIPTS, f), 'utf8');
    for (const m of text.matchAll(/require\(\s*['"]\.\/([^'"]+?)(?:\.js)?['"]\s*\)/g)) {
      if (ENTRIES.includes(`${m[1]}.js`)) bad.push(`${f} -> ${m[1]}.js`);
    }
  }
  assert.deepEqual(bad, []);
  const team = fs.readFileSync(path.join(SCRIPTS, 'team.js'), 'utf8');
  assert.doesNotMatch(team, /require\(['"]\.\/lib['"]\)|require\(['"]child_process['"]\)|require\(['"]\.\/store\//);
});

(async () => {
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`ok   ${t.name}`); } catch (err) { failed++; console.log(`FAIL ${t.name}\n${err.stack}`); }
  }
  try { fs.rmSync(BOARD, { recursive: true, force: true }); fs.rmSync(CWD, { recursive: true, force: true }); } catch {}
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exitCode = failed ? 1 : 0;
})();
