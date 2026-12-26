import type { Raster } from "./raster";

function random(seed: number) {
  let s = seed;
  return () => {
    s = Math.imul(s ^ (s >>> 15), s | 1);
    s ^= s + Math.imul(s ^ (s >>> 7), s | 61);
    return ((s ^ (s >>> 14)) >>> 0) / 4294967296;
  };
}

/** Small binomial blur for smooth edges. Safari has no canvas filters, so both blurs run on plain arrays. */
function soften(f: Float32Array, W: number, H: number, passes: number) {
  const t = new Float32Array(f.length);
  for (let k = 0; k < passes; k++) {
    for (let y = 0; y < H; y++)
      for (let x = 0, i = y * W; x < W; x++, i++) t[i] = (f[i - (x > 0 ? 1 : 0)] + 2 * f[i] + f[i + (x < W - 1 ? 1 : 0)]) / 4;
    for (let y = 0; y < H; y++) {
      const up = y > 0 ? W : 0;
      const down = y < H - 1 ? W : 0;
      for (let x = 0, i = y * W; x < W; x++, i++) f[i] = (t[i - up] + 2 * t[i] + t[i + down]) / 4;
    }
  }
  return f;
}
/** Wide blur in constant time per pixel: three running averages come close to a Gaussian. */
function blur(f: Float32Array, W: number, H: number, sigma: number) {
  const r = Math.max(1, Math.round(sigma));
  const t = new Float32Array(f.length);
  const run = (from: Float32Array, to: Float32Array, lines: number, length: number, line: number, step: number) => {
    for (let l = 0; l < lines; l++) {
      const o = l * line;
      let sum = from[o] * (r + 1);
      for (let i = 1; i <= r; i++) sum += from[o + Math.min(i, length - 1) * step];
      for (let i = 0; i < length; i++) {
        to[o + i * step] = sum / (2 * r + 1);
        sum += from[o + Math.min(i + r + 1, length - 1) * step] - from[o + Math.max(i - r, 0) * step];
      }
    }
  };
  for (let k = 0; k < 3; k++) {
    run(f, t, H, W, W, 1);
    run(t, f, W, H, 1, W);
  }
  return f;
}

/** Squared distance to the nearest seed pixel (Felzenszwalb and Huttenlocher). */
function distance(W: number, H: number, isSeed: (i: number) => boolean) {
  const FAR = 1e9;
  const n = Math.max(W, H);
  const f = new Float32Array(W * H);
  const v = new Int32Array(n);
  const z = new Float32Array(n + 1);
  const g = new Float32Array(n);
  for (let i = 0; i < f.length; i++) f[i] = isSeed(i) ? 0 : FAR;
  const pass = (from: number, step: number, length: number) => {
    let k = 0;
    for (let q = 0; q < length; q++) g[q] = f[from + q * step];
    v[0] = 0;
    z[0] = -FAR;
    z[1] = FAR;
    for (let q = 1; q < length; q++) {
      let s: number;
      do {
        const r = v[k];
        s = (g[q] + q * q - g[r] - r * r) / (2 * q - 2 * r);
      } while (s <= z[k] && --k > -1);
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = FAR;
    }
    k = 0;
    for (let q = 0; q < length; q++) {
      while (z[k + 1] < q) k++;
      const r = v[k];
      f[from + q * step] = (q - r) * (q - r) + g[r];
    }
  };
  for (let x = 0; x < W; x++) pass(x, W, H);
  for (let y = 0; y < H; y++) pass(y * W, 1, W);
  return f;
}

function signedDistance(a: Float32Array, W: number, H: number, passes: number) {
  const inside = distance(W, H, (i) => a[i] < 0.5);
  const outside = distance(W, H, (i) => a[i] >= 0.5);
  const d = new Float32Array(W * H);
  for (let i = 0; i < d.length; i++) {
    const far = a[i] >= 0.5 ? 0.5 - Math.sqrt(inside[i]) : Math.sqrt(outside[i]) - 0.5;
    d[i] = Math.abs(far) <= 0.6 ? 0.5 - a[i] : far;
  }
  return soften(d, W, H, passes);
}

/** Air pressure: solves a membrane pinned at the outline, on a half-size grid. */
function inflate(a: Float32Array, W: number, H: number) {
  const w = W >> 1;
  const h = H >> 1;
  const mask = new Float32Array(w * h);
  const u = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) mask[y * w + x] = a[y * 2 * W + x * 2];
  for (let k = 0; k < 70; k++)
    for (let colour = 0; colour < 2; colour++)
      for (let y = 1; y < h - 1; y++)
        for (let x = 1 + ((y + colour) & 1), i = y * w + x; x < w - 1; x += 2, i += 2)
          if (mask[i] > 0.02)
            u[i] = mask[i] * (u[i] + 1.85 * ((u[i - 1] + u[i + 1] + u[i - w] + u[i + w] + 1) / 4 - u[i]));
  for (let i = 0; i < u.length; i++) u[i] = Math.sqrt(Math.max(0, u[i])) * 2;
  return { height: soften(u, w, h, 3), w, h };
}

