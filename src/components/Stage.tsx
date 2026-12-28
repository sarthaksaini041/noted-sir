"use client";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Actor } from "@/lib/stage/actor";
import type { Act } from "@/lib/stage/creature";
import { forStage, type Box } from "@/lib/stage/raster";
import { Renderer, roomAt, type Motion, type Sculpture } from "@/lib/stage/renderer";

/** With `sent`, both sides show at once: `text` on the left, `sent` on the right, one of them angry. */
export type Scene = { text: string; heat: number; sent?: string; act?: Exclude<Act, "startled"> };
type Props = { scene: Scene; level: RefObject<number>; layout: string };

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
function step(t: number, start: number, end: number) {
  const x = clamp((t - start) / (end - start));
  return x * x * (3 - 2 * x);
}

/** Measure only when the counter or viewport changes. Leave the navigation clear on the result too. */
function arrange(root: HTMLElement, hole: Element, split: boolean, served: boolean) {
  const all = root.getBoundingClientRect();
  const area = hole.getBoundingClientRect();
  const inset = served ? document.querySelector("nav")!.offsetHeight : 0;
  const x = area.left - all.left;
  const y = (served ? 0 : area.top - all.top) + inset;
  const w = area.width, h = Math.max(1, area.height - inset);
  const box = (bx: number, by: number, bw: number, bh: number): Box => ({
    x: (x + bx * w) / all.width, y: (y + by * h) / all.height, w: (bw * w) / all.width, h: (bh * h) / all.height,
  });
  const wide = w > h * 1.4 && w >= 680;
  const words = !split
    ? [wide ? box(.06, .13, .44, .68) : box(.08, .065, .84, .26)]
    : wide
      ? [box(.04, .135, .215, .61), box(.735, .135, .225, .61)]
      : [box(.065, .069, .37, .255), box(.565, .069, .37, .255)];
  // FRAME in creature.ts gives the claws an extra tenth of the character's height below the counter.
  const above = Math.min(h * (wide ? 1 : .63), w * (wide ? .38 : .87));
  const height = above * 1.1;
  const width = Math.min(w, above * 1.42);
  const center = x + w * (split || !wide ? .5 : .745);
  const counter = y + h;
  return { words, center, counter, width, height, nav: y, screenW: all.width, screenH: all.height };
}

type Frame = ReturnType<typeof arrange>;
type Shot = Scene & { flip: boolean; served: boolean; call: boolean };
const moodOf = (s: Shot) => s.sent !== undefined ? 0 : s.heat > .45 ? 1 : -1;
const edgeOf = (mood: number) => .5 + .73 * mood;
const babble = (t: number) =>
  Math.abs(Math.sin(t * 7.3) * Math.sin(t * 3.1 + 1)) * (Math.sin(t * .9) > -.6 ? 1 : .15);

/** Positive displacement is the instant of contact, followed by one much smaller rebound. */
function impact(t: number) {
  return t < 0 || t > .46 ? 0 : Math.sin(t * 33) * Math.exp(-t * 9) * 1.48;
}

const skipEvents = ["pointerdown", "keydown", "input", "wheel", "touchstart", "click"] as const;

