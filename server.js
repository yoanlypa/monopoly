// Banca Monopoly 8 — servidor de partidas en tiempo real
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB = path.join(DATA_DIR, 'games.json');
const PUBLIC = path.join(__dirname, 'public');
const MAX_AGE = 30 * 24 * 3600 * 1000; // borrar partidas sin uso en 30 días

fs.mkdirSync(DATA_DIR, { recursive: true });
let games = {};
try { games = JSON.parse(fs.readFileSync(DB, 'utf8')); } catch (e) { games = {}; }

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const now = Date.now();
    for (const c in games) if (now - games[c].updated > MAX_AGE) delete games[c];
    fs.writeFile(DB + '.tmp', JSON.stringify(games), err => {
      if (!err) fs.rename(DB + '.tmp', DB, () => {});
    });
  }, 300);
}

function newCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c;
  do { c = Array.from(crypto.randomBytes(5), b => A[b % A.length]).join(''); } while (games[c]);
  return c;
}
const hashPin = (code, pin) => crypto.createHash('sha256').update(code + ':' + pin).digest('hex');
const pub = g => ({ hasPin: !!g.pin, code: g.code, players: g.players, start: g.start, go: g.go, banker: g.banker, log: g.log.slice(-300), updated: g.updated });
const clean = (s, n) => String(s || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, n);
const isAcc = (g, x) => x === 'bank' || (Number.isInteger(x) && x >= 0 && x < g.players.length);
const nameOf = (g, x) => x === 'bank' ? 'Banco' : g.players[x].name;

function createGame(body) {
  const n = Math.min(8, Math.max(2, (body.players || []).length));
  const start = Math.max(0, Math.min(1e6, Math.round(+body.start || 15000)));
  const go = Math.max(0, Math.min(1e6, Math.round(+body.go || 2000)));
  const players = (body.players || []).slice(0, n).map((p, i) => ({
    name: clean(p.name, 18) || 'Jugador ' + (i + 1),
    color: /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : '#d0021b',
    bal: start,
  }));
  if (players.length < 2) return null;
  const banker = Number.isInteger(body.banker) && body.banker >= -1 && body.banker < players.length ? body.banker : -1;
  const code = newCode();
  const pin = /^\d{4,6}$/.test(String(body.pin || '')) ? hashPin(code, String(body.pin)) : null;
  const g = { code, pin, key: crypto.randomBytes(12).toString('hex'), players, start, go, banker, log: [], created: Date.now(), updated: Date.now() };
  games[g.code] = g; save();
  return g;
}

function apply(g, m) {
  if (m.type === 'tx' || m.type === 'go') {
    let f = m.f, t = m.t, a = Math.round(+m.a), d = clean(m.d, 80);
    if (m.type === 'go') { f = 'bank'; t = m.t; a = g.go; d = nameOf(g, t) + ' pasa por la Salida'; if (t === 'bank') return 'Cuenta no válida'; }
    if (!isAcc(g, f) || !isAcc(g, t) || f === t) return 'Cuentas no válidas';
    if (!(a > 0 && a <= 1e7)) return 'Importe no válido';
    if (f !== 'bank') g.players[f].bal -= a;
    if (t !== 'bank') g.players[t].bal += a;
    g.log.push({ f, t, a, d: d || nameOf(g, f) + ' → ' + nameOf(g, t), ts: Date.now() });
    if (g.log.length > 1000) g.log = g.log.slice(-1000);
    return null;
  }
  if (m.type === 'undo') {
    const l = g.log.pop();
    if (!l) return 'Nada que deshacer';
    if (l.f !== 'bank' && g.players[l.f]) g.players[l.f].bal += l.a;
    if (l.t !== 'bank' && g.players[l.t]) g.players[l.t].bal -= l.a;
    return null;
  }
  return 'Operación desconocida';
}

// ---- HTTP: estáticos + API ----
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'POST' && url.pathname === '/api/games') {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 20000) req.destroy(); });
    req.on('end', () => {
      let g = null;
      try { g = createGame(JSON.parse(body)); } catch (e) {}
      res.writeHead(g ? 200 : 400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(g ? { code: g.code, key: g.key } : { error: 'Datos no válidos' }));
    });
    return;
  }
  if (url.pathname === '/health') { res.writeHead(200); return res.end('ok'); }
  let p = path.normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
  if (p === '/' || p === '\\') p = '/index.html';
  const file = path.join(PUBLIC, p);
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) {
      fs.readFile(path.join(PUBLIC, 'index.html'), (e2, d2) => { res.writeHead(e2 ? 404 : 200, { 'Content-Type': MIME['.html'] }); res.end(d2 || 'No encontrado'); });
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

// ---- WebSocket: salas ----
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });
const rooms = new Map(); // code -> Set(ws)
const fails = new Map(); // code -> intentos de PIN fallidos
function broadcast(code) {
  const g = games[code], set = rooms.get(code);
  if (!g || !set) return;
  const msg = JSON.stringify({ type: 'state', game: pub(g) });
  for (const c of set) if (c.readyState === 1) c.send(msg);
}
wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://x');
  const code = clean(url.searchParams.get('g'), 8).toUpperCase();
  const g = games[code];
  if (!g) { ws.send(JSON.stringify({ type: 'error', error: 'notfound' })); return ws.close(); }
  ws.admin = url.searchParams.get('k') === g.key;
  if (!rooms.has(code)) rooms.set(code, new Set());
  rooms.get(code).add(ws);
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.send(JSON.stringify({ type: 'hello', admin: ws.admin, game: pub(g), viewers: rooms.get(code).size }));
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (m.type === 'auth') {
      const f = fails.get(code) || { n: 0, t: Date.now() };
      if (Date.now() - f.t > 10 * 60 * 1000) { f.n = 0; f.t = Date.now(); }
      if (f.n >= 8) return ws.send(JSON.stringify({ type: 'auth', ok: false, error: 'Demasiados intentos. Espera 10 minutos.' }));
      if (g.pin && hashPin(code, String(m.pin || '')) === g.pin) { ws.admin = true; fails.delete(code); return ws.send(JSON.stringify({ type: 'auth', ok: true, key: g.key })); }
      f.n++; fails.set(code, f);
      return setTimeout(() => ws.send(JSON.stringify({ type: 'auth', ok: false, error: g.pin ? 'PIN incorrecto' : 'Esta partida no tiene PIN' })), 600);
    }
    if (!ws.admin) return ws.send(JSON.stringify({ type: 'error', error: 'Solo el banquero puede hacer operaciones' }));
    const err = apply(g, m);
    if (err) return ws.send(JSON.stringify({ type: 'error', error: err, id: m.id }));
    g.updated = Date.now(); save();
    ws.send(JSON.stringify({ type: 'ok', id: m.id }));
    broadcast(code);
  });
  ws.on('close', () => { const s = rooms.get(code); if (s) { s.delete(ws); if (!s.size) rooms.delete(code); } });
});
setInterval(() => { for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; ws.ping(); } }, 25000);

server.listen(PORT, () => console.log('Banca Monopoly escuchando en ' + PORT));
