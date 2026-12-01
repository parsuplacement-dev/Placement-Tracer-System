"use client";

import { MotionConfig } from "motion/react";
import { useReducedMotionPreference } from "@/lib/hooks/use-reduced-motion-preference";

export function MotionPreferenceProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const reduceMotion = useReducedMotionPreference();

  return (
    <MotionConfig reducedMotion={reduceMotion ? "always" : "user"}>
      {children}
    </MotionConfig>
  );
}