type Point = { x: number; y: number; nx: number; ny: number; corner: number; k: number };

/** Grows curved, barbed blades out of the letters, longest at the outer edges, the way metal bands draw their logos. */
function addThorns(a: Float32Array, W: number, H: number, s: number, text: string, indic: boolean) {
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#fff";
  const blurred = blur(a.slice(), W, H, s * 0.025);
  let seed = 7;
  for (const c of text) seed = (seed * 31 + c.codePointAt(0)!) | 0;
  const rand = random(seed);

  const points: Point[] = [];
  let [left, right, top, bottom] = [W, 0, H, 0];
  for (let y = 3; y < H - 3; y += 2)
    for (let x = 3; x < W - 3; x += 2) {
      const i = y * W + x;
      if (a[i] < 0.5 || (a[i - 2] >= 0.5 && a[i + 2] >= 0.5 && a[i - 2 * W] >= 0.5 && a[i + 2 * W] >= 0.5)) continue;
      const gx = blurred[i - 2] - blurred[i + 2];
      const gy = blurred[i - 2 * W] - blurred[i + 2 * W];
      const m = Math.hypot(gx, gy);
      if (m < 0.004) continue;
      points.push({ x, y, nx: gx / m, ny: gy / m, corner: 1 - blurred[i], k: rand() });
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  const rank = (p: Point) => p.corner * 1.6 + p.k * 0.5 + Math.abs(p.ny) * 0.25;
  points.sort((p, q) => rank(q) - rank(p));
  const cx = (left + right) / 2;

  const blade = (x: number, y: number, ax: number, ay: number, length: number, w: number, bend: number, barbs: number) => {
    const [tx, ty] = [-ay, ax];
    const ex = x + ax * length + tx * length * bend;
    const ey = y + ay * length + ty * length * bend;
    const mx = x + ax * length * 0.52 - tx * length * bend * 0.22;
    const my = y + ay * length * 0.52 - ty * length * bend * 0.22;
    ctx.beginPath();
    ctx.moveTo(x - ax * w * 1.2 + tx * w, y - ay * w * 1.2 + ty * w);
    ctx.quadraticCurveTo(mx + tx * w * 0.36, my + ty * w * 0.36, ex, ey);
    ctx.quadraticCurveTo(mx - tx * w * 0.36, my - ty * w * 0.36, x - ax * w * 1.2 - tx * w, y - ay * w * 1.2 - ty * w);
    ctx.closePath();
    ctx.fill();
    if (!barbs || length < s * 0.3) return;
    const t = (0.3 + rand() * 0.22) * 0.9;
    const side = rand() < 0.5 ? 1 : -1;
    const [c, sn] = [Math.cos(side * 0.75), Math.sin(side * 0.75)];
    blade(
      x + (ex - x) * t - tx * length * bend * 0.14, y + (ey - y) * t - ty * length * bend * 0.14,
      ax * c - ay * sn, ax * sn + ay * c, length * 0.36, w * 0.42, -side * 0.25, barbs - 1,
    );
  };

  const used: Point[] = [];
  for (const p of points) {
    if (used.length > 130) break;
    const gap = s * (indic ? 0.28 : 0.24 + 0.08 * p.k);
    if (used.some((u) => Math.abs(u.x - p.x) < gap && Math.abs(u.y - p.y) < gap)) continue;
    const outer = Math.min(1, Math.abs(p.x - cx) / ((right - left) / 2 + 1));
    const lean = p.nx + Math.sign(p.x - cx) * 0.35 * outer * outer;
    const m = Math.hypot(lean, p.ny);
    const [ax, ay] = [lean / m, p.ny / m];
    let free = 0;
    for (let r = s * 0.06; r < s * 1.5; r += 3) {
      const x = Math.round(p.x + ax * r);
      const y = Math.round(p.y + ay * r);
      if (x < 4 || y < 4 || x >= W - 4 || y >= H - 4 || a[y * W + x] >= 0.3) break;
      free = r;
    }
    // Never extend a matra into a counter or bridge the gap between two lines.
    if (free < s * 0.24) continue;
    if (indic && !(ax < -0.7 && p.x < left + s * 0.1) && !(ax > 0.7 && p.x > right - s * 0.1)) continue;
    used.push(p);
    const edge = (ay < 0 ? p.y < top + s * 0.45 : p.y > bottom - s * 0.45) ? 1.55 : 0.6;
    const wanted =
      s * (0.1 + 0.36 * rand() ** 1.8 + 0.12 * p.corner) * (0.55 + 0.75 * Math.abs(ay)) * edge * (outer > 0.94 ? 1.5 : 1);
    // Leave clear space inside the phrase. Keep the long barbs at the two ends.
    const length = Math.min(wanted, free * 0.6, s * (indic ? 0.16 : outer > 0.84 ? 0.28 : 0.18));
    const bend = (rand() - 0.5) * 0.55 + Math.sign(p.x - cx) * Math.sign(-ay) * 0.12;
    blade(p.x, p.y, ax, ay, length, Math.min(s * 0.035, length * 0.22), bend, 1);
  }
  if (!indic) for (const side of [-1, 1])
    for (const v of [-1, 1]) {
      const x = side < 0 ? left + s * 0.1 : right - s * 0.1;
      const root = points
        .filter((p) => Math.sign(p.x - cx) === side && Math.abs(p.x - x) < s * 0.35 && p.ny * v > 0.3)
        .sort((p, q) => v * (q.y - p.y))[0];
      if (!root) continue;
      const room = Math.min(s * 0.32, v < 0 ? root.y - 6 : H - root.y - 6, (side < 0 ? root.x : W - root.x) * 1.6);
      if (room > s * 0.1) blade(root.x, root.y, side * 0.543, v * 0.84, room, s * 0.07, side * v * -0.42, 2);
    }

  const { data } = ctx.getImageData(0, 0, W, H);
  const out = a.slice();
  for (let i = 0; i < out.length; i++) out[i] = Math.max(out[i], data[i * 4 + 3] / 255);
  return out;
}

/** Bake distances (ink and tips) and the two slopes of the surface into one filterable RGBA8 tile.
 * The light can still move with the pointer, without resampling four neighbours per pixel per frame. */
function sculpt({ mask, width: W, height: H, size, indic }: Raster, text: string, angry: boolean) {
  const passes = size < 46 || indic ? 1 : 2;
  const base = signedDistance(mask, W, H, passes);
  const outline = angry && size > 28 && typeof OffscreenCanvas !== "undefined"
    ? signedDistance(addThorns(mask, W, H, size, text, indic), W, H, passes)
    : base;
  const surface = new Float32Array(W * H);
  if (angry) {
    for (let i = 0; i < surface.length; i++)
      surface[i] = size * 0.056 * (1 - Math.exp(Math.min(0, outline[i]) / (0.038 * size)));
  } else {
    const { height, w, h } = inflate(mask, W, H);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const gx = Math.min(w - 1.001, x / 2);
        const gy = Math.min(h - 1.001, y / 2);
        const [x0, y0] = [gx | 0, gy | 0];
        const [tx, ty] = [gx - x0, gy - y0];
        const j = y0 * w + x0;
        surface[y * W + x] =
          (height[j] * (1 - tx) + height[j + 1] * tx) * (1 - ty) + (height[j + w] * (1 - tx) + height[j + w + 1] * tx) * ty;
      }
  }

  const texture = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < surface.length; i++) {
    texture[i * 4] = 127.5 - base[i] * 640 / size;
    texture[i * 4 + 1] = 127.5 - outline[i] * 640 / size;
    texture[i * 4 + 2] = 127.5 + (surface[i - 1] - surface[i + 1]) * 48;
    texture[i * 4 + 3] = 127.5 + (surface[i + W] - surface[i - W]) * 48;
  }
  return texture;
}

