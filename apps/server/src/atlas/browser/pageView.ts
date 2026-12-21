/**
 * What a model reads of a page: Playwright's AI accessibility tree, reduced to the text and the
 * controls it can act on. The tree itself costs three to five times as many tokens, mostly for
 * wrappers and refs nothing would ever click.
 */

interface TreeNode {
  readonly role: string;
  readonly name: string;
  readonly attributes: ReadonlyArray<string>;
  readonly ref: string | undefined;
  readonly pointer: boolean;
  readonly text: string;
  url: string | undefined;
  readonly children: Array<TreeNode>;
}

const NAME_LIMIT = 160;
const TEXT_LIMIT = 600;
const URL_LIMIT = 120;
const OPTIONS_SHOWN = 15;

const INTERACTIVE = new Set([
  "button",
  "checkbox",
  "combobox",
  "gridcell",
  "link",
  "listbox",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "option",
  "radio",
  "scrollbar",
  "searchbox",
  "slider",
  "spinbutton",
  "switch",
  "tab",
  "textbox",
  "treeitem",
]);

/** Kept as a line of their own even without a name, since they say where on the page one is. */
const LANDMARKS = new Set([
  "alert",
  "alertdialog",
  "banner",
  "complementary",
  "contentinfo",
  "dialog",
  "form",
  "iframe",
  "main",
  "menu",
  "navigation",
  "search",
  "status",
  "tablist",
]);

const cut = (text: string, limit: number) =>
  text.length <= limit ? text : `${text.slice(0, limit).toWellFormed()}…`;

const unquote = (value: string) => {
  if (value.startsWith('"')) {
    try {
      return String(JSON.parse(value.replace(/\\x([\da-f]{2})/gi, "\\u00$1")));
    } catch {
      return value.slice(1, -1);
    }
  }
  return value;
};

const LINE =
  /^([a-z]+)(?: ("(?:[^"\\]|\\.)*"|\/.*?\/(?= \[|:|$)))?((?: \[[^\]]*\])*)(?::(?: (.*))?)?$/s;

const parseTree = (tree: string): ReadonlyArray<TreeNode> => {
  const roots: Array<TreeNode> = [];
  const open: Array<{ readonly depth: number; readonly node: TreeNode }> = [];
  for (const line of tree.split("\n")) {
    const item = /^(\s*)- (.*)$/s.exec(line);
    if (!item) continue;
    const depth = item[1]!.length;
    while (open.length > 0 && open.at(-1)!.depth >= depth) open.pop();
    const parent = open.at(-1)?.node;
    // YAML single-quotes a whole key that holds ": "; its content only doubles the quotes.
    const quoted = /^'((?:[^']|'')*)'(:.*)?$/s.exec(item[2]!);
    const content = quoted ? quoted[1]!.replaceAll("''", "'") + (quoted[2] ?? "") : item[2]!;
    const url = /^\/url: (.*)$/s.exec(content);
    if (url) {
      if (parent) parent.url = unquote(url[1]!);
      continue;
    }
    if (content.startsWith("/")) continue;
    const parsed = LINE.exec(content);
    if (!parsed) continue;
    const attributes = [...(parsed[3] ?? "").matchAll(/\[([^\]]*)\]/g)].map((match) => match[1]!);
    const node: TreeNode = {
      role: parsed[1]!,
      name: parsed[2] ? unquote(parsed[2]) : "",
      attributes: attributes.filter(
        (attribute) => !/^(?:ref=|cursor=|active$|level=)/.test(attribute),
      ),
      ref: attributes.find((attribute) => attribute.startsWith("ref="))?.slice(4),
      pointer: attributes.includes("cursor=pointer"),
      text: parsed[4] ? unquote(parsed[4]) : "",
      url: undefined,
      children: [],
    };
    // A heading's level is part of how it reads, not a state.
    const level = attributes.find((attribute) => attribute.startsWith("level="))?.slice(6);
    (parent ? parent.children : roots).push(level ? { ...node, attributes: [level] } : node);
    const stored = (parent ? parent.children : roots).at(-1)!;
    open.push({ depth, node: stored });
  }
  return roots;
};

const shortUrl = (url: string, pageUrl: string) => {
  const target = URL.parse(url, pageUrl);
  if (!target) return cut(url, URL_LIMIT);
  if (target.protocol === "javascript:") return "";
  for (const key of Array.from(target.searchParams.keys())) {
    if (/^(?:utm_|gclid|fbclid|ref_?$|mc_)/i.test(key)) target.searchParams.delete(key);
  }
  const page = URL.parse(pageUrl);
  if (page && page.origin === target.origin) {
    if (target.pathname === page.pathname && target.search === page.search && target.hash) {
      return cut(target.hash, URL_LIMIT);
    }
    return cut(target.pathname + target.search, URL_LIMIT);
  }
  return cut(target.href, URL_LIMIT);
};

