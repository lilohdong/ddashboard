#!/usr/bin/env node
// app/server-control: a failed start says why in one line; control.js with no command prints its usage.
// Run: node test/server-control.test.js
// Uses a temporary board dir and a port this test holds itself; never touches the installed server (7357).
const assert = require('node:assert/strict');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { freePort, startServer } = require('./helpers');

const BOARD = fs.mkdtempSync(path.join(os.tmpdir(), 'ddash-control-'));
const CONTROL = path.join(__dirname, '..', 'plugin', 'scripts', 'control.js');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

// Runs control.js in its own process (paths and port are read when it loads).
const control = (args, port) => spawnSync(process.execPath, [CONTROL, ...args], {
  encoding: 'utf8',
  env: { ...process.env, DDASH_BOARD_DIR: BOARD, DDASH_PORT: String(port || 1) },
  timeout: 20000,
});

// The same, without blocking this process (the race test writes a pid file while start() waits).
const controlAsync = (args, port) => new Promise((resolve) => {
  const p = spawn(process.execPath, [CONTROL, ...args], { env: { ...process.env, DDASH_BOARD_DIR: BOARD, DDASH_PORT: String(port) } });
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  p.on('close', (status) => resolve({ status, stdout: out }));
});

test('start on a port in use: keeps waiting for another server until the deadline, then says why in one line', async () => {
  const holder = net.createServer();
  await new Promise((r) => holder.listen(0, '127.0.0.1', r));
  const { port } = holder.address();
  try {
    const t0 = Date.now();
    const r = control(['start'], port);
    const out = r.stdout.trim();
    assert.equal(out.split('\n').length, 1, out);
    assert.match(out, /^Could not start the dashboard: could not start the server \(EADDRINUSE\)\..*Log: /);
    assert.ok(Date.now() - t0 >= 2900, 'waited for a racing server until the deadline');
  } finally {
    holder.close();
  }
});

test('two sessions start at once: the one that loses the port (EADDRINUSE) reports the winner as running', async () => {
  const holder = net.createServer(); // the winner's server, before it has written its pid file
  await new Promise((r) => holder.listen(0, '127.0.0.1', r));
  const { port } = holder.address();
  const pidFile = path.join(BOARD, 'server.pid');
  try {
    const run = controlAsync(['start'], port);
    await new Promise((r) => setTimeout(r, 1200)); // the loser's server has exited with EADDRINUSE by now
    fs.writeFileSync(pidFile, JSON.stringify({ pid: process.pid, port })); // the winner is up
    const r = await run;
    assert.match(r.stdout.trim(), /^Dashboard is already running: /);
  } finally {
    holder.close();
    fs.rmSync(pidFile, { force: true });
  }
});

test('start that fails for another reason stops waiting as soon as the server exits', () => {
  const t0 = Date.now();
  const r = control(['start'], 99999); // invalid port: the server exits at once, not EADDRINUSE
  assert.match(r.stdout.trim(), /^Could not start the dashboard/);
  assert.doesNotMatch(r.stdout, /EADDRINUSE/);
  assert.ok(Date.now() - t0 < 2500, 'did not wait for the deadline');
});

test('failReason: the last error line written after the offset, without the ddashboard: prefix', () => {
  process.env.DDASH_BOARD_DIR = BOARD;
  const { paths } = require('../plugin/scripts/core/paths');
  const { failReason } = require('../plugin/scripts/app/server-control');
  fs.mkdirSync(path.dirname(paths.serverLog), { recursive: true });
  fs.writeFileSync(paths.serverLog, 'ddashboard: old error from before\n');
  const from = fs.statSync(paths.serverLog).size;
  assert.equal(failReason(from), '');
  fs.appendFileSync(paths.serverLog, 'ddashboard: board migrated to schema 3\r\nddashboard: could not start the server (EACCES). x\r\n');
  assert.equal(failReason(from), 'could not start the server (EACCES). x');
});

test('control.js with no command or an unknown one prints its usage and exits 1', () => {
  for (const args of [[], ['nope']]) {
    const r = control(args);
    assert.equal(r.status, 1, args.join(' '));
    assert.match(r.stdout, /usage: node control\.js start\|stop\|status/i);
  }
  const s = control(['status']);
  assert.equal(s.status, 0);
  assert.match(s.stdout, /Not running/);
});

// A plain node process standing in for "some program that got the server's old pid". Its pid is recorded here and
// only this pid is ever killed by the test.
const sleepers = [];
function sleeper() {
  const p = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e9)'], { stdio: 'ignore' });
  sleepers.push(p.pid);
  return p.pid;
}
const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const pidFile = path.join(BOARD, 'server.pid');
const writePid = (info) => fs.writeFileSync(pidFile, JSON.stringify(info));

