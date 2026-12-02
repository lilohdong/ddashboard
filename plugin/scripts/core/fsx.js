// File helpers for board files: JSON, JSONL, atomic writes, tail reads.
// atomicWrite = tmp file + rename. On Windows a rename over a file another process has open fails for a moment
// with EPERM/EBUSY/EACCES; it is retried (10 times, 20-50 ms apart) before giving up. Reads retry the same way.
const fs = require('fs');
const path = require('path');

const RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const RETRIES = 10;
const sleepBuf = new Int32Array(new SharedArrayBuffer(4));
const sleep = (ms) => Atomics.wait(sleepBuf, 0, 0, ms);

function ensureDir(d) {
  fs.mkdirSync(d, { recursive: true });
}

// Read a file's text, retrying transient Windows sharing errors (antivirus, indexer: EPERM/EBUSY/EACCES).
// null when the file does not exist; throws any other error (or a transient one that outlasts the retries).
function readText(file, retries = RETRIES) {
  for (let i = 0; ; i++) {
    try { return fs.readFileSync(file, 'utf8'); } catch (err) {
      if (err.code === 'ENOENT') return null;
      if (!RETRY_CODES.has(err.code) || i >= retries - 1) throw err;
      sleep(20 + Math.floor(Math.random() * 31));
    }
  }
}

// Lenient read for callers that only look: the parsed file, or fallback when it is missing, unreadable or not JSON.
// Never use its result to write the file back (see readJsonStrict).
function readJson(file, fallback) {
  try {
    const text = readText(file);
    return text === null ? fallback : JSON.parse(text);
  } catch { return fallback; }
}

// Strict read for read-modify-write: fallback only when the file does not exist. A read error that outlasts the
// retries is thrown; text that is not valid JSON (or fails valid(parsed)) is copied to <file>.corrupt and an
// ECORRUPT error is thrown, the file itself is left as it is. So a failed read never turns into an empty map that
// the caller writes back over the real data.
function readJsonStrict(file, fallback, valid = () => true) {
  const text = readText(file);
  if (text === null) return fallback;
  let data;
  let ok = false;
  try { data = JSON.parse(text); ok = valid(data); } catch { /* not JSON */ }
  if (ok) return data;
  try { fs.writeFileSync(`${file}.corrupt`, text); } catch { /* best effort */ }
  const err = new Error(`${file} is not valid JSON; it was left unchanged (copy: ${path.basename(file)}.corrupt)`);
  err.code = 'ECORRUPT';
  throw err;
}

// Rename with retries on transient Windows sharing errors. Throws the last error.
function renameRetry(from, to) {
  for (let i = 0; ; i++) {
    try { return fs.renameSync(from, to); } catch (err) {
      if (!RETRY_CODES.has(err.code) || i >= RETRIES - 1) throw err;
      sleep(20 + Math.floor(Math.random() * 31));
    }
  }
}

let seq = 0;
function atomicWrite(file, text) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.${seq++}.tmp`;
  fs.writeFileSync(tmp, text);
  try { renameRetry(tmp, file); } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* already gone */ }
    throw err;
  }
}

const writeJson = (file, data) => atomicWrite(file, JSON.stringify(data, null, 2));

function appendJsonl(file, obj) {
  ensureDir(path.dirname(file));
  fs.appendFileSync(file, JSON.stringify(obj) + '\n');
}

function readJsonl(file, limit) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const rows = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); } catch { /* skip malformed lines */ }
  }
  return limit ? rows.slice(-limit) : rows;
}

// The last `bytes` bytes of a file as a Buffer (the whole file when smaller); null when it cannot be read.
function readTail(file, bytes) {
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const size = fs.fstatSync(fd).size;
      const start = Math.max(0, size - bytes);
      const buf = Buffer.alloc(size - start);
      fs.readSync(fd, buf, 0, buf.length, start);
      return buf;
    } finally { fs.closeSync(fd); }
  } catch { return null; }
}

// Parsed jsonl lines from the last `bytes` bytes of a file (transcripts). The first line may be cut off; it is
// skipped, like any malformed line.
function readJsonlTail(file, bytes) {
  const buf = readTail(file, bytes);
  if (!buf) return [];
  const rows = [];
  for (const line of buf.toString('utf8').split('\n')) {
    try { rows.push(JSON.parse(line)); } catch { /* partial or malformed line */ }
  }
  return rows;
}

module.exports = { readJsonlTail, ensureDir, readJson, readJsonStrict, readText, writeJson, atomicWrite, renameRetry, appendJsonl, readJsonl, readTail, sleep };
