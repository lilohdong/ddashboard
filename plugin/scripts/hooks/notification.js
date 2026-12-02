#!/usr/bin/env node
// Notification hook (permission_prompt): see onNotification in app/needs.js.
require('../app/hooks').runHook('notification', require('../app/needs').onNotification);
