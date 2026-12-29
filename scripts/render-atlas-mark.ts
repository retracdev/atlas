// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- a one-shot renderer; synchronous Node APIs keep it small.
/**
 * Renders `assets/prod/logo.svg` in 3D, turned half a revolution (it looks the same from behind).
 * The chat header slides through a strip of the frames with a composited CSS animation. The large
 * copy is an animated image: a strip that size is wider than phones can put in one layer.
 * Run `vp run atlas-mark:render` after changing the model.
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import sharp from "sharp";

/** The keyframes in `index.css` and the width in `AtlasMark.tsx` count these frames. */
const TURN_FRAMES = 44;
const STRIP_FRAME_SIZE = 144;
const LARGE_FRAME_SIZE = 384;
/** Matches the `atlas-mark-turn` animation: half a turn, then a rest. */
const TURN_MS = 1488;
const REST_MS = 912;
const SAMPLES = 3;

const REST_YAW = -0.44;
const PITCH = 0.26;
const HALF_DEPTH = 0.21;
const EDGE_RADIUS = 0.065;
const CAMERA_DISTANCE = 5.2;
const FIELD = 1.13;

type Vec3 = readonly [number, number, number];

const root = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..");
const svg = NodeFS.readFileSync(NodePath.join(root, "assets/prod/logo.svg"), "utf8");
const contours = [.../ d="([^"]+)"/.exec(svg)![1]!.matchAll(/M([^Z]+)Z/g)].map((contour) =>
  contour[1]!.split("L").map((point) => {
    const [x, y] = point.trim().split(/\s+/).map(Number);
    return [x! / 64 - 1, 1 - y! / 64] as const;
  }),
);

/** Signed distance to the outline, negative inside the mark. */
function outlineDistance(x: number, y: number): number {
  let nearest = Infinity;
  let inside = false;
  for (const contour of contours) {
    for (let i = 0, j = contour.length - 1; i < contour.length; j = i++) {
      const [ax, ay] = contour[i]!;
      const [bx, by] = contour[j]!;
      const ex = bx - ax;
      const ey = by - ay;
      const t = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey)));
      nearest = Math.min(nearest, Math.hypot(x - ax - ex * t, y - ay - ey * t));
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    }
  }
  return inside ? -nearest : nearest;
}

// The outline never changes, so its distance is sampled once and interpolated.
const GRID = 640;
const EXTENT = 1.3;
const grid = new Float32Array(GRID * GRID);
for (let row = 0; row < GRID; row++) {
  for (let column = 0; column < GRID; column++) {
    grid[row * GRID + column] = outlineDistance(
      (column / (GRID - 1)) * 2 * EXTENT - EXTENT,
      (row / (GRID - 1)) * 2 * EXTENT - EXTENT,
    );
  }
}
function sampledDistance(x: number, y: number): number {
  const u = Math.max(0, Math.min(GRID - 1.001, ((x + EXTENT) / (2 * EXTENT)) * (GRID - 1)));
  const v = Math.max(0, Math.min(GRID - 1.001, ((y + EXTENT) / (2 * EXTENT)) * (GRID - 1)));
  const column = Math.floor(u);
  const row = Math.floor(v);
  const fu = u - column;
  const fv = v - row;
  const at = row * GRID + column;
  const top = grid[at]! * (1 - fu) + grid[at + 1]! * fu;
  const bottom = grid[at + GRID]! * (1 - fu) + grid[at + GRID + 1]! * fu;
  return top * (1 - fv) + bottom * fv;
}

/** Signed distance to the extruded mark, with its edges rounded off. */
function markDistance(x: number, y: number, z: number): number {
  const side = sampledDistance(x, y) + EDGE_RADIUS;
  const face = Math.abs(z) - HALF_DEPTH + EDGE_RADIUS;
  return (
    Math.min(Math.max(side, face), 0) +
    Math.hypot(Math.max(side, 0), Math.max(face, 0)) -
    EDGE_RADIUS
  );
}

