// oxlint-disable effecttsgo/global-timers, effecttsgo/extends-native-error -- Promise code around Playwright; tools report `AtlasToolError`s, which are plain errors.
import type { AtlasBrowserStep } from "@atlas/tools/sdk";
import type { Frame, Locator, Page } from "playwright-core";

import { type ElementFacts, INSPECT_ELEMENT_SOURCE } from "./consequences.ts";

/** Something the model should read and act on; becomes an `AtlasToolError` for the tool. */
export class BrowserStepError extends Error {
  override readonly name = "AtlasToolError";
  readonly code: string;
  readonly retryable: boolean;
  constructor(code: string, message: string, retryable = false) {
    super(message);
    this.code = code;
    this.retryable = retryable;
  }
}

/**
 * Optional. Picks one of a few described controls when a description fits several, for a fast
 * model later on. It never sees the page or runs anything, and Atlas works the same without it.
 */
export type ActionChooser = (input: {
  readonly wanted: string;
  readonly candidates: ReadonlyArray<string>;
  readonly signal: AbortSignal;
}) => Promise<number | undefined>;

const REF = /^\[?(d\d+)((?:f\d+)?e\d+)\]?$/;
const ROLE_AND_NAME = /^([a-z]+)\s+["“](.+)["”]$/s;
const POLL_MS = 60;

/** Roles worth trying for a bare description, in the order a person would mean them. */
const CONTROL_ROLES = ["button", "link", "menuitem", "tab", "checkbox", "radio", "option"] as const;

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });

const candidatesIn = (frame: Frame, target: string, field: boolean): Array<Locator> => {
  const named = ROLE_AND_NAME.exec(target);
  if (named) {
    const role = named[1] as Parameters<Frame["getByRole"]>[0];
    return [
      frame.getByRole(role, { name: named[2]!, exact: true }),
      frame.getByRole(role, { name: named[2]! }),
    ];
  }
  if (field) {
    return [
      frame.getByLabel(target, { exact: true }),
      frame.getByPlaceholder(target, { exact: true }),
      frame.getByLabel(target),
      frame.getByPlaceholder(target),
    ];
  }
  const controls = (exact: boolean) =>
    CONTROL_ROLES.map((role) => frame.getByRole(role, { name: target, exact })).reduce(
      (all, next) => all.or(next),
    );
  return [
    controls(true),
    controls(false),
    frame.getByLabel(target, { exact: true }),
    frame.getByText(target, { exact: true }),
    frame.getByText(target),
  ];
};

/** Playwright calls functions only, and this server compiles without the DOM types for one. */
const elementFunction = (body: string) =>
  new Function("element", body) as (element: unknown) => unknown;

const describeElement = elementFunction(`
  const group = element.closest("li,tr,article,section,form");
  return [
    group?.querySelector("h1,h2,h3,h4,strong")?.innerText,
    element.getAttribute("aria-label") || element.innerText,
  ].filter(Boolean).join(", ");
`);

const describe = async (locator: Locator) => {
  const text = await locator.evaluate(describeElement, undefined, { timeout: 500 }).catch(() => "");
  return String(text).replace(/\s+/g, " ").trim().slice(0, 100);
};

export interface TargetContext {
  readonly page: Page;
  /** The page's current ref prefix; refs with another one belong to a page that is gone. */
  readonly refPrefix: string;
  readonly signal: AbortSignal;
  readonly chooser?: ActionChooser | undefined;
}

