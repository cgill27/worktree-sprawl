// Putting the Worktrees launcher button into a layout, in the sidebar, the tab bar or the status bar.
// Pure: no Herdr imports.

export const BUTTON_ID = "worktree-sprawl-toolbar-button";
const SHIPPED = ["main", "terminals", "win98"]; // used only when Herdr's own list can't be read

/** Where the button can sit, in the order Settings offers them. The first is the default. */
export const PLACES = ["sidebar", "tabs", "status"];
const OWN = "worktree-sprawl-";
const STATUS_ROW = `${OWN}status-row`;
const SIZE = { sidebar: { px: 36 }, tabs: { px: 112 }, status: { px: 104 } };

const kidsOf = (n) => (Array.isArray(n?.children) ? n.children : []);
const isButton = (n, mod) => n?.id === BUTTON_ID || (n?.content?.mod === mod && n?.content?.props?.mode === "toolbar");
const isSheetTabs = (mod) => typeof mod === "string" && /^sheet-tabs(-|$)/.test(mod); // Herdr's sheet-tabs or a personal clone of it
const isTabs = (n) => n?.id === "tabs" || n?.content?.mod === "tabs" || isSheetTabs(n?.content?.mod);
const isSpaces = (n) => n?.id === "spaces" || n?.content?.mod === "spaces" || n?.content?.props?.part === "spaces";
const isStatus = (n) => n?.id === "status" || n?.content?.mod === "workspace-status";
const isTabArea = (n) => n?.content?.tab != null;
const isFixed = (n) => n?.size?.px != null;
const isBlank = (n) => !n?.content && kidsOf(n).length === 0;
const contains = (n, test) => test(n) || kidsOf(n).some((c) => contains(c, test));

/** The button's block and the nodes above it, root first; null when the layout has none. */
function locate(n, mod, above = []) {
  if (!n) return null;
  if (isButton(n, mod)) return { node: n, above };
  for (const c of [...kidsOf(n), ...(n.floating ?? [])]) {
    const hit = locate(c, mod, [...above, n]);
    if (hit) return hit;
  }
  return null;
}

/** True when the layout already has the button, wherever it was put and whatever its id. */
export function hasToolbarButton(tree, mod) {
  return Boolean(locate(tree, mod));
}

/**
 * Where the layout's button sits: one of PLACES, "other" for somewhere else, null when there is none.
 * A block placed from Settings says so itself (props.slot); one added by hand is judged by what is around it.
 */
export function buttonPlace(tree, mod) {
  const hit = locate(tree, mod);
  if (!hit) return null;
  const slot = hit.node.content?.props?.slot;
  if (PLACES.includes(slot)) return slot;
  if (kidsOf(hit.above.at(-1)).some(isTabs)) return "tabs";
  if (hit.above.slice(1).some((a) => contains(a, isSpaces))) return "sidebar";
  return "other";
}

/** True when the button is at `place` and was put there by withButton (so it draws for that place). */
export function isPlaced(tree, mod, place) {
  return locate(tree, mod)?.node.content?.props?.slot === place;
}

/** Mods whose blocks draw a line along the top of a status row; a button beside one draws it too. */
const LINED = ["usage-limits", "workspace-status", "project-presets-launcher"];

/**
 * What is beside the button, so it can draw to match: `sheet` when its tab bar is Herdr's sheet-tabs
 * (tabs standing on the bottom edge, no line under the bar), `lined` when a block in its row draws
 * a line along the top (a status row in use).
 */
export function buttonFit(tree, mod) {
  const hit = locate(tree, mod);
  const beside = kidsOf(hit?.above.at(-1)).filter((n) => n !== hit.node);
  return { sheet: isSheetTabs(beside.find(isTabs)?.content?.mod), lined: beside.some((n) => LINED.includes(n?.content?.mod)) };
}

/** Takes the button out of `n`, with a row made only to hold it; the strip that row stood in for shows again. */
function strip(n, mod) {
  if (Array.isArray(n.floating)) n.floating = n.floating.filter((c) => !isButton(c, mod));
  if (!Array.isArray(n.children)) return;
  const kept = [];
  n.children.forEach((c, i) => {
    if (isButton(c, mod)) return;
    const held = kidsOf(c).some((k) => isButton(k, mod));
    strip(c, mod);
    if (held && String(c.id).startsWith(OWN) && kidsOf(c).every(isBlank)) {
      const next = n.children[i + 1];
      if (c.id === STATUS_ROW && next?.hidden === true && next.type === "row" && isBlank(next)) delete next.hidden;
      return;
    }
    kept.push(c);
  });
  n.children = kept;
}

/** The first node passing `test`, as { parent, index }; null when there is none below `n`. */
function findIn(n, test) {
  const kids = kidsOf(n);
  const index = kids.findIndex(test);
  if (index >= 0) return { parent: n, index };
  for (const c of kids) {
    const hit = findIn(c, test);
    if (hit) return hit;
  }
  return null;
}

