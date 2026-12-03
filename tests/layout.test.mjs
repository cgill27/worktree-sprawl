// Unit tests for mods/worktree-sprawl/layout.js. Run from the package root: node tests/layout.test.mjs
// (Loads the module from source as a data: URL, so it works without a package.json "type": "module".)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../mods/worktree-sprawl/layout.js", import.meta.url), "utf8");
const { BUTTON_ID, PLACES, hasToolbarButton, buttonPlace, buttonFit, isPlaced, withButton, copyName, isShippedLayout } = await import(`data:text/javascript,${encodeURIComponent(src)}`);

const MOD = "worktree-sprawl";
const clone = (v) => JSON.parse(JSON.stringify(v));
const find = (n, id) => (n?.id === id ? n : (n?.children ?? []).reduce((hit, c) => hit ?? find(c, id), null));
const button = (slot, px) => ({ id: BUTTON_ID, type: "block", size: { px }, content: { mod: MOD, props: { mode: "toolbar", slot } } });
const tabs = { id: "tabs", type: "block", size: { px: 42 }, window_drag: true, content: { mod: "tabs" } };
const main = { id: "main", type: "block", content: { tab: "active" } };
const spaces = { id: "spaces", type: "block", size: { weight: 1 }, min: 90, content: { mod: "sheet-side", props: { part: "spaces" } } };
const agents = { id: "agents", type: "block", size: { weight: 1 }, min: 90, content: { mod: "sheet-side", props: { part: "agents" } } };
const strip = { id: "work-bottom", type: "row", size: { px: 8 }, children: [] };

// Herdr's main layout: a sidebar of two lists with a divider, a tab bar in a column, an empty strip at the bottom.
const shipped = { id: "root", type: "row", children: [
  { id: "sidebar", type: "column", children: [{ id: "sidebar-lists", type: "column", divider: { width: 1 }, children: [spaces, agents] }] },
  { id: "work", type: "column", children: [tabs, { id: "work-body", type: "row", children: [main] }, strip] },
] };
const original = clone(shipped);
assert.deepEqual(PLACES, ["sidebar", "tabs", "status"]); // the sidebar is the default
assert.equal(buttonPlace(shipped, MOD), null);

// Sidebar (the default place): the Spaces list is wrapped in a column that takes its size, the button under it.
let r = withButton(shipped, MOD);
assert.equal(r.added, true);
assert.deepEqual(find(r.tree, "sidebar-lists").children, [
  { id: "spaces-section", type: "column", size: { weight: 1 }, min: 90, children: [{ ...spaces, min: undefined, size: { weight: 1 } }, button("sidebar", 36)].map(clone) },
  agents,
]);
assert.equal(buttonPlace(r.tree, MOD), "sidebar");
assert.equal(isPlaced(r.tree, MOD, "sidebar"), true);
assert.equal(isPlaced(r.tree, MOD, "tabs"), false);
assert.deepEqual(shipped, original); // the tree given is not changed
const inSidebar = r.tree;

// Tab bar: the tab bar sits in a column, so it is wrapped in a row that takes its size.
r = withButton(shipped, MOD, "tabs");
assert.equal(r.added, true);
assert.deepEqual(find(r.tree, "work").children[0], {
  id: "tabs-row", type: "row", size: { px: 42 }, window_drag: true,
  children: [{ ...tabs, size: { weight: 1 } }, button("tabs", 112)],
});
assert.equal(buttonPlace(r.tree, MOD), "tabs");
assert.equal(hasToolbarButton(shipped, MOD), false);
assert.equal(hasToolbarButton(r.tree, MOD), true);
const inTabs = r.tree;

// Status bar: the bottom strip is empty, so a row for the button takes its place and the strip is hidden.
r = withButton(shipped, MOD, "status");
assert.equal(r.added, true);
assert.deepEqual(find(r.tree, "work").children.slice(2), [
  { id: "worktree-sprawl-status-row", type: "row", size: { px: 28 }, children: [button("status", 104), { id: "worktree-sprawl-status-spacer", type: "row", size: { weight: 1 }, children: [] }] },
  { ...strip, hidden: true },
]);
assert.equal(buttonPlace(r.tree, MOD), "status");
const inStatus = r.tree;

// Never twice, and placing it where it is changes nothing.
for (const [place, tree] of [["sidebar", inSidebar], ["tabs", inTabs], ["status", inStatus]]) {
  const again = withButton(tree, MOD, place);
  assert.equal(again.added, true);
  assert.deepEqual(again.tree, tree, `${place} twice`);
}