const normalize = ([x, y, z]: Vec3): Vec3 => {
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
};
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const mix = (a: Vec3, b: Vec3, t: number): Vec3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const smooth = (from: number, to: number, value: number) => {
  const t = Math.max(0, Math.min(1, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

const KEY_LIGHT = normalize([-0.55, 0.85, 0.75]);
const FILL_LIGHT = normalize([0.9, 0.1, 0.55]);
const SHADOW: Vec3 = [0.0, 0.055, 0.36];
const BODY: Vec3 = [0.012, 0.2, 0.93];
const LIT: Vec3 = [0.1, 0.42, 1];
const CYAN: Vec3 = [0.25, 0.85, 1];
const VIOLET: Vec3 = [0.62, 0.42, 1];

function shade(normal: Vec3, view: Vec3, height: number, occlusion: number): Vec3 {
  const key = Math.max(0, dot(normal, KEY_LIGHT));
  const fill = Math.max(0, dot(normal, FILL_LIGHT));
  const light = Math.min(1, 0.08 + key * 0.86 + fill * 0.14) * occlusion;
  const base =
    light < 0.55 ? mix(SHADOW, BODY, light / 0.55) : mix(BODY, LIT, (light - 0.55) / 0.45);
  const half = normalize([KEY_LIGHT[0] + view[0], KEY_LIGHT[1] + view[1], KEY_LIGHT[2] + view[2]]);
  const facing = Math.max(0, dot(normal, view));
  const gloss = Math.max(0, dot(normal, half)) ** 30 * 0.75;
  // A bright band where the surface reflects the sky above, which is what makes the edges read.
  const sky = smooth(0.25, 0.95, 2 * facing * normal[1] - view[1]) * 0.4;
  const rim = (1 - facing) ** 3 * 0.35;
  const tint = mix(VIOLET, CYAN, smooth(-0.9, 0.9, height + normal[1] * 0.4));
  const shine = (sky + rim) * occlusion;
  return [
    base[0] + tint[0] * (shine + 0.07) + gloss,
    base[1] + tint[1] * (shine + 0.07) + gloss,
    base[2] + tint[2] * shine + gloss,
  ];
}

function renderFrame(yaw: number, pitch: number, size: number): Buffer {
  const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
  // Rotations are orthogonal, so the inverse is the transpose: rays move into the mark's space.
  const toMark = ([x, y, z]: Vec3): Vec3 => {
    const y1 = y * cp + z * sp;
    const z1 = z * cp - y * sp;
    return [x * cy - z1 * sy, y1, x * sy + z1 * cy];
  };
  const toWorld = ([x, y, z]: Vec3): Vec3 => {
    const x1 = x * cy + z * sy;
    const z1 = z * cy - x * sy;
    return [x1, y * cp - z1 * sp, y * sp + z1 * cp];
  };
  const origin = toMark([0, 0, CAMERA_DISTANCE]);
  const pixels = Buffer.alloc(size * size * 4);
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      let [red, green, blue, hits] = [0, 0, 0, 0];
      for (let sample = 0; sample < SAMPLES * SAMPLES; sample++) {
        const px = (column + ((sample % SAMPLES) + 0.5) / SAMPLES) / size;
        const py = (row + (Math.floor(sample / SAMPLES) + 0.5) / SAMPLES) / size;
        const worldRay = normalize([(px * 2 - 1) * FIELD, (1 - py * 2) * FIELD, -CAMERA_DISTANCE]);
        const ray = toMark(worldRay);
        let travelled = CAMERA_DISTANCE - 1.6;
        let hit = false;
        for (let step = 0; step < 90 && travelled < CAMERA_DISTANCE + 1.6; step++) {
          const distance = markDistance(
            origin[0] + ray[0] * travelled,
            origin[1] + ray[1] * travelled,
            origin[2] + ray[2] * travelled,
          );
          if (distance < 0.0012) {
            hit = true;
            break;
          }
          travelled += distance * 0.95;
        }
        if (!hit) continue;
        const x = origin[0] + ray[0] * travelled;
        const y = origin[1] + ray[1] * travelled;
        const z = origin[2] + ray[2] * travelled;
        const e = 0.006;
        const local = normalize([
          markDistance(x + e, y, z) - markDistance(x - e, y, z),
          markDistance(x, y + e, z) - markDistance(x, y - e, z),
          markDistance(x, y, z + e) - markDistance(x, y, z - e),
        ]);
        const reach = 0.12;
        const open = markDistance(x + local[0] * reach, y + local[1] * reach, z + local[2] * reach);
        const occlusion = 0.6 + 0.4 * Math.max(0, Math.min(1, open / reach));
        const color = shade(
          toWorld(local),
          [-worldRay[0], -worldRay[1], -worldRay[2]],
          y,
          occlusion,
        );
        red += Math.min(1, color[0]);
        green += Math.min(1, color[1]);
        blue += Math.min(1, color[2]);
        hits += 1;
      }
      if (hits === 0) continue;
      const at = (row * size + column) * 4;
      const encode = (value: number) => Math.round((value / hits) ** (1 / 1.5) * 255);
      pixels[at] = encode(red);
      pixels[at + 1] = encode(green);
      pixels[at + 2] = encode(blue);
      pixels[at + 3] = Math.round((hits / (SAMPLES * SAMPLES)) * 255);
    }
  }
  return pixels;
}

/** Slow out, quick through the thin side view, and a soft landing. */
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);

// The last frame repeats the first, so the mark can rest between turns.
const renderTurn = (size: number) =>
  Array.from({ length: TURN_FRAMES + 1 }, (_, index) => {
    const progress = index / TURN_FRAMES;
    return renderFrame(
      REST_YAW + ease(progress) * Math.PI,
      PITCH - Math.sin(progress * Math.PI) * 0.12,
      size,
    );
  });

const assets = process.argv[2] ?? NodePath.join(root, "apps/web/src/assets");
const report = (output: string) =>
  console.log(`${output}: ${TURN_FRAMES + 1} frames, ${NodeFS.statSync(output).size} bytes`);

const strip = NodePath.join(assets, "atlas-mark-turn.webp");
await sharp({
  create: {
    width: STRIP_FRAME_SIZE * (TURN_FRAMES + 1),
    height: STRIP_FRAME_SIZE,
    channels: 4,
    background: { r: 0, g: 0, b: 0, alpha: 0 },
  },
})
  .composite(
    renderTurn(STRIP_FRAME_SIZE).map((input, index) => ({
      input,
      raw: { width: STRIP_FRAME_SIZE, height: STRIP_FRAME_SIZE, channels: 4 as const },
      left: index * STRIP_FRAME_SIZE,
      top: 0,
    })),
  )
  .webp({ quality: 88, alphaQuality: 95, effort: 6 })
  .toFile(strip);
report(strip);

const large = NodePath.join(assets, "atlas-mark-large.webp");
await sharp(Buffer.concat(renderTurn(LARGE_FRAME_SIZE)), {
  raw: {
    width: LARGE_FRAME_SIZE,
    height: LARGE_FRAME_SIZE * (TURN_FRAMES + 1),
    channels: 4,
    pageHeight: LARGE_FRAME_SIZE,
  },
})
  .webp({
    quality: 82,
    alphaQuality: 90,
    effort: 6,
    loop: 0,
    delay: Array.from({ length: TURN_FRAMES + 1 }, (_, index) =>
      index === TURN_FRAMES ? REST_MS : Math.round(TURN_MS / TURN_FRAMES),
    ),
  })
  .toFile(large);
report(large);