test('identityMatches: a process that started after the pid file was written reused the pid', () => {
  const { identityMatches } = require('../plugin/scripts/app/server-control');
  const t = new Map([[42, { pid: 42, name: 'node', start: Date.parse('2026-01-01T10:00:00Z') }]]);
  t.taken = Date.now();
  const at = (started, name = 'node') => identityMatches({ pid: 42, started, name }, t, 'linux');
  assert.equal(at('2026-01-01T10:00:01Z'), true, 'server wrote its file just after it started');
  assert.equal(at('2026-01-01T09:00:00Z'), false, 'the process is newer than the file: pid reused');
  assert.equal(at('2026-01-01T10:00:01Z', 'python'), false, 'another program');
  assert.equal(at(undefined), null, 'old pid file without a time: cannot tell');
  assert.equal(identityMatches({ pid: 7, started: '2026-01-01T10:00:01Z' }, t, 'linux'), false, 'not listed');
  const empty = new Map(); empty.taken = 0;
  assert.equal(identityMatches({ pid: 42, started: '2026-01-01T10:00:01Z' }, empty, 'linux'), null, 'no table');
  // Windows: start is a FILETIME (100 ns since 1601).
  const ft = (Date.parse('2026-01-01T10:00:00Z') + 11644473600000) * 1e4;
  const w = new Map([[42, { pid: 42, name: 'node.exe', start: ft }]]); w.taken = Date.now();
  assert.equal(identityMatches({ pid: 42, started: '2026-01-01T10:00:01Z', name: 'node.exe' }, w, 'win32'), true);
  assert.equal(identityMatches({ pid: 42, started: '2026-01-01T09:59:00Z', name: 'node.exe' }, w, 'win32'), false);
});

test('stop never kills a pid it cannot verify (reused pid, or an old pid file with no server answering)', async () => {
  const pid = sleeper();
  await new Promise((r) => setTimeout(r, 300));
  const port = await freePort(); // nothing answers there
  const name = path.basename(process.execPath);
  for (const info of [
    { pid, port, started: new Date(Date.now() - 3600e3).toISOString(), name, version: '0.3.3' }, // file older than the process
    { pid, port, started: new Date().toISOString(), name: 'python.exe' }, // another program
    { pid, port }, // 0.3.2-style file without a start time, no server on the port
  ]) {
    writePid(info);
    const r = control(['stop'], port);
    assert.match(r.stdout.trim(), /^Dashboard is not running\.$/, JSON.stringify(info));
    assert.ok(isAlive(pid), `not killed: ${JSON.stringify(info)}`);
    assert.ok(!fs.existsSync(pidFile), 'stale pid file removed');
    assert.match(control(['status'], port).stdout, /Not running/);
  }
  // The same pid with a file written after it started is the server: stop kills it.
  writePid({ pid, port, started: new Date().toISOString(), name, version: '0.3.3' });
  assert.match(control(['status'], port).stdout, /^Running: .*\(0\.3\.3\)/);
  assert.match(control(['stop'], port).stdout.trim(), /^Dashboard stopped\.$/);
  assert.ok(!isAlive(pid), 'verified server stopped');
});

test('needsRestart: an older or unversioned server is replaced, the same or a newer one is kept', () => {
  const { needsRestart, compareVersions } = require('../plugin/scripts/app/server-control');
  assert.equal(needsRestart('0.3.2', '0.3.3'), true);
  assert.equal(needsRestart(undefined, '0.3.3'), true);
  assert.equal(needsRestart('0.3.3', '0.3.3'), false);
  assert.equal(needsRestart('0.4.0', '0.3.3'), false);
  assert.equal(needsRestart('0.3.10', '0.3.9'), false);
  assert.equal(needsRestart('0.3.2', ''), false, 'own version unknown: leave it');
  assert.equal(compareVersions('1.0.0', '0.9.9'), 1);
});

test('start with an older server running: stops it and starts this version (static files come from the new plugin)', async () => {
  const srv = await startServer({ env: { DDASH_BOARD_DIR: BOARD } });
  let newPid = 0;
  try {
    const info = JSON.parse(fs.readFileSync(pidFile, 'utf8'));
    assert.equal(info.pid, srv.proc.pid);
    assert.equal(info.version, JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'plugin', '.claude-plugin', 'plugin.json'), 'utf8')).version);
    assert.ok(info.started && info.name && info.uptime > 0, 'identity recorded');
    assert.match(control(['start'], srv.port).stdout, /^Dashboard is already running: /, 'same version: kept');
    writePid({ ...info, version: '0.0.1' }); // pretend an older plugin started it
    const r = control(['start'], srv.port);
    assert.match(r.stdout.trim(), /^Dashboard restarted for the new plugin version \(0\.0\.1 -> [\d.]+\): /);
    await new Promise((res) => (srv.proc.exitCode !== null || srv.proc.signalCode !== null ? res() : srv.proc.once('exit', res)));
    newPid = JSON.parse(fs.readFileSync(pidFile, 'utf8')).pid;
    assert.notEqual(newPid, srv.proc.pid);
    assert.match(control(['stop'], srv.port).stdout.trim(), /^Dashboard stopped\.$/);
    newPid = 0;
  } finally {
    await srv.stop();
    if (newPid) try { process.kill(newPid); } catch { /* gone */ }
    fs.rmSync(pidFile, { force: true });
  }
});

(async () => {
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`ok   ${t.name}`); } catch (err) { failed++; console.log(`FAIL ${t.name}\n     ${err.stack || err}`); }
  }
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  for (const pid of sleepers) try { process.kill(pid); } catch { /* gone */ }
  try { fs.rmSync(BOARD, { recursive: true, force: true }); } catch { /* busy on Windows */ }
  process.exitCode = failed ? 1 : 0;
})();