/** One clock for the jaws, the two pieces of type and the wall between them. */
function play(root: HTMLElement, cast: HTMLElement, level: Props["level"], fail: () => void) {
  const canvas = document.createElement("canvas");
  const body = document.createElement("canvas");
  const actor = document.createElement("button");
  const lip = document.createElement("div");
  const renderer = new Renderer(canvas);
  actor.className = "creature";
  actor.type = "button";
  actor.setAttribute("aria-label", "Poke the mascot");
  actor.append(body);
  lip.className = "counter-edge";
  root.append(canvas, lip);
  cast.append(actor);
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let acting: Act | undefined;
  let intensity = -1;
  let frame = 0, before = 0, time = 0, activeUntil = 0;
  let poseTime = 0, nextPose = 0, sleepAt = performance.now() + 90_000;
  let stopped = false, awake = false, onScreen = true, recording = false;
  let intro = !still.matches;
  let target: Shot;
  let shown: Shot | undefined;
  let ready: { tiles: Sculpture; shot: Shot } | undefined;
  let seat: Frame;
  let hole: Element;
  let pending = 0;
  let age = 0, ink = 1;
  let transfer: { from: number; started: number; center: number; counter: number; height: number } | undefined;
  let turn = 0, edge = intro ? 1.23 : .5, swing = 0, speed = 0, volume = 0;
  let center = 0, counter = 0, height = 0;
  const ceiling = Math.min(devicePixelRatio, matchMedia("(max-width: 700px)").matches ? 1.35 : 1.75);
  const floor = Math.min(ceiling, .65);
  let quality = ceiling;
  let samples = 0, missed = 0, smooth = 0;
  let redraw = true;
  let lag = 0;
  let lastTransform = "", lastLip = "";
  const eyes = { x: 0, y: 0, toX: 0, toY: 0 };
  const request = () => {
    if (!frame && !stopped && onScreen && !document.hidden) frame = requestAnimationFrame(tick);
  };
  // Keep only scene time. A sleeping tab must not skip the start of the next gesture.
  const wake = () => {
    activeUntil = Math.max(activeUntil, time + 1.6);
    request();
  };
  const creature = new Actor(body, wake);
  actor.onclick = () => {
    creature.poke();
    wake();
  };
  const skip = () => {
    if (!intro) return;
    intro = false;
    age = 2.5;
    request();
  };
  const input = () => {
    const now = performance.now();
    const asleep = now >= sleepAt;
    sleepAt = now + 90_000;
    skip();
    if (still.matches) return;
    activeUntil = Math.max(activeUntil, time + .6);
    if (asleep && target) update(target, true);
    else request();
  };
  const watch = (e: PointerEvent) => {
    if (!seat || still.matches) return;
    input();
    eyes.toX = 2 * clamp(.5 + (e.clientX - center) / seat.width) - 1;
    eyes.toY = 2 * clamp(.5 + (counter - height * .55 - e.clientY) / height) - 1;
  };
  const fit = () => {
    // Keep a native pixel for each letter on small screens, even if the model needs a softer render.
    const detail = Math.min(seat.screenW < 700 ? 1.2 : 1.4, Math.max(seat.screenW < 700 ? 1 : .85, quality));
    renderer.resize(Math.round(seat.screenW * detail), Math.round(seat.screenH * detail));
    redraw = true;
  };

  // Cue the actor on entry, even when two scene changes land between paints.
  // Repeat sustained actions only to update their heat, never to restart a gesture.
  function direct() {
    const hand = transfer ? time - transfer.started : Infinity;
    const cue = hand < .6 && target.act !== "smug" ? "swallow" : target.act ?? "idle";
    const changed = cue !== acting;
    const sustained = cue === "rage" || cue === "chew" || cue === "onCall";
    if (changed || (sustained && target.heat !== intensity)) {
      creature.act(cue, { heat: target.heat });
      intensity = target.heat;
      acting = cue;
      if (changed) actor.dataset.act = cue;
    }
    return hand;
  }

  function update(next: Shot, force = false) {
    const found = document.querySelector("[data-stage-hole]");
    if (!found || stopped) return;
    const previous = target;
    target = next;
    if (hole !== found) {
      if (hole) observer.unobserve(hole);
      hole = found;
      observer.observe(hole);
      force = true;
    }
    if (next.flip || next.served || next.sent === undefined || (previous && next.text !== previous.text)) skip();
    if (still.matches || next.flip || previous?.call || next.flip !== previous?.flip || !next.served) transfer = undefined;
    else if (!previous.served && shown) transfer = { from: edge, started: time, center, counter, height };
    if (document.hidden) return;
    // An automatic example only needs one paint when its new lettering is ready.
    const example = !force && next.sent !== undefined && previous?.sent !== undefined &&
      next.flip === previous.flip && next.text !== previous.text;
    if (example && (!onScreen || performance.now() >= sleepAt - 1000)) return;
    recording = !!document.querySelector('[data-phase="recording"]');
    direct();
    if (!example) wake();
    const place = arrange(root, hole, next.sent !== undefined, next.served);
    const resized = !seat || seat.width !== place.width || seat.height !== place.height ||
      seat.screenW !== place.screenW || seat.screenH !== place.screenH;
    if (!force && !resized && seat.center === place.center && seat.counter === place.counter &&
        previous.text === next.text && previous.sent === next.sent && previous.flip === next.flip &&
        previous.served === next.served && (previous.heat > .45) === (next.heat > .45)) return;
    seat = place;
    // A taller dock can arrive before the spring catches up. Keep the claws in
    // its top padding, out of the heading and the hit area of the controls.
    cast.style.clipPath = next.served ? "" : `inset(0 0 ${Math.max(0, seat.screenH - seat.counter - 37)}px)`;
    if (resized) {
      actor.style.width = `${seat.width}px`;
      actor.style.height = `${seat.height}px`;
      fit();
    }
    if (!height || still.matches) ({ center, counter, height } = seat);
    const angry = next.heat > .45;
    const parts = [{ text: next.text, box: seat.words[0], angry }];
    if (next.sent !== undefined) parts.push({ text: next.sent, box: seat.words[1], angry: !angry });
    const id = ++pending;
    ready = undefined;
    // Match live letter tiles to the actual drawing buffer. Avoid computing
    // a supersampled version of a syllable that will be gone on the next key.
    const live = !next.served && next.sent === undefined;
    const detail = live ? Math.min(1700, Math.max(900, seat.screenW, seat.screenH)) : seat.screenW < 700 ? 1536 : 1700;
    void renderer.sculpt(parts, detail, next.served && !next.flip).then((tiles) => {
      if (stopped || !tiles.length) return;
      // Show a completed prefix while a longer one is in progress. Otherwise
      // a fast typist can outrun every tile until they stop typing.
      if (id !== pending && !(live && !target.served && target.sent === undefined &&
        target.flip === next.flip && target.call === next.call && target.text.startsWith(next.text))) return;
      ready = { tiles, shot: next };
      if (example) request();
      else wake();
    }, () => { if (!stopped) fail(); });
  }

  function drawActor(pivot: number, chew: number, reduced: boolean, resting = false) {
    const voice = reduced ? .55 : babble(poseTime);
    if (redraw) creature.resize(Math.round(seat.width * quality), Math.round(seat.height * quality));
    const drawn = creature.draw({
      mood: Math.max(-1.1, Math.min(1.1, swing)),
      yell: target.call ? volume : Math.min(1, Math.max(volume * 1.15, voice * .82, chew)),
      talk: target.call ? 0 : Math.max(voice, chew), time: poseTime,
      look: [eyes.x, eyes.y], flip: pivot >= .5, turn: pivot, still: reduced, opening: intro, resting,
    });
    redraw = false;
    if (drawn && !awake) {
      awake = true;
      actor.dataset.awake = "";
      inView.observe(actor);
    }
  }

  function tick(now: number) {
    frame = 0;
    if (stopped || document.hidden || !onScreen || !seat) return;
    const reduced = still.matches;
    const live = target.call || recording || acting === "chew" || acting === "listen";
    const idle = !reduced && !live && !intro && !transfer && !ready && time >= activeUntil;
    if (idle && now + 1 < nextPose) return request();
    const elapsed = before ? Math.max(0, now - before) : 0;
    const dt = Math.min(elapsed, 64) * .001;
    before = now;
    // Advance the same pose clock at both rates. Leave room time frozen while
    // its canvas rests, so the lettering resumes exactly where it stopped.
    poseTime += dt;
    if (idle) {
      if (!awake || now >= sleepAt) {
        before = nextPose = 0;
        return;
      }
      const interval = 1000 / 30;
      nextPose = Math.max(now, (nextPose || now) + interval);
      drawActor(Number(target.flip), 0, false, now >= sleepAt - 1000);
      request();
      return;
    }
    time += dt;
    const ease = (rate: number) => reduced ? 1 : 1 - Math.exp(-rate * dt);
    if (awake && !nextPose && elapsed > 0 && !reduced) {
      // One late task shouldn't soften the picture. Count dropped frames across
      // short windows and recover more slowly, so the backing buffers don't flap.
      lag = Math.max(lag - 1, elapsed > 85 ? 12 : 0);
      if (elapsed > 22) missed++;
      if (++samples === 18 || (lag && missed >= 4)) {
        smooth = missed === 0 ? smooth + samples : 0;
        const next = missed >= 4 ? Math.max(floor, quality * (lag ? .78 : .91))
          : smooth >= 144 ? Math.min(ceiling, quality + .08) : quality;
        samples = missed = 0;
        if (next !== quality) {
          quality = next;
          smooth = 0;
          fit();
        }
      }
    }
    nextPose = 0;
    if (reduced) {
      skip();
      transfer = undefined;
    }
    // Keep the current angle if another tap reverses the turn.
    turn = reduced ? Number(target.flip) : clamp(turn + (target.flip ? 1 : -1) * dt / .44);
    // Lead the words with the heads.
    const yaw = step(turn, .18, 1);
    const pivot = step(turn, 0, .82);
    const flip = yaw >= .5;
    // Time the gulp from the arrival of the answer, independently of the previous frame.
    const hand = direct();
    const taking = hand < .19;
    // A change of speaker can cross the seam before the next tile arrives.
    // Swap at zero opacity, then bring the words back on their own colour.
    // Edits within the same room stay at full strength throughout.
    const mood = moodOf(target);
    const changing = shown && shown.flip === target.flip && moodOf(shown) !== mood;
    if (reduced || transfer || shown?.flip !== target.flip) ink = 1;
    else if (changing) ink = Math.max(0, ink - dt / .075);
    else if (mood * (edge - .5) >= 0) ink = Math.min(1, ink + dt / .1);
    if (ready && target.flip === flip && !taking && (!changing || !ink || reduced || transfer)) {
      if (!shown || shown.served !== ready.shot.served || shown.flip !== ready.shot.flip) age = -dt;
      shown = ready.shot;
      renderer.show(ready.tiles);
      ready = undefined;
      root.dataset.words = "";
    }
    if (shown) age += dt;
    if (intro && age > 1.32) intro = false;
    const heat = target.heat;
    const beat = reduced ? 3.2 : time;
    const bite = intro ? step(age, .34, .61) : step(hand, 0, .19);
    const spit = intro ? step(age, .61, .98) : step(hand, .21, .48);
    const chew = bite * (1 - spit);
    // On the phone the beast plays the other person, even in a cooling room.
    let aim: number = target.call ? 1 : mood;
    if (intro) {
      aim = .32 * (1 - bite) - .32 * chew;
      edge = mix(1.23, .5, step(age, .38, .85)) - .04 * impact(age - .85);
    } else if (transfer) {
      edge = mix(transfer.from, edgeOf(mood), step(hand, .09, .45));
      if (taking && shown) aim = moodOf(shown);
      if (hand >= .74) transfer = undefined;
    } else edge = mix(edge, edgeOf(mood), ease(8));

    if (reduced) { swing = aim; speed = 0; }
    else {
      // Substep the spring on a slow frame so an overshoot never grows into a wobble.
      for (let left = dt; left > 0; left -= .016) {
        const slice = Math.min(.016, left);
        speed += ((aim - swing) * 125 - speed * 16) * slice;
        swing += speed * slice;
      }
    }
    const follow = ease(10);
    const cross = transfer ? step(hand, 0, .38) : follow;
    center = mix(transfer?.center ?? center, seat.center, cross);
    counter = mix(transfer?.counter ?? counter, seat.counter, cross);
    height = mix(transfer?.height ?? height, seat.height, cross);
    eyes.x = mix(eyes.x, reduced ? 0 : eyes.toX, follow);
    eyes.y = mix(eyes.y, reduced ? 0 : eyes.toY, follow);
    volume = mix(volume, reduced ? 0 : clamp(level.current), ease(18));
    const look: [number, number] = [eyes.x, eyes.y];
    drawActor(pivot, chew, reduced);
    const scale = height / seat.height;
    const sx = scale * (1 + .054 * chew);
    const sy = scale * (1 - .055 * chew);
    const transform = `translate(${center - seat.width / 2}px, ${counter - seat.height / 1.1}px) scale(${sx}, ${sy})`;

    const lipTransform = `translateY(${counter}px)`;
    if (lastTransform !== transform) actor.style.transform = lastTransform = transform;
    if (lastLip !== lipTransform) lip.style.transform = lastLip = lipTransform;

    const words: Motion[] = [];
    let kick = 0;
    for (let i = 0; shown && i < (shown.sent === undefined ? 1 : 2); i++) {
      const hot = i === 0 ? shown.heat > .45 : shown.heat <= .45;
      // Keep each phrase in its own space through the bite and turn.
      // Reversing a turn simply runs the same visibility curve backwards.
      let opacity = shown.flip === flip ? ink * Math.abs(Math.cos(Math.PI * yaw)) : 0;
      let dent = 0;
      if (intro) {
        if (!hot) opacity *= spit;
        dent = hot ? impact(age - .16) : .52 * impact(age - .98);
      } else if (transfer) {
        opacity *= shown.served ? spit : 1 - bite;
        dent = .47 * impact(hand - .48);
      }
      kick += dent * (hot ? 1 : -.4);
      words.push({ opacity, dent });
    }
    renderer.draw({
      edge, angry: mood === 1 ? heat : .98, calm: mood === -1 ? heat : .03,
      light: [center / seat.screenW, height / (1.1 * seat.screenH), seat.nav / seat.screenH],
      turn: yaw, view: look, counter: counter / seat.screenH, level: volume, kick, time: beat, words,
    });
    if (!root.hasAttribute("data-ready")) root.dataset.ready = "";
    const room = roomAt(transfer ? .45 + .5 * (edge - .5) : heat).toFixed(2);
    const style = document.documentElement.style;
    if (style.getPropertyValue("--room") !== room) style.setProperty("--room", room);

    if (reduced) before = 0;
    else request();
  }

  const observer = new ResizeObserver(() => {
    if (target) update(target);
  });
  observer.observe(root);
  const visibility = () => {
    cancelAnimationFrame(frame);
    frame = before = nextPose = samples = missed = smooth = 0;
    if (onScreen && !document.hidden && target) update(target, true);
  };
  const inView = new IntersectionObserver((entries) => {
    const visible = entries[entries.length - 1].isIntersecting;
    if (onScreen === visible) return;
    onScreen = visible;
    visibility();
  });
  document.addEventListener("visibilitychange", visibility);
  still.addEventListener("change", wake);
  for (const event of skipEvents) addEventListener(event, input, { capture: true, passive: true });
  addEventListener("pointermove", watch, { passive: true });
  canvas.addEventListener("webglcontextlost", fail);
  body.addEventListener("webglcontextlost", fail);
  return {
    update,
    dispose() {
      stopped = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      inView.disconnect();
      document.removeEventListener("visibilitychange", visibility);
      still.removeEventListener("change", wake);
      for (const event of skipEvents) removeEventListener(event, input, true);
      removeEventListener("pointermove", watch);
      canvas.removeEventListener("webglcontextlost", fail);
      body.removeEventListener("webglcontextlost", fail);
      renderer.dispose();
      creature.dispose();
      canvas.remove();
      lip.remove();
      actor.remove();
      cast.style.removeProperty("clip-path");
      document.documentElement.style.removeProperty("--room");
    },
  };
}

