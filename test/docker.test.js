const test = require('node:test'), assert = require('node:assert/strict');
const load = require('./load'), { Docker, parseDockerfile, explain, yaml } = load(load.ALL, 'Docker, parseDockerfile, explain, yaml');
const DF = 'FROM node:24-alpine\nWORKDIR /app\nCOPY package*.json ./\nRUN npm install\nCOPY . .\nCMD ["node", "server.js"]\n';
const app = () => new Docker({ Dockerfile: DF, 'package.json': '{"dependencies":{"express":"5"}}', 'server.js': "const e = require('express');\ne().get('/', (q, res) => res.send('hi')).listen(3000);\n" });
const fail = (w, c, re) => { const r = w.run(c); assert.notEqual(r.code, 0, c); assert.match(r.err, re); };
const warn = (t, op) => { const a = parseDockerfile(t); return explain(a.find(i => i.op === op), a, {}).warn; };

test('the cache is used down to the first change', () => {
  const w = app();
  assert.doesNotMatch(w.run('docker build -t a .').out, /CACHED/);
  assert.equal(w.run('docker build -t a .').out.match(/CACHED/g).length, 4);
  w.files['server.js'] += '\n';
  const o = w.run('docker build -t a .').out;
  assert.equal(o.match(/CACHED/g).length, 3);
  assert.match(o, / => \[5\/5\] COPY \. \./);
  assert.doesNotMatch(w.run('docker build --no-cache -t a .').out, /CACHED/);
});
test('a container keeps its files until it is deleted, and never changes the image', () => {
  const w = new Docker();
  w.run('docker run -d --name a nginx'); w.run('docker exec a touch /x'); w.run('docker stop a'); w.run('docker start a');
  assert.match(w.run('docker exec a ls /').out, /\bx\b/);
  w.run('docker run -d --name b nginx');
  assert.doesNotMatch(w.run('docker exec b ls /').out, /\bx\b/);
});
test('a file deleted in a later layer still takes up space', () => {
  const w = new Docker({ Dockerfile: 'FROM ubuntu\nRUN apt-get update\nRUN rm -rf /var/lib/apt/lists/*\n', B: 'FROM ubuntu\nRUN apt-get update && rm -rf /var/lib/apt/lists/*\n' });
  w.run('docker build -t a .'); w.run('docker build -t b -f B .');
  assert.ok(w.size(w.img('a')) - w.size(w.img('b')) > 19e6);
});
test('messages for common mistakes', () => {
  const w = app();
  w.run('docker run -d -p 80:80 --name a nginx');
  fail(w, 'docker run -d -p 80:80 nginx', /port is already allocated/);
  fail(w, 'docker run --name a nginx', /already in use/);
  fail(w, 'docker run nosuch', /pull access denied/);
  fail(w, 'docker run nginx:9000', /manifest unknown/);
  fail(w, 'docker rm a', /container is running/);
  fail(w, 'docker build -t x', /requires at least 1 argument/);
  fail(w, 'docker build -t Big .', /must be lowercase/);
  fail(w, 'docker run -z nginx', /unknown shorthand flag: 'z'/);
  fail(w, 'echo "oops', /quote is never closed/);
  w.files.Dockerfile = 'FROM node:24-alpine\nCOPY nope.js .\n'; fail(w, 'docker build .', /"\/nope\.js": not found/);
  w.files.Dockerfile = 'FROM alpine\nRUN apt-get update\n'; fail(w, 'docker build .', /exit code: 127/);
  w.files.Dockerfile = 'RUN ls\n'; fail(w, 'docker build .', /no build stage/);
  w.files.Dockerfile = 'FROM alpine\nUSER 1000\nRUN touch /x\n'; fail(w, 'docker build .', /denied|exit code: 1/);
});
test('a container that is not run in the background holds the terminal', () => {
  const w = new Docker();
  w.run('docker run --name a nginx');
  assert.equal(w.prompt(), '');
  w.run('^C');
  assert.equal(w.con('a').state, 'exited');
  assert.ok(w.prompt());
});
test('yaml: maps, lists, comments and errors', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(yaml('a:\n  b: "1:2" # note\n  c:\n  - x\n  - y\nd: [1, "2"]\ne:\n'))), { a: { b: '1:2', c: ['x', 'y'] }, d: ['1', '2'], e: null });
  assert.throws(() => yaml('a:\n    b: 1\n  c: 2\n'), /line 3/);
});
test('the explanations warn about real mistakes', () => {
  assert.match(warn('FROM node\n', 'FROM'), /version/);
  assert.match(warn('COPPY a b\n', 'COPPY'), /`COPY`/);
  assert.match(warn('FROM node:24\nCOPY . .\nRUN npm install\n', 'COPY'), /package list first/);
  assert.match(warn('FROM alpine:3.23\nRUN apt-get update\n', 'RUN'), /apk add/);
  assert.match(warn('FROM alpine:3.23\nRUN cd /app\n', 'RUN'), /WORKDIR/);
  assert.match(warn("FROM alpine:3.23\nCMD ['ls']\n", 'CMD'), /double quotes/);
  assert.match(warn('FROM alpine:3.23\nENV API_KEY=1\n', 'ENV'), /secret/);
  assert.equal(warn('FROM alpine:3.23\n', 'FROM'), '');
});
