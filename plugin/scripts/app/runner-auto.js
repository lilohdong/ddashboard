// What the runner 'auto' starts for a folder: 'orca' when Orca runs and knows the folder's worktree (it can open a
// terminal there), else 'headless'. Answers are cached per worktree root for TTL_MS, so a spawn does not ask Orca
// every time. The dashboard server refreshes the cache in the background on its liveness tick (orca runs async),
// shows it in GET /api/state (teams[project].runner_auto) and hands it to spawns it runs (they run in a worker
// thread with its own copy of this module). A CLI process checks once (one orca call) and keeps the answer.
const orca = require('../runners/orca');

const TTL_MS = 60000;
const roots = new Map(); // folder -> worktree root (git, asked once per folder)
const cache = new Map(); // worktree root -> { value, ts, busy }

const rootOf = (dir) => {
  const d = String(dir || process.cwd());
  if (!roots.has(d)) roots.set(d, orca.worktreeRoot(d));
  return roots.get(d);
};
const fresh = (e) => Boolean(e && e.value && Date.now() - e.ts < TTL_MS);

// The cached answer for dir ('orca' | 'headless'), or null when there is none (or it is stale). Never calls orca.
function cached(dir) {
  if (!orca.enabled()) return 'headless';
  const e = cache.get(rootOf(dir));
  return fresh(e) ? e.value : null;
}

// The answer for dir: cached, else asked now (blocks up to 3 s; CLI and worker threads only).
function resolve(dir) {
  const hit = cached(dir);
  if (hit) return hit;
  const root = rootOf(dir);
  const value = orca.worktreeUsable(root, 3000) ? 'orca' : 'headless';
  cache.set(root, { value, ts: Date.now(), busy: false });
  return value;
}

// Refresh stale answers for these folders in the background; cb() when all are done. A check already running is
// not started twice.
function refresh(dirs, cb) {
  const todo = orca.enabled()
    ? [...new Set([].concat(dirs || []).filter(Boolean).map(rootOf))].filter((r) => !fresh(cache.get(r)) && !cache.get(r)?.busy)
    : [];
  if (!todo.length) return void (cb && cb());
  let left = todo.length;
  for (const root of todo) {
    cache.set(root, { ...(cache.get(root) || {}), busy: true });
    orca.worktreeUsableAsync(root, (ok) => {
      cache.set(root, { value: ok ? 'orca' : 'headless', ts: Date.now(), busy: false });
      if (--left === 0 && cb) cb();
    });
  }
}

// Forget every answer (tests).
const clear = () => { cache.clear(); roots.clear(); };

module.exports = { TTL_MS, cached, resolve, refresh, clear };
