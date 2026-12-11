// Review comments for Dormer drafts: a tiny append-only store behind /api/review.
// Every write is one JSON line in $DATA/review.jsonl; the latest line per id wins, a line with deleted:true removes it.
import { createServer } from 'node:http';
import { appendFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { randomUUID, timingSafeEqual } from 'node:crypto';
const DATA = process.env.DATA ?? '/data', FILE = `${DATA}/review.jsonl`, KEY = process.env.REVIEW_KEY ?? '';
if (!KEY || KEY.length < 16) { console.error('REVIEW_KEY must be set (16+ chars)'); process.exit(1); }
mkdirSync(DATA, { recursive: true });
const keyOk = k => typeof k === 'string' && k.length === KEY.length && timingSafeEqual(Buffer.from(k), Buffer.from(KEY));
const all = () => { const m = new Map(); if (existsSync(FILE)) for (const l of readFileSync(FILE, 'utf8').split('\n')) { if (!l) continue; try { const n = JSON.parse(l); m.set(n.id, n); } catch {} } return [...m.values()].filter(n => !n.deleted); };
const str = (v, max) => typeof v === 'string' ? v.slice(0, max) : '';
const send = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/healthz') return send(res, 200, { ok: true });
  if (!url.pathname.startsWith('/api/review')) return send(res, 404, { error: 'not found' });
  if (!keyOk(req.headers['x-review-key'] ?? url.searchParams.get('key'))) return send(res, 403, { error: 'forbidden' });
  if (req.method === 'GET') { const page = url.searchParams.get('page'); return send(res, 200, all().filter(n => !page || n.page === page)); }
  if (req.method !== 'POST') return send(res, 405, { error: 'method' });
  let body = ''; req.on('data', c => { body += c; if (body.length > 64 * 1024) req.destroy(); });
  req.on('end', () => {
    let n; try { n = JSON.parse(body); } catch { return send(res, 400, { error: 'json' }); }
    const note = { id: /^[\w-]{8,64}$/.test(n.id) ? n.id : randomUUID(), page: str(n.page, 300), chapter: str(n.chapter, 300), kind: str(n.kind, 60), anchor: str(n.anchor, 400),
      quote: str(n.quote, 2000), prefix: str(n.prefix, 200), suffix: str(n.suffix, 200), text: str(n.text, 8000), deleted: n.deleted === true, at: new Date().toISOString() };
    if (!note.deleted && !note.text.trim()) return send(res, 400, { error: 'empty' });
    appendFileSync(FILE, JSON.stringify(note) + '\n'); send(res, 200, note);
  });
}).listen(8080, () => console.log('review store on :8080'));
