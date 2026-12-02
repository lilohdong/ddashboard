// Needs-you use cases (domain/needs.js has the rules).
// onNotification: the Notification hook (matcher permission_prompt). A registered, live session gets the needs record
//   { type: 'permission', ts, message } (cleared by its next prompt, Stop or end); any other session is left alone
//   (no write, no output: zero tokens). Returns { stdout: '' } like the other hook use cases.
// state(sessions, last, replies): the needs-you map for GET /api/state.
const { safeId } = require('../core/paths');
const sessionsStore = require('../store/sessions');
const { isEnded } = require('../domain/session');
const { needsRecord, needsYou } = require('../domain/needs');

const PERMISSION = 'permission_prompt';

async function onNotification(input = {}) {
  const type = input.notification_type;
  if (type && type !== PERMISSION) return { stdout: '' };
  const sid = safeId(input.session_id);
  const s = sessionsStore.get(sid);
  if (!s || isEnded(s)) return { stdout: '' }; // unregistered: silent, nothing written
  const rec = needsRecord('permission', { message: input.message });
  sessionsStore.update((all) => {
    if (all[sid] && !isEnded(all[sid])) all[sid].needs = rec;
  });
  return { stdout: '' };
}

const state = (sessions, last, replies) => needsYou(sessions, last, replies);

module.exports = { onNotification, state };
