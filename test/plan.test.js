const test = require('node:test'), assert = require('node:assert/strict');
const load = require('./load'), { PLAN, EDITS, RECIPES, Docker, act, planDone } = load(load.ALL, 'PLAN, EDITS, RECIPES, Docker, act, planDone');
for (const k of Object.keys(EDITS)) test(`workshop walk ${k}`, () => {
  const w = new Docker(RECIPES[k][1]), [f, a, b] = EDITS[k];
  assert.ok(w.files[f].includes(a));
  PLAN.forEach((p, n) => {
    assert.ok(!planDone(n, w, { line: '', code: 0 }, k), `step ${n + 1} is done too early`);
    const r = act(w, p.edit ? { f, s: w.files[f].replace(a, b) } : p.go(k));
    assert.equal(r.code, 0, r.err); assert.ok(planDone(n, w, r, k), `step ${n + 1}: ${p.t}`);
    if (n === 4) assert.ok(!w.page.body.includes(b), 'still the old page');
  });
  assert.ok(w.page.body.includes(b));
});
