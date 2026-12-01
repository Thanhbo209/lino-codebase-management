"use client";

import { useEffect, useRef } from "react";
import type { PointerEvent, ReactNode } from "react";

interface AuthCardProps {
  title: string;
  description: string;
  children: ReactNode;
}

const OFFSCREEN = -1000;
const EASING = 0.12; // 0-1. Lower = smoother and laggier

export function AuthCard({ title, description, children }: AuthCardProps) {
  const rootRef = useRef<HTMLElement>(null);
  const target = useRef({ x: OFFSCREEN, y: OFFSCREEN }); // where the cursor is
  const current = useRef({ x: OFFSCREEN, y: OFFSCREEN }); // where the glow is
  const rafId = useRef<number | null>(null);

  function render() {
    const el = rootRef.current;
    if (!el) return;

    const t = target.current;
    const c = current.current;

    // move 12% of the remaining distance each frame
    c.x += (t.x - c.x) * EASING;
    c.y += (t.y - c.y) * EASING;

    el.style.setProperty("--pointer-x", `${c.x}px`);
    el.style.setProperty("--pointer-y", `${c.y}px`);

    const settled = Math.abs(t.x - c.x) < 0.1 && Math.abs(t.y - c.y) < 0.1;
    rafId.current = settled ? null : requestAnimationFrame(render);
  }

  function startLoop() {
    if (rafId.current === null) {
      rafId.current = requestAnimationFrame(render);
    }
  }

  useEffect(() => {
    return () => {
      if (rafId.current !== null) cancelAnimationFrame(rafId.current);
    };
  }, []);

  function getLocalPoint(event: PointerEvent<HTMLElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  }

  function handlePointerEnter(event: PointerEvent<HTMLElement>) {
    if (event.pointerType === "touch") return;
    const point = getLocalPoint(event);
    target.current = point;
    current.current = { ...point }; // snap, so the glow doesn't fly in from offscreen
    event.currentTarget.dataset.active = "true";
    startLoop();
  }

  function handlePointerMove(event: PointerEvent<HTMLElement>) {
    if (event.pointerType === "touch") return;
    target.current = getLocalPoint(event);
    startLoop();
  }

  function handlePointerLeave(event: PointerEvent<HTMLElement>) {
    // don't teleport the glow away, just fade it out via CSS
    event.currentTarget.dataset.active = "false";
  }

  return (
    <main
      ref={rootRef}
      className="auth-grid-background flex min-h-svh items-center justify-center px-4 py-12 text-white"
      onPointerEnter={handlePointerEnter}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
    >
      <div className="w-full max-w-md">
        <section className="rounded-3xl border border-white/10 bg-card/80 p-6 text-card-foreground shadow-[0_0_0_1px_rgb(255_255_255/0.03),inset_0_1px_0_rgb(255_255_255/0.08),0_20px_40px_-12px_rgb(0_0_0/0.5)] backdrop-blur-xl sm:p-8">
          {" "}
          <div className="mb-6 space-y-1.5">
            <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
            <p className="text-sm text-muted-foreground">{description}</p>
          </div>
          {children}
        </section>
      </div>
    </main>
  );
}
