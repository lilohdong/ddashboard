// POST /api/reply {session_id, text, card_id?, card_title?} -> app/reply.replyTo (the session's inbox, or a resumed
// headless run) and the reply log.
const { replyTo } = require('../../app/reply');
const { fail } = require('../router');

module.exports = [
  {
    method: 'POST', path: '/api/reply', sameOrigin: true, body: true,
    handler: ({ body: msg }) => {
      const r = replyTo(msg.session_id, msg);
      if (!r.ok) throw fail(r.status, r.error, r.code);
      return r;
    },
  },
];
