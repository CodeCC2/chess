import { createServer } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { extname } from 'node:path';
import { WebSocketServer } from 'ws';
import { Lobby } from './lib/rooms.js';

const PORT = Number(process.env.PORT ?? 3000);
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

// Every servable file is loaded up front, so request paths never touch the disk.
const files = new Map();
const add = (route, url) => files.set(route, { body: readFileSync(url), type: TYPES[extname(url.pathname)] });
const publicDir = new URL('./public/', import.meta.url);
for (const name of readdirSync(publicDir)) add(`/${name}`, new URL(name, publicDir));
add('/vendor/chess.js', new URL('./node_modules/chess.js/dist/esm/chess.js', import.meta.url));
files.set('/', files.get('/index.html'));

const server = createServer((req, res) => {
  const path = req.url.split('?')[0];
  if (path === '/healthz') return res.end('ok');
  const file = files.get(path);
  if (!file || !['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    return res.end('Not found');
  }
  res.writeHead(200, {
    'content-type': file.type,
    'cache-control': 'no-cache',
    'x-content-type-options': 'nosniff',
  });
  res.end(req.method === 'HEAD' ? undefined : file.body);
});

const lobby = new Lobby();
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 1024 });

wss.on('connection', (ws) => {
  const conn = { send: (msg) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(msg)) };
  ws.alive = true;
  ws.on('pong', () => (ws.alive = true));
  ws.on('error', () => ws.terminate());
  ws.on('close', () => lobby.disconnect(conn));
  ws.on('message', (data) => {
    let msg;
    try {
      msg = JSON.parse(data);
    } catch {
      return ws.close(1003);
    }
    lobby.handle(conn, msg);
  });
});

// Detect connections that died silently (phone lost signal, laptop asleep).
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) ws.terminate();
    ws.alive = false;
    if (ws.readyState === ws.OPEN) ws.ping();
  }
}, 15_000);

server.listen(PORT, () => console.log(`Chess server: http://localhost:${server.address().port}`));