/** The one element a step means, waiting for it to appear when it is described by name. */
export const resolveTarget = async (
  context: TargetContext,
  target: string,
  options: { readonly field?: boolean; readonly timeoutMs: number },
): Promise<Locator> => {
  const { page, signal } = context;
  const ref = REF.exec(target.trim());
  if (ref) {
    const locator = page.locator(`aria-ref=${ref[2]}`);
    if (ref[1] !== context.refPrefix || (await locator.count().catch(() => 0)) === 0) {
      throw new BrowserStepError(
        "stale_ref",
        `${target} is no longer on the page. Use a ref from the latest page content, or describe the element, such as button "Search".`,
      );
    }
    return locator;
  }
  const deadline = performance.now() + options.timeoutMs;
  for (;;) {
    signal.throwIfAborted();
    // The main frame first: an advertisement's button must not beat the page's own.
    for (const frame of page.frames()) {
      if (frame.isDetached()) continue;
      for (const candidate of candidatesIn(frame, target, options.field === true)) {
        const visible = candidate.filter({ visible: true });
        const count = await visible.count().catch(() => 0);
        if (count === 0) continue;
        if (count === 1) return visible;
        const shown = Math.min(count, 6);
        const descriptions = await Promise.all(
          Array.from({ length: shown }, (_, index) => describe(visible.nth(index))),
        );
        const chosen = await context.chooser?.({
          wanted: target,
          candidates: descriptions,
          signal,
        });
        if (chosen !== undefined && Number.isInteger(chosen) && chosen >= 0 && chosen < shown) {
          return visible.nth(chosen);
        }
        throw new BrowserStepError(
          "ambiguous_target",
          `${count} elements match ${JSON.stringify(target)}: ${descriptions
            .map((text, index) => `${index + 1}) ${text || "(no text)"}`)
            .join("; ")}. Use a ref from the page content instead.`,
        );
      }
    }
    if (performance.now() >= deadline) {
      throw new BrowserStepError(
        "not_found",
        `Nothing visible on the page matches ${JSON.stringify(target)}. Read the page to see what is there.`,
      );
    }
    await wait(POLL_MS, signal);
  }
};

const inspectElement = elementFunction(INSPECT_ELEMENT_SOURCE);

export const inspect = async (locator: Locator, timeoutMs: number) =>
  (await locator.evaluate(inspectElement, undefined, {
    timeout: timeoutMs,
  })) as ElementFacts | null;

const AT_POINT = `([x, y]) => {
  let node = document.elementFromPoint(x, y);
  while (node?.shadowRoot) {
    const inner = node.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === node) break;
    node = inner;
  }
  return node;
}`;
const FOCUSED = `() => {
  let node = document.activeElement;
  while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
  return node;
}`;

const inspectHandle = async (
  page: Page,
  find: (frame: Frame) => Promise<unknown>,
  into: (element: { boundingBox: () => Promise<{ x: number; y: number } | null> }) => Promise<void>,
): Promise<ElementFacts | null> => {
  let frame = page.mainFrame();
  for (let depth = 0; depth < 6; depth += 1) {
    const handle = (await find(frame)) as Awaited<ReturnType<Frame["evaluateHandle"]>>;
    await using element = handle;
    const node = element.asElement();
    if (!node) return null;
    const child = await node.contentFrame();
    if (!child) return (await node.evaluate(inspectElement)) as ElementFacts | null;
    await into(node);
    frame = child;
  }
  return null;
};

/** What a click at a point of the viewport would land on, through frames and shadow roots. */
export const inspectPoint = (page: Page, point: { readonly x: number; readonly y: number }) => {
  let origin = { x: 0, y: 0 };
  return inspectHandle(
    page,
    (frame) =>
      frame.evaluateHandle(`(${AT_POINT})([${point.x - origin.x}, ${point.y - origin.y}])`),
    async (element) => {
      // `boundingBox` is relative to the main frame already.
      origin = (await element.boundingBox()) ?? origin;
    },
  );
};

/** What the keyboard would act on. */
export const inspectFocus = (page: Page) =>
  inspectHandle(
    page,
    (frame) => frame.evaluateHandle(`(${FOCUSED})()`),
    async () => {},
  );

const QUIET = `([quiet, limit]) => new Promise((resolve) => {
  let timer;
  const done = () => { observer.disconnect(); clearTimeout(timer); clearTimeout(end); resolve(); };
  const observer = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(done, quiet); });
  const end = setTimeout(done, limit);
  timer = setTimeout(done, quiet);
  observer.observe(document, { subtree: true, childList: true, characterData: true, attributes: true,
    attributeFilter: ["class", "style", "hidden", "open", "aria-expanded", "aria-hidden", "disabled", "value"] });
})`;

/** Counts the requests that decide what the page shows next, so waiting ends when they do. */
export interface PageTraffic {
  readonly pending: () => number;
}

const trafficOf = new WeakMap<Page, PageTraffic>();

export const watchTraffic = (page: Page): PageTraffic => {
  const known = trafficOf.get(page);
  if (known) return known;
  const open = new Set<unknown>();
  page.on("request", (request) => {
    if (["document", "xhr", "fetch"].includes(request.resourceType())) open.add(request);
  });
  const done = (request: unknown) => open.delete(request);
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  // A streaming response never finishes, and must not make every step wait for it.
  page.on("response", (response) => {
    if (/event-stream|grpc|octet-stream/.test(response.headers()["content-type"] ?? "")) {
      done(response.request());
    }
  });
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) open.clear();
  });
  const traffic = { pending: () => open.size };
  trafficOf.set(page, traffic);
  return traffic;
};