// Moving: the button leaves the old place, and a row made only for it goes too (the strip shows again).
const count = (n) => (n.id === BUTTON_ID ? 1 : 0) + (n.children ?? []).reduce((sum, c) => sum + count(c), 0);
for (const from of [inSidebar, inTabs, inStatus]) {
  for (const place of PLACES) {
    const moved = withButton(from, MOD, place).tree;
    assert.equal(count(moved), 1);
    assert.equal(buttonPlace(moved, MOD), place);
    assert.equal(find(moved, "work-bottom").hidden === true, place === "status");
    assert.equal(Boolean(find(moved, "worktree-sprawl-status-row")), place === "status");
    // A row or column that wrapped the tab bar or the Spaces list stays, holding that block alone.
    assert.equal(count(withButton(moved, MOD, "tabs").tree), 1);
  }
}
// A strip the person hid themselves is not shown by a move.
const hiddenStrip = clone(inTabs);
find(hiddenStrip, "work-bottom").hidden = true;
assert.equal(find(withButton(hiddenStrip, MOD, "sidebar").tree, "work-bottom").hidden, true);

// A layout with launcher buttons from another mod and a status row in use (like a copy made by Project Presets),
// and a Worktrees button added by hand in a row of its own with an indent.
const launcher = (slot, px) => ({ id: `pp-launch-${slot}`, type: "block", size: { px }, content: { mod: "project-presets-launcher", props: { slot } } });
const byHandBlock = { id: BUTTON_ID, type: "block", size: { weight: 1 }, content: { mod: MOD, props: { mode: "toolbar" } } };
const mine = { id: "root", type: "row", children: [
  { id: "sidebar", type: "column", children: [{ id: "sidebar-lists", type: "column", children: [
    { id: "spaces-section", type: "column", size: { weight: 1 }, min: 90, children: [
      { ...spaces, min: undefined }, launcher("sidebar", 36),
      { id: "worktree-sprawl-sidebar-row", type: "row", size: { px: 36 }, children: [{ id: "worktree-sprawl-indent", type: "row", size: { px: 8 }, children: [] }, byHandBlock] },
    ].map(clone) },
    agents,
  ] }] },
  { id: "work", type: "column", children: [
    { id: "tabs-row", type: "row", size: { px: 46 }, children: [{ ...tabs, size: { weight: 1 } }, launcher("tabs", 36)] },
    main,
    { id: "work-bottom", type: "row", size: { px: 28 }, children: [{ id: "status-spacer", type: "row", size: { weight: 1 }, children: [] }, { id: "usage", type: "block", content: { mod: "usage-limits" } }] },
  ] },
] };
assert.equal(buttonPlace(mine, MOD), "sidebar"); // judged by where it is
assert.equal(isPlaced(mine, MOD, "sidebar"), false); // but not placed from Settings
r = withButton(mine, MOD, "sidebar");
assert.deepEqual(find(r.tree, "spaces-section").children.map((c) => c.id), ["spaces", "pp-launch-sidebar", BUTTON_ID]); // the row made by hand is gone
assert.deepEqual(find(r.tree, BUTTON_ID), button("sidebar", 36));
r = withButton(mine, MOD, "tabs");
assert.deepEqual(find(r.tree, "tabs-row").children.map((c) => c.id), ["tabs", BUTTON_ID, "pp-launch-tabs"]); // right after the tab bar
assert.deepEqual(find(r.tree, "spaces-section").children.map((c) => c.id), ["spaces", "pp-launch-sidebar"]);
r = withButton(mine, MOD, "status");
assert.deepEqual(find(r.tree, "work-bottom").children.map((c) => c.id), [BUTTON_ID, "status-spacer", "usage"]); // at the start of the row in use
assert.equal(find(r.tree, "work-bottom").hidden, undefined);
assert.deepEqual(find(withButton(r.tree, MOD, "sidebar").tree, "work-bottom"), find(mine, "work-bottom"));

// What the button sits beside, so it can draw to match.
assert.deepEqual(buttonFit(inTabs, MOD), { sheet: false, lined: false }); // the plain `tabs` bar
const sheetBar = clone(shipped);
find(sheetBar, "tabs").content.mod = "sheet-tabs";
assert.deepEqual(buttonFit(withButton(sheetBar, MOD, "tabs").tree, MOD), { sheet: true, lined: false });
// A personal clone of sheet-tabs (mod.clone, "sheet-tabs-<name>") is the same bar, also under another block id.
for (const [name, sheet] of [["sheet-tabs-graph", true], ["sheet-tabsx", false], ["my-tabs", false]]) {
  const cloned = clone(shipped);
  find(cloned, "tabs").content.mod = name;
  assert.equal(buttonFit(withButton(cloned, MOD, "tabs").tree, MOD).sheet, sheet, name);
}
const renamed = clone(shipped);
Object.assign(find(renamed, "tabs"), { id: "bar", content: { mod: "sheet-tabs-graph" } });
assert.deepEqual(buttonFit(withButton(renamed, MOD, "tabs").tree, MOD), { sheet: true, lined: false });
assert.deepEqual(buttonFit(inStatus, MOD), { sheet: false, lined: false }); // a row of its own
assert.deepEqual(buttonFit(withButton(mine, MOD, "status").tree, MOD), { sheet: false, lined: true }); // beside the usage meter
assert.deepEqual(buttonFit(shipped, MOD), { sheet: false, lined: false }); // no button
assert.deepEqual(buttonFit(null, MOD), { sheet: false, lined: false });

