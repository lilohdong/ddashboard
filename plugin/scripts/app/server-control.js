// Start and stop the dashboard server (use cases behind control.js and the activation prompt in app/hooks.js).
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { URL, paths } = require('../core/paths');
const { ensureDir, readJson } = require('../core/fsx');
const { alive, processTable, napUntil } = require('../proc/table');
const { pluginVersion } = require('../store/meta');

// server.pid (written by server.js): { pid, port, started (ISO), version, name, uptime (os.uptime() then) }. Files
// from 0.3.2 and older hold only { pid, port, started }; any field may be missing.
const readInfo = () => {
  const info = readJson(paths.serverPid, null);
  return info && typeof info === 'object' && Number(info.pid) > 0 ? info : null;
};

// The machine rebooted since the pid file was written (uptime only grows until a reboot).
const rebootedSince = (info) => Number(info.uptime) > 0 && os.uptime() < Number(info.uptime);

// The server's pid, or 0 when it is not running. Cheap (no process listing) for hooks: the pid runs and the machine
// has not rebooted since the file was written. A pid reused after a reboot whose uptime has already passed the
// recorded one gets through here; start, stop and status use verify(), which never trusts a bare pid.
function serverPid() {
  const info = readInfo();
  if (!info || !alive(info.pid) || rebootedSince(info)) return 0;
  return Number(info.pid);
}

const norm = (name) => String(name || '').toLowerCase().replace(/\.exe$/, '');
// Process start time in ms from a process table entry (Windows: FILETIME, 100 ns units since 1601).
const startMs = (start, platform) => (platform === 'win32' ? start / 1e4 - 11644473600000 : start);

// Does the process table say the pid file's process is the server that wrote it? true | false | null (cannot
// tell: no table, or an old pid file without a start time). A process that started after the server wrote the
// file is a later one that reused the pid.
function identityMatches(info, table, platform = process.platform) {
  if (!info || !table || !table.taken) return null;
  const p = table.get(Number(info.pid));
  if (!p) return false;
  if (info.name ? norm(p.name) !== norm(info.name) : !/^(node|bun)$/.test(norm(p.name))) return false;
  const written = Date.parse(info.started);
  if (!written || !p.start) return null;
  return startMs(Number(p.start), platform) <= written + 2000;
}

// Is a ddashboard server answering on the port? (GET /api/settings, 1.5 s.)
function ping(port) {
  return new Promise((resolve) => {
    if (!(Number(port) > 0 && Number(port) < 65536)) { resolve(false); return; }
    const req = http.get({ host: '127.0.0.1', port: Number(port), path: '/api/settings', timeout: 1500 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        try { resolve(res.statusCode === 200 && Boolean(JSON.parse(body))); } catch { resolve(false); }
      });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
  });
}

// The pid file's info when its pid really is the running server, else null. Checked before saying "already
// running" and before killing anything: an unverified pid is never killed. When the process table cannot tell
// (no table, old pid file), the server must answer on its port.
async function verify(info = readInfo(), table = null) {
  if (!info || !alive(info.pid) || rebootedSince(info)) return null;
  const same = identityMatches(info, table || processTable());
  if (same === false) return null;
  if (same === null && !(await ping(info.port))) return null;
  return info;
}

// Remove the pid file if it still holds what was read (a server starting meanwhile may have written a new one).
function dropPidFile(info) {
  try {
    const now = readInfo();
    if (now && Number(now.pid) === Number(info.pid) && now.started === info.started) fs.unlinkSync(paths.serverPid);
  } catch { /* gone */ }
}

const parseVersion = (v) => String(v || '').split(/[.+-]/).slice(0, 3).map((n) => Number(n) || 0);
function compareVersions(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

// Should this plugin replace the running server? Yes when that server is older (it serves the old plugin's files)
// or does not say its version (0.3.2 and older). A newer server is kept, so two installed versions never take
// turns restarting each other.
function needsRestart(running, ours = pluginVersion()) {
  if (!ours) return false;
  if (!running) return true;
  return compareVersions(running, ours) < 0;
}

// Stop a verified server and wait (up to 3 s) until it is gone.
function kill(info) {
  try { process.kill(Number(info.pid)); } catch { /* gone */ }
  napUntil(() => !alive(info.pid), 3000);
  dropPidFile(info);
}

const SERVER = path.join(__dirname, '..', 'server.js');
const START_WAIT_MS = 3000;

// The reason a start failed, in one line: the last line the server wrote to its log after `from` (its error
// message, e.g. "could not start the server (EADDRINUSE)"), or '' when it wrote nothing.
function failReason(from) {
  try {
    const fd = fs.openSync(paths.serverLog, 'r');
    try {
      const size = fs.fstatSync(fd).size;
      const len = Math.min(size - from, 64 * 1024);
      if (len <= 0) return '';
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, size - len);
      const lines = buf.toString('utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      return (lines.filter((l) => /error|could not|EADDRINUSE|EACCES/i.test(l)).pop() || lines.pop() || '').replace(/^ddashboard:\s*/, '');
    } finally { fs.closeSync(fd); }
  } catch { return ''; }
}

async function start() {
  const info = readInfo();
  const running = await verify(info);
  let restarted = '';
  if (running) {
    const ours = pluginVersion();
    if (!needsRestart(running.version, ours)) return `Dashboard is already running: ${URL}`;
    kill(running);
    restarted = `${running.version || 'older version'} -> ${ours}`;
  } else if (info) dropPidFile(info); // stale: its process is gone, or the pid now belongs to another program
  ensureDir(path.dirname(paths.serverLog));
  const log = fs.openSync(paths.serverLog, 'a');
  const from = fs.fstatSync(log).size;
  const child = spawn(process.execPath, [SERVER], {
    detached: true,
    cwd: os.homedir(), // not the session's worktree: the server outlives it (bug-005)
    stdio: ['ignore', log, log],
    windowsHide: true,
    env: process.env,
  });
  let exited = false;
  child.on('exit', () => { exited = true; });
  child.unref();
  fs.closeSync(log);
  const done = (why) => {
    if (why != null) return `Dashboard is already running: ${URL}`;
    return restarted ? `Dashboard restarted for the new plugin version (${restarted}): ${URL}` : `Dashboard started: ${URL}`;
  };
  // Wait up to 3 s for the server to write its pid file. When it exits early, stop waiting, unless it lost a
  // race for the port (EADDRINUSE): another session may be starting the server at the same moment and write its
  // pid file a little later, so keep polling until the deadline before reporting a failure.
  const deadline = Date.now() + START_WAIT_MS;
  let why = null;
  while (Date.now() < deadline) {
    if (serverPid()) return done(why);
    if (exited && why == null) {
      why = failReason(from);
      if (!/EADDRINUSE/.test(why)) break;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  if (serverPid()) return done(why);
  if (why == null) why = failReason(from);
  return `Could not start the dashboard${why ? `: ${why}` : ''}. Log: ${paths.serverLog}`;
}

// Stop the server. Only a pid verified to be the server is killed; a stale pid file is just removed.
async function stop() {
  const info = readInfo();
  const running = await verify(info);
  if (!running) {
    if (info) dropPidFile(info);
    return 'Dashboard is not running.';
  }
  kill(running);
  return 'Dashboard stopped.';
}

async function status() {
  const running = await verify();
  return running ? `Running: ${URL}${running.version ? ` (${running.version})` : ''}` : 'Not running';
}

module.exports = { start, stop, status, serverPid, failReason, verify, identityMatches, needsRestart, compareVersions };