/** Waits until the page has reacted: no navigation under way, no answer due, no more changes. */
export const settle = async (
  page: Page,
  options: {
    readonly signal: AbortSignal;
    readonly quietMs: number;
    readonly maxMs: number;
    readonly blocked: () => boolean;
    readonly loading: () => boolean;
    /** Requests already open before the action, which it did not cause. */
    readonly ignored: number;
  },
) => {
  const traffic = watchTraffic(page);
  const deadline = performance.now() + options.maxMs;
  const left = () => deadline - performance.now();
  while (left() > 0) {
    options.signal.throwIfAborted();
    if (options.blocked() || page.isClosed()) return;
    if (options.loading()) {
      await page
        .waitForLoadState("domcontentloaded", { timeout: Math.max(1, left()) })
        .catch(() => undefined);
    }
    let over = false;
    const quiet = page
      .evaluate(
        `(${QUIET})([${options.quietMs}, ${Math.max(1, Math.min(600, Math.round(left())))}])`,
      )
      .then(
        () => true,
        // The document went away: a navigation, which the next round waits for.
        () => false,
      )
      .finally(() => {
        over = true;
      });
    // A dialog freezes the page, so nothing asked of it would ever answer.
    const frozen = async () => {
      while (!over && left() > 0 && !options.blocked()) await wait(POLL_MS, options.signal);
      return true;
    };
    const settled = await Promise.race([quiet, frozen()]);
    if (settled && traffic.pending() <= options.ignored) return;
    if (!settled) await wait(20, options.signal);
  }
};

const KEYS: Readonly<Record<string, string>> = {
  return: "Enter",
  esc: "Escape",
  space: "Space",
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  pageup: "PageUp",
  pagedown: "PageDown",
  del: "Delete",
  ctrl: "Control",
  cmd: "Meta",
  option: "Alt",
};

export const keyOf = (key: string) =>
  key
    .split("+")
    .map((part) => {
      const known = KEYS[part.trim().toLowerCase()];
      if (known) return known;
      const trimmed = part.trim();
      return trimmed.length > 1 ? trimmed[0]!.toUpperCase() + trimmed.slice(1) : trimmed;
    })
    .join("+");

/** Presses that operate the focused control, as opposed to moving around or editing. */
export const activates = (key: string) => /^(?:.*\+)?(?:Enter|NumpadEnter|Space)$/.test(keyOf(key));

export const waitForCondition = async (
  context: TargetContext,
  step: AtlasBrowserStep,
  timeoutMs: number,
) => {
  const { page, signal } = context;
  const { text, url, target } = step;
  if (text === undefined && url === undefined && target === undefined) {
    await wait(Math.min(Math.max(step.ms ?? 1_000, 0), 10_000), signal);
    return;
  }
  const holds = async () => {
    if (url !== undefined && !page.url().includes(url)) return false;
    if (text !== undefined) {
      const counts = await Promise.all(
        page.frames().map((frame) =>
          frame
            .getByText(text)
            .filter({ visible: true })
            .count()
            .catch(() => 0),
        ),
      );
      if (!counts.some((count) => count > 0)) return false;
    }
    if (target === undefined) return true;
    return resolveTarget(context, target, { timeoutMs: 0 }).then(
      (locator) => locator.isVisible(),
      (cause: unknown) => cause instanceof BrowserStepError && cause.code === "ambiguous_target",
    );
  };
  const deadline = performance.now() + timeoutMs;
  while ((await holds()) === (step.gone === true)) {
    if (performance.now() >= deadline) {
      const what = [
        text === undefined ? "" : `the text ${JSON.stringify(text)}`,
        url === undefined ? "" : `an address with ${JSON.stringify(url)}`,
        target === undefined ? "" : JSON.stringify(target),
      ]
        .filter((part) => part !== "")
        .join(" and ");
      throw new BrowserStepError(
        "wait_timeout",
        `After ${Math.round(timeoutMs / 1000)} s, ${what} ${step.gone === true ? "is still there" : "did not appear"}.`,
      );
    }
    await wait(POLL_MS, signal);
  }
};

export { wait as pause };
