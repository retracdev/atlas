import * as NodeZlib from "node:zlib";

/**
 * API-Sports has logos but no team colors, so a card's color comes from the logo itself: the most
 * common strong color, darkened until white text reads on it.
 */

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const MAX_PIXELS = 4_000_000;

interface Pixels {
  readonly count: number;
  readonly at: (
    index: number,
  ) => readonly [red: number, green: number, blue: number, alpha: number];
}

/** Decodes the PNG kinds logos come in; `undefined` for interlaced ones. */
function decodePng(file: Buffer): Pixels | undefined {
  if (!file.subarray(0, 8).equals(SIGNATURE)) return undefined;
  const width = file.readUInt32BE(16);
  const height = file.readUInt32BE(20);
  const depth = file[24]!;
  const kind = file[25]!;
  const channels = CHANNELS[kind];
  if (channels === undefined || (depth < 8 && channels > 1) || file[28] !== 0) {
    return undefined;
  }
  if (width * height > MAX_PIXELS) return undefined;
  const data: Array<Buffer> = [];
  let palette = Buffer.alloc(0);
  let transparency = Buffer.alloc(0);
  for (let offset = 8; offset + 12 <= file.length;) {
    const length = file.readUInt32BE(offset);
    const type = file.toString("latin1", offset + 4, offset + 8);
    const body = file.subarray(offset + 8, offset + 8 + length);
    if (type === "IDAT") data.push(body);
    else if (type === "PLTE") palette = Buffer.from(body);
    else if (type === "tRNS") transparency = Buffer.from(body);
    offset += length + 12;
  }
  const stride = Math.ceil((width * channels * depth) / 8);
  const raw = NodeZlib.inflateSync(Buffer.concat(data), {
    maxOutputLength: (stride + 1) * height + 1024,
  });
  const step = Math.max(1, (channels * depth) >> 3);
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const left = x >= step ? out[y * stride + x - step]! : 0;
      const up = y > 0 ? out[(y - 1) * stride + x]! : 0;
      const corner = x >= step && y > 0 ? out[(y - 1) * stride + x - step]! : 0;
      let predicted = 0;
      if (filter === 1) predicted = left;
      else if (filter === 2) predicted = up;
      else if (filter === 3) predicted = (left + up) >> 1;
      else if (filter === 4) {
        const guess = left + up - corner;
        const [a, b, c] = [Math.abs(guess - left), Math.abs(guess - up), Math.abs(guess - corner)];
        predicted = a <= b && a <= c ? left : b <= c ? up : corner;
      }
      out[y * stride + x] = (raw[y * (stride + 1) + 1 + x]! + predicted) & 255;
    }
  }
  return {
    count: width * height,
    at: (index) => {
      const x = index % width;
      const row = ((index - x) / width) * stride;
      if (depth < 8 || kind === 3) {
        const bit = x * depth;
        const value = (out[row + (bit >> 3)]! >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
        if (kind === 0) {
          const gray = Math.round((value * 255) / ((1 << depth) - 1));
          return [gray, gray, gray, 255];
        }
        const entry = value * 3;
        return [
          palette[entry] ?? 0,
          palette[entry + 1] ?? 0,
          palette[entry + 2] ?? 0,
          transparency[value] ?? 255,
        ];
      }
      // The first byte of a 16-bit sample is all the precision a color needs.
      const size = depth >> 3;
      const at = row + x * channels * size;
      const sample = (channel: number) => out[at + channel * size]!;
      if (channels <= 2) {
        return [sample(0), sample(0), sample(0), channels === 2 ? sample(1) : 255];
      }
      return [sample(0), sample(1), sample(2), channels === 4 ? sample(3) : 255];
    },
  };
}

const luminance = (rgb: ReadonlyArray<number>) => {
  const [red, green, blue] = rgb.map((value) => {
    const part = value / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
};

const HUE_BINS = 24;
// White text on this luminance has a contrast of 5.8.
const MAX_LUMINANCE = 0.13;

/** The logo's main color as `#rrggbb`, or `null` when it has none, such as a black mark. */
export function mainColor(file: Buffer): string | null {
  const pixels = decodePng(file);
  if (pixels === undefined) return null;
  const bins = Array.from({ length: HUE_BINS }, () => ({ count: 0, weight: 0, sum: [0, 0, 0] }));
  let opaque = 0;
  let strong = 0;
  let dark = 0;
  const step = Math.max(1, Math.floor(pixels.count / 40_000));
  for (let index = 0; index < pixels.count; index += step) {
    const [red, green, blue, alpha] = pixels.at(index);
    if (alpha < 200) continue;
    opaque++;
    const max = Math.max(red, green, blue);
    const spread = max - Math.min(red, green, blue);
    if (max < 60) dark++;
    if (max < 50 || spread / max < 0.35) continue;
    strong++;
    const hue =
      max === red
        ? ((green - blue) / spread + 6) % 6
        : max === green
          ? (blue - red) / spread + 2
          : (red - green) / spread + 4;
    const bin = bins[Math.floor((hue / 6) * HUE_BINS) % HUE_BINS]!;
    bin.count++;
    // Gold is trim on most logos, and dark gold is mud, so it needs to be nearly the only color.
    bin.weight += hue > 0.45 && hue < 1.15 ? 0.2 : 1;
    bin.sum[0]! += red;
    bin.sum[1]! += green;
    bin.sum[2]! += blue;
  }
  if (opaque === 0) return null;
  if (strong / opaque < 0.08) return dark / opaque > 0.3 ? "#18181b" : null;
  const best = bins.reduce((a, b) => (b.weight > a.weight ? b : a));
  let color = best.sum.map((value) => value / best.count);
  while (luminance(color) > MAX_LUMINANCE) color = color.map((value) => value * 0.95);
  return `#${color.map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;
}
