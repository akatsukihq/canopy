"use client";

import { useEffect, useRef, type ComponentProps } from "react";
import { cn } from "../lib/utils.ts";

const DEFAULT_IDLE_HIDE_DELAY_MS = 2500;

export function ScrollAwareHeader({
  className,
  idleHideDelayMs = DEFAULT_IDLE_HIDE_DELAY_MS,
  ...props
}: ComponentProps<"header"> & { idleHideDelayMs?: number }) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const header = ref.current;
    if (!header) return;

    function position() {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      return Math.max(0, Math.min(max, window.scrollY));
    }

    function topRevealThreshold() {
      return Math.min(24, header!.offsetHeight);
    }

    let previous = position();
    let distance = 0;
    let frame = 0;
    let idleTimer = 0;
    let hidden = false;
    let hovered = false;
    let disposed = false;

    function isInteracting() {
      return (
        hovered || header!.contains(document.activeElement) || Boolean(header!.querySelector('[aria-expanded="true"]'))
      );
    }

    function clearIdleTimer() {
      if (idleTimer) {
        window.clearTimeout(idleTimer);
        idleTimer = 0;
      }
    }

    // Scroll changes only this DOM attribute, never React state or children.
    function setHidden(next: boolean) {
      if (next) clearIdleTimer();
      if (hidden === next) return;
      hidden = next;
      header!.dataset.scrollHidden = String(next);
    }

    function scheduleIdleHide(reset = false) {
      if (disposed || hidden || idleHideDelayMs <= 0 || position() <= topRevealThreshold() || isInteracting()) {
        clearIdleTimer();
        return;
      }
      if (idleTimer && !reset) return;
      clearIdleTimer();
      idleTimer = window.setTimeout(() => {
        idleTimer = 0;
        if (!disposed && !hidden && position() > topRevealThreshold() && !isInteracting()) {
          distance = 0;
          setHidden(true);
        }
      }, idleHideDelayMs);
    }

    function onFocusIn() {
      distance = 0;
      clearIdleTimer();
      setHidden(false);
    }

    function onFocusOut(event: FocusEvent) {
      const nextTarget = event.relatedTarget as Node | null;
      if (nextTarget && header!.contains(nextTarget)) return;
      queueMicrotask(() => {
        scheduleIdleHide(true);
      });
    }

    function onPointerEnter(event: PointerEvent) {
      if (event.pointerType === "touch") return;
      hovered = true;
      clearIdleTimer();
    }

    function onPointerLeave(event: PointerEvent) {
      if (event.pointerType === "touch") return;
      hovered = false;
      scheduleIdleHide(true);
    }

    function update() {
      frame = 0;
      const current = position();
      const delta = current - previous;
      previous = current;
      if (!delta) return;
      distance = Math.sign(delta) === Math.sign(distance) ? distance + delta : delta;

      if (current <= topRevealThreshold() || isInteracting()) {
        distance = 0;
        setHidden(false);
        clearIdleTimer();
      } else if (distance >= 12) {
        setHidden(true);
        distance = 0;
      } else if (distance <= -10) {
        setHidden(false);
        distance = 0;
        scheduleIdleHide(true);
      } else if (!hidden) {
        scheduleIdleHide(delta < 0);
      }
    }

    function onScroll() {
      if (!frame) frame = requestAnimationFrame(update);
    }

    const observer = new MutationObserver(() => {
      if (isInteracting()) {
        clearIdleTimer();
      } else {
        scheduleIdleHide(true);
      }
    });
    observer.observe(header, {
      attributes: true,
      subtree: true,
      attributeFilter: ["aria-expanded"],
    });

    scheduleIdleHide();

    window.addEventListener("scroll", onScroll, { passive: true });
    header.addEventListener("focusin", onFocusIn);
    header.addEventListener("focusout", onFocusOut);
    header.addEventListener("pointerenter", onPointerEnter);
    header.addEventListener("pointerleave", onPointerLeave);
    return () => {
      disposed = true;
      window.removeEventListener("scroll", onScroll);
      header.removeEventListener("focusin", onFocusIn);
      header.removeEventListener("focusout", onFocusOut);
      header.removeEventListener("pointerenter", onPointerEnter);
      header.removeEventListener("pointerleave", onPointerLeave);
      observer.disconnect();
      cancelAnimationFrame(frame);
      clearIdleTimer();
      delete header.dataset.scrollHidden;
    };
  }, [idleHideDelayMs]);

  return (
    <header
      {...props}
      ref={ref}
      className={cn(
        "sticky top-0 z-50 translate-y-0 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] data-[scroll-hidden=true]:-translate-y-[calc(100%+1rem)] data-[scroll-hidden=true]:duration-[350ms] data-[scroll-hidden=true]:ease-[cubic-bezier(0.4,0,0.2,1)] data-[scroll-hidden=true]:focus-within:translate-y-0 motion-reduce:transition-none focus-within:transition-none",
        className,
      )}
    />
  );
}
