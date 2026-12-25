"use client";
import { useEffect, useRef, useState, type RefObject } from "react";
import type { Creature } from "@/lib/stage/creature";
import { forStage, type Box } from "@/lib/stage/raster";
import { Renderer, roomAt } from "@/lib/stage/renderer";

/** With `sent`, both sides show at once: `text` on the left, `sent` on the right, one of them angry. */
export type Scene = { text: string; heat: number; sent?: string };

/** Keep in step with FRAME in creature.ts. */
const OVERHANG = 0.1;

type Place = { left: number; top: number; width: number; height: number };

/** The layout leaves an empty element for the show. Words go above the mascot, or on both sides when it is split. */
function arrange(host: HTMLElement, split: boolean) {
  const all = host.getBoundingClientRect();
  const hole = document.querySelector("[data-stage-hole]")?.getBoundingClientRect() ?? all;
  const [x, y, w, h] = [hole.left - all.left, hole.top + scrollY, hole.width, hole.height];
  const box = (bx: number, by: number, bw: number, bh: number): Box => ({
    x: (x + bx * w) / all.width, y: (y + by * h) / all.height, w: (bw * w) / all.width, h: (bh * h) / all.height,
  });
  const wide = w > h * 1.25;
  const words = !split
    ? [wide ? box(0.05, 0.14, 0.46, 0.72) : box(0.09, 0.15, 0.82, 0.26)]
    : wide
      ? [box(0.035, 0.14, 0.23, 0.6), box(0.735, 0.14, 0.23, 0.6)]
      : [box(0.05, 0.05, 0.4, 0.3), box(0.55, 0.05, 0.4, 0.3)];
  const height = Math.min(h * (wide ? 0.98 : 0.62), w * 1.1);
  const width = Math.min(w, height * 1.5);
  // The claws hang over the edge of the counter, so the picture is a little taller than its place.
  return { words, creature: { left: split || !wide ? x + (w - width) / 2 : x + w * 0.76 - width / 2, top: y + h - height, width, height: height * (1 + OVERHANG) } as Place };
}

/** Something between shouting and breathing, for when the microphone is not driving the mouth. */
const babble = (t: number) =>
  Math.abs(Math.sin(t * 7.3) * Math.sin(t * 3.1 + 1)) * (Math.sin(t * 0.9) > -0.6 ? 1 : 0.15);

