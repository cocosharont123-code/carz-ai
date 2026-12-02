"use client";

import { useMotionValue, useAnimationFrame, useReducedMotion } from "motion/react";
import { VoiceOrb } from "@/components/ui/voice-orb";

/**
 * The orb, fed by the live conversation.
 *
 * VoiceOrb takes either an AnalyserNode or a MotionValue, and the
 * ElevenLabs SDK does not hand out its analyser -- it meters both ends
 * itself. So this reads that meter once a frame and writes a MotionValue,
 * which is exactly what the component's own note means by "a MotionValue
 * avoids React render loops": the number never touches React state, so
 * nothing re-renders while someone is talking.
 *
 * Colours are the app's, not the component's default orange and green:
 * §7 and the rest of this screen are black, charcoal and white.
 */
const MONOCHROME = ["#f4f4f5", "#ffffff", "#2a2a2e"] as const;

export function VoiceOrbLive({ level, size = 132 }: { level: () => number; size?: number }) {
  const activity = useMotionValue(0);
  const reduced = useReducedMotion();

  useAnimationFrame(() => {
    if (reduced) {
      activity.set(0);
      return;
    }
    const next = level();
    // Eased towards the reading rather than snapped to it: the meter is
    // noisy at speech frequencies and the orb would jitter.
    activity.set(activity.get() + (next - activity.get()) * 0.25);
  });

  return (
    <VoiceOrb
      activity={activity}
      colors={MONOCHROME}
      aria-label="CarzBot is listening"
      style={{ width: size, height: size }}
      className="w-auto"
    />
  );
}