export function Stage({ scene, level, layout }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const cast = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLDivElement>(null);
  const engine = useRef<ReturnType<typeof play> | null>(null);
  const [plain, setPlain] = useState(false);
  const text = forStage(scene.text) || "…";
  const sent = scene.sent === undefined ? undefined : forStage(scene.sent);
  const flip = layout.startsWith("decode");
  const served = layout.endsWith("served");
  const call = layout === "call-open";

  // The counter can grow with a resized textarea, an error, or a long recipient.
  // Give the plain type the same space between nav and counter as the sculpture.
  useLayoutEffect(() => {
    const box = words.current;
    const hole = document.querySelector<HTMLElement>("[data-stage-hole]");
    const nav = document.querySelector("nav");
    if (!plain || !box || !hole || !nav) return;
    const fit = () => {
      box.style.top = `${nav.offsetHeight}px`;
      box.style.width = `${hole.offsetWidth}px`;
      box.style.height = `${Math.max(0, hole.offsetHeight - (served ? nav.offsetHeight : 0))}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(hole);
    observer.observe(nav);
    return () => observer.disconnect();
  }, [plain, layout, served]);

  useEffect(() => {
    if (plain) return;
    try {
      engine.current = play(host.current!, cast.current!, level, () => setPlain(true));
    } catch {
      setPlain(true);
    }
    return () => {
      engine.current?.dispose();
      engine.current = null;
    };
  }, [level, plain]);

  useEffect(() => {
    engine.current?.update({ text, sent, heat: scene.heat, act: scene.act, flip, served, call });
  }, [text, sent, scene.heat, scene.act, flip, served, call, level]);

  return (
    <>
      <div ref={host} className="stage" data-served={served} aria-hidden="true">
        {plain && (
          <div className="stage-plain" data-split={sent !== undefined} data-hot={scene.heat > .45}>
            <div ref={words}>
              <p>{text}</p>
              {sent !== undefined && <p>{sent}</p>}
            </div>
          </div>
        )}
      </div>
      <div ref={cast} className="cast" data-front={!served} />
    </>
  );
}
