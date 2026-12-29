// Titip: chat ke diri sendiri lewat jaringan lokal (tanpa dependency).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA = process.env.DATA_DIR || path.join(ROOT, 'data');
const UPLOADS = path.join(DATA, 'uploads');
const DB = path.join(DATA, 'messages.json');
const PIN_FILE = path.join(DATA, 'pin.txt');
const PORT = Number(process.env.PORT) || 3939;
const MAX_TEXT = 2 * 1024 * 1024;
const MAX_FILE = 25 * 1024 * 1024;
const MAX_MESSAGES = 500;

fs.mkdirSync(UPLOADS, { recursive: true });

if (!fs.existsSync(PIN_FILE)) {
  fs.writeFileSync(PIN_FILE, String(crypto.randomInt(100000, 1000000)));
}
const PIN = (process.env.TITIP_PIN || fs.readFileSync(PIN_FILE, 'utf8')).trim();

let rev = 0;
let messages = [];
try { messages = JSON.parse(fs.readFileSync(DB, 'utf8')); } catch { messages = []; }

function save() {
  const tmp = DB + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(messages, null, 1));
  fs.renameSync(tmp, DB);
}

const clients = new Set();
function broadcast(event, payload) {
  rev++;
  const line = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of clients) res.write(line);
}

function pinOk(req, url) {
  const given = req.headers['x-pin'] || url.searchParams.get('pin') || '';
  const a = Buffer.from(String(given));
  const b = Buffer.from(PIN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function json(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('too_large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function cleanDevice(s) {
  return String(s || 'Perangkat').replace(/[^\p{L}\p{N} ._()]/gu, '').slice(0, 40) || 'Perangkat';
}

function addMessage(msg) {
  messages.push(msg);
  while (messages.length > MAX_MESSAGES) {
    const old = messages.shift();
    if (old.file) fs.rm(path.join(UPLOADS, old.file.stored), () => {});
  }
  save();
  broadcast('add', msg);
}

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8',
  '.json': 'application/json', '.zip': 'application/zip', '.mp4': 'video/mp4',
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try {
    if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      fs.createReadStream(path.join(ROOT, 'public', 'index.html')).pipe(res);
      return;
    }
    if (!p.startsWith('/api/') && !p.startsWith('/files/')) { json(res, 404, { error: 'not_found' }); return; }
    if (!pinOk(req, url)) { json(res, 401, { error: 'pin' }); return; }

    if (req.method === 'GET' && p === '/api/check') { json(res, 200, { ok: true }); return; }

    if (req.method === 'GET' && p === '/api/rev') { json(res, 200, { rev, n: messages.length }); return; }

    if (req.method === 'GET' && p === '/api/messages') { json(res, 200, messages); return; }

    if (req.method === 'GET' && p === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write('retry: 2000\n\n');
      clients.add(res);
      res.write(`event: ping\ndata: ${rev}\n\n`);
      const ping = setInterval(() => res.write(`event: ping\ndata: ${rev}\n\n`), 15000);
      req.on('close', () => { clearInterval(ping); clients.delete(res); });
      return;
    }

    if (req.method === 'POST' && p === '/api/messages') {
      const body = JSON.parse((await readBody(req, MAX_TEXT)).toString('utf8') || '{}');
      const text = String(body.text || '');
      if (!text.trim()) { json(res, 400, { error: 'empty' }); return; }
      const msg = { id: crypto.randomUUID(), type: 'text', text, device: cleanDevice(body.device), ts: Date.now() };
      addMessage(msg);
      json(res, 201, msg);
      return;
    }

    if (req.method === 'POST' && p === '/api/upload') {
      const original = String(url.searchParams.get('name') || 'file').slice(0, 120);
      const ext = (path.extname(original).toLowerCase().match(/^\.[a-z0-9]{1,8}$/) || [''])[0];
      const buf = await readBody(req, MAX_FILE);
      if (!buf.length) { json(res, 400, { error: 'empty' }); return; }
      const id = crypto.randomUUID();
      const stored = id + ext;
      fs.writeFileSync(path.join(UPLOADS, stored), buf);
      const msg = {
        id, type: 'file', text: String(url.searchParams.get('caption') || ''),
        file: { name: original.replace(/[\\/]/g, '_'), stored, size: buf.length, mime: MIME[ext] || 'application/octet-stream' },
        device: cleanDevice(url.searchParams.get('device')), ts: Date.now(),
      };
      addMessage(msg);
      json(res, 201, msg);
      return;
    }

    const del = p.match(/^\/api\/messages\/([0-9a-f-]{36})$/);
    if (req.method === 'DELETE' && del) {
      const i = messages.findIndex((m) => m.id === del[1]);
      if (i < 0) { json(res, 404, { error: 'not_found' }); return; }
      const [m] = messages.splice(i, 1);
      if (m.file) fs.rm(path.join(UPLOADS, m.file.stored), () => {});
      save();
      broadcast('remove', { id: m.id });
      json(res, 200, { ok: true });
      return;
    }

    const file = p.match(/^\/files\/([0-9a-f-]{36}(\.[a-z0-9]{1,8})?)$/);
    if (req.method === 'GET' && file) {
      const m = messages.find((x) => x.file && x.file.stored === file[1]);
      const fp = path.join(UPLOADS, file[1]);
      if (!m || !fs.existsSync(fp)) { json(res, 404, { error: 'not_found' }); return; }
      const inline = m.file.mime.startsWith('image/') || m.file.mime.startsWith('video/') || m.file.mime === 'application/pdf';
      res.writeHead(200, {
        'Content-Type': m.file.mime,
        'Content-Length': m.file.size,
        'Content-Disposition': `${inline && !url.searchParams.has('download') ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(m.file.name)}`,
        'X-Content-Type-Options': 'nosniff',
      });
      fs.createReadStream(fp).pipe(res);
      return;
    }

    json(res, 404, { error: 'not_found' });
  } catch (e) {
    json(res, e.message === 'too_large' ? 413 : 400, { error: e.message === 'too_large' ? 'too_large' : 'bad_request' });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  const ips = Object.values(os.networkInterfaces()).flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
  console.log('\n  Titip sudah jalan.\n');
  console.log(`  Di laptop ini : http://localhost:${PORT}`);
  for (const ip of ips) console.log(`  Dari laptop lain (Wi-Fi sama) : http://${ip}:${PORT}`);
  console.log(`\n  PIN : ${PIN}\n`);
  console.log('  Tekan Ctrl+C untuk berhenti.\n');
});
