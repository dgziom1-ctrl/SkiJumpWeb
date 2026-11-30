// SPDX-License-Identifier: GPL-3.0-or-later
// HTTP: the built game (dist/), the media (media/) and the multiplayer API.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { readAudioCatalog } from "./commentary.mjs";
import { createRateLimiter } from "./rate-limit.mjs";
import { roomApiFactory } from "./rooms.mjs";
import { createStats } from "./stats.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const MAX_BODY_BYTES = 900_000;
const MEDIA_FOLDERS = new Set(["commentary-v2", "commentary-v3", "music-kits", "intro"]);
const TYPES = {
  ".css": "text/css; charset=utf-8",
  ".gz": "application/gzip",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
};
/** How often a state stream sends the state again when nothing changed, by room status. */
const STREAM_REFRESH_MS = { intro: 500, replay: 500, between: 500, running: 1000, lobby: 3000, finished: 3000 };
const STREAM_TICK_MS = 250;
/** A stream is closed after this long; the client opens a new one. */
const STREAM_LIFE_MS = 600_000;

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(value));
  fs.renameSync(`${file}.tmp`, file);
}

/** The address a request counts against. Behind a proxy (Render) the proxy names the client. */
function clientAddress(req, trustProxy) {
  if (trustProxy) {
    const named = req.headers["true-client-ip"] ?? String(req.headers["x-forwarded-for"] ?? "").split(",")[0];
    if (named) return String(named).trim();
  }
  return req.socket.remoteAddress ?? "";
}

function sendJson(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Error("Za duże żądanie.");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

function serveFile(req, res, roots) {
  const url = new URL(req.url, "http://localhost");
  const pathname = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
  const folder = pathname.split("/")[1];
  const base = path.resolve(MEDIA_FOLDERS.has(folder) ? roots.media : roots.dist);
  const file = path.resolve(base, `.${pathname}`);
  const stat = file.startsWith(base + path.sep) ? fs.statSync(file, { throwIfNoEntry: false }) : undefined;
  if (!stat?.isFile() || (req.method !== "GET" && req.method !== "HEAD")) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }
  const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  const cache = pathname.startsWith("/assets/")
    ? "public, max-age=31536000, immutable"
    : MEDIA_FOLDERS.has(folder) && !pathname.endsWith(".json")
      ? "public, max-age=86400"
      : "no-cache";
  const headers = {
    "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream",
    "Cache-Control": cache,
    ETag: etag,
    "X-Content-Type-Options": "nosniff",
    "Accept-Ranges": "bytes",
  };
  if (req.headers["if-none-match"] === etag) {
    res.writeHead(304, headers);
    res.end();
    return;
  }
  let range;
  if (req.headers.range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    const [, from = "", to = ""] = match ?? [];
    const start = from ? Number(from) : to ? Math.max(0, stat.size - Number(to)) : NaN;
    const end = from && to ? Math.min(stat.size - 1, Number(to)) : stat.size - 1;
    if (!(start >= 0 && start <= end && start < stat.size)) {
      res.writeHead(416, { ...headers, "Content-Range": `bytes */${stat.size}` });
      res.end();
      return;
    }
    range = { start, end };
    headers["Content-Range"] = `bytes ${start}-${end}/${stat.size}`;
  }
  headers["Content-Length"] = range ? range.end - range.start + 1 : stat.size;
  res.writeHead(range ? 206 : 200, headers);
  if (req.method === "HEAD") res.end();
  else
    fs.createReadStream(file, range)
      .on("error", () => res.destroy())
      .pipe(res);
}

