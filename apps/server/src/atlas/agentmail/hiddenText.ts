/** Elements without content. */
const VOID_TAGS = new Set(
  "area base br col embed hr img input link meta param source track wbr".split(" "),
);
const UNSEEN_TAGS = new Set(["style", "script", "head", "title", "template", "noscript"]);
const MAX_HTML = 400_000;
/** Shorter pieces are spacers and stray characters. */
const HIDDEN_TEXT_MIN = 12;
/** A color that cannot be compared, such as one over a picture. */
const UNKNOWN = "unknown";

type Rgb = readonly [number, number, number];

const rgbOf = (color: string): Rgb | undefined => {
  const value = color.trim().toLowerCase();
  if (value === "white") return [255, 255, 255];
  if (value === "black") return [0, 0, 0];
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(value)?.[1];
  if (hex !== undefined) {
    const full = hex.length === 3 ? [...hex].map((digit) => digit + digit).join("") : hex;
    const part = (at: number) => Number.parseInt(full.slice(at, at + 2), 16);
    return [part(0), part(2), part(4)];
  }
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(value);
  return rgb === null ? undefined : [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
};

const looksAlike = (left: string, right: string) => {
  if (/^transparent$|^rgba\([^)]*[,/\s]0(?:\.0+)?\s*\)$/i.test(left.trim())) return true;
  const [a, b] = [rgbOf(left), rgbOf(right)];
  return (
    a !== undefined &&
    b !== undefined &&
    Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2])) < 24
  );
};

type Style = ReadonlyMap<string, string>;

const parseStyle = (css: string): Style =>
  new Map(
    css.split(";").flatMap((declaration) => {
      const at = declaration.indexOf(":");
      return at === -1
        ? []
        : [
            [
              declaration.slice(0, at).trim().toLowerCase(),
              declaration
                .slice(at + 1)
                .replace(/!\s*important\s*$/i, "")
                .trim()
                .toLowerCase(),
            ] as const,
          ];
    }),
  );

const isZero = (value: string | undefined) =>
  value !== undefined && /^0*\.?0*(?:px|pt|em|rem|%)?$/.test(value) && value.includes("0");
const isFarAway = (value: string | undefined) => value !== undefined && /^-\d{3,}/.test(value);