/** The show behind the page: sculpted words, and the mascot that says them. */
export function Stage({ scene, level, layout }: { scene: Scene; level: RefObject<number>; layout: string }) {
  const host = useRef<HTMLDivElement>(null);
  const cast = useRef<HTMLDivElement>(null);
  const engine = useRef<Renderer | null>(null);
  const seat = useRef<(place: Place) => void>(() => {});
  const split = scene.sent !== undefined;
  const angry = scene.heat > 0.45;
  const flip = layout.startsWith("decode");
  const mood = split ? 0 : angry ? 1 : -1;
  const target = useRef({ heat: scene.heat, mood, flip });
  target.current = { heat: scene.heat, mood, flip };
  const pose = useRef({ edge: 0.5, angry: 0.98, calm: 0.03, level: 0, gone: 1, goneTo: 1, next: null as null | (() => void) });
  const lastRoom = useRef("");
  const [plain, setPlain] = useState(false);
  const [size, setSize] = useState(0);

  useEffect(() => {
    const root = host.current!;
    const canvas = document.createElement("canvas");
    const body = document.createElement("canvas");
    body.className = "creature";
    root.append(canvas);
    cast.current!.append(body);
    let renderer: Renderer;
    let creature: Creature | null = null;
    let over = false;
    try {
      renderer = new Renderer(canvas);
    } catch (error) {
      console.warn("The show is off:", error);
      canvas.remove();
      body.remove();
      setPlain(true);
      return;
    }
    engine.current = renderer;
    renderer.empty();
    root.setAttribute("data-ready", "");
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    const sharp = Math.min(devicePixelRatio, 1.25);
    let place: Place | null = null;
    let quality = Math.min(devicePixelRatio, 2);
    const fitBody = () => {
      if (place) creature?.resize(Math.round(place.width * quality), Math.round(place.height * quality));
    };
    seat.current = (to) => {
      const from = place;
      place = to;
      for (const key of ["left", "top", "width", "height"] as const) body.style[key] = `${to[key]}px`;
      fitBody();
      if (!from?.height || !to.height || still.matches) return;
      const dx = from.left + from.width / 2 - to.left - to.width / 2;
      const dy = from.top + from.height - to.top - to.height;
      if (dx || dy || from.height !== to.height)
        body.animate(
          [{ transform: `translate(${dx}px, ${dy}px) scale(${from.height / to.height})` }, { transform: "none" }],
          { duration: 650, easing: "cubic-bezier(0.16, 1, 0.3, 1)" },
        );
    };

    const eyes = { x: 0, y: 0, toX: 0, toY: 0 };
    const watch = (e: PointerEvent) => {
      const box = body.getBoundingClientRect();
      eyes.toX = Math.max(-1, Math.min(1, ((e.clientX - box.left) / box.width - 0.5) * 1.6));
      eyes.toY = Math.max(-1, Math.min(1, (0.5 - (e.clientY - box.top) / box.height) * 1.6));
    };
    addEventListener("pointermove", watch, { passive: true });

    let swing = target.current.mood as number;
    let speed = 0;
    let frame = 0;
    let slow = 0;
    let before = performance.now();
    const tick = (now: number) => {
      const passed = now - before;
      const dt = Math.min(0.05, passed / 1000);
      before = now;
      const p = pose.current;
      const { heat, mood, flip } = target.current;
      const ease = (rate: number) => (still.matches ? 1 : 1 - Math.exp(-dt * rate));
      // One room floods the other from the side its head is on. Only the visible room follows the exact score.
      const hot = heat > 0.45;
      const edge = mood === 0 ? 0.5 : hot ? 1.1 : -0.1;
      p.edge += (edge - p.edge) * ease(6);
      p.angry += ((mood && hot ? heat : 0.98) - p.angry) * ease(6);
      p.calm += ((mood && !hot ? heat : 0.03) - p.calm) * ease(6);
      p.level += ((still.matches ? 0 : level.current) - p.level) * ease(18);
      p.gone += (p.goneTo - p.gone) * ease(p.goneTo ? 22 : 9);
      if (p.goneTo && p.gone > 0.96 && p.next) {
        p.next();
        p.next = null;
        p.goneTo = 0;
      }
      // The heads trade places on a spring, so they overshoot a little.
      if (still.matches) swing = mood;
      else {
        speed += ((mood - swing) * 95 - speed * 12) * dt;
        swing += speed * dt;
      }
      eyes.x += (eyes.toX - eyes.x) * ease(8);
      eyes.y += (eyes.toY - eyes.y) * ease(8);
      const time = still.matches ? 3.2 : now / 1000;
      const noise = still.matches ? 0.6 : babble(time);
      renderer.draw({ edge: p.edge, angry: p.angry, calm: p.calm, flip, level: p.level, gone: p.gone, time });
      const drawn = creature?.draw({
        mood: Math.max(-1.12, Math.min(1.12, swing)),
        yell: Math.min(1, Math.max(p.level * 1.15, noise * 0.8)),
        talk: noise,
        time: time % 1000,
        look: [eyes.x, eyes.y],
        flip,
      });
      if (drawn) body.dataset.awake = "";
      // Slower graphics chips get a softer mascot instead of a stuttering one.
      if (drawn && passed < 400) slow = slow * 0.98 + passed * 0.02;
      if (slow > 27 && quality > 0.75) {
        quality = Math.max(0.75, quality * 0.85);
        slow = 10;
        fitBody();
      }
      document.documentElement.style.setProperty("--room", roomAt(hot ? 1 : heat).toFixed(3));
      frame = requestAnimationFrame(tick);
    };
    const fit = () => {
      const box = root.getBoundingClientRect();
      renderer.resize(Math.round(box.width * sharp), Math.round(box.height * sharp));
    };
    fit();
    frame = requestAnimationFrame(tick);
    // The page works without the mascot, so its code and model load after everything else.
    import("@/lib/stage/creature")
      .then(({ Creature }) => {
        if (over) return;
        creature = new Creature(body);
        fitBody();
      })
      .catch((error) => console.warn("The mascot is off:", error));
    let wait: ReturnType<typeof setTimeout>;
    let seen = `${root.clientWidth}x${root.clientHeight}`;
    const observer = new ResizeObserver(() => {
      const now = `${root.clientWidth}x${root.clientHeight}`;
      if (now === seen) return;
      seen = now;
      fit();
      clearTimeout(wait);
      wait = setTimeout(() => setSize((n) => n + 1), 180);
    });
    observer.observe(root);
    return () => {
      over = true;
      cancelAnimationFrame(frame);
      clearTimeout(wait);
      observer.disconnect();
      removeEventListener("pointermove", watch);
      renderer.dispose();
      creature?.dispose();
      canvas.remove();
      body.remove();
      engine.current = null;
      seat.current = () => {};
    };
  }, [level]);

  // The counter grows when a field appears on it. The mascot has to move up with its edge.
  useEffect(() => {
    const hole = document.querySelector("[data-stage-hole]");
    if (!hole) return;
    let seen = "";
    let wait: ReturnType<typeof setTimeout>;
    const observer = new ResizeObserver(() => {
      const now = `${hole.clientWidth}x${hole.clientHeight}`;
      if (seen && seen !== now) {
        clearTimeout(wait);
        wait = setTimeout(() => setSize((n) => n + 1), 60);
      }
      seen = now;
    });
    observer.observe(hole);
    return () => {
      clearTimeout(wait);
      observer.disconnect();
    };
  }, [layout, scene]);

  const text = forStage(scene.text);
  const sent = scene.sent;
  useEffect(() => {
    const { words, creature } = arrange(host.current!, sent !== undefined);
    seat.current(creature);
    const renderer = engine.current;
    if (!renderer || !text) return;
    let current = true;
    // Words made for the other room or another place should not linger there.
    const room = `${layout} ${mood} ${size}`;
    if (lastRoom.current !== room) pose.current.goneTo = 1;
    lastRoom.current = room;
    const parts = [{ text, box: words[0], angry }];
    if (sent !== undefined) parts.push({ text: sent, box: words[1], angry: !angry });
    void renderer.sculpt(parts, innerWidth < 700 ? 1000 : 1280).then((sculpture) => {
      if (!current) return;
      pose.current.next = () => {
        renderer.show(sculpture);
        host.current?.setAttribute("data-words", "");
      };
      pose.current.goneTo = 1;
    });
    return () => {
      current = false;
    };
  }, [text, sent, angry, mood, layout, size]);

  return (
    <>
    <div ref={host} className="stage" aria-hidden="true">
      {plain && (
        <p className="stage-plain" style={{ "--room": roomAt(scene.heat) } as React.CSSProperties}>
          {text}
        </p>
      )}
    </div>
    <div ref={cast} className="cast" data-front={layout.endsWith("open")} aria-hidden="true" />
    </>
  );
}
