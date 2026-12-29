// The pretend Docker: images made of layers, a build cache, containers, volumes, networks and Compose.
const B = (...n) => Object.fromEntries(n.map(x => [x.includes('/') ? x : '/usr/bin/' + x, BIG(0)]));
const ALPINE = B('/bin/sh', '/sbin/apk', 'wget', 'ping'), DEBIAN = B('/bin/sh', '/bin/bash', 'apt-get', 'apt');
const DIRS = { '/etc': null, '/home': null, '/tmp': null, '/usr': null, '/var': null, '/root': null };
const FULL = { ...DIRS, ...DEBIAN, ...B('curl', 'git', 'wget') };
const NGINX_PAGE = '<h1>Welcome to nginx!</h1>\n';
const USERNODE = { '#user:node': '1', '#own:/home/node': 'node' };
// name: [tags -> [MB, files, extra settings], about]
const HUB = {
  'hello-world': { about: 'prints one message and stops', tags: { latest: [.01, { '/hello': 'text:\nHello from Docker!\nThis message shows that your installation appears to be working correctly.\n' }, { cmd: ['/hello'], scratch: true }] } },
  alpine: { about: 'a tiny Linux', tags: { latest: [8.4, { ...DIRS, ...ALPINE, '/etc/os-release': 'NAME="Alpine Linux"\n' }, { cmd: ['/bin/sh'] }], '3.23': 'latest' } },
  ubuntu: { about: 'a familiar Linux', tags: { latest: [78, { ...DIRS, ...DEBIAN, '/etc/os-release': 'NAME="Ubuntu"\n' }, { cmd: ['/bin/bash'] }], '24.04': 'latest' } },
  busybox: { about: 'the smallest toolbox', tags: { latest: [4.4, { ...DIRS, ...B('/bin/sh', 'wget', 'ping') }, { cmd: ['sh'] }] } },
  nginx: { about: 'a web server', tags: {
    latest: [192, { ...DIRS, ...DEBIAN, ...B('curl', '/usr/sbin/nginx'), '/usr/share/nginx/html/index.html': NGINX_PAGE }, { cmd: ['nginx', '-g', 'daemon off;'], expose: ['80/tcp'] }], '1.29': 'latest',
    alpine: [52, { ...DIRS, ...ALPINE, ...B('curl', '/usr/sbin/nginx'), '/usr/share/nginx/html/index.html': NGINX_PAGE }, { cmd: ['nginx', '-g', 'daemon off;'], expose: ['80/tcp'] }], '1.29-alpine': 'alpine' } },
  node: { about: 'runs JavaScript', tags: {
    24: [1130, { ...FULL, ...USERNODE, ...B('/usr/local/bin/node', '/usr/local/bin/npm') }, { cmd: ['node'] }], latest: '24',
    '24-slim': [230, { ...DIRS, ...DEBIAN, ...USERNODE, ...B('/usr/local/bin/node', '/usr/local/bin/npm') }, { cmd: ['node'] }],
    '24-alpine': [160, { ...DIRS, ...ALPINE, ...USERNODE, ...B('/usr/local/bin/node', '/usr/local/bin/npm') }, { cmd: ['node'] }], alpine: '24-alpine' } },
  python: { about: 'runs Python', tags: {
    3.14: [1100, { ...FULL, ...B('/usr/local/bin/python', '/usr/local/bin/pip') }, { cmd: ['python'] }], latest: '3.14',
    '3.14-slim': [125, { ...DIRS, ...DEBIAN, ...B('/usr/local/bin/python', '/usr/local/bin/pip') }, { cmd: ['python'] }] } },
  golang: { about: 'compiles Go', tags: { 1.27: [860, { ...FULL, '/go': null, ...B('/usr/local/bin/go') }, { cmd: ['bash'], wd: '/go' }], latest: '1.27', '1.27-alpine': [270, { ...DIRS, ...ALPINE, '/go': null, ...B('/usr/local/bin/go') }, { cmd: ['/bin/sh'], wd: '/go' }] } },
  redis: { about: 'a fast key-value store', tags: { latest: [137, { ...DIRS, ...DEBIAN, ...B('redis-cli', '/usr/local/bin/redis-server') }, { cmd: ['redis-server'], expose: ['6379/tcp'], vol: ['/data'], wd: '/data' }], alpine: [70, { ...DIRS, ...ALPINE, ...B('redis-cli', '/usr/local/bin/redis-server') }, { cmd: ['redis-server'], expose: ['6379/tcp'], wd: '/data', vol: ['/data'] }], '8-alpine': 'alpine' } },
  postgres: { about: 'a database', tags: { latest: [456, { ...DIRS, ...DEBIAN, ...B('/usr/local/bin/postgres') }, { cmd: ['postgres'], expose: ['5432/tcp'], vol: ['/var/lib/postgresql'] }], 18: 'latest' } },
};
const splitRef = r => { const i = r.lastIndexOf(':'); return i > 0 && !r.slice(i).includes('/') ? [r.slice(0, i), r.slice(i + 1)] : [r, 'latest']; };
const fullRef = r => splitRef(r.replace(/^docker\.io\/(library\/)?/, '')).join(':');
const mb = n => n >= 1e9 ? (n / 1e9).toFixed(2) + 'GB' : n >= 1e6 ? (n / 1e6).toFixed(n < 1e7 ? 1 : 0) + 'MB' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'kB' : Math.round(n) + 'B';
const json = a => '[' + a.map(x => JSON.stringify(x)).join(', ') + ']';