interface Rendering {
  readonly refPrefix: string;
  readonly pageUrl: string;
}

const state = (node: TreeNode) =>
  node.attributes.length === 0 ? "" : ` (${node.attributes.join(", ")})`;

const control = (node: TreeNode, options: Rendering): string => {
  const parts = [`[${options.refPrefix}${node.ref}]`, node.role === "generic" ? "" : node.role];
  const label = node.name || (INTERACTIVE.has(node.role) ? "" : node.text);
  if (label) parts.push(JSON.stringify(cut(label, NAME_LIMIT)));
  const value = node.name ? node.text : INTERACTIVE.has(node.role) ? node.text : "";
  let line = parts.filter((part) => part !== "").join(" ") + state(node);
  if (value) line += ` = ${JSON.stringify(cut(value, NAME_LIMIT))}`;
  if (node.url) {
    const url = shortUrl(node.url, options.pageUrl);
    if (url) line += ` → ${url}`;
  }
  const choices = node.children.filter((child) => child.role === "option");
  if (choices.length > 0) {
    const chosen = choices.filter((choice) => choice.attributes.includes("selected"));
    if (chosen.length > 0) line += ` = ${chosen.map((choice) => choice.name).join(", ")}`;
    line += ` {${choices
      .slice(0, OPTIONS_SHOWN)
      .map((choice) => cut(choice.name, 60))
      .join(" | ")}${choices.length > OPTIONS_SHOWN ? ` | … ${choices.length} in all` : ""}}`;
  }
  return line;
};

const actionable = (node: TreeNode) =>
  node.ref !== undefined && (INTERACTIVE.has(node.role) || node.pointer);

/** Everything a node says, on one line; undefined when it holds too much for that. */
const inline = (node: TreeNode, options: Rendering): string | undefined => {
  if (actionable(node)) {
    const nested = node.children.some(
      (child) => child.role !== "option" && inline(child, options) !== "",
    );
    // A clickable card's own text is its label; a named control already carries it.
    if (nested && !node.name) {
      const inner = inlineChildren(node, options);
      return inner === undefined ? undefined : `${control(node, options)} ${inner}`.trim();
    }
    return control(node, options);
  }
  if (LANDMARKS.has(node.role) || node.role === "heading" || node.role === "table") {
    return undefined;
  }
  const own = cut(node.text || (node.role === "text" ? "" : node.name), TEXT_LIMIT);
  if (node.children.length === 0) {
    if (node.role === "img" && node.name) return `(image: ${cut(node.name, NAME_LIMIT)})`;
    return own;
  }
  const inner = inlineChildren(node, options);
  return inner === undefined ? undefined : [own, inner].filter((part) => part !== "").join(" ");
};

const INLINE_LIMIT = 240;

const inlineChildren = (node: TreeNode, options: Rendering): string | undefined => {
  const parts: Array<string> = [];
  for (const child of node.children) {
    const part = inline(child, options);
    if (part === undefined) return undefined;
    if (part !== "") parts.push(part);
  }
  const joined = withoutRepeatedLabels(node.children, parts).join(
    node.role === "row" ? " | " : " ",
  );
  return joined.length > INLINE_LIMIT && parts.length > 1 ? undefined : joined;
};

/** A field's visible label reads twice: as text, and as the field's name. */
const withoutRepeatedLabels = (
  nodes: ReadonlyArray<TreeNode>,
  parts: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const names = new Set(nodes.filter((node) => node.name && actionable(node)).map((n) => n.name));
  return names.size === 0 ? parts : parts.filter((part) => !names.has(part));
};

