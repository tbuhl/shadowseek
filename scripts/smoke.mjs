/**
 * End-to-end smoke test. Boots the real server, connects three Socket.IO
 * clients and drives a round far enough to exercise every critical path:
 *
 *   create/join room -> start -> countdown -> playing -> authoritative
 *   movement -> abilities/tag accepted -> seeker disconnect ends the round
 *   (shadows win) -> host migration -> restartRound reaches countdown.
 *
 * Run with: npm run smoke   (after npm install)
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { io } from 'socket.io-client';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3123;
const URL = `http://localhost:${PORT}`;

let server = null;
const sockets = [];

function cleanup(code) {
  for (const s of sockets) {
    try {
      s.close();
    } catch {}
  }
  if (server) {
    try {
      server.kill('SIGKILL');
    } catch {}
  }
  process.exit(code);
}

function fail(msg) {
  console.error(`\nSMOKE FAIL: ${msg}`);
  cleanup(1);
}

function pass(msg) {
  console.log(`  ok — ${msg}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(fn, ms, what) {
  const deadline = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > deadline) fail(`timed out waiting for ${what}`);
    await sleep(40);
  }
}

function emitAck(sock, event, payload) {
  return new Promise((resolve, reject) => {
    const cb = (err, res) => (err ? reject(err) : resolve(res));
    if (payload === undefined) sock.timeout(4000).emit(event, cb);
    else sock.timeout(4000).emit(event, payload, cb);
  });
}

function makeClient(name) {
  const sock = io(URL, { transports: ['websocket'] });
  const state = { name, selfId: '', snap: null, snaps: 0, room: null, ended: null };
  sock.on('gameState', (s) => {
    state.snap = s;
    state.snaps++;
  });
  sock.on('roomUpdate', (r) => {
    state.room = r;
  });
  sock.on('roundEnded', (p) => {
    state.ended = p;
  });
  sockets.push(sock);
  return { sock, state };
}

async function main() {
  // 1. Boot the real server.
  const tsx = path.join(root, 'node_modules', '.bin', 'tsx');
  server = spawn(tsx, ['src/index.ts'], {
    cwd: path.join(root, 'server'),
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let bootLog = '';
  server.stdout.on('data', (d) => (bootLog += d.toString()));
  server.stderr.on('data', (d) => (bootLog += d.toString()));
  server.on('exit', (code) => {
    if (code !== null && code !== 0) fail(`server exited early (code ${code})\n${bootLog}`);
  });
  await until(() => bootLog.includes('listening'), 8000, 'server boot');
  pass('server booted');

  // 2. Create + join a room.
  const a = makeClient('Alpha');
  const b = makeClient('Bravo');
  const c = makeClient('Charlie');

  const created = await emitAck(a.sock, 'createRoom', { name: 'Alpha' });
  if (!created.ok || !created.room?.code) fail('createRoom failed');
  a.state.selfId = created.selfId;
  const code = created.room.code;
  pass(`room created (${code})`);

  const jb = await emitAck(b.sock, 'joinRoom', { code, name: 'Bravo' });
  const jc = await emitAck(c.sock, 'joinRoom', { code, name: 'Charlie' });
  if (!jb.ok || !jc.ok) fail('joinRoom failed');
  b.state.selfId = jb.selfId;
  c.state.selfId = jc.selfId;
  pass('two players joined');

  const bad = await emitAck(b.sock, 'joinRoom', { code: 'ZZZZ', name: 'Ghost' });
  if (bad.ok) fail('joining a nonexistent room should fail');
  pass('bad room code rejected');
  // Bravo got detached from the room by the failed join attempt guard? No —
  // failed joins never touch membership; re-verify via the next snapshot below.
  const jb2 = await emitAck(b.sock, 'joinRoom', { code, name: 'Bravo' });
  if (!jb2.ok) fail('rejoining the real room failed');
  b.state.selfId = jb2.selfId;

  // 3. Start the round, reach `playing`.
  const started = await emitAck(a.sock, 'startGame');
  if (!started.ok) fail(`startGame failed: ${started.error}`);
  await until(() => a.state.snap?.phase === 'countdown', 3000, 'countdown phase');
  pass('countdown running');
  await until(() => a.state.snap?.phase === 'playing', 7000, 'playing phase');
  pass('round is live');

  // 4. Identify the seeker and the shadows.
  const clients = [a, b, c];
  const seekerId = a.state.snap.players.find((p) => p.role === 'seeker')?.id;
  if (!seekerId) fail('no seeker in snapshot');
  const seeker = clients.find((cl) => cl.state.selfId === seekerId);
  const shadows = clients.filter((cl) => cl.state.selfId !== seekerId);
  if (!seeker || shadows.length !== 2) fail('could not map seeker/shadows to sockets');
  pass(`seeker is ${seeker.state.name}`);

  // 5. Authoritative movement: a shadow walks toward the arena centre.
  const mover = shadows[0];
  const self0 = mover.state.snap.players.find((p) => p.id === mover.state.selfId);
  if (!self0) fail('shadow does not see itself in its own snapshot');
  const goRight = self0.x < 640;
  const input = { up: false, down: false, left: !goRight, right: goRight, aim: 0 };
  const pump = setInterval(() => mover.sock.emit('input', input), 50);
  await sleep(900);
  clearInterval(pump);
  mover.sock.emit('input', { up: false, down: false, left: false, right: false, aim: 0 });
  const self1 = mover.state.snap.players.find((p) => p.id === mover.state.selfId);
  const moved = Math.abs(self1.x - self0.x);
  if (moved < 30) fail(`shadow barely moved (${moved.toFixed(1)}px)`);
  pass(`server moved the shadow ${moved.toFixed(0)}px`);

  // 6. Abilities and tagging do not crash the server.
  seeker.sock.emit('useAbility');
  seeker.sock.emit('tag');
  shadows[1].sock.emit('useAbility'); // decoy
  const snapsBefore = a.state.snaps;
  await sleep(400);
  if (a.state.snaps <= snapsBefore) fail('server stopped broadcasting after abilities');
  pass('pulse scan, tag and decoy handled');

  // 7. Seeker disconnect ends the round in the shadows' favour.
  seeker.sock.disconnect();
  const ended = await until(() => shadows[0].state.ended, 5000, 'roundEnded after seeker left');
  if (ended.winner !== 'shadows') fail(`expected shadows to win, got ${ended.winner}`);
  pass(`round ended: ${ended.reason}`);

  // 8. Host migration + restartRound reaches a fresh countdown.
  await sleep(200);
  const info = shadows[0].state.room ?? shadows[1].state.room;
  const hostEntry = info.players.find((p) => p.isHost);
  if (!hostEntry) fail('no host after migration');
  const host = shadows.find((cl) => cl.state.selfId === hostEntry.id);
  if (!host) fail('host socket not found after migration');
  pass(`host migrated to ${host.state.name}`);

  const restarted = await emitAck(host.sock, 'restartRound');
  if (!restarted.ok) fail(`restartRound failed: ${restarted.error}`);
  await until(() => host.state.snap?.phase === 'countdown', 3000, 'countdown after restart');
  pass('restart reached a fresh countdown');

  console.log('\nSMOKE PASS — all checks green.');
  cleanup(0);
}

main().catch((e) => fail(e?.stack ?? String(e)));