type Job = { raster: Raster; text: string; angry: boolean };
self.onmessage = ({ data }: MessageEvent<Job[]>) => {
  const tiles = data.map(({ raster, text, angry }) => sculpt(raster, text, angry));
  self.postMessage(tiles, { transfer: tiles.map((t) => t.buffer) });
};

/** A repeating sheet of turbulence. The shader samples it at different depths as the room moves. */
function turbulence() {
  const pixels = new Uint8ClampedArray(256 * 256);
  for (let cells = 8; cells <= 128; cells *= 2) {
    const grid = Float32Array.from({ length: cells * cells }, () => Math.random());
    const at = (x: number, y: number) => grid[(y % cells) * cells + x % cells];
    const mix = (a: number, b: number, t: number) => a + (b - a) * t * t * (3 - 2 * t);
    const weight = 132 * 8 / cells;
    for (let i = 0; i < pixels.length; i++) {
      const x = (i % 256) * cells / 256, y = (i >> 8) * cells / 256;
      const a = Math.floor(x), b = Math.floor(y);
      const top = mix(at(a, b), at(a + 1, b), x - a);
      const bottom = mix(at(a, b + 1), at(a + 1, b + 1), x - a);
      pixels[i] += weight * mix(top, bottom, y - b);
    }
  }
  return pixels;
}

const sheet = turbulence();
self.postMessage(sheet, { transfer: [sheet.buffer] });