const INSTR = ['FROM', 'RUN', 'COPY', 'ADD', 'WORKDIR', 'CMD', 'ENTRYPOINT', 'ENV', 'ARG', 'EXPOSE', 'USER', 'VOLUME', 'LABEL', 'HEALTHCHECK', 'SHELL', 'STOPSIGNAL', 'ONBUILD', 'MAINTAINER'];
// Text -> [{ op, line, end, raw, args, flags, list }]. Lines count from 0.
function parseDockerfile(text) {
  const L = text.split('\n'), out = [];
  for (let i = 0; i < L.length; i++) {
    if (!L[i].trim() || /^\s*#/.test(L[i])) continue;
    const line = i; let s = L[i];
    while (/\\\s*$/.test(s) && i + 1 < L.length) { i++; s = s.replace(/\\\s*$/, ' ') + (/^\s*#/.test(L[i]) ? '\\' : L[i].trim()); }
    s = s.trim().replace(/\\$/, '').trim();
    const m = /^(\S+)\s*([\s\S]*)$/.exec(s), op = m[1].toUpperCase();
    let args = m[2]; const flags = {};
    if (/^(COPY|ADD|FROM|RUN|HEALTHCHECK)$/.test(op)) for (let k; (k = /^--([\w-]+)(?:=(\S+))?\s*/.exec(args));) { flags[k[1]] = k[2] ?? true; args = args.slice(k[0].length); }
    let list = null;
    if (/^\[/.test(args)) { try { const j = JSON.parse(args); if (Array.isArray(j) && j.every(x => typeof x === 'string')) list = j; } catch {} }
    out.push({ op, line, end: i, raw: s, args, flags, list, known: INSTR.includes(op) });
  }
  return out;
}
const fill = (s, env) => s.replace(/\\\$/g, '\u0003').replace(/\$(?:\{(\w+)(?::-([^}]*))?\}|(\w+))/g, (_, a, d, b) => env[a || b] || d || '').replace(/\u0003/g, '$');
const pairs = s => { if (!/^[\w.-]+=/.test(s)) { const m = /^(\S+)\s+([\s\S]+)$/.exec(s); return m ? [[m[1], m[2]]] : []; } return words(s.replace(/\$/g, '\\$')).filter(x => !x.op).map(x => { const i = x.indexOf('='); return i < 0 ? [x, ''] : [x.slice(0, i), x.slice(i + 1)]; }); };
const asArgv = i => i.list || ['/bin/sh', '-c', i.args];

// Flags: "p:publish=*" is -p or --publish, takes a value, may repeat.
function flags(args, spec, first) {
  const S = spec.split(' ').filter(Boolean).map(x => { const m = /^(\w?):?([\w-]*)(=?)(\*?)$/.exec(x); return { s: x.includes(':') ? m[1] : '', l: x.includes(':') ? m[2] : m[1] + m[2], v: !!m[3], many: !!m[4] }; }), o = {}, _ = [];
  const put = (f, v) => { if (f.many) (o[f.l] ||= []).push(v); else o[f.l] = v; };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.op) continue;
    if (a === '--') { _.push(...args.slice(i + 1)); break; }
    if (a.startsWith('--')) {
      const [n, ...r] = a.slice(2).split('='), f = S.find(f => f.l === n);
      if (!f) return { bad: `unknown flag: --${n}` };
      if (!f.v) put(f, r.length ? r.join('=') !== 'false' : true); else if (r.length) put(f, r.join('=')); else if (i + 1 < args.length) put(f, args[++i]); else return { bad: `flag needs an argument: --${n}` };
    } else if (a[0] === '-' && a.length > 1) {
      for (let k = 1; k < a.length; k++) {
        const f = S.find(f => f.s === a[k]);
        if (!f) return { bad: `unknown shorthand flag: '${a[k]}' in ${a}` };
        if (!f.v) { put(f, true); continue; }
        const r = a.slice(k + 1).replace(/^=/, '');
        if (r) put(f, r); else if (i + 1 < args.length) put(f, args[++i]); else return { bad: `flag needs an argument: '${a[k]}' in ${a}` };
        break;
      }
    } else { _.push(a); if (first) { _.push(...args.slice(i + 1).filter(x => !x.op)); break; } }
  }
  return { o, _ };
}
const RUNFLAGS = 'd:detach p:publish=* :name= e:env=* :env-file= v:volume=* :rm i:interactive t:tty :network= :net= :restart= w:workdir= u:user= m:memory= :cpus= :entrypoint= h:hostname= l:label=* P:publish-all :pull= :platform= :init :read-only';
const NAMES = ['brave_puffin', 'jolly_walrus', 'eager_seal', 'sleepy_tern', 'happy_krill', 'quirky_orca', 'bold_petrel', 'calm_narwhal'];
const ago = s => s < 1 ? 'Less than a second' : s < 60 ? `${s} seconds` : s < 120 ? 'About a minute' : `${Math.floor(s / 60)} minutes`;

// Compose files use a small part of YAML: maps, lists, and strings.
function yaml(text) {
  const L = text.split('\n').map((r, n) => ({ n: n + 1, r: r.replace(/(^|\s)#.*$/, '') })).filter(x => x.r.trim()).map(x => ({ n: x.n, d: x.r.search(/\S/), s: x.r.trim() }));
  for (const x of text.split('\n')) if (/^\s*\t/.test(x)) throw new Error('yaml: found a tab character. Indent with spaces.');
  let i = 0;
  const atom = s => { if (/^\[.*\]$/.test(s)) { return s.slice(1, -1).split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(x => atom(x.trim())).filter(x => x !== ''); } return /^(["']).*\1$/.test(s) ? s.slice(1, -1) : s; };
  const kv = s => /^("[^"]*"|[^\s:"'][^:]*):(?:\s+(.*))?$/.exec(s);
  const block = d => {
    if (L[i].s === '-' || L[i].s.startsWith('- ')) { const a = []; while (i < L.length && L[i].d === d && /^-(\s|$)/.test(L[i].s)) { a.push(atom(L[i].s.slice(1).trim())); i++; } return a; }
    const o = {};
    while (i < L.length && L[i].d === d) {
      const m = kv(L[i].s);
      if (!m) throw new Error(`yaml: line ${L[i].n}: could not find expected ':'`);
      const k = atom(m[1]); i++;
      if (m[2]) o[k] = atom(m[2]); else if (i < L.length && (L[i].d > d || (L[i].d === d && L[i].s.startsWith('- ')))) o[k] = block(L[i].d); else o[k] = null;
    }
    if (i < L.length && L[i].d > d) throw new Error(`yaml: line ${L[i].n}: this line is indented too far`);
    return o;
  };
  if (!L.length) return {};
  const r = block(L[0].d);
  if (i < L.length) throw new Error(`yaml: line ${L[i].n}: the indentation does not line up`);
  return r;
}
const envMap = e => Array.isArray(e) ? Object.fromEntries(e.map(x => { const i = x.indexOf('='); return [x.slice(0, i), x.slice(i + 1)]; })) : Object.fromEntries(Object.entries(e || {}).map(([k, v]) => [k, v ?? '']));

class Docker {
  constructor(files = {}) {
    this.files = { ...files }; this.images = []; this.conts = []; this.vols = {}; this.cache = {}; this.t = 0; this.n = 0; this.pushed = []; this.user = null; this.page = null; this.tty = null; this.last = null;
    this.nets = { bridge: { id: hash('bridge') }, host: { id: hash('host') }, none: { id: hash('none') } };
    this.sh = new Sh({ host: true, cwd: HOME, fs: new FS({ '/home/penguin': null }, [{ dst: HOME, store: this.files }]), docker: a => this.docker(a), fetch: (h, p, u) => this.fetch(h, p, u) });
  }
  get log() { return this.sh.log; }
  say(s) { return this.sh.say(s); }
  bad(s, c = 1) { return this.sh.err(s, c); }
  daemon(s, c = 1) { return this.bad((c >= 125 ? 'docker: ' : '') + 'Error response from daemon: ' + s, c); }
  ev(k, o = {}) { this.log.push({ ev: { k, ...o } }); }
  // Runs one typed line. Returns everything printed, with the moments the picture should animate.
  run(line) {
    this.t += 4;
    this.sh.log = [];
    let code = 0;
    if (this.tty) code = this.inside(line);
    else code = this.sh.run(line);
    this.sh.gone = false;
    const log = this.sh.log;
    this.sh.log = [];
    return { log, code, out: log.map(x => x.o || '').join(''), err: log.map(x => x.e || '').join('') };
  }
  prompt() { return !this.tty ? `${this.sh.cwd.replace(/^\/home\/penguin/, '~')} $ ` : this.tty.sh ? `${this.tty.sh.user}@${this.tty.sh.name}:${this.tty.sh.cwd} # ` : ''; }
  inside(line) {
    const T = this.tty, c = T.c;
    if (!T.sh) { this.tty = null; this.stop(c, 0); return this.say('^C\n'); }
    T.sh.log = [];
    const code = T.sh.run(line);
    this.log.push(...T.sh.log);
    if (T.sh.gone) { this.tty = null; if (T.main) this.end(c, 0); }
    return code;
  }

  // ---- looking things up ----
  img(r) { const f = fullRef(r); return this.images.find(i => i.tags.includes(f)) || (/^[0-9a-f]{4,64}$/.test(r) ? this.images.find(i => i.id.startsWith(r)) : null); }
  con(r) { return this.conts.find(c => c.name === r) || (/^[0-9a-f]{1,64}$/.test(r) ? this.conts.find(c => c.id.startsWith(r)) : null); }
  fsOf(c) { return new FS(c.fs, c.mounts.map(m => ({ dst: m.dst, ro: m.ro, store: m.bind !== undefined ? this.bindStore(m.bind) : this.vols[m.vol] || {} }))); }
  // A bind mount is your real folder, so writes go straight back to it.
  bindStore(dir) {
    if (!dir) return this.files;
    const f = this.files, pre = dir + '/';
    return new Proxy({}, { get: (_, k) => typeof k === 'string' ? f[pre + k] : undefined, set: (_, k, v) => { f[pre + k] = v; return true; }, deleteProperty: (_, k) => delete f[pre + k], ownKeys: () => Object.keys(f).filter(x => x.startsWith(pre)).map(x => x.slice(pre.length)), getOwnPropertyDescriptor: (_, k) => pre + k in f ? { enumerable: true, configurable: true, value: f[pre + k] } : undefined });
  }
  shell(c, o = {}) { return new Sh({ fs: this.fsOf(c), cwd: c.wd, env: { ...c.env }, user: c.user, name: c.host, cid: c.id, main: c.argv.join(' '), self: c, fsOf: x => this.fsOf(x), find: h => this.peer(c, h), fetch: (h, p, u) => this.fetchIn(c, h, p, u), ...o }); }
  peer(c, h) { return this.conts.find(x => x.state === 'running' && x.nets.some(n => c.nets.includes(n) && n !== 'none' && (x.ip === h || (n !== 'bridge' && (x.name === h || x.alias === h || x.id.startsWith(h)))))); }
  answer(c, port, url) { const s = c.proc?.serve; if (!s || s.port !== port) return null; const b = s.body(url); return b ?? '404 Not Found'; }
  fetch(h, port, url) {
    if (!/^(localhost|127\.0\.0\.1|0\.0\.0\.0)$/.test(h)) return { e: `curl: (6) Could not resolve host: ${h}`, code: 6 };
    const c = this.conts.find(c => c.state === 'running' && c.ports.some(p => p[0] === port)), addr = `localhost:${port}${url === '/' ? '' : url}`;
    if (!c) { this.page = { addr, ok: false, body: 'This site can’t be reached' }; this.ev('visit', { port, ok: false }); return { e: `curl: (7) Failed to connect to localhost port ${port} after 0 ms: Could not connect to server`, code: 7 }; }
    const body = this.answer(c, c.ports.find(p => p[0] === port)[1], url), ok = body !== null && c.proc.serve.open;
    this.page = { addr, ok, body: ok ? body : 'The connection was reset' };
    this.ev('visit', { port, c: c.id, ok });
    if (ok) c.logs.push(`GET ${url} 200`);
    return ok ? { body } : { e: 'curl: (56) Recv failure: Connection reset by peer', code: 56 };
  }
  fetchIn(c, h, port, url) {
    const x = /^(localhost|127\.0\.0\.1)$/.test(h) ? c : this.peer(c, h);
    if (!x) return { e: `curl: (6) Could not resolve host: ${h}`, code: 6 };
    const body = this.answer(x, port, url);
    if (x !== c) this.ev('talk', { a: c.id, b: x.id, ok: body !== null });
    return body === null || (x !== c && !x.proc.serve.open) ? { e: `curl: (7) Failed to connect to ${h} port ${port} after 0 ms: Could not connect to server`, code: 7 } : { body };
  }

  // ---- images ----
  pull(ref, quiet) {
    const f = fullRef(ref), [n, t] = splitRef(f), pushed = this.pushed.find(p => p.ref === f);
    if (pushed) { let i = this.images.find(i => i.id === pushed.img.id); if (!i) this.images.push(i = { ...pushed.img, tags: [] }); this.retag(i, f); this.ev('pull', { img: i.id }); if (!quiet) this.say(`Status: Downloaded newer image for ${f}\n`); return i; }
    let h = HUB[n]?.tags[t];
    if (!HUB[n]) { this.daemon(`pull access denied for ${n}, repository does not exist or may require 'docker login'`); return null; }
    if (typeof h === 'string') h = HUB[n].tags[h];
    if (!h) { this.daemon(`manifest for ${f} not found: manifest unknown`); return null; }
    if (!quiet) this.say(`${t === 'latest' && !ref.includes(':') ? 'Using default tag: latest\n' : ''}${t}: Pulling from library/${n}\n`);
    const id = hash(n + h[0]);
    let i = this.images.find(i => i.id === id);
    if (i) { if (!i.tags.includes(f)) this.retag(i, f); if (!quiet) this.say(`Status: Image is up to date for ${f}\n`); return i; }
    const x = h[2];
    i = { id, tags: [f], base: f, layers: [{ key: id, op: 'FROM', by: f, size: h[0] * 1e6, base: true }], fs: { ...h[1] }, cfg: { env: {}, wd: x.wd || '/', cmd: x.cmd, entry: null, expose: x.expose || [], vol: x.vol || [], user: 'root', labels: {} }, t: this.t };
    this.images.push(i);
    if (!quiet) this.say(`${id.slice(0, 12)}: Pulling fs layer\n`);
    this.ev('pull', { img: id });
    if (!quiet) this.say(`${id.slice(0, 12)}: Pull complete\nStatus: Downloaded newer image for ${f}\n`);
    return i;
  }
  retag(i, f) { for (const x of this.images) x.tags = x.tags.filter(t => t !== f); i.tags.push(f); }
  size(i) { return i.layers.reduce((a, l) => a + l.size, 0); }
  context(ig) {
    const rules = ig ? ig.split('\n').map(x => x.trim()).filter(x => x && x[0] !== '#').map(x => { const no = x[0] === '!', p = x.replace(/^!/, '').replace(/^\.?\/|\/$/g, ''); return { no, re: new RegExp(globRe(p).source.replace(/\$$/, '(?:/.*)?$')) }; }) : [];
    return Object.fromEntries(Object.entries(this.files).filter(([p]) => { let out = false; for (const r of rules) if (r.re.test(p)) out = !r.no; return !out; }));
  }
  build(o) {
    const fail = (s, line, code = 1) => { if (line !== undefined) this.ev('fail', { line, file: fname }); this.bad(s, code); return null; };
    const fname = o.file || 'Dockerfile', src = this.files[fname];
    this.say(' => [internal] load build definition from ' + fname + '\n');
    if (typeof src !== 'string') return fail(`ERROR: failed to build: failed to solve: failed to read dockerfile: open ${fname}: no such file or directory`);
    const I = parseDockerfile(src);
    if (!I.length) return fail('ERROR: failed to build: failed to solve: the Dockerfile cannot be empty');
    const near = I.find(i => !i.known);
    if (near) return fail(`ERROR: failed to build: failed to solve: dockerfile parse error on line ${near.line + 1}: unknown instruction: ${near.raw.split(/\s/)[0]}`, near.line);
    const empty = I.find(i => !i.args.trim());
    if (empty) return fail(`ERROR: failed to build: failed to solve: dockerfile parse error on line ${empty.line + 1}: ${empty.op} requires at least one argument`, empty.line);
    const lead = I.find(i => i.op !== 'ARG');
    if (!lead || lead.op !== 'FROM') return fail('ERROR: failed to build: failed to solve: no build stage in current context', (lead || I[0]).line);
    // Stages, and which of them the final image needs.
    const globals = {}, stages = [];
    for (const i of I) {
      if (i.op === 'FROM') { const m = /^(\S+)(?:\s+as\s+(\S+))?$/i.exec(i.args); if (!m) return fail(`ERROR: failed to build: failed to solve: dockerfile parse error on line ${i.line + 1}: FROM requires either one or three arguments`, i.line); stages.push({ from: m[1], name: m[2] || '', at: i, steps: [] }); }
      else if (stages.length) stages[stages.length - 1].steps.push(i);
      else { const [k, v = ''] = i.args.split('='); globals[k] = o.args[k] ?? v.replace(/^"|"$/g, ''); }
    }
    for (const s of stages) s.from = fill(s.from, globals);
    const find = (r, before) => stages.slice(0, before).findLast?.((s, k) => s.name === r || String(k) === r) || stages.slice(0, before).filter((s, k) => s.name === r || String(k) === r).pop();
    let goal = stages.length - 1;
    if (o.target) { goal = stages.findIndex(s => s.name === o.target); if (goal < 0) return fail(`ERROR: failed to build: failed to solve: target stage "${o.target}" could not be found`); }
    const need = new Set();
    (function mark(k) { if (need.has(k)) return; need.add(k); const s = stages[k]; for (const r of [s.from, ...s.steps.map(i => i.flags.from).filter(Boolean)]) { const f = find(r, k); if (f) mark(stages.indexOf(f)); } })(goal);
    const ig = this.context(this.files['.dockerignore']), many = stages.length > 1;
    const rec = this.last = { stages: [], tag: o.tags[0] || '', failed: false, img: null };
    let made = null;
    for (let k = 0; k <= goal; k++) {
      if (!need.has(k)) continue;
      const s = stages[k], par = find(s.from, k), disk = s.steps.filter(i => /^(RUN|COPY|ADD|WORKDIR)$/.test(i.op)), total = disk.length + 1, name = many ? (s.name || `stage-${k}`) + ' ' : '';
      let b, local = !!par || s.from === 'scratch', busted = !!o.noCache;
      if (par) b = par.out; else if (s.from === 'scratch') b = { id: 'scratch', layers: [], fs: {}, cfg: { env: {}, wd: '/', cmd: null, entry: null, expose: [], vol: [], user: 'root', labels: {} } };
      else {
        const had = this.img(s.from); local = !!had;
        if (!had) { const n0 = this.log.length; b = this.pull(s.from, true); if (!b) { this.log.splice(n0); rec.failed = true; return fail(`ERROR: failed to build: failed to solve: ${s.from}: failed to resolve source metadata for docker.io/library/${fullRef(s.from)}: not found`, s.at.line); } } else b = had;
      }
      const cfg = JSON.parse(JSON.stringify(b.cfg)), layers = b.layers.map(l => ({ ...l }));
      let fs = b.fs, chain = b.layers.map(l => l.key).join() || 'scratch', args = {}, n = 1;
      const view = { name: s.name || (many ? `stage ${k}` : ''), layers, final: k === goal };
      rec.stages.push(view);
      this.say(` => [${name}1/${total}] FROM ${s.from === 'scratch' || par ? s.from : 'docker.io/library/' + fullRef(s.from)}\n`);
      this.ev('step', { line: s.at.line, end: s.at.end, op: 'FROM', src: par ? 'image' : 'hub', cached: local, layer: layers.map(l => l.key), stage: rec.stages.length - 1, file: fname });
      for (const i of s.steps) {
        const env = { ...args, ...cfg.env }, val = /^(RUN|CMD|ENTRYPOINT|HEALTHCHECK|SHELL)$/.test(i.op) ? i.args : fill(i.args, env);
        let copy = null, sum = '';
        if (i.op === 'COPY' || i.op === 'ADD') {
          copy = this.gather(i, val, ig, find, k, cfg, fs);
          if (copy.e) { rec.failed = true; this.say(` => ERROR [${name}${++n}/${total}] ${i.raw}\n`); return fail(copy.e, i.line); }
          sum = hash(JSON.stringify(copy.files));
        }
        const key = hash([chain, i.op, JSON.stringify(i.flags), val, sum, i.op === 'RUN' ? JSON.stringify(args) : ''].join('|')), hit = !busted && this.cache[key], isDisk = /^(RUN|COPY|ADD|WORKDIR)$/.test(i.op);
        const lay = { key, op: i.op, by: i.raw, size: 0, meta: !isDisk, cached: !!hit, line: i.line };
        if (isDisk) n++;
        const label = ` [${name}${n}/${total}] ${i.raw.replace(/\s+/g, ' ')}\n`;
        if (i.op === 'ENV') for (const [a, v] of pairs(i.args)) cfg.env[a] = fill(v, env);
        else if (i.op === 'ARG') { const [a, v] = i.args.split('='); args[a] = o.args[a] ?? (v !== undefined ? fill(v.replace(/^"|"$/g, ''), env) : globals[a] ?? ''); }
        else if (i.op === 'EXPOSE') cfg.expose = [...new Set([...cfg.expose, ...val.split(/\s+/).map(p => p.includes('/') ? p : p + '/tcp')])];
        else if (i.op === 'USER') cfg.user = val.split(':')[0];
        else if (i.op === 'CMD') cfg.cmd = asArgv(i);
        else if (i.op === 'ENTRYPOINT') { cfg.entry = asArgv(i); if (!s.steps.some(x => x.op === 'CMD' && x.line < i.line)) cfg.cmd = null; }
        else if (i.op === 'VOLUME') cfg.vol = [...cfg.vol, ...(i.list || val.split(/\s+/))];
        else if (i.op === 'LABEL') for (const [a, v] of pairs(val)) cfg.labels[a] = v;
        else if (i.op === 'HEALTHCHECK') cfg.health = val;
        else if (i.op === 'WORKDIR') cfg.wd = norm(cfg.wd, val);
        if (isDisk) {
          if (hit) { fs = hit.fs; lay.size = hit.size; this.say(` => CACHED${label}`); }
          else {
            busted = true;
            const nu = { ...fs };
            if (i.op === 'WORKDIR') { if (!(cfg.wd in nu) && cfg.wd !== '/') nu[cfg.wd] = null; this.say(` =>${label}`); }
            else if (copy) { Object.assign(nu, copy.files); this.say(` =>${label}`); }
            else {
              if (!('/bin/sh' in nu)) { rec.failed = true; return fail(`ERROR: failed to build: failed to solve: process "/bin/sh -c ${i.args}" did not complete successfully: exec: "/bin/sh": no such file or directory`, i.line); }
              const sh = new Sh({ fs: new FS(nu), cwd: cfg.wd, env: { ...args, ...cfg.env }, user: cfg.user, name: 'buildkitsandbox' }), code = i.list ? sh.exec(i.list) : sh.run(i.args);
              const text = sh.log.map(x => x.o ?? x.e ?? '').join('');
              this.say(` =>${code ? ' ERROR' : ''}${label}`);
              if (code) { rec.failed = true; this.ev('fail', { line: i.line, file: fname }); this.bad(text ? lines(text).map(l => '    ' + l).join('\n') + '\n' : ''); this.bad(`ERROR: failed to build: failed to solve: process "/bin/sh -c ${i.args}" did not complete successfully: exit code: ${code}`); return null; }
              this.say(text ? lines(text).map(l => `    ${l}`).join('\n') + '\n' : '');
            }
            for (const p in nu) if (p[0] === '/' && nu[p] !== fs[p]) lay.size += sizeOf(nu[p]);
            fs = nu;
            this.cache[key] = { fs, size: lay.size };
          }
        }
        chain = key;
        if (!isDisk && !busted) lay.cached = !!this.cache[key]; if (!isDisk) this.cache[key] ||= { fs, size: 0 };
        layers.push(lay);
        this.ev('step', { line: i.line, end: i.end, op: i.op, src: i.op === 'RUN' ? 'run' : copy ? (i.flags.from ? 'stage' : 'folder') : 'meta', layer: [key], stage: rec.stages.length - 1, cached: lay.cached, file: fname });
      }
      s.out = { id: hash('img' + chain + JSON.stringify(cfg)), layers, fs, cfg };
      made = s.out;
    }
    let img = this.images.find(i => i.id === made.id);
    if (!img) { img = { ...made, tags: [], t: this.t, built: true, layers: made.layers.map(l => ({ ...l })) }; this.images.push(img); }
    for (const t of o.tags) this.retag(img, fullRef(t));
    rec.img = img.id;
    this.say(` => exporting to image\n => => writing image sha256:${img.id.slice(0, 12)}\n${o.tags.map(t => ` => => naming to docker.io/library/${fullRef(t)}\n`).join('')}`);
    this.ev('built', { img: img.id });
    return img;
  }
  gather(i, val, ctx, find, k, cfg, fs) {
    const a = i.list ? i.list.slice() : val.split(/\s+/), E = 'ERROR: failed to build: failed to solve: ';
    if (a.length < 2) return { e: `${E}dockerfile parse error on line ${i.line + 1}: ${i.op} requires at least two arguments, but only one was provided. Destination could not be determined.` };
    const dst = a.pop(), to = norm(cfg.wd, dst), files = {};
    let src = ctx, root = '';
    if (i.flags.from) { const s = find(i.flags.from, k); if (s) src = s.out.fs; else { const im = this.img(i.flags.from) || this.pull(i.flags.from, true); if (!im) return { e: `${E}${i.flags.from}: not found` }; src = im.fs; } root = '/'; }
    const into = /\/$/.test(dst) || dst === '.' || dst === './' || a.length > 1 || a.some(x => /[*?]/.test(x)) || fs[to] === null || Object.keys(fs).some(p => p.startsWith(to + '/')), keys = Object.keys(src).filter(p => p[0] !== '#');
    if (a.length > 1 && !/\/$|^\.$/.test(dst)) return { e: `${E}dockerfile parse error on line ${i.line + 1}: When using ${i.op} with more than one source file, the destination must be a directory and end with a /` };
    for (const s of a) {
      if (i.op === 'ADD' && /^https?:/.test(s)) { files[into ? norm(to, s.split('/').pop()) : to] = 'downloaded\n'; continue; }
      if (/^\.\.\//.test(s) && !root) return { e: `${E}failed to compute cache key: "${s.replace(/^(\.\.\/)+/, '/')}": not found. COPY cannot reach outside the build context.` };
      const p = norm('/', s).slice(root ? 0 : 1), glob = /[*?]/.test(s), re = glob && globRe(p);
      if (!glob && typeof src[p] === 'string') { files[into ? norm(to, p.split('/').pop()) : to] = src[p]; continue; }
      const inside = keys.filter(x => glob ? re.test(x) && typeof src[x] === 'string' : p === '' || p === '/' || x.startsWith(p + '/'));
      if (!inside.length && !(p in src) && !(p === '' )) return { e: `${E}failed to compute cache key: failed to calculate checksum of ref: "${s.startsWith('/') ? s : '/' + s.replace(/^\.\//, '')}": not found${!root && p in this.files ? ' (excluded by .dockerignore)' : ''}` };
      if (!glob) files[to] = null;
      for (const x of inside) files[norm(to, glob ? x.split('/').pop() : p === '' || p === '/' ? x : x.slice(p.length + 1))] = src[x];
    }
    if (i.flags.chown) files['#own:' + to] = String(i.flags.chown).split(':')[0];
    return { files };
  }

  // ---- containers ----
  create(o, ref, argv) {
    let i = this.img(ref);
    if (!i) { this.bad(`Unable to find image '${fullRef(ref)}' locally`); this.log[this.log.length - 1] = { o: `Unable to find image '${fullRef(ref)}' locally\n` }; i = this.pull(ref.includes(':') ? ref : ref + ':latest'); if (!i) return null; }
    if (o.name && this.conts.some(c => c.name === o.name)) { this.daemon(`Conflict. The container name "/${o.name}" is already in use by container "${this.con(o.name).id.slice(0, 12)}". You have to remove (or rename) that container to be able to reuse that name.`, 125); return null; }
    const env = { ...i.cfg.env };
    if (o['env-file']) { const t = this.files[o['env-file']]; if (typeof t !== 'string') { this.bad(`docker: open ${o['env-file']}: no such file or directory`, 125); return null; } Object.assign(env, envMap(lines(t).filter(x => x && x[0] !== '#'))); }
    for (const e of o.env || []) { const k = e.indexOf('='); if (k > 0) env[e.slice(0, k)] = e.slice(k + 1); }
    const ports = [];
    for (const p of o.publish || []) { const m = /^(?:\d+\.[\d.]+:)?(?:(\d+):)?(\d+)(?:\/tcp)?$/.exec(p); if (!m) { this.bad(`docker: invalid publish opts format (should be name=value but got '${p}')`, 125); return null; } ports.push([+(m[1] || 32768 + this.n), +m[2]]); }
    if (o['publish-all']) i.cfg.expose.forEach((p, k) => ports.push([32768 + this.n * 4 + k, parseInt(p)]));
    const mounts = [], net = o.network || o.net || 'bridge';
    if (!this.nets[net]) { this.daemon(`failed to set up container networking: network ${net} not found`, 125); return null; }
    for (const v of o.volume || []) {
      const [s, d, r] = v.split(':');
      if (!d) { const n = hash('v' + this.n + v); this.vols[n] = {}; mounts.push({ vol: n, dst: norm('/', s) }); continue; }
      if (d[0] !== '/') { this.daemon(`invalid volume specification: '${v}': invalid mount config: mount path must be absolute`, 125); return null; }
      if (/^[./~]/.test(s)) { const p = norm(HOME, s); mounts.push({ bind: p === HOME ? '' : p.startsWith(HOME + '/') ? p.slice(HOME.length + 1) : p, dst: norm('/', d), ro: r === 'ro' }); }
      else { if (!/^[\w][\w.-]+$/.test(s)) { this.daemon(`create ${s}: "${s}" includes invalid characters for a local volume name`, 125); return null; } this.ensureVol(s, i, norm('/', d)); mounts.push({ vol: s, dst: norm('/', d), ro: r === 'ro' }); }
    }
    for (const d of i.cfg.vol) if (!mounts.some(m => m.dst === d)) { const n = hash('anon' + this.n + d); this.vols[n] = {}; mounts.push({ vol: n, dst: d, anon: true }); }
    const id = hash('c' + this.n), entry = o.entrypoint !== undefined ? (o.entrypoint ? [o.entrypoint] : []) : i.cfg.entry || [], cmd = argv.length ? argv : o.entrypoint !== undefined ? [] : i.cfg.cmd || [];
    if (!entry.length && !cmd.length) { this.daemon('no command specified', 125); return null; }
    const c = { id, name: o.name || NAMES[this.n % NAMES.length] + (this.n >= NAMES.length ? this.n : ''), image: ref, img: i.id, argv: [...entry, ...cmd], env, ports, mounts, nets: [net], fs: { ...i.fs }, baseFs: i.fs, wd: norm('/', o.workdir || i.cfg.wd), user: o.user || i.cfg.user, host: o.hostname || id.slice(0, 12), rm: !!o.rm, tty: !!(o.interactive && o.tty) || !!o.interactive, state: 'created', code: 0, logs: [], made: this.t, at: this.t, ip: '', restart: o.restart || 'no', memory: o.memory || '', labels: { ...i.cfg.labels }, health: i.cfg.health };
    if (c.wd !== '/' && !(c.wd in c.fs) && !this.fsOf(c).isDir(c.wd)) c.baseFs = c.fs = { ...c.fs, [c.wd]: null };
    if (c.baseFs === c.fs) c.fs = { ...c.fs };
    this.n++;
    this.conts.push(c);
    this.ev('create', { c: id, img: i.id, name: c.name, cmd: c.argv.join(' ') });
    return c;
  }
  ensureVol(n, i, dst) { if (this.vols[n] && Object.keys(this.vols[n]).length) return; this.vols[n] ||= {}; if (i) for (const p in i.fs) if (p.startsWith(dst + '/')) this.vols[n][p.slice(dst.length + 1)] = i.fs[p]; }
  start(c) {
    if (c.state === 'running') return 0;
    for (const [h] of c.ports) if (this.conts.some(x => x !== c && x.state === 'running' && x.ports.some(p => p[0] === h))) return this.daemon(`failed to set up container networking: driver failed programming external connectivity on endpoint ${c.name}: Bind for 0.0.0.0:${h} failed: port is already allocated`, 125);
    const s = this.shell(c, { tty: c.tty, log: [] });
    if (!/^(root|0|\d+)$/.test(c.user) && !c.fs['#user:' + c.user]) return this.daemon(`unable to find user ${c.user}: no matching entries in passwd file`, 126);
    const p = startProgram(s, c.argv);
    if (p.missing) { c.code = 127; return this.daemon(`failed to create task for container: failed to create shim task: OCI runtime create failed: runc create failed: unable to start container process: error during container init: exec: "${p.missing}": executable file not found in $PATH`, 127); }
    c.logs.push(...p.logs); c.at = this.t; c.ip = `172.17.0.${2 + this.conts.indexOf(c)}`;
    if (p.run) { c.state = 'running'; c.proc = p; c.kind = p.kind; c.code = 0; this.ev('start', { c: c.id }); } else { c.state = 'exited'; c.code = p.code; c.proc = null; this.ev('start', { c: c.id }); this.ev('exit', { c: c.id, code: p.code }); }
    return 0;
  }
  end(c, code) { c.state = 'exited'; c.code = code; c.at = this.t; c.proc = null; this.ev('exit', { c: c.id, code }); if (c.rm) this.drop(c); }
  stop(c, code = c.kind === 'shell' || c.kind === 'sleep' ? 137 : 0) { if (c.state === 'running' || c.state === 'paused') this.end(c, code); }
  drop(c) { this.conts = this.conts.filter(x => x !== c); for (const m of c.mounts) if (m.anon && c.rm) delete this.vols[m.vol]; this.ev('rm', { c: c.id }); }

  // ---- the docker command ----
  docker(a) {
    let [c, ...r] = a;
    const G = { container: { ls: 'ps', list: 'ps', prune: 'cprune' }, image: { ls: 'images', list: 'images', rm: 'rmi', prune: 'iprune' }, builder: { prune: 'bprune' } };
    if (!c || c === '--help' || c === 'help') return this.say('Usage:  docker [OPTIONS] COMMAND\n\nCommon Commands:\n  run  exec  ps  build  pull  push  images  login\n\nManagement Commands:\n  compose  container  image  network  volume  system\n\nCommands:\n  create start stop restart kill pause unpause rm rename logs\n  inspect cp diff commit stats top port tag rmi history version info\n');
    if (c === '--version' || c === '-v') return this.say('Docker version 29.1.3, build f52814d\n');
    if (G[c]) { const k = r.shift(); c = G[c][k] || (['cprune', 'iprune', 'bprune'].includes(k) ? '?' : k) || '?'; }
    const f = Object.hasOwn(CLI, c) && !/^[cib]prune$/.test(a[0]) ? CLI[c] : null;
    if (!f) return this.bad(`docker: unknown command: docker ${a.join(' ')}\n\nRun 'docker --help' for more information`);
    if (r.includes('--help')) return this.say((typeof REF !== 'undefined' && REF[c] ? `Usage:  ${REF[c][1]}\n\n${REF[c][0]}\n` : `docker ${c}\n`));
    return f(this, r) || 0;
  }
}
const use = (w, r, spec, n, name, first) => { const x = flags(r, spec, first); if (x.bad) { w.bad(`${x.bad}\n\nUsage:  docker ${name}\n\nRun 'docker ${name.split(' ')[0]} --help' for more information`, 125); return null; } if (x._.length < n) { w.bad(`docker: 'docker ${name.split(' ')[0]}' requires at least ${n} argument${n > 1 ? 's' : ''}\n\nUsage:  docker ${name}`); return null; } return x; };
const each = (w, l, f) => { let code = 0; for (const n of l) { const c = w.con(n); if (!c) code = w.daemon(`No such container: ${n}`); else code = f(c, n) || code; } return code; };
const short12 = x => x.id.slice(0, 12);
const portText = (c, live) => c.state !== 'running' && live ? '' : [...c.ports.map(p => `0.0.0.0:${p[0]}->${p[1]}/tcp`)].join(', ');
const state = (w, c) => c.state === 'running' ? `Up ${ago(w.t - c.at)}` : c.state === 'paused' ? `Up ${ago(w.t - c.at)} (Paused)` : c.state === 'created' ? 'Created' : `Exited (${c.code}) ${ago(w.t - c.at)} ago`;
const dig = (o, f) => { const t = f.replace(/\{\{\s*(?:json\s+)?\.?([\w.]*)\s*\}\}/g, (_, p) => { let v = o; for (const k of p.split('.').filter(Boolean)) v = v?.[k]; return typeof v === 'object' ? JSON.stringify(v) : v ?? '<no value>'; }); return t; };
const CLI = {
  version: w => w.say('Client: Docker Engine - Community\n Version:           29.1.3\n\nServer: Docker Engine - Community\n Engine:\n  Version:          29.1.3\n'),
  info: w => w.say(`Server:\n Containers: ${w.conts.length}\n  Running: ${w.conts.filter(c => c.state === 'running').length}\n  Stopped: ${w.conts.filter(c => c.state !== 'running').length}\n Images: ${w.images.length}\n`),
  pull: (w, r) => { const x = use(w, r, 'q:quiet :platform=', 1, 'pull NAME[:TAG]'); return !x ? 125 : w.pull(x._[0]) ? w.say(`docker.io/library/${fullRef(x._[0])}\n`) : 1; },
  run: (w, r) => {
    const x = use(w, r, RUNFLAGS, 1, 'run [OPTIONS] IMAGE [COMMAND] [ARG...]', true);
    if (!x) return 125;
    const { o } = x, c = w.create(o, x._[0], x._.slice(1));
    if (!c) return 125;
    const code = w.start(c);
    if (code) { if (c.rm) w.drop(c); return code; }
    if (o.detach) { w.say(c.id + '\n'); if (c.state !== 'running' && c.rm) w.drop(c); return 0; }
    if (c.state === 'exited') { const t = c.logs.join('\n'); if (t) (c.code ? w.bad(t, c.code) : w.say(t + '\n')); if (c.rm) w.drop(c); return c.code; }
    if (c.kind === 'shell') { w.tty = { c, main: true, sh: w.shell(c) }; return 0; }
    w.say(c.logs.join('\n') + (c.logs.length ? '\n' : ''));
    w.tty = { c };
    return 0;
  },
  create: (w, r) => { const x = use(w, r, RUNFLAGS, 1, 'create [OPTIONS] IMAGE [COMMAND] [ARG...]', true), c = x && w.create(x.o, x._[0], x._.slice(1)); return c ? w.say(c.id + '\n') : 125; },
  start: (w, r) => { const x = use(w, r, 'a:attach i:interactive', 1, 'start CONTAINER [CONTAINER...]'); return x ? each(w, x._, (c, n) => { const k = w.start(c); if (!k) { if (x.o.attach && c.state === 'exited') w.say(c.logs.slice(-20).join('\n') + '\n'); else w.say(n + '\n'); } return k ? 1 : 0; }) : 125; },
  stop: (w, r) => { const x = use(w, r, 't:time= :timeout=', 1, 'stop CONTAINER [CONTAINER...]'); return x ? each(w, x._, (c, n) => { w.stop(c); w.say(n + '\n'); }) : 125; },
  kill: (w, r) => { const x = use(w, r, 's:signal=', 1, 'kill CONTAINER [CONTAINER...]'); return x ? each(w, x._, (c, n) => { if (c.state !== 'running') return w.daemon(`cannot kill container: ${n}: container ${c.id.slice(0, 12)} is not running`); w.stop(c, 137); w.say(n + '\n'); }) : 125; },
  restart: (w, r) => { const x = use(w, r, 't:time=', 1, 'restart CONTAINER [CONTAINER...]'); return x ? each(w, x._, (c, n) => { const rm = c.rm; c.rm = false; w.stop(c); c.rm = rm; const k = w.start(c); if (!k) w.say(n + '\n'); return k; }) : 125; },
  pause: (w, r) => each(w, r, (c, n) => { if (c.state !== 'running') return w.daemon(`container ${n} is not running`); c.state = 'paused'; w.say(n + '\n'); }),
  unpause: (w, r) => each(w, r, (c, n) => { if (c.state !== 'paused') return w.daemon(`container ${n} is not paused`); c.state = 'running'; w.say(n + '\n'); }),
  rm: (w, r) => { const x = use(w, r, 'f:force v:volumes', 1, 'rm [OPTIONS] CONTAINER [CONTAINER...]'); return x ? each(w, x._, (c, n) => { if (c.state === 'running' || c.state === 'paused') { if (!x.o.force) return w.daemon(`cannot remove container "${n}": container is running: stop the container before removing or force remove`); } if (x.o.volumes) for (const m of c.mounts) if (m.anon) delete w.vols[m.vol]; w.drop(c); w.say(n + '\n'); }) : 125; },
  rename: (w, r) => r.length < 2 ? w.bad('docker: \'docker rename\' requires 2 arguments') : each(w, [r[0]], c => { if (w.conts.some(x => x.name === r[1])) return w.daemon(`Conflict. The container name "/${r[1]}" is already in use`); c.name = r[1]; }),
  ps: (w, r) => {
    const x = use(w, r, 'a:all q:quiet f:filter=* l:latest s:size n:last= :no-trunc :format=', 0, 'ps [OPTIONS]');
    if (!x) return 125;
    let l = w.conts.filter(c => x.o.all || x.o.latest || x.o.filter?.some(f => f.startsWith('status=')) || c.state === 'running' || c.state === 'paused').reverse();
    if (x.o.latest) l = l.slice(0, 1);
    for (const f of x.o.filter || []) { const [k, v] = f.split('='); l = l.filter(c => k === 'name' ? c.name.includes(v) : k === 'status' ? c.state === v : k === 'ancestor' ? fullRef(c.image) === fullRef(v) : true); }
    if (x.o.quiet) return w.say(l.map(c => short12(c) + '\n').join(''));
    if (x.o.format) return w.say(l.map(c => dig({ ID: short12(c), Names: c.name, Image: c.image, Status: state(w, c), Ports: portText(c, 1) }, x.o.format) + '\n').join(''));
    return w.say(table([['CONTAINER ID', 'IMAGE', 'COMMAND', 'STATUS', 'PORTS', 'NAMES'], ...l.map(c => { const t = c.argv.join(' '); return [short12(c), c.image, `"${t.length > 20 ? t.slice(0, 19) + '…' : t}"`, state(w, c), portText(c, 1), c.name]; })]));
  },
  logs: (w, r) => { const x = use(w, r, 'f:follow n:tail= t:timestamps :since=', 1, 'logs [OPTIONS] CONTAINER'); return x ? each(w, [x._[0]], c => { const l = x.o.tail ? c.logs.slice(-x.o.tail) : c.logs; w.say(l.length ? l.join('\n') + '\n' : ''); if (x.o.follow) w.say('(this game stops here; the real -f keeps waiting for new lines until Ctrl+C)\n'); }) : 125; },
  exec: (w, r) => {
    const x = use(w, r, 'i:interactive t:tty d:detach e:env=* w:workdir= u:user=', 2, 'exec [OPTIONS] CONTAINER COMMAND [ARG...]', true);
    if (!x) return 125;
    return each(w, [x._[0]], c => {
      if (c.state !== 'running') return w.daemon(`container ${c.id} is not running`);
      const argv = x._.slice(1), s = w.shell(c, { user: x.o.user || c.user, cwd: x.o.workdir || c.wd, env: { ...c.env, ...envMap(x.o.env || []) }, log: [] }), n = argv[0].split('/').pop();
      const bin = argv[0].includes('/') ? s.fs.isFile(argv[0]) : s.fs.bin(argv[0]);
      if (!bin && !(s.fs.isFile('/bin/sh') && Object.hasOwn(CMDS, n) && !NEEDS[n])) return w.bad(`OCI runtime exec failed: exec failed: unable to start container process: exec: "${argv[0]}": executable file not found in $PATH`, 127);
      w.ev('enter', { c: c.id });
      if (/^(sh|bash)$/.test(n) && argv.length === 1) { if (!x.o.interactive) return 0; w.tty = { c, sh: s }; return 0; }
      const code = s.exec(argv);
      w.log.push(...s.log);
      return code;
    });
  },
  top: (w, r) => each(w, r.slice(0, 1), c => c.state === 'running' ? w.say(table([['UID', 'PID', 'CMD'], [c.user, '4211', c.argv.join(' ')]])) : w.daemon(`container ${c.id} is not running`)),
  stats: w => w.say(table([['CONTAINER ID', 'NAME', 'CPU %', 'MEM USAGE / LIMIT'], ...w.conts.filter(c => c.state === 'running').map(c => [short12(c), c.name, '0.05%', `${({ nginx: 9.6, node: 42.1, postgres: 38.4 })[c.kind] || 7.2}MiB / ${c.memory ? c.memory.replace(/m$/, 'MiB').replace(/g$/, 'GiB') : '15.4GiB'}`])])),
  port: (w, r) => each(w, r.slice(0, 1), c => w.say(c.ports.map(p => `${p[1]}/tcp -> 0.0.0.0:${p[0]}\n`).join(''))),
  diff: (w, r) => each(w, r.slice(0, 1), c => { const l = []; for (const p in c.fs) if (p[0] === '/' && c.fs[p] !== c.baseFs[p]) l.push((p in c.baseFs ? 'C ' : 'A ') + p); for (const p in c.baseFs) if (p[0] === '/' && !(p in c.fs)) l.push('D ' + p); w.say(l.map(x => x + '\n').join('')); }),
  cp: (w, r) => {
    if (r.length < 2) return w.bad('docker: \'docker cp\' requires 2 arguments\n\nUsage:  docker cp CONTAINER:SRC_PATH DEST_PATH');
    const side = x => { const m = /^([\w.-]+):(.+)$/.exec(x); if (!m) return { fs: w.sh.fs, p: norm(w.sh.cwd, x) }; const c = w.con(m[1]); return c ? { fs: w.fsOf(c), p: norm('/', m[2]), c } : { no: m[1] }; }, a = side(r[0]), b = side(r[1]);
    if (a.no || b.no) return w.daemon(`No such container: ${a.no || b.no}`);
    if (!a.c === !b.c) return w.bad('must specify at least one container source');
    if (!a.fs.has(a.p)) return w.bad(a.c ? `Error response from daemon: Could not find the file ${a.p} in container ${a.c.name}` : `lstat ${a.p}: no such file or directory`);
    const base = a.p.split('/').pop(), to = b.fs.isDir(b.p) ? norm(b.p, base) : b.p;
    if (a.fs.isDir(a.p)) for (const p of a.fs.all().filter(x => x.startsWith(a.p + '/'))) b.fs.set(to + p.slice(a.p.length), a.fs.get(p)); else b.fs.set(to, a.fs.get(a.p));
    w.ev('copy', { c: (a.c || b.c).id, out: !!a.c });
    return w.say(`Successfully copied to ${r[1]}\n`);
  },
  commit: (w, r) => { const x = use(w, r, 'm:message= a:author=', 2, 'commit CONTAINER REPOSITORY[:TAG]'); return x ? each(w, [x._[0]], c => { const b = w.images.find(i => i.id === c.img), i = { ...b, id: hash('commit' + c.id + w.t), tags: [], built: true, fs: { ...c.fs }, layers: [...b.layers, { key: hash('l' + c.id + w.t), op: 'COMMIT', by: 'docker commit', size: 1000 }] }; w.images.push(i); w.retag(i, fullRef(x._[1])); w.ev('built', { img: i.id }); w.say(`sha256:${i.id}\n`); }) : 125; },
  images: (w, r) => { const x = use(w, r, 'a:all q:quiet f:filter= :no-trunc :format=', 0, 'images [OPTIONS] [REPOSITORY[:TAG]]'); if (!x) return 125; let l = w.images.flatMap(i => (i.tags.length ? i.tags : ['<none>:<none>']).map(t => [i, ...splitRef(t)])).reverse(); if (x._[0]) l = l.filter(e => e[1] === splitRef(x._[0])[0]); if (/dangling=true/.test(x.o.filter || '')) l = l.filter(e => e[1] === '<none>'); if (x.o.quiet) return w.say([...new Set(l.map(e => short12(e[0])))].map(t => t + '\n').join('')); return w.say(table([['REPOSITORY', 'TAG', 'IMAGE ID', 'SIZE'], ...l.map(([i, n, t]) => [n, t, short12(i), mb(w.size(i))])])); },
  history: (w, r) => { const i = w.img(r.filter(x => x[0] !== '-')[0] || ''); return i ? w.say(table([['CREATED BY', 'SIZE'], ...i.layers.slice().reverse().map(l => [l.base ? `(everything in ${l.by})` : l.by.slice(0, 60), mb(l.size)])])) : w.daemon(`No such image: ${r[0] || ''}`); },
  tag: (w, r) => { if (r.length < 2) return w.bad("docker: 'docker tag' requires 2 arguments\n\nUsage:  docker tag SOURCE_IMAGE[:TAG] TARGET_IMAGE[:TAG]"); const i = w.img(r[0]); if (!i) return w.daemon(`No such image: ${fullRef(r[0])}`); w.retag(i, fullRef(r[1])); },
  rmi: (w, r) => { const x = use(w, r, 'f:force :no-prune', 1, 'rmi IMAGE [IMAGE...]'); if (!x) return 125; let code = 0; for (const n of x._) { const i = w.img(n), f = fullRef(n); if (!i) { code = w.daemon(`No such image: ${f}`); continue; } if (i.tags.length > 1 && i.tags.includes(f)) { i.tags = i.tags.filter(t => t !== f); w.say(`Untagged: ${f}\n`); continue; } const c = w.conts.find(c => c.img === i.id); if (c && !(x.o.force && c.state !== 'running')) { code = w.daemon(`conflict: unable to remove repository reference "${n}" (${c.state === 'running' ? 'cannot' : 'must'} force) - container ${short12(c)} is using its referenced image ${short12(i)}`); continue; } w.images = w.images.filter(q => q !== i); w.say(`${i.tags.map(t => `Untagged: ${t}\n`).join('')}Deleted: sha256:${i.id}\n`); } return code; },
  build: (w, r) => {
    const x = use(w, r, 't:tag=* f:file= :no-cache :target= :build-arg=* :progress= :pull q:quiet :platform= :load :push', 1, 'build [OPTIONS] PATH | URL | -');
    if (!x) return 125;
    if (x._.length > 1) return w.bad("docker: 'docker build' requires 1 argument\n\nUsage:  docker build [OPTIONS] PATH | URL | -");
    const p = norm(w.sh.cwd, x._[0]);
    if (p !== HOME) return w.bad(w.sh.fs.isDir(p) ? 'In this game the build context is always your project folder. Use: docker build .' : `ERROR: unable to prepare context: path "${x._[0]}" not found`);
    for (const t of x.o.tag || []) if (!/^[a-z0-9][a-z0-9._/-]*(:[\w][\w.-]*)?$/.test(t)) return w.bad(`ERROR: invalid tag "${t}": invalid reference format${/[A-Z]/.test(t.split(':')[0]) ? ': repository name must be lowercase' : ''}`);
    return w.build({ tags: x.o.tag || [], file: x.o.file && norm('/', x.o.file).slice(1), noCache: x.o['no-cache'], target: x.o.target, args: envMap(x.o['build-arg'] || []) }) ? 0 : 1;
  },
  login: (w, r) => { w.user = 'penguin'; return w.say('(pretend login: never type a real password into this game)\nLogin Succeeded\n'); },
  logout: w => { w.user = null; return w.say('Removing login credentials for https://index.docker.io/v1/\n'); },
  push: (w, r) => { const n = r.filter(x => x[0] !== '-')[0]; if (!n) return w.bad("docker: 'docker push' requires 1 argument"); const f = fullRef(n), i = w.images.find(i => i.tags.includes(f)); w.say(`The push refers to repository [docker.io/${f.includes('/') ? '' : 'library/'}${splitRef(f)[0]}]\n`); if (!i) return w.bad(`An image does not exist locally with the tag: ${splitRef(f)[0]}`); if (!w.user || !f.startsWith(w.user + '/')) return w.bad('push access denied, repository does not exist or may require authorization: server message: insufficient_scope: authorization failed'); w.pushed = w.pushed.filter(p => p.ref !== f).concat({ ref: f, img: { ...i, tags: [] } }); w.ev('push', { img: i.id }); return w.say(`${splitRef(f)[1]}: digest: sha256:${i.id.slice(0, 24)}… size: ${i.layers.length}\n`); },
  search: (w, r) => w.say(table([['NAME', 'DESCRIPTION'], ...Object.entries(HUB).filter(([k]) => k.includes(r[0] || '')).map(([k, v]) => [k, v.about])])),
  inspect: (w, r) => {
    const x = use(w, r, 'f:format= :type= s:size', 1, 'inspect [OPTIONS] NAME|ID [NAME|ID...]');
    if (!x) return 125;
    let code = 0; const all = [];
    for (const n of x._) {
      const c = w.con(n), i = !c && w.img(n);
      if (c) all.push({ Id: c.id, Name: '/' + c.name, State: { Status: c.state, Running: c.state === 'running', ExitCode: c.code }, Image: 'sha256:' + c.img, Config: { User: c.user, Env: Object.entries(c.env).map(([k, v]) => `${k}=${v}`), Cmd: c.argv, Image: c.image, WorkingDir: c.wd }, HostConfig: { Memory: c.memory, RestartPolicy: { Name: c.restart } }, Mounts: c.mounts.map(m => ({ Type: m.bind !== undefined ? 'bind' : 'volume', Name: m.vol, Source: m.bind !== undefined ? norm(HOME, m.bind) : undefined, Destination: m.dst })), NetworkSettings: { Ports: Object.fromEntries(c.ports.map(p => [p[1] + '/tcp', [{ HostPort: String(p[0]) }]])), Networks: Object.fromEntries(c.nets.map(k => [k, { IPAddress: c.state === 'running' ? c.ip : '' }])) } });
      else if (i) all.push({ Id: 'sha256:' + i.id, RepoTags: i.tags, Config: { User: i.cfg.user === 'root' ? '' : i.cfg.user, ExposedPorts: Object.fromEntries(i.cfg.expose.map(p => [p, {}])), Env: Object.entries(i.cfg.env).map(([k, v]) => `${k}=${v}`), Cmd: i.cfg.cmd, Entrypoint: i.cfg.entry, WorkingDir: i.cfg.wd, Labels: i.cfg.labels }, Size: Math.round(w.size(i)) });
      else code = w.bad(`error: no such object: ${n}`);
    }
    if (all.length) w.say(x.o.format ? all.map(o => dig(o, x.o.format) + '\n').join('') : JSON.stringify(all, null, 2) + '\n');
    return code;
  },
  cprune: w => { const l = w.conts.filter(c => c.state !== 'running' && c.state !== 'paused'); l.forEach(c => w.drop(c)); return w.say(l.length ? `Deleted Containers:\n${l.map(c => c.id).join('\n')}\n` : 'Total reclaimed space: 0B\n'); },
  iprune: (w, r) => { const all = r.some(x => /^-\w*a|^--all/.test(x)), l = w.images.filter(i => (all || !i.tags.length) && !w.conts.some(c => c.img === i.id)), n = l.reduce((a, i) => a + i.layers.filter(y => !w.images.some(q => !l.includes(q) && q.layers.some(z => z.key === y.key))).reduce((s, y) => s + y.size, 0), 0); w.images = w.images.filter(i => !l.includes(i)); return w.say(`${l.length ? 'Deleted Images:\n' + l.map(i => `deleted: sha256:${i.id.slice(0, 24)}`).join('\n') + '\n\n' : ''}Total reclaimed space: ${mb(n)}\n`); },
  bprune: w => { w.cache = {}; return w.say('Total reclaimed space: 0B\n'); },
  system: (w, [k, ...r]) => {
    if (k === 'df') return w.say(table([['TYPE', 'TOTAL', 'ACTIVE', 'SIZE'], ['Images', w.images.length, w.images.filter(i => w.conts.some(c => c.img === i.id)).length, mb([...new Map(w.images.flatMap(i => i.layers).map(l => [l.key, l.size])).values()].reduce((a, b) => a + b, 0))], ['Containers', w.conts.length, w.conts.filter(c => c.state === 'running').length, '0B'], ['Local Volumes', Object.keys(w.vols).length, new Set(w.conts.flatMap(c => c.mounts.map(m => m.vol)).filter(Boolean)).size, mb(Object.values(w.vols).flatMap(v => Object.values(v)).reduce((a, b) => a + sizeOf(b), 0))]]));
    if (k !== 'prune') return w.bad(`docker: unknown command: docker system ${k || ''}`);
    CLI.cprune(w); for (const n of Object.keys(w.nets)) if (!/^(bridge|host|none)$/.test(n) && !w.conts.some(c => c.nets.includes(n))) delete w.nets[n];
    w.cache = {}; CLI.iprune(w, r.filter(x => /^-\w*a|^--all/.test(x))); if (r.includes('--volumes')) CLI.volume(w, ['prune']);
  },
  volume: (w, [k, ...r]) => {
    const n = r.filter(x => x[0] !== '-'), inUse = v => w.conts.filter(c => c.mounts.some(m => m.vol === v));
    if (k === 'create') { const v = n[0] || hash('v' + w.t); w.vols[v] ||= {}; return w.say(v + '\n'); }
    if (k === 'ls') return w.say(r.includes('-q') ? Object.keys(w.vols).map(v => v + '\n').join('') : table([['DRIVER', 'VOLUME NAME'], ...Object.keys(w.vols).map(v => ['local', v])]));
    if (k === 'inspect') { if (!w.vols[n[0]]) return w.daemon(`get ${n[0]}: no such volume`); return w.say(JSON.stringify([{ Driver: 'local', Mountpoint: `/var/lib/docker/volumes/${n[0]}/_data`, Name: n[0], Scope: 'local' }], null, 2) + '\n'); }
    if (k === 'rm') { let code = 0; for (const v of n) { if (!w.vols[v]) code = w.daemon(`get ${v}: no such volume`); else if (inUse(v).length) code = w.daemon(`remove ${v}: volume is in use - [${inUse(v)[0].id}]`); else { delete w.vols[v]; w.say(v + '\n'); } } return code; }
    if (k === 'prune') { const all = r.some(x => /^-\w*a|^--all/.test(x)), l = Object.keys(w.vols).filter(v => !inUse(v).length && (all || /^[0-9a-f]{64}$/.test(v))); l.forEach(v => delete w.vols[v]); return w.say(`${l.length ? 'Deleted Volumes:\n' + l.join('\n') + '\n\n' : ''}Total reclaimed space: 0B\n`); }
    return w.bad(`docker: unknown command: docker volume ${k || ''}\n\nCommands: create  inspect  ls  prune  rm`);
  },
  network: (w, [k, ...r]) => {
    const x = flags(r, 'd:driver= :alias= q:quiet f:force', false), n = x._ || [];
    if (x.bad) return w.bad(x.bad, 125);
    if (k === 'create') { if (!n[0]) return w.bad("docker: 'docker network create' requires 1 argument"); if (w.nets[n[0]]) return w.daemon(`network with name ${n[0]} already exists`); w.nets[n[0]] = { id: hash('net' + n[0]) }; return w.say(w.nets[n[0]].id + '\n'); }
    if (k === 'ls') return w.say(table([['NETWORK ID', 'NAME', 'DRIVER'], ...Object.entries(w.nets).map(([m, v]) => [v.id.slice(0, 12), m, m === 'host' ? 'host' : m === 'none' ? 'null' : 'bridge'])]));
    if (k === 'prune') { for (const m of Object.keys(w.nets)) if (!/^(bridge|host|none)$/.test(m) && !w.conts.some(c => c.nets.includes(m))) { delete w.nets[m]; w.say(m + '\n'); } return 0; }
    if (!['rm', 'inspect', 'connect', 'disconnect'].includes(k)) return w.bad(`docker: unknown command: docker network ${k || ''}\n\nCommands: connect  create  disconnect  inspect  ls  prune  rm`);
    if (!w.nets[n[0]]) return w.daemon(`network ${n[0] || ''} not found`);
    const on = w.conts.filter(c => c.nets.includes(n[0]));
    if (k === 'inspect') return w.say(JSON.stringify([{ Name: n[0], Id: w.nets[n[0]].id, Driver: 'bridge', Containers: Object.fromEntries(on.map(c => [c.id, { Name: c.name, IPv4Address: c.ip + '/16' }])) }], null, 2) + '\n');
    if (k === 'rm') { if (/^(bridge|host|none)$/.test(n[0])) return w.daemon(`${n[0]} is a pre-defined network and cannot be removed`); if (on.some(c => c.state === 'running')) return w.daemon(`error while removing network: network ${n[0]} has active endpoints`); delete w.nets[n[0]]; return w.say(n[0] + '\n'); }
    return each(w, [n[1] || ''], c => { if (k === 'connect') { if (c.nets.includes(n[0])) return w.daemon(`endpoint with name ${c.name} already exists in network ${n[0]}`); c.nets.push(n[0]); if (x.o.alias) c.alias = x.o.alias; w.ev('enter', { c: c.id }); } else c.nets = c.nets.filter(m => m !== n[0]); });
  },
  compose: (w, r) => {
    const g = flags(r, 'f:file= p:project-name=', true);
    if (g.bad) return w.bad(g.bad, 125);
    const [k, ...a] = g._, file = g.o.file || ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml'].find(f => typeof w.files[f] === 'string'), P = g.o['project-name'] || 'app';
    if (k === 'version') return w.say('Docker Compose version v5.0.1\n');
    if (!file || typeof w.files[file] !== 'string') return w.bad(file ? `open ${file}: no such file or directory` : 'no configuration file provided: not found', 14);
    let y;
    try { y = yaml(w.files[file]); } catch (e) { return w.bad(e.message, 15); }
    const S = y.services;
    if (!S || typeof S !== 'object' || Array.isArray(S)) return w.bad('no service selected: the file needs a `services:` section', 15);
    const list = v => v == null ? [] : Array.isArray(v) ? v : typeof v === 'object' ? Object.keys(v) : [v], mine = c => c.project === P;
    for (const [n, s] of Object.entries(S)) {
      if (!s || (!s.image && !s.build)) return w.bad(`service "${n}" has neither an image nor a build context specified: invalid compose project`, 15);
      const no = Object.keys(s).find(q => !['image', 'build', 'ports', 'environment', 'volumes', 'depends_on', 'command', 'restart', 'container_name', 'networks', 'env_file', 'working_dir', 'user', 'healthcheck', 'expose'].includes(q));
      if (no) return w.bad(`validating ${file}: services.${n} additional properties '${no}' not allowed`, 15);
      for (const d of list(s.depends_on)) if (!S[d]) return w.bad(`service "${n}" depends on undefined service "${d}": invalid compose project`, 15);
      for (const v of list(s.volumes)) { const q = String(v).split(':')[0]; if (!/^[./~]/.test(q) && !(y.volumes && q in y.volumes)) return w.bad(`service "${n}" refers to undefined volume ${q}: invalid compose project`, 15); }
    }
    const order = [], visit = (n, seen = []) => { if (order.includes(n) || seen.includes(n)) return; list(S[n].depends_on).forEach(d => visit(d, [...seen, n])); order.push(n); };
    Object.keys(S).forEach(n => visit(n));
    const imgOf = n => S[n].image || `${P}-${n}`, buildIt = n => { const b = S[n].build; return w.build({ tags: [imgOf(n)], args: envMap(b?.args), file: b?.dockerfile, target: b?.target }); };
    const args = a.filter(x => x[0] !== '-'), has = (...f) => a.some(x => f.includes(x)), pick = args.length ? order.filter(n => args.includes(n)) : order;
    if (args[0] && !S[args[0]]) return w.bad(`no such service: ${args[0]}`);
    if (k === 'config') return w.say(w.files[file]);
    if (k === 'build') { for (const n of pick) if (S[n].build && !buildIt(n)) return 1; return 0; }
    if (k === 'up') {
      const net = `${P}_default`;
      for (const n of pick) if (S[n].build && (has('--build') || !w.img(imgOf(n))) && !buildIt(n)) return 1;
      if (!w.nets[net]) { w.nets[net] = { id: hash(net) }; w.say(` Network ${net}  Created\n`); }
      for (const v of Object.keys(y.volumes || {})) if (!w.vols[`${P}_${v}`]) { w.vols[`${P}_${v}`] = {}; w.say(` Volume ${P}_${v}  Created\n`); }
      for (const n of pick) {
        const s = S[n], name = s.container_name || `${P}-${n}-1`, spec = JSON.stringify(s) + (w.img(imgOf(n))?.id || ''), old = w.con(name);
        if (old && old.spec === spec && old.state === 'running') { w.say(` Container ${name}  Running\n`); continue; }
        if (old && old.spec !== spec) w.drop(old);
        if (!old || old.spec !== spec) {
          if (!w.img(imgOf(n)) && !w.pull(imgOf(n), true)) return 1;
          const c = w.create({ name, network: net, env: Object.entries(envMap(s.environment)).map(e => e.join('=')), publish: list(s.ports).map(String), volume: list(s.volumes).map(v => /^[./~]/.test(v) ? v : `${P}_${v}`), restart: s.restart, 'env-file': list(s.env_file)[0], workdir: s.working_dir, user: s.user }, imgOf(n), s.command ? (Array.isArray(s.command) ? s.command : words(s.command)) : []);
          if (!c) return 1;
          Object.assign(c, { alias: n, project: P, service: n, spec: JSON.stringify(s) + (w.img(imgOf(n))?.id || '') });
        }
        if (w.start(w.con(name))) return 1;
        w.say(` Container ${name}  Started\n`);
      }
      if (!has('-d', '--detach')) w.say('(without -d, the real command stays here and shows the logs of every service)\n');
      return 0;
    }
    if (k === 'down') { for (const c of w.conts.filter(mine)) { w.stop(c); if (w.conts.includes(c)) w.drop(c); w.say(` Container ${c.name}  Removed\n`); } delete w.nets[`${P}_default`]; w.say(` Network ${P}_default  Removed\n`); if (has('-v', '--volumes')) for (const v of Object.keys(y.volumes || {})) { delete w.vols[`${P}_${v}`]; w.say(` Volume ${P}_${v}  Removed\n`); } return 0; }
    if (k === 'ps') { const l = w.conts.filter(c => mine(c) && (has('-a') || c.state === 'running')); return w.say(table([['NAME', 'IMAGE', 'SERVICE', 'STATUS', 'PORTS'], ...l.map(c => [c.name, c.image, c.service, state(w, c), portText(c, 1)])])); }
    if (k === 'logs') return w.say(w.conts.filter(c => mine(c) && pick.includes(c.service)).flatMap(c => c.logs.map(x => `${c.service}-1  | ${x}\n`)).join(''));
    if (/^(stop|start|restart)$/.test(k)) { for (const n of pick) { const c = w.conts.find(c => mine(c) && c.service === n); if (!c) continue; if (k !== 'start') w.stop(c); if (k !== 'stop' && w.start(c)) return 1; w.say(` Container ${c.name}  ${k === 'stop' ? 'Stopped' : 'Started'}\n`); } return 0; }
    if (k === 'exec') { const c = w.conts.find(c => mine(c) && c.service === args[0]); return c ? CLI.exec(w, ['-it', c.name, ...a.slice(a.indexOf(args[0]) + 1)]) : w.bad(`service "${args[0] || ''}" is not running`); }
    return w.bad(`unknown docker command: "compose ${k || ''}"`);
  },
};
