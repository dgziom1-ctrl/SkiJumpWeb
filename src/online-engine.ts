// SPDX-License-Identifier: GPL-3.0-or-later
import { ENGINE_TEXT } from "./text/online-text";
import { OWN_HILLS } from "./game/hill-choice";
import { startTrainingJump, stepTrainingJump } from "./game/training-session";
import { PHASE, type FrameInput } from "./sim/jump-logic";
import { landingArcLengthM } from "./sim/hill-profile";
export const hills = OWN_HILLS.map((h) => ({ id: h.id, name: h.name, k: h.kPointM }));
export function scoreInput(id: string, seed: number, inputs: readonly FrameInput[]) {
  const hill = OWN_HILLS.find((h) => h.id === id);
  if (!hill) throw Error(ENGINE_TEXT.unknownHill);
  let jump = startTrainingJump(hill, seed);
  let landing: "telemark" | "parallel" | undefined;
  for (const frame of inputs) {
    const prev = jump.state.logic.phase;
    jump = stepTrainingJump(jump, frame);
    if (prev === PHASE.flight && jump.state.logic.phase === PHASE.landingPrep) {
      if (frame.left !== frame.right) landing = "telemark";
    }
    if (landing && jump.state.logic.phase === PHASE.landing && jump.state.jumper.airborne && frame.left && frame.right)
      landing = "parallel";
  }
  const l = jump.state.logic;
  if (!l.finished) throw Error(ENGINE_TEXT.unfinished);
  if (!Number.isFinite(l.points) || !Number.isFinite(l.distanceM)) throw Error(ENGINE_TEXT.badResult);
  return {
    distanceM: l.distanceM,
    points: l.points,
    fell: l.fallType !== 0,
    savedLanding: l.fallType === 0 && l.distanceM > 0 && Math.max(...l.impact) + l.impactMean >= 45,
    ...(landing === "telemark" && l.landingPrepS < 0.22 ? {} : landing ? { landing } : {}),
  };
}

/** Read-only, incremental observer. Same input/seed as scoreInput; never changes the actual jump. */
export function createAudioObserver(id: string, seed: number) {
  const hill = OWN_HILLS.find((h) => h.id === id);
  if (!hill) return () => ({ events: [] as string[], result: undefined, tookOff: false });
  let jump = startTrainingJump(hill, seed),
    tookOff = false,
    long = false,
    stable = false,
    unstable = false,
    settled = false,
    frames = 0,
    late = false;
  let landing: "telemark" | "parallel" | undefined;
  return (inputs: readonly FrameInput[]) => {
    const events: string[] = [];
    let result:
      | { distanceM: number; points: number; fell: boolean; savedLanding: boolean; landing?: "telemark" | "parallel" }
      | undefined;
    for (const input of inputs) {
      const prev = jump.state.logic.phase,
        priorX = jump.state.jumper.xM,
        priorSpeed = jump.state.jumper.speedMPerS;
      jump = stepTrainingJump(jump, input);
      frames++;
      const { logic: l, jumper: j } = jump.state;
      if (
        prev === PHASE.crouch &&
        l.phase === PHASE.takeoff &&
        priorSpeed > 1 &&
        hill.profile.takeoffXM >= priorX &&
        (hill.profile.takeoffXM - priorX) / priorSpeed < 0.065
      )
        late = true;
      if (prev === PHASE.flight && l.phase === PHASE.landingPrep && input.left !== input.right) landing = "telemark";
      if (landing && l.phase === PHASE.landing && j.airborne && input.left && input.right) landing = "parallel";
      if (j.airborne && !tookOff) {
        tookOff = true;
        if (l.takeoffTimingS >= 0.14) events.push("good_takeoff");
        else if (l.takeoffTimingS <= 0.08) events.push(late ? "late_takeoff" : "bad_takeoff");
      }
      if (j.airborne && l.phase === PHASE.flight && l.flightTimeS > 0.75) {
        if (!stable && Math.abs(l.bodyAngleRad + 0.35) < 0.2) {
          stable = true;
          events.push("strong_flight");
        }
        if (!unstable && Math.abs(l.bodyAngleRad + 0.35) > 0.68) {
          unstable = true;
          events.push("unstable_flight");
        }
      }
      if (j.airborne && !long && frames % 10 === 0 && j.xM > hill.profile.takeoffXM + hill.kPointM * 0.7) {
        const d = landingArcLengthM(hill.profile, hill.profile.takeoffXM, Math.fround(j.xM), 1);
        if (d >= hill.kPointM * 1.12) {
          long = true;
          events.push("long_flight");
        }
      }
      if (!settled && l.finished) {
        settled = true;
        if ((l.distanceM > 0 || l.fallType !== 0) && Number.isFinite(l.points))
          result = {
            distanceM: l.distanceM,
            points: l.points,
            fell: l.fallType !== 0,
            savedLanding: l.fallType === 0 && l.distanceM > 0 && Math.max(...l.impact) + l.impactMean >= 45,
            ...(landing === "telemark" && l.landingPrepS < 0.22 ? {} : landing ? { landing } : {}),
          };
      }
    }
    return { events, result, tookOff };
  };
}
