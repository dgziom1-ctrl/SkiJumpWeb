// SPDX-License-Identifier: GPL-3.0-or-later
// The connection to a room: its state (pushed by the server, polled if the stream fails) and the actions.
import { useEffect, useRef, useState } from "react";

import { broadcastAudio, saveKit } from "../../audio/broadcast-audio";
import { readProfile, recordRewards, saveProfile } from "../../game/player-profile";
import type { Outfit } from "../../game/outfit";
import type { FrameInput } from "../../sim/jump-logic";
import { ONLINE_TEXT, SESSION_LOST } from "../../text/online-text";
import { api, loadSession, readStates, storeSession } from "./api";
import type { Attempt, InputBuffer, Join, Room, Session } from "./types";

const FRAME_SEND_MS = 350;
const POLL_MS = 500;
const RETRY_MS = 1000;
/** Streams that fail one after another before the client falls back to polling. */
const STREAM_FAILURES = 3;

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));
const emptyBuffer = (): InputBuffer => ({ serial: -1, inputs: [] });

export type EntryRequest = { name: string; code: string; country: string; musicKit: string };

export function useRoom(outfit: Outfit) {
  const [session, setSession] = useState<Session | null>(loadSession);
  const [room, setRoom] = useState<Room | null>(null);
  const [active, setActive] = useState<Attempt | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState(true);
  const [sendFailed, setSendFailed] = useState(false);

  const roomRef = useRef<Room | null>(null);
  const activeRef = useRef<Attempt | null>(null);
  const live = useRef<InputBuffer>(emptyBuffer());
  const highlight = useRef<InputBuffer>(emptyBuffer());
  const frames = useRef<FrameInput[]>([]);
  const sent = useRef(0);
  const pending = useRef<{ serial: number; inputs: readonly FrameInput[] } | null>(null);
  const busyRef = useRef(false);
  const resync = useRef<AbortController | null>(null);

  const clearAttempt = () => {
    activeRef.current = null;
    setActive(null);
    pending.current = null;
    setSendFailed(false);
  };

  const forget = () => {
    storeSession(null);
    roomRef.current = null;
    setSession(null);
    setRoom(null);
    clearAttempt();
    broadcastAudio.reset();
  };

  /** Appends the new inputs of the jump being watched; a gap asks the server to send it from the start. */
  const takeLive = (part: NonNullable<Room["live"]>) => {
    const buffer = live.current;
    if (buffer.serial !== part.serial || part.offset === 0) {
      if (buffer.serial !== part.serial || part.inputs.length >= buffer.inputs.length)
        live.current = { serial: part.serial, inputs: [...part.inputs] };
    } else if (part.offset <= buffer.inputs.length) {
      buffer.inputs.push(...part.inputs.slice(buffer.inputs.length - part.offset));
    } else {
      live.current = emptyBuffer();
      resync.current?.abort();
    }
  };

  const apply = (state: Room) => {
    const old = roomRef.current;
    if (old !== null && old.code === state.code && state.rev < old.rev) return;
    if (state.replay?.inputs) highlight.current = { serial: state.replay.serial, inputs: state.replay.inputs };
    if (state.live) takeLive(state.live);
    broadcastAudio.update(state);
    if (state.rewards.length) recordRewards(state.rewards);
    const attempt = activeRef.current;
    if (attempt !== null && (state.serial !== attempt.serial || state.status === "replay")) clearAttempt();
    roomRef.current = state;
    setRoom(state);
    setConnected(true);
  };
  const applyRef = useRef(apply);
  applyRef.current = apply;
  const forgetRef = useRef(forget);
  forgetRef.current = forget;

  const fail = (error: unknown) => {
    setMessage(messageOf(error));
    if (SESSION_LOST.includes(messageOf(error))) forgetRef.current();
  };

  useEffect(() => {
    void broadcastAudio.prepare();
    return () => broadcastAudio.reset();
  }, []);

  useEffect(() => {
    if (session === null) return;
    const stop = new AbortController();
    const cursor = () => ({
      ...session,
      seenSerial: live.current.serial,
      seen: live.current.inputs.length,
      seenReplay: highlight.current.serial,
    });
    const run = async () => {
      let failures = 0;
      while (!stop.signal.aborted) {
        const restart = new AbortController();
        resync.current = restart;
        try {
          if (failures < STREAM_FAILURES) {
            // oxlint-disable-next-line no-await-in-loop -- the next stream opens after this one ends
            await readStates(
              cursor(),
              (state) => {
                failures = 0;
                if (!stop.signal.aborted) applyRef.current(state);
              },
              AbortSignal.any([stop.signal, restart.signal]),
            );
          } else {
            // oxlint-disable-next-line no-await-in-loop -- polling: one request at a time
            const state = await api<Room>("sync", null, cursor());
            if (!stop.signal.aborted) applyRef.current(state);
            // oxlint-disable-next-line no-await-in-loop
            await wait(POLL_MS);
          }
        } catch (error) {
          if (stop.signal.aborted) return;
          if (restart.signal.aborted) continue;
          failures += 1;
          setConnected(false);
          if (SESSION_LOST.includes(messageOf(error))) {
            setMessage(messageOf(error));
            forgetRef.current();
            return;
          }
          // oxlint-disable-next-line no-await-in-loop
          await wait(RETRY_MS);
        }
      }
    };
    void run();
    return () => stop.abort();
  }, [session]);

  // While jumping, the inputs go to the server as they are made.
  useEffect(() => {
    if (session === null || active === null) return;
    let sending = false;
    const timer = window.setInterval(() => {
      if (sending || pending.current !== null) return;
      const batch = frames.current.slice(sent.current, sent.current + 350);
      if (!batch.length) return;
      sending = true;
      api<Room>("sync", session, { serial: active.serial, offset: sent.current, frames: batch })
        .then((state) => {
          if (activeRef.current?.serial === state.serial) sent.current = state.ack;
          applyRef.current(state);
        })
        .catch((error: unknown) => setMessage(messageOf(error)))
        .finally(() => {
          sending = false;
        });
    }, FRAME_SEND_MS);
    return () => window.clearInterval(timer);
  }, [session, active]);

  /** Runs one action at a time; a second click while one is under way does nothing. */
  const exclusive = async (work: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setMessage("");
    try {
      await work();
    } catch (error) {
      fail(error);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const send = (action: string, body: object = {}) =>
    exclusive(async () => apply(await api<Room>(action, session, body)));

  const enter = (action: "create" | "join", request: EntryRequest) =>
    exclusive(async () => {
      const profile = readProfile();
      const joined = await api<Join>(action, null, {
        ...request,
        sponsor: profile.sponsor,
        celebration: profile.celebration,
        outfit,
      });
      saveProfile({ name: request.name.trim(), country: request.country });
      storeSession(joined.session);
      setSession(joined.session);
      apply(joined.state);
    });

  const rejoin = (last: Session) => {
    setMessage("");
    storeSession(last);
    setSession(last);
  };

  const chooseKit = (id: string) =>
    exclusive(async () => {
      const state = await api<Room>("music-kit", session, { id });
      saveKit(state.players.find((p) => p.id === state.me)?.musicKit ?? "");
      apply(state);
    });

  const leave = (then: () => void) =>
    exclusive(async () => {
      if (session !== null) await api("leave", session).catch(() => undefined);
      forget();
      then();
    });

  const begin = () =>
    exclusive(async () => {
      const turn = roomRef.current;
      if (turn === null || turn.status !== "running" || turn.current !== turn.me) return;
      const state = await api<Room>("begin", session, { serial: turn.serial });
      const player = state.players.find((p) => p.id === state.me);
      const hill = state.hills[state.event];
      if (player === undefined || hill === undefined) throw Error(ONLINE_TEXT.room.missing);
      frames.current = [];
      sent.current = 0;
      pending.current = null;
      const attempt = { serial: state.serial, seed: state.seed, hill, player };
      activeRef.current = attempt;
      setActive(attempt);
      apply(state);
    });

  const submit = async () => {
    const jump = pending.current;
    if (jump === null || session === null) return;
    setSendFailed(false);
    try {
      const state = await api<Room>("finish", session, jump);
      clearAttempt();
      apply(state);
    } catch (error) {
      fail(error);
      setSendFailed(true);
    }
  };

  const finish = (inputs: readonly FrameInput[]) => {
    if (activeRef.current === null || pending.current !== null) return;
    pending.current = { serial: activeRef.current.serial, inputs: [...inputs] };
    void submit();
  };

  const abandon = () => {
    const attempt = activeRef.current;
    if (attempt === null) return;
    clearAttempt();
    void send("forfeit", { serial: attempt.serial });
  };

  const chat = async (text: string) => {
    try {
      await api("chat", session, { text });
      return true;
    } catch (error) {
      setMessage(messageOf(error));
      return false;
    }
  };

  const predict = async (pick: number | "fall") => {
    const turn = roomRef.current;
    if (turn === null || session === null) return false;
    try {
      const state = await api<Room>("predict", session, { serial: turn.serial, pick });
      apply(state);
      return state.prediction?.mine === pick;
    } catch {
      return false;
    }
  };

  return {
    session,
    room,
    active,
    message,
    setMessage,
    busy,
    connected,
    sendFailed,
    live,
    highlight,
    frames,
    send,
    enter,
    rejoin,
    chooseKit,
    leave,
    begin,
    submit,
    finish,
    abandon,
    chat,
    predict,
  };
}

export type RoomConnection = ReturnType<typeof useRoom>;
