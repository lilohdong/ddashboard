// Needs-you, computed on the server (pure). Two sources:
// - the session's latest card: "review" or "blocked", not archived, not answered by a dashboard reply. A member's
//   card is a report to its lead and does not count, unless the Stop hook flagged it needs_user (a member that is
//   blocked needs the user, not just its lead).
// - the session's generic needs record { type, ts, message? } (e.g. type 'permission': Claude Code is waiting on a
//   permission prompt). Set by a hook, cleared by the next prompt, Stop or end (domain/session transitions).
// An ended session needs nothing.
const URGENT = new Set(['review', 'blocked']);
const NEEDS_TYPES = ['permission'];
const MESSAGE_MAX = 300;

// The generic needs record a hook stores on the session (null for an unknown type).
function needsRecord(type, { message, ts = new Date().toISOString() } = {}) {
  if (!NEEDS_TYPES.includes(type)) return null;
  const rec = { type, ts };
  if (message) rec.message = String(message).slice(0, MESSAGE_MAX);
  return rec;
}

// The Stop hook flags a member's blocked card: it is shown on the board and counts as needs-you.
const flagsUser = (card, role) => role === 'member' && card?.status === 'blocked';

// { sid: { reason: 'permission' | 'card', ts, message?, card_id?, status? } } for every session that needs you.
// sessions: the sessions map; last: last_by_session ({ sid: { id, status, outcome, archived, via_lead, needs_user } });
// replies: dashboard replies ([{ card_id }]). A permission prompt wins over a card (it blocks the session now).
function needsYou(sessions = {}, last = {}, replies = []) {
  const replied = new Set(replies.map((r) => r.card_id).filter(Boolean));
  const out = {};
  for (const [sid, s] of Object.entries(sessions)) {
    if (!s || s.ended || s.state === 'ended') continue;
    if (s.needs && NEEDS_TYPES.includes(s.needs.type)) {
      out[sid] = { reason: s.needs.type, ts: s.needs.ts || null, ...(s.needs.message ? { message: s.needs.message } : {}) };
      continue;
    }
    const c = last[sid];
    if (!c || c.archived || (c.via_lead && !c.needs_user)) continue;
    const status = c.outcome || c.status;
    if (URGENT.has(status) && !replied.has(c.id)) out[sid] = { reason: 'card', card_id: c.id, status, ts: c.ts || null };
  }
  return out;
}

module.exports = { URGENT, NEEDS_TYPES, needsRecord, flagsUser, needsYou };
