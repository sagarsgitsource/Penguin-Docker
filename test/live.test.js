const test = require('node:test'), assert = require('node:assert/strict');
const load = require('./load'), { LESSONS, RECIPES, lessonFiles, stepsDone, parseDockerfile, snapshot, treeRows, happened, Docker } = load(load.ALL, 'LESSONS, RECIPES, lessonFiles, stepsDone, parseDockerfile, snapshot, treeRows, happened, Docker');
for (const [k, l] of Object.entries(LESSONS)) test(`lesson ${k}: every line works, is counted, and is described`, () => {
  const f = lessonFiles(k), list = parseDockerfile(l.steps.map(s => s.line).join('\n'));
  let a = snapshot(f, list, 0);
  for (let n = 1; n <= list.length; n++) { const b = snapshot(f, list, n); assert.equal(b.err, undefined); assert.equal(stepsDone(k, list.slice(0, n)), n); assert.ok(happened(list[n - 1], a, b, f)); a = b; }
  if (!list.length) return;
  const w = new Docker({ ...f, Dockerfile: l.steps.map(s => s.line).join('\n') });
  w.run('docker build -t x .'); w.run(`docker run -d -p 8000:${RECIPES[l.from][2]} x`);
  assert.equal(w.run('curl localhost:8000').code, 0);
});
test('the picture inside the image', () => {
  const f = lessonFiles('node'), list = parseDockerfile(LESSONS.node.steps.map(s => s.line).join('\n')), row = (n, p) => treeRows(snapshot(f, list, n)).find(r => r.p === p);
  assert.ok(!row(1, '/app')); assert.ok(row(2, '/app').mine);
  assert.ok(!row(3, '/app/server.js')); assert.ok(row(4, '/app/node_modules')); assert.ok(row(5, '/app/server.js').mine);
  assert.match(happened(list[1], snapshot(f, list, 1), snapshot(f, list, 2), f), /did not exist, so Docker made it/);
});
test('a broken line gives an error', () => assert.match(snapshot(lessonFiles('node'), parseDockerfile('FROM node:24\nCOPY nope .'), 2).err, /not found/));