const render = (
  nodes: ReadonlyArray<TreeNode>,
  depth: number,
  options: Rendering,
  lines: Array<string>,
) => {
  const pad = " ".repeat(depth);
  const names = new Set(nodes.filter((node) => node.name && actionable(node)).map((n) => n.name));
  for (const node of nodes) {
    if (node.role === "heading") {
      const inner = node.children.flatMap((child) =>
        actionable(child) || child.children.length > 0 ? (inline(child, options) ?? []) : [],
      );
      lines.push(
        `${pad}${"#".repeat(Number(node.attributes[0]) || 2)} ${cut(node.name || node.text, NAME_LIMIT)}${
          inner.length > 0 ? ` ${inner.join(" ")}` : ""
        }`,
      );
      continue;
    }
    if (LANDMARKS.has(node.role)) {
      const start = lines.length;
      const label = `${pad}${node.role}${node.name ? ` ${JSON.stringify(cut(node.name, NAME_LIMIT))}` : ""}:`;
      lines.push(node.text ? `${label} ${cut(node.text, TEXT_LIMIT)}` : label);
      render(node.children, depth + 1, options, lines);
      // An empty landmark says nothing.
      if (lines.length === start + 1 && !node.name && !node.text) lines.length = start;
      continue;
    }
    const single = inline(node, options);
    if (single !== undefined) {
      if (single === "" || names.has(single)) continue;
      lines.push(`${pad}${node.role === "listitem" ? "- " : ""}${single}`);
      continue;
    }
    if (actionable(node)) {
      lines.push(`${pad}${control(node, options)}`);
      render(node.children, depth + 1, options, lines);
      continue;
    }
    const own = node.text || (node.role === "generic" ? "" : node.name);
    if (own) lines.push(`${pad}${cut(own, TEXT_LIMIT)}`);
    render(node.children, own ? depth + 1 : depth, options, lines);
  }
};

export const viewLines = (tree: string, options: Rendering): ReadonlyArray<string> => {
  const lines: Array<string> = [];
  render(parseTree(tree), 0, options, lines);
  return lines;
};

export interface ViewPart {
  readonly text: string;
  /** Where the next part starts, or undefined at the end. */
  readonly next: number | undefined;
}

export const viewPart = (lines: ReadonlyArray<string>, budget: number, offset = 0): ViewPart => {
  let used = 0;
  let end = offset;
  while (end < lines.length) {
    const length = lines[end]!.length + 1;
    if (used + length > budget && end > offset) break;
    used += length;
    end += 1;
  }
  return {
    text: lines.slice(offset, end).join("\n"),
    next: end < lines.length ? end : undefined,
  };
};

const depthOf = (line: string) => line.length - line.trimStart().length;

/** Lines holding every word of `query`, under the landmarks and headings that hold them. */
export const findInView = (lines: ReadonlyArray<string>, query: string, budget: number) => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const kept = new Set<number>();
  lines.forEach((line, index) => {
    const lower = line.toLowerCase();
    if (!words.every((word) => lower.includes(word))) return;
    let depth = depthOf(line);
    for (let above = index - 1; above >= 0 && depth > 0; above -= 1) {
      if (depthOf(lines[above]!) >= depth) continue;
      kept.add(above);
      depth = depthOf(lines[above]!);
    }
    for (let near = index - 1; near <= index + 1; near += 1) {
      if (near >= 0 && near < lines.length) kept.add(near);
    }
  });
  const found = [...kept].toSorted((left, right) => left - right).map((index) => lines[index]!);
  return viewPart(found, budget).text;
};

/**
 * What an action changed: lines that are new, with the landmark above them, and how many went.
 * Undefined when most of the page is different, which reads better as a whole.
 */
export const viewChanges = (
  before: ReadonlyArray<string>,
  after: ReadonlyArray<string>,
  budget: number,
): string | undefined => {
  const known = new Map<string, number>();
  for (const line of before) known.set(line, (known.get(line) ?? 0) + 1);
  const added: Array<string> = [];
  let addedCount = 0;
  let landmark: string | undefined;
  for (const line of after) {
    if (/^\s*[a-z]+(?: ".*")?:$/.test(line)) landmark = line;
    const left = known.get(line) ?? 0;
    if (left > 0) {
      known.set(line, left - 1);
      continue;
    }
    addedCount += 1;
    if (landmark !== undefined && landmark !== line && added.at(-1) !== landmark) {
      if (!added.includes(landmark)) added.push(landmark);
    }
    added.push(line);
  }
  const removed = [...known.values()].reduce((sum, count) => sum + count, 0);
  if (addedCount === 0 && removed === 0) return "Nothing on the page changed.";
  if (addedCount > 12 && addedCount > after.length * 0.6) return undefined;
  const { text, next } = viewPart(added, budget);
  return [
    text,
    ...(next === undefined ? [] : [`… ${added.length - next} more new lines; read the page.`]),
    ...(removed === 0 ? [] : [`(${removed} earlier line${removed === 1 ? "" : "s"} gone)`]),
  ]
    .filter((part) => part !== "")
    .join("\n");
};
