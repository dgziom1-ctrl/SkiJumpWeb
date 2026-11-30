// SPDX-License-Identifier: GPL-3.0-or-later
// Which of the multiplayer views is shown: entry, intro, own jump, broadcast, results or the room.
import { useEffect, useRef, useState } from "react";

import { OWN_HILLS } from "../game/hill-choice";
import type { Settings } from "../storage/save-data";
import { ONLINE_TEXT } from "../text/online-text";
import { QuickAudio } from "./broadcast-audio-settings";
import { JumpScreen } from "./jump-screen";
import { api } from "./online/api";
import { EntryScreen } from "./online/entry-screen";
import { RoomScreen } from "./online/lobby-screen";
import { ResultsBroadcast } from "./online/results-board";
import { Spectator } from "./online/spectator";
import { target } from "./online/target";
import { TournamentIntro } from "./online/tournament-intro";
import type { Attempt, InputBuffer } from "./online/types";
import { useRoom } from "./online/use-room";

type Props = {
  settings: Settings;
  onSettings: (change: Partial<Settings>) => void;
  onExit: () => void;
  diagnostics: boolean;
};

export function OnlineScreen({ settings, onSettings, onExit, diagnostics }: Props) {
  const connection = useRoom(settings.outfit);
  const { session, room, active } = connection;
  const [replay, setReplay] = useState<Attempt | null>(null);
  const replayBuffer = useRef<InputBuffer>({ serial: -1, inputs: [] });
  const [boardSerial, setBoardSerial] = useState(-1);
  const autoRequested = useRef(-1);

  // The jumper goes to the gate by themselves.
  useEffect(() => {
    if (session === null || room === null || connection.busy || active !== null) return;
    if (room.status !== "running" || room.current !== room.me) return;
    if (!room.started || (autoRequested.current === room.serial && room.ack === 0)) {
      autoRequested.current = room.serial;
      setReplay(null);
      void connection.begin();
    }
  }, [session, room, active, connection]);

  // An invitation link has done its work once a room is joined.
  useEffect(() => {
    if (room !== null && location.search.includes("room=")) history.replaceState(history.state, "", location.pathname);
  }, [room]);

  const leave = () => void connection.leave(onExit);
  const showReplay = () => {
    const last = room?.last;
    if (!last) return;
    void api<{ inputs: InputBuffer["inputs"]; seed: number; hill: string }>("replay", session, { serial: last.serial })
      .then((data) => {
        replayBuffer.current = { serial: last.serial, inputs: data.inputs };
        setReplay({ serial: last.serial, seed: data.seed, hill: data.hill, player: last.player });
      })
      .catch((error: unknown) => connection.setMessage(error instanceof Error ? error.message : String(error)));
  };

  if (room?.status === "intro" && room.intro)
    return <TournamentIntro key={`${room.code}-${room.serial}`} intro={room.intro} onLeave={leave} />;

  if (active !== null && room !== null) {
    const hill = OWN_HILLS.find((h) => h.id === active.hill);
    if (hill === undefined)
      return (
        <button type="button" onClick={connection.abandon}>
          {ONLINE_TEXT.back}
        </button>
      );
    return (
      <>
        <JumpScreen
          key={active.serial}
          hill={hill}
          record={undefined}
          recordSave="visit"
          settings={{ ...settings, hillHints: false }}
          onSettings={onSettings}
          onFinished={(_result, recording) => connection.finish(recording.inputs)}
          onKeepJump={() => "notReady"}
          hills={[hill]}
          records={{}}
          onPickHill={() => undefined}
          onExit={connection.abandon}
          onOpenReplays={() => undefined}
          focusOnEntry
          diagnostics={diagnostics}
          openingReplay={null}
          recordGhost={null}
          offline={null}
          onlineSeed={active.seed}
          onOnlineFrames={(batch) => {
            connection.frames.current.push(...batch);
          }}
          contest={{
            hudName: active.player.name,
            outfit: active.player.outfit,
            leader: false,
            cpu: null,
            onNext: () => false,
            onLeave: connection.abandon,
            onEnd: connection.abandon,
            hud: target(room, active.player.id, hill.kPointM),
            holder: active.player.name,
          }}
        />
        <QuickAudio player />
        {connection.sendFailed && (
          <div className="pl-online-error">
            <p>{connection.message}</p>
            <button type="button" className="pixel-button small-button" onClick={() => void connection.submit()}>
              {ONLINE_TEXT.room.retry}
            </button>
            <button type="button" className="pixel-button small-button" onClick={connection.abandon}>
              {ONLINE_TEXT.room.abandon}
            </button>
          </div>
        )}
      </>
    );
  }

  if (room === null) return <EntryScreen connection={connection} onExit={onExit} />;

  if (replay !== null && room.status === "running")
    return (
      <main className="screen pl-online">
        <Spectator attempt={replay} buffer={replayBuffer} finished onBack={() => setReplay(null)} />
      </main>
    );

  if (room.status === "between" || room.status === "finished")
    return (
      <ResultsBroadcast
        key={`${room.code}-${room.event}-${room.serial}`}
        room={room}
        busy={connection.busy}
        {...(room.host === room.me ? { onRematch: () => void connection.send("rematch") } : {})}
        onLeave={leave}
      />
    );

  if (room.status === "replay" && room.replay && room.last) {
    const last = room.last;
    return (
      <Spectator
        key={`highlight-${last.serial}`}
        attempt={{ serial: last.serial, seed: last.seed, hill: last.hill, player: last.player }}
        buffer={connection.highlight}
        finished
        highlight={room.replay}
        round={last.round}
        score={last.score}
        prediction={room.prediction}
        me={room.me}
        onSkip={() => void connection.send("skip-replay", { serial: last.serial })}
        chat={room.chat}
        onChat={connection.chat}
      />
    );
  }

  const current = room.players.find((p) => p.id === room.current);
  const hillId = room.hills[room.event];
  const hill = OWN_HILLS.find((h) => h.id === hillId);
  const mine = room.current === room.me;
  if (room.status === "running" && current && hill && (!room.started || !mine) && boardSerial !== room.serial)
    return (
      <Spectator
        key={room.serial}
        attempt={{ serial: room.serial, seed: room.seed, hill: hill.id, player: current }}
        buffer={connection.live}
        waiting={!room.started}
        hud={target(room, current.id, hill.kPointM)}
        round={room.round}
        chat={room.chat}
        prediction={room.prediction}
        me={room.me}
        {...(mine
          ? {}
          : { onPick: connection.predict, onChat: connection.chat, onBoard: () => setBoardSerial(room.serial) })}
      />
    );

  return (
    <RoomScreen
      room={room}
      connection={connection}
      onExit={onExit}
      onBroadcast={() => setBoardSerial(-1)}
      onReplay={showReplay}
    />
  );
}
