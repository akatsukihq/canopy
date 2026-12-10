"use client";

import { motion, useReducedMotion } from "motion/react";
import { useLayoutEffect, useRef, useState } from "react";

const EASE_OUT = [0.22, 1, 0.36, 1] as const;

/**
 * Smoothly animates horizontal width when a button's label changes
 * (e.g. "Bookmark" <-> "Bookmarked", "Save & share" <-> "Saved").
 * Measures natural width once per label change via useLayoutEffect (no ResizeObserver).
 */
export function AnimatedButtonLabel({ text }: { text: string }) {
  const reduced = useReducedMotion();
  const measureRef = useRef<HTMLSpanElement>(null);
  const [width, setWidth] = useState<number | "auto">("auto");
  const hasMounted = useRef(false);

  useLayoutEffect(() => {
    const el = measureRef.current;
    if (!el) return;
    const measured = Math.ceil(el.getBoundingClientRect().width);
    if (measured > 0) setWidth(measured);
    hasMounted.current = true;
  }, [text]);

  return (
    <motion.span
      animate={{ width }}
      className="relative inline-flex items-center overflow-hidden whitespace-nowrap align-middle"
      initial={false}
      transition={reduced || !hasMounted.current ? { duration: 0 } : { duration: 0.2, ease: EASE_OUT }}
    >
      <span className="inline-block whitespace-nowrap" ref={measureRef}>
        {text}
      </span>
    </motion.span>
  );
}