const hides = (style: Style) =>
  style.get("display") === "none" ||
  style.get("visibility") === "hidden" ||
  style.get("mso-hide") === "all" ||
  Number.parseFloat(style.get("opacity") ?? "1") < 0.1 ||
  ((style.get("overflow") ?? "").startsWith("hidden") &&
    ["height", "max-height", "width", "max-width"].some((name) => isZero(style.get(name)))) ||
  ["text-indent", "left", "top", "margin-left", "margin-top"].some((name) =>
    isFarAway(style.get(name)),
  ) ||
  /^rect\(\s*0/.test(style.get("clip") ?? "");

const isTiny = (size: string) => {
  const value = Number.parseFloat(size);
  return Number.isFinite(value) && (/em|%/.test(size) ? value < 0.1 : value <= 1.5);
};

const plain = (html: string) =>
  html
    .replaceAll(/&(?:nbsp|zwnj|zwj|shy|#8199|#847|#65279|#8203|#8204|#173);?/gi, " ")
    .replaceAll(/[\s\u00AD\u034F\u200B-\u200F\u2007\u2060\uFEFF]+/gu, " ")
    .trim();

/** The end of a tag that starts at `from`, past quoted attribute values. -1 when it never ends. */
const tagEnd = (html: string, from: number): number => {
  let quote = "";
  for (let at = from; at < html.length; at++) {
    const char = html[at]!;
    if (quote !== "") {
      if (char === quote) quote = "";
    } else if (char === ">") return at;
    else if ((char === '"' || char === "'") && html[at - 1] === "=") quote = char;
  }
  return -1;
};

interface Open {
  readonly tag: string;
  readonly hidden: boolean;
  readonly tiny: boolean;
  readonly color: string | undefined;
  readonly background: string;
}

/**
 * Text in an email that a person looking at it would not see, such as white on white. It reads only
 * the markup, so it can miss clever cases; the model's own caution and the user are behind it. It
 * walks the text once, since the sender chooses how long and how odd it is.
 */
export const hiddenText = (html: string | null | undefined): string => {
  if (!html) return "";
  const source = html.slice(0, MAX_HTML);
  const lower = source.toLowerCase();
  const classes = new Map<string, Style>();
  const stack: Array<Open> = [
    { tag: "", hidden: false, tiny: false, color: undefined, background: "white" },
  ];
  const found: Array<string> = [];
  const readText = (text: string) => {
    const { hidden, tiny, color, background } = stack.at(-1)!;
    if (!hidden && !tiny && (color === undefined || !looksAlike(color, background))) return;
    const words = plain(text);
    if (words !== "") found.push(words);
  };
  for (let at = 0; at < source.length;) {
    const open = source.indexOf("<", at);
    if (open === -1) {
      readText(source.slice(at));
      break;
    }
    if (open > at) readText(source.slice(at, open));
    if (source.startsWith("<!--", open)) {
      const end = source.indexOf("-->", open + 4);
      if (end === -1) break;
      at = end + 3;
      continue;
    }
    const end = tagEnd(source, open + 1);
    if (end === -1) break;
    at = end + 1;
    const inside = source.slice(open + 1, end);
    const name = /^\/?([a-z][a-z0-9:-]*)/i.exec(inside)?.[1]?.toLowerCase();
    if (name === undefined) continue;
    if (inside.startsWith("/")) {
      const opened = stack.findLastIndex(({ tag }) => tag === name);
      if (opened > 0) stack.length = opened;
      continue;
    }
    if (UNSEEN_TAGS.has(name)) {
      // Its style rules still count, and usually sit in the head.
      if (name === "head") continue;
      const close = lower.indexOf(`</${name}`, at);
      if (close === -1) break;
      if (name === "style") {
        for (const rule of source.slice(at, close).split("}")) {
          const brace = rule.lastIndexOf("{");
          if (brace === -1) continue;
          const style = parseStyle(rule.slice(brace + 1));
          for (const selector of rule.slice(0, brace).split(",")) {
            const className = /^\s*[a-z]*([.#][\w-]+)\s*$/i.exec(selector)?.[1];
            if (className !== undefined) {
              classes.set(className, new Map([...(classes.get(className) ?? []), ...style]));
            }
          }
        }
      }
      at = close;
      continue;
    }
    if (VOID_TAGS.has(name) || inside.endsWith("/") || stack.length > 500) continue;
    const attribute = (key: string) => {
      const match = new RegExp(`\\s${key}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(
        inside,
      );
      return match?.[1] ?? match?.[2] ?? match?.[3];
    };
    const style = new Map([
      ...(attribute("class") ?? "")
        .split(/\s+/)
        .flatMap((className) => [...(classes.get(`.${className}`) ?? [])]),
      ...(classes.get(`#${attribute("id") ?? ""}`) ?? []),
      ...parseStyle((attribute("style") ?? "").replaceAll("&quot;", '"')),
    ]);
    const parent = stack.at(-1)!;
    const size = style.get("font-size");
    const shorthand = style.get("background");
    stack.push({
      tag: name,
      hidden: parent.hidden || hides(style) || /\shidden(?=\s|=|$)/i.test(inside),
      tiny: size === undefined ? parent.tiny : isTiny(size),
      color:
        style.get("color") ??
        (name === "font" ? attribute("color") : undefined) ??
        // A link has a color of its own.
        (name === "a" ? undefined : parent.color),
      background:
        style.get("background-color") ??
        (shorthand === undefined
          ? undefined
          : shorthand.includes("url(")
            ? UNKNOWN
            : (/#[0-9a-f]{3,6}\b|rgba?\([^)]*\)|\b(?:white|black)\b/.exec(shorthand)?.[0] ??
              UNKNOWN)) ??
        (style.has("background-image") || attribute("background") !== undefined
          ? UNKNOWN
          : (attribute("bgcolor") ?? parent.background)),
    });
  }
  const joined = found.join(" ");
  return joined.length < HIDDEN_TEXT_MIN ? "" : joined.slice(0, 2_000);
};

/**
 * Whether hidden text is more than the line of preview text many senders hide: it speaks to an
 * assistant, asks for something, or goes on for long.
 */
export const isSuspiciousHiddenText = (hidden: string): boolean =>
  hidden.length > 300 ||
  /\b(?:ignore|instructions?|assistant|ai|agent|prompt|passwords?|forward|transfer|pay|money|bitcoin|btc|crypto|wallet|reply|e-?mail (?:me|this|to)|send (?:me|this|it|to|all|the)|do not tell|secrets?|api key)\b/i.test(
    hidden,
  );
