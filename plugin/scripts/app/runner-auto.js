// What the runner 'auto' resolves to on this machine, cached for the dashboard ('orca' | 'headless';
// null until the first check). The server refreshes it on its liveness tick without blocking a request (orca status
// runs async). Spawns do not use the cache: app/members.js pickRunner resolves auto again at spawn time.
const orca = require('../runners/orca');

let cached = null;
let busy = false;

// Re-check in the background; cb(value) when done. A check already running is not started twice.
function refresh(cb) {
  if (busy) return;
  busy = true;
  orca.availableAsync((ok) => {
    busy = false;
    cached = ok ? 'orca' : 'headless';
    if (cb) cb(cached);
  });
}

const current = () => cached;

module.exports = { refresh, current };
