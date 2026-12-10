"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";

const EASE = [0.22, 1, 0.36, 1] as const;

/**
 * Smoothly animates container height across discrete state transitions
 * without ResizeObservers or transform-stretching text.
 */
export function SmoothHeight({
  watchKey,
  children,
  className,
  duration = 0.28,
}: {
  watchKey: string | number;
  children: ReactNode;
  className?: string;
  duration?: number;
}) {
  const reduced = useReducedMotion();
  const outerRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const lastKeyRef = useRef(watchKey);
  const [height, setHeight] = useState<number | "auto">("auto");

  useLayoutEffect(() => {
    if (reduced) {
      setHeight("auto");
      lastKeyRef.current = watchKey;
      return;
    }
    if (lastKeyRef.current === watchKey) return;
    lastKeyRef.current = watchKey;

    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;

    const currentHeight = outer.getBoundingClientRect().height;
    const nextHeight = inner.scrollHeight;
    if (Math.abs(nextHeight - currentHeight) < 1) return;

    setHeight(currentHeight);
    const frame = window.requestAnimationFrame(() => {
      setHeight(nextHeight);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [reduced, watchKey]);

  return (
    <motion.div
      ref={outerRef}
      animate={reduced || height === "auto" ? { height: "auto" } : { height }}
      className={className ? `overflow-hidden ${className}` : "overflow-hidden"}
      initial={false}
      onAnimationComplete={() => {
        if (height !== "auto") setHeight("auto");
      }}
      transition={{ duration, ease: EASE }}
    >
      <div ref={innerRef}>{children}</div>
    </motion.div>
  );
}
