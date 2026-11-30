// SPDX-License-Identifier: GPL-3.0-or-later
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createServer } from "./index.mjs";
import { createRateLimiter } from "./rate-limit.mjs";
import { ABSENT_TURN_MS, LOBBY_GRACE_MS, MAX_FRAMES, roomApiFactory } from "./rooms.mjs";
import { createStats } from "./stats.mjs";

const hills = [{ id: "h1", name: "H1", k: 100 }];
const physics = { hills, scoreInput: () => ({ distanceM: 101, points: 100, fell: false }) };
const frame = { left: true, right: false, dy: 0 };

function setup(names = ["A", "B"]) {
  const clock = { time: 1_000_000 };
  const api = roomApiFactory(physics, { commentary: [], kits: [] }, { now: () => clock.time });
  const first = api("create", { name: names[0] });
  const people = [first, ...names.slice(1).map((name) => api("join", { code: first.session.code, name }))];
  const call = (p, action, body = {}) => api(action, { ...p.session, ...body });
  for (const p of people.slice(1)) call(p, "ready", { ready: true });
  const jumper = (state) => people.find((p) => p.state.me === state.current);
  const jump = (p, serial) => {
    call(p, "begin", { serial });
    clock.time += 500;
    return call(p, "finish", { serial, inputs: [frame] });
  };
  return { api, clock, people, call, jumper, jump };
}

test("a rival's input log comes with a different seed than one's own attempt", () => {
  const { people, call, jumper, jump } = setup();
  const state = call(people[0], "start");
  const one = jumper(state);
  const two = people.find((p) => p !== one);
  jump(one, state.serial);
  const stolen = call(two, "replay", { serial: state.serial });
  call(one, "skip-replay", { serial: state.serial });
  const next = call(two, "skip-replay", { serial: state.serial });
  assert.notEqual(next.seed, stolen.seed);
});

test("a player who leaves mid-contest is skipped and no longer asked to skip replays", () => {
  const { people, call, jumper, jump } = setup(["A", "B", "C"]);
  let state = call(people[0], "start");
  const one = jumper(state);
  const [gone, other] = people.filter((p) => p !== one);
  jump(one, state.serial);
  call(gone, "leave");
  assert.equal(call(one, "sync").replay.required, 2);
  call(one, "skip-replay", { serial: state.serial });
  state = call(other, "skip-replay", { serial: state.serial });
  assert.notEqual(state.status, "replay");
  assert.notEqual(state.current, gone.state.me);
  assert.throws(() => call(gone, "sync"), /Sesja/);
});

test("the host role moves on when the host leaves, so a rematch stays possible", () => {
  const { people, call, clock, jump } = setup();
  const [host, guest] = people;
  call(host, "start");
  call(host, "leave");
  let state = call(guest, "sync");
  assert.equal(state.host, guest.state.me);
  while (state.status !== "finished") {
    if (state.status === "replay") state = call(guest, "skip-replay", { serial: state.replay.serial });
    else state = jump(guest, state.serial);
    clock.time += 10;
  }
  state = call(guest, "rematch");
  assert.equal(state.status, "lobby");
  assert.equal(state.players.length, 1);
});

test("a disconnected player does not block the lobby", () => {
  const { api, clock, people, call } = setup();
  const [host, guest] = people;
  const ghost = api("join", { code: host.session.code, name: "Ghost" });
  assert.throws(() => call(host, "start"), /gotowi/);
  for (let waited = 0; waited <= LOBBY_GRACE_MS + 5000; waited += 5000) {
    clock.time += 5000;
    call(host, "sync");
    call(guest, "sync");
  }
  assert.equal(call(host, "sync").players.length, 2);
  assert.throws(() => call(ghost, "sync"));
});

test("an absent jumper loses the turn early", () => {
  const { clock, people, call, jumper } = setup();
  let state = call(people[0], "start");
  const absent = jumper(state);
  const present = people.find((p) => p !== absent);
  for (let waited = 0; waited <= ABSENT_TURN_MS; waited += 5000) {
    clock.time += 5000;
    state = call(present, "sync");
  }
  assert.equal(state.current, present.state.me);
  assert.equal(state.rows.find((r) => r.id === absent.state.me).jumps[0].dq, true);
});

test("the host can remove a player, who is told why", () => {
  const { people, call } = setup(["A", "B", "C"]);
  assert.throws(() => call(people[1], "kick", { id: people[2].state.me }), /gospodarz/);
  const state = call(people[0], "kick", { id: people[2].state.me });
  assert.equal(state.players.length, 2);
  assert.throws(() => call(people[2], "sync"), /usunął/);
});

test("inputs are accepted for the whole time limit of an attempt", () => {
  const { people, call, jumper } = setup();
  const state = call(people[0], "start");
  const p = jumper(state);
  call(p, "begin", { serial: state.serial });
  const frames = Array.from({ length: 400 }, () => frame);
  const wholeLimit = 120 * 70;
  assert.ok(MAX_FRAMES >= wholeLimit);
  for (let offset = 0; offset < wholeLimit; offset += 400)
    call(p, "sync", { serial: state.serial, offset, frames: frames.slice(0, wholeLimit - offset) });
  assert.equal(call(p, "sync").ack, wholeLimit);
});