// Other shapes of layout.
// A flat sidebar: the list is the only block that stretches, so the button goes right under it.
const flat = { id: "root", type: "row", children: [{ id: "side", type: "column", children: [{ id: "brand", type: "block", size: { px: 46 }, content: { mod: "x" } }, { id: "list", type: "block", content: { mod: "spaces" } }, { id: "foot", type: "block", size: { px: 32 }, content: { mod: "x" } }] }, main] };
r = withButton(flat, MOD, "sidebar");
assert.deepEqual(find(r.tree, "side").children.map((c) => c.id), ["brand", "list", BUTTON_ID, "foot"]);
assert.equal(withButton(flat, MOD, "tabs").added, false); // no tab bar
assert.deepEqual(withButton(flat, MOD, "tabs").tree, flat);
assert.equal(withButton(flat, MOD, "status").added, false); // the terminals are in no column
// A status bar block: the button goes right after it, in a row.
const statusBlock = { id: "status", type: "block", size: { weight: 1 }, content: { mod: "workspace-status" } };
r = withButton({ id: "root", type: "column", children: [main, { id: "status-row", type: "row", size: { px: 28 }, children: [statusBlock, { id: "usage", type: "block", content: { mod: "usage-limits" } }] }] }, MOD, "status");
assert.deepEqual(find(r.tree, "status-row").children.map((c) => c.id), ["status", BUTTON_ID, "usage"]);
r = withButton({ id: "root", type: "column", children: [main, { ...statusBlock, size: { px: 28 } }] }, MOD, "status");
assert.deepEqual(r.tree.children[1], { id: "status-row", type: "row", size: { px: 28 }, children: [statusBlock, button("status", 104)] });
// A column that ends with the terminals (Herdr's terminals layout): the button's row is added under them.
r = withButton({ id: "root", type: "column", children: [tabs, main] }, MOD, "status");
assert.deepEqual(r.tree.children.map((c) => c.id), ["tabs", "main", "worktree-sprawl-status-row"]);
assert.deepEqual(withButton(r.tree, MOD, "tabs").tree.children.map((c) => c.id), ["tabs-row", "main"]);

// A button added by hand under another id counts, also when it floats; elsewhere it is "other".
const byHand = { id: "root", type: "row", children: [tabs, { id: "my-button", type: "block", content: { mod: MOD, props: { mode: "toolbar" } } }] };
assert.equal(hasToolbarButton(byHand, MOD), true);
assert.equal(buttonPlace(byHand, MOD), "tabs");
const floats = { id: "root", type: "row", children: [tabs], floating: [byHandBlock] };
assert.equal(buttonPlace(floats, MOD), "tabs");
assert.deepEqual(withButton(floats, MOD, "tabs").tree, { id: "root", type: "row", children: [tabs, button("tabs", 112)], floating: [] });
assert.equal(buttonPlace({ id: "root", type: "column", children: [main, { id: "foot", type: "row", children: [byHandBlock] }] }, MOD), "other");
// The mod as a pane or panel (no toolbar mode) is not the button.
assert.equal(hasToolbarButton({ id: "root", type: "row", children: [{ id: "x", type: "block", content: { mod: MOD } }] }, MOD), false);

// The tab bar found by its mod when its id differs; a wrapper id already in use is not reused.
const odd = { id: "root", type: "column", children: [{ id: "tabs-row", type: "block", content: { mod: "x" } }, { id: "bar", type: "block", size: { px: 30 }, min: 20, content: { mod: "tabs" } }] };
r = withButton(odd, MOD, "tabs");
assert.equal(r.added, true);
assert.equal(r.tree.children[1].id, "worktree-sprawl-tabs-row");
assert.equal(r.tree.children[1].min, 20);
assert.equal(r.tree.children[1].children[0].min, undefined);

// Nothing to work with: nothing is added.
assert.deepEqual(withButton(null, MOD, "tabs"), { tree: null, added: false });
assert.equal(withButton(shipped, MOD, "nowhere").added, false);

// Copy names.
assert.equal(copyName("main", ["main", "terminals"]), "main-worktrees");
assert.equal(copyName("main", ["main", "main-worktrees", "main-worktrees-2"]), "main-worktrees-3");

// Shipped layouts are the ones Herdr lists; a clone is not. Without the list, the known names.
const installed = JSON.stringify({ agents: {}, "layout:main": {}, "layout:terminals": {} });
assert.equal(isShippedLayout("main", installed), true);
assert.equal(isShippedLayout("main-launcher", installed), false);
assert.equal(isShippedLayout("win98", installed), false);
assert.equal(isShippedLayout("win98", null), true);
assert.equal(isShippedLayout("main", "not json"), true);
assert.equal(isShippedLayout("my-layout", "not json"), false);

console.log("all layout tests passed");
