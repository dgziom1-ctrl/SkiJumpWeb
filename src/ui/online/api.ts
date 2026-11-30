// SPDX-License-Identifier: GPL-3.0-or-later
import { ONLINE_TEXT } from "../../text/online-text";
import type { Room, Session } from "./types";

const URL_PREFIX = "/api/telemark/";
const SESSION_KEY = "telemark-pl-room-v1";
/** Kept across tabs, so a closed tab can come back into its room. */
const LAST_ROOM_KEY = "telemark-pl-last-room-v1";
/** A stream silent this long is taken for dead (the server writes at least every 3 s). */
const STREAM_SILENCE_MS = 9000;

function request(action: string, body: object, signal: AbortSignal): Promise<Response> {
  return fetch(URL_PREFIX + action, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    signal,
  });
}

async function failureOf(response: Response): Promise<Error> {
  const data = (await response.json().catch(() => null)) as { error?: string } | null;
  return new Error(data?.error ?? ONLINE_TEXT.connectionError);
}

export async function api<T>(action: string, session: Session | null, body: object = {}): Promise<T> {
  const response = await request(action, { ...session, ...body }, AbortSignal.timeout(12_000));
  if (!response.ok) throw await failureOf(response);
  return (await response.json()) as T;
}

/** Reads the states the server pushes until the stream ends, fails or is aborted. */
export async function readStates(body: object, onState: (state: Room) => void, signal: AbortSignal): Promise<void> {
  const own = new AbortController();
  const abort = () => own.abort();
  signal.addEventListener("abort", abort);
  let watchdog = window.setTimeout(abort, STREAM_SILENCE_MS);
  try {
    const response = await request("stream", body, own.signal);
    if (!response.ok || response.body === null) throw await failureOf(response);
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let text = "";
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- one chunk after another is what a stream is
      const { value, done } = await reader.read();
      if (done) return;
      window.clearTimeout(watchdog);
      watchdog = window.setTimeout(abort, STREAM_SILENCE_MS);
      const lines = (text + value).split("\n");
      text = lines.pop() ?? "";
      for (const line of lines) {
        const data = JSON.parse(line) as Room & { error?: string };
        if (data.error !== undefined) throw new Error(data.error);
        onState(data);
      }
    }
  } finally {
    window.clearTimeout(watchdog);
    signal.removeEventListener("abort", abort);
    own.abort();
  }
}

function read(storage: () => Storage, key: string): Session | null {
  try {
    return JSON.parse(storage().getItem(key) ?? "null") as Session | null;
  } catch {
    return null;
  }
}

export const loadSession = () => read(() => sessionStorage, SESSION_KEY);
export const loadLastRoom = () => read(() => localStorage, LAST_ROOM_KEY);

/** `null` forgets the session: the player left, or the server no longer knows it. */
export function storeSession(session: Session | null): void {
  try {
    if (session === null) {
      const current = loadSession();
      sessionStorage.removeItem(SESSION_KEY);
      if (current !== null && loadLastRoom()?.token === current.token) localStorage.removeItem(LAST_ROOM_KEY);
    } else {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
      localStorage.setItem(LAST_ROOM_KEY, JSON.stringify(session));
    }
  } catch {
    // No storage: the session lasts as long as the page.
  }
}

/** The room code an invitation link names, if any. */
export const invitedCode = () => (new URLSearchParams(location.search).get("room") ?? "").toUpperCase().slice(0, 6);
export const invitationLink = (code: string) => `${location.origin}/?room=${code}`;
