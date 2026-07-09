import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import { RoomManager } from './rooms';

const PORT = Number(process.env.PORT) || 3001;

const app = express();
const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  cors: { origin: '*' }, // fine for a LAN prototype; lock down before hosting publicly
});

const manager = new RoomManager(io);
io.on('connection', (socket) => manager.attach(socket));

app.get('/healthz', (_req, res) => {
  res.json({ ok: true, game: 'shadow-seek' });
});

// If the client has been built (`npm run build`), serve it from this process
// so the whole game runs on a single port.
const here = path.dirname(fileURLToPath(import.meta.url));
const clientDist = path.resolve(here, '../../client/dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.use((req, res, next) => {
    if (req.method === 'GET' && req.accepts('html')) {
      res.sendFile(path.join(clientDist, 'index.html'));
    } else {
      next();
    }
  });
  console.log('[shadow-seek] serving built client from', clientDist);
}

httpServer.listen(PORT, () => {
  console.log(`[shadow-seek] server listening on http://localhost:${PORT}`);
});
