# Shadow Seek

Multiplayer hide-and-seek in a haunted top-down arena. One player is the
**Seeker**, armed with a flashlight cone and a pulse scanner. Everyone else is
a **Shadow**, hiding not behind objects but *inside moving darkness* — drifting
shadow zones, flickering lights, decoys and wandering phantoms. Shadows win by
surviving two minutes; the Seeker wins by dragging every one of them into the
light.

Built with React + TypeScript + Vite (client), Node.js + Express + Socket.IO
(server), and an HTML5 Canvas renderer. No database, no accounts — just room
codes for 2–8 players.

## Quickstart

```bash
npm install
npm run dev
```

Open http://localhost:5173 in two or more browser windows (or on other devices
on your LAN, via your machine's IP), create a room in one, join with the code
in the others, and start the round.

Other commands:

| Command             | What it does                                                        |
| ------------------- | ------------------------------------------------------------------- |
| `npm run dev`       | Server on :3001 + Vite client on :5173, both with hot reload         |
| `npm run build`     | Type-checks and builds the client into `client/dist`                 |
| `npm start`         | Runs the server alone; if `client/dist` exists it serves the game on one port (:3001) |
| `npm run typecheck` | Strict TypeScript check of both workspaces                           |
| `npm run smoke`     | End-to-end test: boots the server, drives 3 clients through a round  |

## How to play

| Input            | Seeker                            | Shadow                              |
| ---------------- | --------------------------------- | ----------------------------------- |
| `WASD` / arrows  | Move (slightly faster)            | Move                                |
| Mouse            | Aim the flashlight                | —                                   |
| Left click       | Tag (short range, needs sight)    | —                                   |
| `Space`          | Pulse scan (9 s cooldown)         | Place a decoy (10 s cooldown)       |

The core loop: shadows standing **still inside a moving dark zone** are nearly
invisible — moving, standing in light, or being caught in the flashlight beam
raises their visibility. Sprinting leaves a brief trail of traces. The pulse
scan reveals *jittered* pings of anything moving nearby — including drifting
decoys, which is exactly why decoys exist. Popping a decoy briefly slows the
Seeker. Flickering lights black out in the same instant for everyone (the
flicker is deterministic and shared), so a dying bulb is a real opening.

Caught players and mid-round joiners spectate with full vision until the host
starts the next round; roles are re-rolled every round.

## Architecture

```
shared/src/     types.ts   config.ts   map.ts   sim.ts
server/src/     index.ts   rooms.ts    game.ts  state.ts
client/src/     socket.ts  store.ts    input.ts renderer.ts  App + components
```

**The server is authoritative.** Clients send raw input state at 20 Hz; the
server integrates movement, resolves collisions, computes visibility, applies
tags and abilities, and broadcasts snapshots at 30 Hz. Clients only smooth
what they are told.

**Snapshots are per-recipient.** The Seeker's client is never sent a shadow
below the visibility threshold at all — hiding is enforced at the network
layer, not by rendering tricks, so reading the wire traffic reveals nothing.
Shadows and spectators receive everything.

**Moving darkness is deterministic.** Shadow-zone drift, phantom silhouettes
and light flicker are pure functions of round time (`shared/src/sim.ts`).
The server evaluates them for gameplay and the client evaluates the same
functions for rendering — they are never transmitted and can never disagree.

**Visibility model** (per shadow, relative to the Seeker): an ambient base
(open darkness vs. inside a zone) is raised by static lights and by movement
speed, then the flashlight beam — angle and distance falloff, blocked by
walls, dampened inside zones — takes the maximum. All coefficients live in
`shared/src/config.ts`.

Socket.IO protocol: `createRoom`, `joinRoom`, `startGame`, `input`,
`useAbility`, `tag`, `restartRound`, `leaveRoom` from the client;
`playerJoined`, `playerLeft`, `roomUpdate`, `gameState`, `roundEnded` from the
server. Disconnects are handled gracefully: the host migrates, an abandoned
room is deleted, and if the Seeker leaves mid-round the shadows win.

## Tuning

Every gameplay constant — speeds, cone width, cooldowns, zone stealth,
round length — is in **`shared/src/config.ts`**. Map geometry, lights, spawns
and zone/phantom paths are in **`shared/src/map.ts`**. Change either and both
sides stay consistent by construction.

## What's verified

`npm run smoke` boots the real server and drives three real Socket.IO clients
through: room creation, joins, bad-code rejection, countdown → playing,
server-side movement, pulse/tag/decoy handling, seeker-disconnect →
shadows-win, host migration, and a restart reaching a fresh countdown. Both
workspaces pass strict `tsc`, and the client builds for production.

## Known limitations & next steps

- **No client-side prediction** — your own movement waits for the server
  round-trip. Imperceptible on localhost/LAN, noticeable over the internet.
  Prediction + reconciliation is the first thing to add for online play.
- The flashlight cone is not occluded by walls *visually* (detection is —
  the server checks line of sight). Proper 2D shadow-casting would be a nice
  upgrade.
- CORS is wide open and inputs are unauthenticated — fine for friends on a
  LAN, not for public hosting.
- No persistence, ranking, cosmetics or matchmaking, by design.
- Touch controls aren't implemented, but input handling is isolated in
  `client/src/input.ts` so a virtual joystick can be added without touching
  game logic.
