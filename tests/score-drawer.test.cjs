const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const ts = require('typescript');
const source = ts.createSourceFile('page.tsx', fs.readFileSync(require.resolve('../app/score-sync/page.tsx'), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let attributes;
function visit(node) {
  if (ts.isJsxOpeningElement(node) && node.tagName.getText(source) === 'button'
    && node.attributes.properties.some(prop => prop.name?.getText(source) === 'className' && prop.initializer?.expression?.getText(source) === 'styles.grip')) attributes = node.attributes.properties;
  ts.forEachChild(node, visit);
}
visit(source);
test('YouTube stays mounted outside the collapsible settings and score library', () => {
  let player;
  function findHost(node) {
    if (ts.isJsxAttribute(node) && node.name.getText(source) === 'ref' && node.initializer?.expression?.getText(source) === 'playerHostRef') player = node;
    ts.forEachChild(node, findHost);
  }
  findHost(source);
  assert.ok(player);
  for (let parent = player.parent; parent; parent = parent.parent) {
    if (!ts.isJsxElement(parent)) continue;
    const tag = parent.openingElement.getText(source);
    assert.doesNotMatch(tag, /id="(?:practice-menu|score-library)"|hidden=\{!?expanded\}/);
  }
});
function drawer(initialExpanded = false) {
  let expanded = initialExpanded;
  let libraryOpen = true;
  const env = { dragStartRef: { current: null }, draggedRef: { current: false }, setLibraryOpen: value => { libraryOpen = value; }, setExpanded: value => { expanded = typeof value === 'function' ? value(expanded) : value; } };
  const handlers = {};
  for (const attribute of attributes) {
    const name = attribute.name?.getText(source);
    if (!name?.startsWith('on')) continue;
    const compiled = ts.transpileModule(`const handler = ${attribute.initializer.expression.getText(source)};`, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
    const bind = new Function(...Object.keys(env), 'expanded', 'libraryOpen', `${compiled}; return handler;`);
    handlers[name] = event => bind(...Object.values(env), expanded, libraryOpen)(event);
  }
  return { ...handlers, expanded: () => expanded, libraryOpen: () => libraryOpen };
}
const down = (h, y) => h.onPointerDown({ clientY: y, pointerId: 1, currentTarget: { setPointerCapture() {} } });

test('drag opens or closes without a trailing pointer click toggling it again', () => {
  const h = drawer();
  down(h, 100); h.onPointerUp({ clientY: 50 }); h.onClick({ detail: 1 });
  assert.equal(h.expanded(), true);
  assert.equal(h.libraryOpen(), false);
  down(h, 50); h.onPointerUp({ clientY: 100 }); h.onClick({ detail: 1 });
  assert.equal(h.expanded(), false);
});

test('keyboard activation still works when dragging did not generate a click', () => {
  const h = drawer();
  down(h, 100); h.onPointerUp({ clientY: 50 });
  assert.equal(h.expanded(), true);
  h.onClick({ detail: 0 });
  assert.equal(h.expanded(), false);
  down(h, 100); h.onPointerUp({ clientY: 98 }); h.onClick({ detail: 1 });
  assert.equal(h.expanded(), true);
});

test('opening the menu with a click shows song settings instead of the library', () => {
  const h = drawer();
  h.onClick({ detail: 1 });
  assert.equal(h.expanded(), true);
  assert.equal(h.libraryOpen(), false);
  h.onClick({ detail: 1 });
  assert.equal(h.expanded(), false);
});

test('the centered handle also closes an open library', () => {
  const h = drawer(true);
  h.onClick({ detail: 1 });
  assert.equal(h.expanded(), false);
  h.onClick({ detail: 1 });
  assert.equal(h.expanded(), true);
  assert.equal(h.libraryOpen(), false);
});

test('cancelled gestures do not change the panel and a later tap still works', () => {
  const h = drawer();
  down(h, 100); h.onPointerCancel(); h.onPointerUp({ clientY: 20 });
  assert.equal(h.expanded(), false);
  down(h, 100); h.onPointerUp({ clientY: 100 }); h.onClick({ detail: 1 });
  assert.equal(h.expanded(), true);
});
