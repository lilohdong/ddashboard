// The dashboard reply use case: replyTo(sid, msg) sends the user's reply to a session. One use case, two ways in:
//   inbox   a live session: the reply waits in its inbox; its wait command or Stop hook hands it over
//   resume  a headless run that has finished (pid gone, no wait command): claude -p --resume <sid> with the reply as
//           the prompt, so it is not left in an inbox nobody reads
// An ended session is refused (409 session_ended). This is the seam v0.5 extends (reply to an ended session: resume
// it here instead of refusing). A direct reply to a member does not wake its lead.
// msg: { text, card_id?, card_title? }. Returns { ok: true, id, via: 'inbox' | 'resume', pid? } or
// { ok: false, status, error, code } (the route turns it into an HTTP error).
const { safeId } = require('../core/paths');
const { newId } = require('../core/ids');
const sessionsStore = require('../store/sessions');
const inbox = require('../store/inbox');
const replies = require('../store/replies');
const { alive } = require('../proc/table');
const { waitPid } = require('../proc/waiter');
const headless = require('../runners/headless');
const { claudeArgs } = require('../runners/claude-cmd');
const { isEnded } = require('../domain/session');
const { formatMessages } = require('../domain/messages');
const lifecycle = require('./lifecycle');

const TEXT_MAX = 4000;
const TITLE_MAX = 200;

const refuse = (status, error, code) => ({ ok: false, status, error, code });

// How a reply reaches session s: 'inbox' | 'resume' | 'ended'. live: { waiting, pidAlive } (tests pass them).
function routeOf(s, live = {}) {
  if (isEnded(s)) return 'ended';
  const waiting = live.waiting ?? Boolean(waitPid(s.session_id));
  const pidAlive = live.pidAlive ?? Boolean(s.pid && alive(s.pid));
  return s.headless && s.pid && !pidAlive && !waiting ? 'resume' : 'inbox';
}

// deps (tests): { live, run } — run(sid, args, prompt, cwd) -> pid replaces runners/headless.run.
function replyTo(sid, msg = {}, deps = {}) {
  sid = safeId(sid);
  const text = String(msg.text || '').trim();
  if (!text) return refuse(400, 'empty', 'empty');
  const s = sessionsStore.get(sid);
  if (!s) return refuse(404, 'unknown session', 'unknown_session');
  const via = routeOf(s, deps.live);
  if (via === 'ended') return refuse(409, 'session ended', 'session_ended');
  const reply = {
    type: 'reply',
    id: newId(),
    ts: new Date().toISOString(),
    card_id: msg.card_id ? String(msg.card_id) : null,
    card_title: msg.card_title ? String(msg.card_title).slice(0, TITLE_MAX) : null,
    text: text.slice(0, TEXT_MAX),
    session_id: sid,
  };
  if (via === 'inbox') {
    const m = inbox.deliver(sid, reply);
    replies.append(m);
    return { ok: true, id: m.id, via };
  }
  const opts = s.spawn || {};
  const run = deps.run || headless.run;
  const pid = run(sid, ['-p', '--resume', sid, ...claudeArgs(opts)], formatMessages([reply]), opts.cwd || s.cwd || process.cwd());
  lifecycle.apply(sid, 'resume', { fields: { pid } });
  replies.append(reply);
  return { ok: true, id: reply.id, via, pid };
}

module.exports = { replyTo, routeOf };