/** The nodes from `n` down to the first one passing `test`; null when there is none. */
function pathTo(n, test) {
  if (!n) return null;
  if (test(n)) return [n];
  for (const c of kidsOf(n)) {
    const rest = pathTo(c, test);
    if (rest) return [n, ...rest];
  }
  return null;
}

/**
 * A copy of `tree` with the button at `place`, moved there when the layout has it somewhere else:
 * - "sidebar": under the Spaces list. The list is wrapped in a column that takes its size, unless it
 *   already sits in a column of fixed-height blocks.
 * - "tabs": right after the tab bar. A tab bar outside a row is wrapped in a row that takes its size.
 * - "status": at the start of the row under the terminals, or right after a status bar block. A layout
 *   whose bottom row is an empty strip gets a row for the button in the strip's place.
 * Returns { tree, added }: added is false when the layout has nothing to put the button beside, and
 * the tree is then the layout as it was.
 */
export function withButton(tree, mod, place = PLACES[0]) {
  const before = JSON.parse(JSON.stringify(tree ?? null));
  const copy = JSON.parse(JSON.stringify(tree ?? null));
  if (!copy || !PLACES.includes(place)) return { tree: before, added: false };
  strip(copy, mod);
  const block = { id: BUTTON_ID, type: "block", size: SIZE[place], content: { mod, props: { mode: "toolbar", slot: place } } };
  const ids = new Set();
  const collect = (n) => { if (n?.id) ids.add(n.id); kidsOf(n).forEach(collect); };
  collect(copy);
  // Puts the block after the node at `at`, in a new row or column that takes that node's size.
  const wrap = (at, type, id) => {
    const target = at.parent.children[at.index];
    const { size, min, max } = target;
    const inner = { ...target, size: { weight: 1 } };
    delete inner.min; delete inner.max;
    at.parent.children[at.index] = {
      id: ids.has(id) ? `${OWN}${id}` : id, type, size: size ?? { weight: 1 },
      ...(min != null ? { min } : {}), ...(max != null ? { max } : {}), ...(target.window_drag ? { window_drag: true } : {}),
      children: [inner, block],
    };
  };
  const beside = (at, id) => {
    if (at.parent.type === "row") at.parent.children.splice(at.index + 1, 0, block);
    else wrap(at, "row", id);
  };
  const put = {
    tabs() {
      const at = findIn(copy, isTabs);
      if (at) beside(at, "tabs-row");
      return Boolean(at);
    },
    sidebar() {
      const at = findIn(copy, isSpaces);
      if (!at) return false;
      const { parent, index } = at;
      const alone = parent.type === "column" && parent.children.every((c, i) => i === index || isFixed(c));
      // A section made for the list and its launcher buttons: the button joins them at the end.
      if (alone && String(parent.id).endsWith("spaces-section")) parent.children.push(block);
      else if (alone) parent.children.splice(index + 1, 0, block);
      else wrap(at, "column", "spaces-section");
      return true;
    },
    status() {
      const at = findIn(copy, isStatus);
      if (at) { beside(at, "status-row"); return true; }
      const path = pathTo(copy, isTabArea) ?? [];
      let k = path.length - 2;
      while (k >= 0 && path[k].type !== "column") k -= 1;
      if (k < 0) return false;
      const kids = path[k].children;
      const last = kids.at(-1);
      const own = { id: STATUS_ROW, type: "row", size: { px: 28 }, children: [block, { id: `${OWN}status-spacer`, type: "row", size: { weight: 1 }, children: [] }] };
      const isRow = last !== path[k + 1] && last.type === "row" && !last.hidden && !last.content;
      if (isRow && kidsOf(last).length) last.children.unshift(block);
      else if (isRow) { last.hidden = true; kids.splice(kids.length - 1, 0, own); }
      else kids.push(own);
      return true;
    },
  };
  return put[place]() ? { tree: copy, added: true } : { tree: before, added: false };
}

/** A name for the copy of a shipped layout: "<name>-worktrees", numbered when taken. */
export function copyName(name, taken) {
  const used = new Set(taken ?? []);
  let as = `${name}-worktrees`;
  for (let n = 2; used.has(as); n += 1) as = `${name}-worktrees-${n}`;
  return as;
}

/**
 * Whether `name` is one of Herdr's own layouts, which it replaces on every start (an edit there is lost).
 * `installedText` is Herdr's installed.json, which lists them as "layout:<name>"; unreadable, a known list.
 */
export function isShippedLayout(name, installedText) {
  try {
    const installed = JSON.parse(installedText);
    if (installed && typeof installed === "object") return Object.prototype.hasOwnProperty.call(installed, `layout:${name}`);
  } catch { /* fall through */ }
  return SHIPPED.includes(name);
}
