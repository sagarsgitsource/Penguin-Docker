const test = require('node:test'), assert = require('node:assert/strict');
const load = require('./load');
const { LEVELS, newWorld, act, solvedBy, FILM, FILM_FILES, RECIPES, Docker, parseDockerfile, explain, INSTR, DOCS } = load(load.ALL, 'LEVELS, newWorld, act, solvedBy, FILM, FILM_FILES, RECIPES, Docker, parseDockerfile, explain, INSTR, DOCS');

test('level ids are unique', () => assert.equal(new Set(LEVELS.map(l => l.id)).size, LEVELS.length));
for (const l of LEVELS) test(`level ${l.id}`, () => {
  assert.deepEqual([...newWorld(l).setupErrors], [], 'setup must work');
  for (const [k, steps] of [l.sol, ...(l.alt || [])].entries()) {
    const w = newWorld(l);
    steps.forEach((s, i) => { // solved at the last step; the main answer is never solved before it
      const r = act(w, s), ok = solvedBy(l, w, r);
      if (i === steps.length - 1) assert.ok(ok, `answer ${k} does not pass\n${r.out}${r.err}`); else if (!k) assert.ok(!ok, `solved too early, after step ${i + 1}`);
    });
  }
  for (const c of ['true', 'ls', 'docker version', 'docker frobnicate']) { const w = newWorld(l), r = act(w, c); assert.ok(!solvedBy(l, w, r), `should not pass: ${c}`); }
});
test('the film runs without errors and ends with salmon', () => {
  const w = new Docker(FILM_FILES);
  let r;
  for (const s of FILM) { if (s.add) w.files.Dockerfile = (w.files.Dockerfile || '') + s.add + '\n'; else r = act(w, s.do || s.file); assert.equal(r?.code || 0, 0, s.t + (r?.err || '')); }
  assert.match(r.out, /salmon/);
});
for (const [k, [, files, port]] of Object.entries(RECIPES)) test(`recipe ${k}`, () => {
  if (k === 'blank') return;
  const w = new Docker(files);
  assert.equal(w.run('docker build -t x .').code, 0);
  assert.equal(w.run(`docker run -d -p 9000:${port} x`).code, 0);
  assert.equal(w.run('curl localhost:9000').code, 0);
  const all = parseDockerfile(files.Dockerfile);
  for (const i of all) { const e = explain(i, all, files); assert.ok(e.parts.length && e.why, i.raw); assert.equal(e.warn, '', `${i.raw}: ${e.warn}`); }
});
test('every instruction is documented', () => { for (const i of INSTR) assert.ok(DOCS[i], i); });
