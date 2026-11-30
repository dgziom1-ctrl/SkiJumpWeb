import { broadcastAudio } from "../audio/broadcast-audio";
import { useEffect, useRef } from "react";
import { createSoundEngine, type SoundEngine } from "../audio/sound-engine";

/** One sound engine per jump screen, for the jump loop to play on; it only listens to the game. */
export function useSoundEngine(enabled: boolean, online = false) {
  const soundRef = useRef<SoundEngine | null>(null);
  useEffect(() => {
    const engine = createSoundEngine();
    // Before the jump loop starts its clock: inside the first press, creating the context stalled the jump.
    if (online) engine.setVolume?.(broadcastAudio.options.sfx);
    engine.prepare();
    const unsubscribe = online
      ? broadcastAudio.subscribe(() => engine.setVolume?.(broadcastAudio.options.sfx))
      : () => {};
    soundRef.current = engine;
    const unlock = () => engine.unlock();
    // Browsers start audio only after a gesture. On iOS a touch counts when the finger lifts (touchend,
    // pointerup), not when it lands, so all of these are listened to.
    const gestures = ["pointerdown", "pointerup", "touchend", "click", "keydown"] as const;
    for (const g of gestures) window.addEventListener(g, unlock, { capture: true });
    const onVisibility = () => engine.setHidden(document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      for (const g of gestures) window.removeEventListener(g, unlock, { capture: true });
      soundRef.current = null;
      unsubscribe();
      engine.dispose();
    };
  }, [online]);
  useEffect(() => {
    soundRef.current?.setEnabled(enabled);
  }, [enabled]);
  return soundRef;
}