test("one address cannot take all rooms, and the limiter refills", () => {
  const { api } = setup(["A"]);
  assert.throws(() => {
    for (let i = 0; i < 10; i++) api("create", { name: "x" }, { owner: "1.2.3.4" });
  }, /za dużo/);
  let time = 0;
  const limiter = createRateLimiter({ api: { burst: 2, perSecond: 1 } }, () => time);
  assert.deepEqual(
    [1, 2, 3].map(() => limiter.allow("api", "a")),
    [true, true, false],
  );
  time = 1000;
  assert.equal(limiter.allow("api", "a"), true);
});

test("team mode scores the best members of each team, as many as the smaller one has", () => {
  const { people, call, jumper, jump } = setup(["A", "B", "C"]);
  call(people[0], "config", { mode: "teams" });
  let state = call(people[0], "start");
  assert.equal(state.teamSize, 1);
  while (state.status !== "finished") {
    if (state.status === "replay") {
      const { serial } = state.last;
      for (const p of people) state = call(p, "skip-replay", { serial });
    } else state = jump(jumper(state), state.serial);
  }
  assert.deepEqual(
    state.teams.map((t) => [t.total, t.cup]),
    [
      [200, 200],
      [200, 200],
    ],
  );
});

test("rooms survive a restart", () => {
  const { api, clock, people, call, jumper } = setup();
  const state = call(people[0], "start");
  const p = jumper(state);
  call(p, "begin", { serial: state.serial });
  call(p, "sync", { serial: state.serial, offset: 0, frames: [frame] });
  const saved = JSON.parse(JSON.stringify(api.snapshot()));
  clock.time += 3_600_000;
  const revived = roomApiFactory(physics, { commentary: [], kits: [] }, { now: () => clock.time });
  revived.restore(saved);
  const after = revived("sync", p.session);
  assert.equal(after.status, "running");
  assert.equal(after.ack, 1);
  assert.equal(after.remaining, 120);
});

test("records keep the longest jump and the ranking counts cups", () => {
  const stats = createStats();
  stats.jump({ hill: "h1", name: "A", distanceM: 100, points: 90 });
  stats.jump({ hill: "h1", name: "B", distanceM: 99, points: 120 });
  stats.contest([{ name: "A", cup: 100, win: true }]);
  stats.contest([{ name: "a", cup: 80, win: false }]);
  const view = createStats(JSON.parse(JSON.stringify(stats.snapshot()))).view();
  assert.equal(view.records.h1.name, "A");
  assert.deepEqual(view.ranking, [{ name: "a", contests: 2, wins: 1, cup: 180 }]);
});

test("HTTP: media with ETag and ranges, no path escape, API and state stream", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rooms-"));
  fs.mkdirSync(path.join(dir, "dist"));
  fs.mkdirSync(path.join(dir, "media", "intro"), { recursive: true });
  fs.writeFileSync(path.join(dir, "dist", "index.html"), "<p>gra</p>");
  fs.writeFileSync(path.join(dir, "media", "intro", "intro.mp4"), "0123456789");
  fs.writeFileSync(path.join(dir, "secret.txt"), "no");
  const { server } = createServer({ physics, dist: path.join(dir, "dist"), media: path.join(dir, "media") });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (action, body) =>
    fetch(`${base}/api/telemark/${action}`, { method: "POST", body: JSON.stringify(body) });
  try {
    const page = await fetch(`${base}/`);
    assert.equal(await page.text(), "<p>gra</p>");
    const again = await fetch(`${base}/`, { headers: { "If-None-Match": page.headers.get("etag") } });
    assert.equal(again.status, 304);
    const range = await fetch(`${base}/intro/intro.mp4`, { headers: { Range: "bytes=2-4" } });
    assert.equal(range.status, 206);
    assert.equal(await range.text(), "234");
    assert.equal((await fetch(`${base}/intro/..%2f..%2fsecret.txt`)).status, 404);

    const created = await (await post("create", { name: "Żaneta" })).json();
    const stream = await post("stream", created.session);
    const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
    let text = "";
    const nextState = async () => {
      while (!text.includes("\n")) text += (await reader.read()).value;
      const line = text.slice(0, text.indexOf("\n"));
      text = text.slice(line.length + 1);
      return JSON.parse(line);
    };
    const first = await nextState();
    assert.equal(first.players[0].name, "Żaneta");
    await post("join", { code: created.session.code, name: "B" });
    let pushed = await nextState();
    while (pushed.players.length < 2) pushed = await nextState();
    assert.ok(pushed.rev > first.rev);
    await reader.cancel();
    const stats = await (await post("stats", {})).json();
    assert.deepEqual(stats.ranking, []);
  } finally {
    server.closeAllConnections();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