/** Keeps a response open and writes the room's state as one JSON object per line. */
function streamState(res, api, body, streams) {
  const cursor = { seenSerial: body.seenSerial, seen: body.seen, seenReplay: body.seenReplay };
  let first = api("sync", { ...body, ...cursor, frames: undefined });
  res.writeHead(200, {
    "Content-Type": "application/x-ndjson; charset=utf-8",
    "Cache-Control": "no-store, no-transform",
    "X-Accel-Buffering": "no",
  });
  let rev = -1;
  let sentAt = 0;
  let queued = false;
  let closed = false;
  const opened = Date.now();

  const close = () => {
    if (closed) return;
    closed = true;
    if (streams.get(body.token) === close) streams.delete(body.token);
    clearInterval(timer);
    unsubscribe();
    res.end();
  };
  const write = (state) => {
    res.write(`${JSON.stringify(state)}\n`);
    rev = state.rev;
    sentAt = Date.now();
    if (state.live) {
      cursor.seenSerial = state.live.serial;
      cursor.seen = state.live.offset + state.live.inputs.length;
    }
    if (state.replay?.inputs) cursor.seenReplay = state.replay.serial;
  };
  const push = () => {
    if (closed) return;
    // A reader too slow to keep up gets the next state instead of a growing queue.
    if (res.writableNeedDrain) return;
    try {
      // Asked every tick, so an open stream also counts as presence.
      const state = api("sync", { code: body.code, token: body.token, ...cursor });
      const refresh = STREAM_REFRESH_MS[state.status] ?? 1000;
      if (state.rev !== rev || Date.now() - sentAt >= refresh) write(state);
      if (Date.now() - opened > STREAM_LIFE_MS) close();
    } catch (error) {
      res.write(`${JSON.stringify({ error: error.message })}\n`);
      close();
    }
  };
  const unsubscribe = api.subscribe(first.code, () => {
    if (queued) return;
    queued = true;
    // After the change is complete, once for a burst of changes.
    setImmediate(() => {
      queued = false;
      push();
    });
  });
  const timer = setInterval(push, STREAM_TICK_MS);
  res.on("close", close);
  // One stream per player: a new one replaces the old.
  streams.get(body.token)?.();
  streams.set(body.token, close);
  write(first);
  first = undefined;
}

export function createServer({
  physics,
  dist = path.join(ROOT, "dist"),
  media = path.join(ROOT, "media"),
  dataDir,
  trustProxy = false,
}) {
  const roomsFile = dataDir && path.join(dataDir, "rooms.json");
  const statsFile = dataDir && path.join(dataDir, "stats.json");
  const stats = createStats(statsFile ? readJson(statsFile) : undefined);
  const api = roomApiFactory(physics, readAudioCatalog(media), {
    onJump: (jump) => stats.jump(jump),
    onContest: (results) => stats.contest(results),
  });
  if (roomsFile) api.restore(readJson(roomsFile));
  const limiter = createRateLimiter();
  const streams = new Map();

  const save = () => {
    if (!dataDir) return;
    try {
      writeJson(roomsFile, api.snapshot());
      if (stats.takeDirty()) writeJson(statsFile, stats.snapshot());
    } catch (error) {
      console.error(`save failed: ${error.message}`);
    }
  };
  let hadRooms = api.size() > 0;
  const timers = [
    setInterval(() => {
      api.sweep();
      limiter.prune();
    }, 1000),
    setInterval(() => {
      if (api.size() > 0 || hadRooms) save();
      hadRooms = api.size() > 0;
    }, 3000),
  ];
  for (const timer of timers) timer.unref();

  async function handle(req, res) {
    try {
      const { pathname } = new URL(req.url, "http://localhost");
      if (pathname === "/health") {
        res.writeHead(200);
        res.end("ok");
        return;
      }
      if (!pathname.startsWith("/api/telemark/")) {
        serveFile(req, res, { dist, media });
        return;
      }
      if (req.method !== "POST") {
        res.writeHead(405);
        res.end();
        return;
      }
      const action = pathname.slice("/api/telemark/".length);
      const address = clientAddress(req, trustProxy);
      if (
        !limiter.allow("api", address) ||
        (Object.hasOwn({ create: 1, join: 1 }, action) && !limiter.allow(action, address))
      ) {
        sendJson(res, 429, { error: "Za dużo żądań. Odczekaj chwilę." });
        return;
      }
      const body = await readBody(req);
      if (action === "stats") sendJson(res, 200, stats.view());
      else if (action === "stream") streamState(res, api, body, streams);
      else sendJson(res, 200, api(action, body, { owner: address }));
    } catch (error) {
      if (!res.headersSent) sendJson(res, 400, { error: error.message });
      else res.end();
    }
  }

  const server = http.createServer(handle);
  server.on("close", () => {
    for (const timer of timers) clearInterval(timer);
  });
  return { server, save };
}

export async function main() {
  const engineFile = path.join(ROOT, "telemark-engine", "online-engine.js");
  if (!fs.existsSync(engineFile) || !fs.existsSync(path.join(ROOT, "dist", "index.html"))) {
    console.error("Brak zbudowanej gry. Uruchom najpierw: npm run build");
    process.exit(1);
  }
  const physics = await import(pathToFileURL(engineFile).href);
  const { server, save } = createServer({
    physics,
    dataDir: process.env.DATA_DIR ?? path.join(ROOT, "data"),
    trustProxy: process.env.TRUST_PROXY === "1" || process.env.RENDER === "true",
  });
  const port = Number(process.env.PORT) || 4173;
  server.listen(port, "0.0.0.0", () => console.log(`Puchar Skoczni Online: http://localhost:${port}`));
  for (const signal of ["SIGINT", "SIGTERM"])
    process.on(signal, () => {
      save();
      process.exit(0);
    });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
