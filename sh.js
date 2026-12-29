// A small pretend shell. The same one is your computer, the inside of a container, and every RUN line of a build.
const HOME = '/home/penguin/app';
const BIG = (mb, data = '') => `\u0001${mb}\u0001${data}`; // a pretend file with a size in MB
const sizeOf = s => s == null ? 0 : s[0] === '\u0001' ? +s.split('\u0001')[1] * 1e6 : s.length;
const dataOf = s => s[0] === '\u0001' ? s.split('\u0001').slice(2).join('\u0001') : s;
const norm = (cwd, p) => { const o = []; for (const x of (p[0] === '/' ? p : cwd + '/' + p).split('/')) if (x === '..') o.pop(); else if (x && x !== '.') o.push(x); return '/' + o.join('/'); };
const globRe = g => new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/?/g, '\u0002').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0002/g, '(?:.*/)?') + '$');
function hash(s) { let r = ''; for (let k = 0; r.length < 64; k++) { let h = 2166136261 ^ (k * 40503); for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); h ^= h >>> 13; h = Math.imul(h, 1540483477); r += ((h ^ h >>> 15) >>> 0).toString(16).padStart(8, '0'); } return r; }
const table = rows => { const w = rows[0].map((_, i) => Math.max(...rows.map(r => String(r[i]).length))); return rows.map(r => r.map((x, i) => i === r.length - 1 ? x : String(x).padEnd(w[i] + 3)).join('').trimEnd()).join('\n') + '\n'; };

// Files: an object of path -> text (null for a directory), with volumes and folders mounted over it.
class FS {
  constructor(base = {}, mounts = []) { this.base = base; this.mounts = mounts; }
  route(p) { const m = this.mounts.filter(m => p === m.dst || p.startsWith(m.dst + '/')).sort((a, b) => b.dst.length - a.dst.length)[0]; return m ? [m.store, p.slice(m.dst.length + 1), m] : [this.base, p, null]; }
  get(p) { const [s, k] = this.route(p); return s[k]; }
  set(p, v) { const [s, k, m] = this.route(p); if (m?.ro) return false; s[k] = v; return true; }
  all() { return [...Object.keys(this.base).filter(p => p[0] === '/' && !this.route(p)[2]), ...this.mounts.flatMap(m => [m.dst, ...Object.keys(m.store).filter(Boolean).map(k => m.dst + '/' + k)])]; }
  isDir(p) { return p === '/' || this.get(p) === null || this.mounts.some(m => m.dst === p) || this.all().some(x => x.startsWith(p === '/' ? '/' : p + '/')); }
  isFile(p) { return typeof this.get(p) === 'string'; }
  has(p) { return this.isFile(p) || this.isDir(p); }
  list(p) { const pre = p === '/' ? '/' : p + '/'; return [...new Set(this.all().filter(x => x.startsWith(pre)).map(x => x.slice(pre.length).split('/')[0]))].filter(Boolean).sort(); }
  del(p) { for (const x of [p, ...this.all().filter(x => x.startsWith(p + '/'))]) { const [s, k, m] = this.route(x); if (!m?.ro) delete s[k]; } }
  bin(n) { return ['/usr/local/sbin/', '/usr/local/bin/', '/usr/sbin/', '/usr/bin/', '/sbin/', '/bin/'].map(d => d + n).find(p => this.isFile(p)); }
}
const OPS = { '&&': 1, '||': 1, ';': 1, '|': 1, '>': 1, '>>': 1 };
// Splits a line into words and operators, filling in $NAME and $(command).
function words(line, env = {}, sub) {
  const out = []; let cur = null, q = '';
  const end = () => { if (cur !== null) out.push(cur); cur = null; };
  for (let i = 0; i < line.length; i++) {
    const c = line[i], n = line[i + 1];
    if (c === '\\' && q !== "'") { if (q && !/["\\$`]/.test(n)) cur += c; else { cur = (cur ?? '') + (n ?? ''); i++; } }
    else if (q ? c === q : c === '"' || c === "'") { q = q ? '' : c; cur ??= ''; }
    else if (c === '$' && q !== "'" && n === '(' && sub) {
      const e = line.indexOf(')', i), v = sub(line.slice(i + 2, e < 0 ? undefined : e)).trim();
      if (q) cur += v; else { const w = (v ? v.split(/\s+/) : []); w.forEach((x, k) => { cur = (cur ?? '') + x; if (k < w.length - 1) end(); }); }
      i = e < 0 ? line.length : e;
    } else if (c === '$' && q !== "'" && /[A-Za-z_{]/.test(n || '')) {
      const m = /^\$(?:\{(\w+)(?::-([^}]*))?\}|(\w+))/.exec(line.slice(i));
      if (!m) { cur = (cur ?? '') + c; continue; }
      cur = (cur ?? '') + (env[m[1] || m[3]] || m[2] || ''); i += m[0].length - 1;
    } else if (q) cur += c;
    else if (/\s/.test(c)) end();
    else if (c === '#' && cur === null) break;
    else if (';|>'.includes(c) || (c === '&' && n === '&')) { if (cur === '2' && c === '>') { cur = null; const m = /^>\s*(&1|\S+)/.exec(line.slice(i)); i += (m ? m[0].length : 1) - 1; continue; } end(); const two = n === c && c !== ';'; out.push({ op: two ? c + c : c }); if (two) i++; }
    else cur = (cur ?? '') + c;
  }
  if (q) throw new Error(`a ${q === '"' ? 'double' : 'single'} quote is never closed`);
  end();
  return out;
}

const DEPS = s => { try { return JSON.parse(s); } catch { return null; } };
const NODE_BUILTIN = /^(node:.*|http|https|os|fs|path|url|util|crypto|events|net|child_process)$/;
// Reads just enough of a program to know what it prints and serves.
function readProgram(src, env, host, py) {
  const vars = {};
  for (const m of src.matchAll(py ? /^(\w+)\s*=\s*(.+)$/gm : /(?:const|let|var)\s+(\w+)\s*=\s*([^;\n]+)/g)) vars[m[1]] = m[2];
  const val = (e, deep = 0) => {
    if (deep > 5) return '';
    let r = '';
    const re = /f?'([^']*)'|f?"([^"]*)"|`([^`]*)`|(?:process\.env\.(\w+)|os\.environ\.get\(\s*["'](\w+)["']\s*,?)|os\.hostname\(\)|socket\.gethostname\(\)|\b(\d+)\b|\b([A-Za-z_]\w*)\b(?!\s*\()/g;
    let m, got = false;
    while ((m = re.exec(e))) {
      const lit = m[1] ?? m[2] ?? m[3], name = m[4] || m[5];
      if (name) { if (env[name]) { r += env[name]; got = true; const k = e.slice(re.lastIndex).search(m[5] ? /\)/ : /[+}]|$/); re.lastIndex += Math.max(0, k); } }
      else if (lit !== undefined) r += (m[3] !== undefined ? lit.replace(/\$\{([^}]*)\}/g, (_, x) => val(x, deep + 1)) : m[0][0] === 'f' ? lit.replace(/\{([^}]*)\}/g, (_, x) => val(x, deep + 1)) : lit).replace(/\\n/g, '\n');
      else if (/hostname/.test(m[0])) r += host;
      else if (m[6]) r += m[6];
      else if (vars[m[7]] && m[7] !== 'process') r += val(vars[m[7]], deep + 1);
    }
    return r;
  };
  const arg = re => { const m = re.exec(src); if (!m) return null; let d = 1, i = m.index + m[0].length, s = i; for (; i < src.length && d; i++) if (src[i] === '(') d++; else if (src[i] === ')') d--; return src.slice(s, i - 1); };
  const need = py ? [...src.matchAll(/^(?:from|import)\s+(\w+)/gm)].map(m => m[1]).filter(x => !/^(os|sys|socket|json|time)$/.test(x)) : [...src.matchAll(/require\(['"]([^'"./][^'"]*)['"]\)|from ['"]([^'"./][^'"]*)['"]/g)].map(m => m[1] || m[2]).filter(x => !NODE_BUILTIN.test(x));
  if (py) {
    const run = arg(/app\.run\(/), ret = /return\s+(.+)/.exec(src);
    return { need, port: run === null ? 0 : +val((/port\s*=\s*([^,)]+(?:\([^)]*\))?)/.exec(run) || [])[1] || '5000'), open: run !== null && /0\.0\.0\.0/.test(run), body: ret ? val(ret[1]) : '', prints: [...src.matchAll(/^print\((.*)\)/gm)].map(m => val(m[1])) };
  }
  const lis = arg(/\.listen\(/), send = arg(/res\.(?:send|end)\(/);
  return { need, port: lis === null ? 0 : +val(lis.split(',')[0]) || 0, open: !/['"](127\.0\.0\.1|localhost)['"]/.test(lis || ''), body: send ? val(send) : '', prints: [...src.matchAll(/console\.log\(((?:[^()]|\([^()]*\))*)\)/g)].map(m => val(m[1])) };
}
const SITE = '/usr/local/lib/python3/site-packages/';

class Sh {
  // host: your own computer. Otherwise the shell runs inside an image or container.
  constructor(o) { this.log = []; this.cwd = '/'; this.env = {}; this.user = 'root'; Object.assign(this, o); }
  say(s) { if (s) this.log.push({ o: s }); return 0; }
  err(s, c = 1) { this.log.push({ e: s.endsWith('\n') ? s : s + '\n' }); return c; }
  quiet(f) { const k = this.log; this.log = []; const code = f(), got = this.log; this.log = k; for (const x of got) if (x.o === undefined) k.push(x); return [got.map(x => x.o || '').join(''), code]; }
  run(line) {
    let t;
    try { t = words(line, { ...this.env, PWD: this.cwd, HOME: this.env.HOME || (this.host ? '/home/penguin' : '/root') }, s => this.quiet(() => this.run(s))[0]); } catch (e) { return this.err(`sh: ${e.message}`, 2); }
    let code = 0, seg = [], skip = false;
    const go = op => {
      if (seg.length && !skip) code = this.pipe(seg);
      seg = [];
      if (op) skip = op === '&&' ? code !== 0 : op === '||' ? code === 0 : false;
    };
    for (const x of t) { if (x.op && ['&&', '||', ';'].includes(x.op)) go(x.op); else seg.push(x); if (this.gone) return code; }
    go();
    return code;
  }
  pipe(seg) {
    const parts = [[]];
    for (const x of seg) if (x.op === '|') parts.push([]); else parts[parts.length - 1].push(x);
    let stdin, code = 0;
    parts.forEach((p, i) => {
      const r = p.findIndex(x => x.op), argv = r < 0 ? p : p.slice(0, r).concat(p.slice(r + 2));
      if (r < 0 && i === parts.length - 1) { code = this.exec(argv, stdin); return; }
      let out;
      [out, code] = this.quiet(() => this.exec(argv, stdin));
      if (r >= 0) { const f = p[r + 1]; if (!f || f.op) code = this.err('sh: syntax error: a file name is missing after >', 2); else if (f !== '/dev/null') { const q = this.at(f); if (!this.write(q, (p[r].op === '>>' ? this.fs.get(q) || '' : '') + out)) code = 1; } out = ''; }
      stdin = out;
    });
    return code;
  }
  at(p) { return norm(this.cwd, p.replace(/^~(?=\/|$)/, this.host ? '/home/penguin' : '/root')); }
  may(p) { if (this.user === 'root' || this.user === '0' || this.host) return true; if (/^\/(tmp|home)(\/|$)/.test(p) || this.fs.route(p)[2]) return true; for (let q = p; q; q = q.slice(0, q.lastIndexOf('/'))) if (this.fs.base['#own:' + q] === this.user) return true; return false; }
  write(p, t) {
    if (!this.may(p)) { this.err(`sh: can't create ${p}: Permission denied`); return false; }
    if (this.fs.isDir(p)) { this.err(`sh: ${p}: Is a directory`); return false; }
    if (this.fs.set(p, t) === false) { this.err(`sh: can't create ${p}: Read-only file system`); return false; }
    return true;
  }
  nf(n) { return this.err(`sh: ${n}: not found`, 127); }
  exec(argv, stdin) {
    const [n, ...a] = argv;
    if (!n) return 0;
    if (/^\w+=/.test(n)) { const i = n.indexOf('='); this.env[n.slice(0, i)] = n.slice(i + 1); return a.length ? this.exec(a, stdin) : 0; }
    if (n.includes('/')) { const p = this.at(n), f = this.fs.get(p); if (typeof f !== 'string') return this.err(`sh: ${n}: not found`, 127); if (/^\/(usr\/|)s?bin\/\w+$/.test(p)) return this.exec([p.split('/').pop(), ...a], stdin); return this.run(dataOf(f)); }
    if (this.host && n === 'docker') return this.docker(a);
    const f = CMDS[n];
    if (!f || !Object.hasOwn(CMDS, n)) return this.nf(n);
    if (NEEDS[n] && !(this.host && n === 'curl') && !this.fs.bin(NEEDS[n])) return this.host ? this.err(`${n} is not needed on this computer. That is the point of Docker: it lives in the image.`, 127) : this.nf(n);
    return f(this, a, stdin) || 0;
  }
}
const NEEDS = { npm: 'npm', node: 'node', python: 'python', python3: 'python', pip: 'pip', go: 'go', curl: 'curl', 'apt-get': 'apt-get', apt: 'apt-get', apk: 'apk', bash: 'bash', nginx: 'nginx', 'redis-cli': 'redis-cli' };
const split = a => [a.filter(x => x[0] === '-' && x.length > 1), a.filter(x => x[0] !== '-' || x.length < 2)];
const eachText = (s, files, stdin, name, f) => { if (!files.length) return f(stdin || '', ''); let code = 0; for (const x of files) { const p = s.at(x), t = s.fs.get(p); if (typeof t !== 'string') code = s.err(`${name}: ${x}: ${s.fs.isDir(p) ? 'Is a directory' : 'No such file or directory'}`); else f(t[0] === '\u0001' ? '(a program, not text)\n' : t, x); } return code; };
const lines = t => t.replace(/\n$/, '').split('\n');
const APK = { curl: 5, git: 12, bash: 2, python3: 45, nodejs: 60, vim: 30, nano: 1, wget: 1, 'iputils-ping': 1, 'ca-certificates': 1, make: 1, gcc: 120 };
function pkg(s, names, os) {
  for (const p of names) {
    if (!APK[p]) return s.err(os === 'apk' ? `ERROR: unable to select packages:\n  ${p} (no such package):\n    required by: world[${p}]` : `E: Unable to locate package ${p}`, os === 'apk' ? 1 : 100);
    s.fs.set('/usr/bin/' + ({ python3: 'python', nodejs: 'node', 'iputils-ping': 'ping' }[p] || p), BIG(APK[p]));
  }
  return 0;
}
const CMDS = {
  true: () => 0, false: () => 1, ':': () => 0, set: () => 0, sleep: () => 0, date: s => s.say('Thu Dec 24 09:00:00 UTC 2026\n'),
  clear: s => { s.log.push({ ev: { k: 'clear' } }); },
  cd: (s, [p = s.host ? HOME : '/root']) => { const q = s.at(p); if (!s.fs.isDir(q)) return s.err(`sh: cd: ${p}: No such file or directory`); s.cwd = q; },
  pwd: s => s.say(s.cwd + '\n'),
  echo: (s, a) => { const n = a[0] === '-n'; return s.say((n ? a.slice(1) : a).join(' ') + (n ? '' : '\n')); },
  printf: (s, [f = '', ...r]) => s.say(f.replace(/%s/g, () => r.shift() ?? '').replace(/\\n/g, '\n').replace(/\\t/g, '\t')),
  ls: (s, a) => {
    const [o, fs] = split(a), all = /a/i.test(o.join('')), long = /l/.test(o.join(''));
    let code = 0;
    for (const f of fs.length ? fs : ['.']) {
      const p = s.at(f);
      if (!s.fs.has(p)) { code = s.err(`ls: ${f}: No such file or directory`); continue; }
      const l = s.fs.isDir(p) ? s.fs.list(p).filter(x => all || x[0] !== '.') : [f];
      if (fs.length > 1) s.say(`${f}:\n`);
      s.say(long ? l.map(x => { const q = norm(p, x), d = s.fs.isDir(q); return `${d ? 'drwxr-xr-x' : '-rw-r--r--'} ${String(d ? 4096 : sizeOf(s.fs.get(q) ?? s.fs.get(p))).padStart(9)} ${x}\n`; }).join('') : l.length ? l.join('  ') + '\n' : '');
    }
    return code;
  },
  cat: (s, a, i) => eachText(s, a, i, 'cat', t => s.say(t)),
  head: (s, a, i) => { let n = 10; a = a.filter((x, k) => { if (/^-n?\d+$/.test(x)) { n = +x.replace(/\D/g, ''); return false; } if (x === '-n') return false; if (a[k - 1] === '-n') { n = +x; return false; } return true; }); return eachText(s, a, i, 'head', t => s.say(lines(t).slice(0, n).join('\n') + '\n')); },
  tail: (s, a, i) => { let n = 10; a = a.filter((x, k) => { if (/^-n?\d+$/.test(x)) { n = +x.replace(/\D/g, ''); return false; } if (x === '-n') return false; if (a[k - 1] === '-n') { n = +x; return false; } return true; }); return eachText(s, a, i, 'tail', t => s.say(lines(t).slice(-n).join('\n') + '\n')); },
  sort: (s, a, i) => eachText(s, split(a)[1], i, 'sort', t => s.say(lines(t).sort().join('\n') + '\n')),
  wc: (s, a, i) => eachText(s, split(a)[1], i, 'wc', t => s.say(`${t ? lines(t).length : 0}\n`)),
  grep: (s, a, i) => { const [o, r] = split(a), f = o.join(''); let hit = 1, re; try { re = new RegExp(r[0] ?? '', f.includes('i') ? 'i' : ''); } catch { return s.err('grep: bad pattern', 2); } const c = eachText(s, r.slice(1), i, 'grep', t => { for (const l of lines(t)) if (re.test(l) !== f.includes('v')) { hit = 0; s.say(l + '\n'); } }); return c || hit; },
  touch: (s, a) => { for (const f of a) { const p = s.at(f); if (!s.fs.has(p) && !s.write(p, '')) return 1; } },
  mkdir: (s, a) => { const [o, d] = split(a); for (const f of d) { const p = s.at(f); if (s.fs.has(p)) { if (!o.length) return s.err(`mkdir: can't create directory '${f}': File exists`); continue; } if (!s.may(p)) return s.err(`mkdir: can't create directory '${f}': Permission denied`); s.fs.set(p, null); } },
  rm: (s, a) => {
    const [o, f] = split(a), fl = o.join('');
    for (const x of f) {
      const p = s.at(x), re = /[*?]/.test(x) ? globRe(p) : null, hit = re ? s.fs.all().filter(q => re.test(q)) : [p];
      for (const q of hit) { if (!s.fs.has(q)) { if (!fl.includes('f')) return s.err(`rm: can't remove '${x}': No such file or directory`); continue; } if (s.fs.isDir(q) && !/r/i.test(fl)) return s.err(`rm: '${x}' is a directory`); if (!s.may(q)) return s.err(`rm: can't remove '${x}': Permission denied`); s.fs.del(q); }
    }
  },
  cp: (s, a) => { const f = split(a)[1], [x, y] = f; if (!y) return s.err('cp: a source and a target are needed'); const p = s.at(x), t = s.fs.get(p); if (typeof t !== 'string') return s.err(`cp: can't stat '${x}': No such file or directory`); const q = s.at(y); return s.write(s.fs.isDir(q) ? norm(q, p.split('/').pop()) : q, t) ? 0 : 1; },
  mv: (s, a) => { const c = CMDS.cp(s, a); if (!c) s.fs.del(s.at(split(a)[1][0])); return c; },
  env: s => s.say(Object.entries({ PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', ...(s.host ? {} : { HOSTNAME: s.name || 'buildkitsandbox' }), ...s.env }).map(([k, v]) => `${k}=${v}\n`).join('')),
  export: (s, a) => { for (const x of a) { const i = x.indexOf('='); if (i > 0) s.env[x.slice(0, i)] = x.slice(i + 1); } },
  whoami: s => s.say((s.host ? 'penguin' : s.user) + '\n'),
  id: s => s.say(s.user === 'root' && !s.host ? 'uid=0(root) gid=0(root)\n' : `uid=1000(${s.host ? 'penguin' : s.user})\n`),
  hostname: s => s.say((s.host ? 'igloo' : s.name) + '\n'),
  uname: (s, a) => s.say(a.length ? 'Linux igloo 6.12.0 x86_64 GNU/Linux\n' : 'Linux\n'),
  which: (s, [n]) => { const b = s.host && n === 'docker' ? '/usr/bin/docker' : s.fs.bin(n || ''); return b ? s.say(b + '\n') : 1; },
  ps: s => s.host ? s.err('Did you mean `docker ps`?') : s.say(`PID   USER     COMMAND\n    1 ${s.user.padEnd(8)} ${(s.main || 'sh').slice(0, 60)}\n   ${s.main && !/^(\/bin\/)?(ba)?sh$/.test(s.main) ? `14 ${s.user.padEnd(8)} ps\n` : ` 8 ${s.user.padEnd(8)} ps\n`}`),
  adduser: (s, a) => { const u = a.filter(x => x[0] !== '-').pop(); if (u) s.fs.base['#user:' + u] = '1'; },
  addgroup: () => 0, groupadd: () => 0,
  chown: (s, a) => { const [, f] = split(a), u = (f[0] || '').split(':')[0]; if (u !== 'root' && !s.fs.base['#user:' + u]) return s.err(`chown: unknown user ${u}`); for (const x of f.slice(1)) s.fs.base['#own:' + s.at(x)] = u; },
  chmod: (s, a) => { for (const x of a.slice(1)) if (!s.fs.has(s.at(x))) return s.err(`chmod: ${x}: No such file or directory`); },
  'apt-get': (s, a) => {
    if (s.user !== 'root') return s.err('E: Could not open lock file /var/lib/dpkg/lock-frontend - open (13: Permission denied)', 100);
    const c = a.find(x => x[0] !== '-');
    if (c === 'update') { s.fs.set('/var/lib/apt/lists/index', BIG(20)); return s.say('Reading package lists... Done\n'); }
    if (c === 'install') {
      const p = a.filter(x => x[0] !== '-' && x !== 'install');
      if (!s.fs.isFile('/var/lib/apt/lists/index')) return s.err(`E: Unable to locate package ${p[0] || ''}`, 100);
      if (!a.some(x => /^-(y|qy|yq|qqy|-yes)$/.test(x))) return s.err('Do you want to continue? [Y/n] Abort.', 1);
      return pkg(s, p, 'apt') || s.say(`Setting up ${p.join(', ')} ...\n`);
    }
    if (/^(clean|autoremove|upgrade)$/.test(c)) return 0;
    return s.err(`E: Invalid operation ${c || ''}`, 100);
  },
  apk: (s, a) => { if (s.user !== 'root') return s.err('ERROR: Unable to lock database: Permission denied', 99); const c = a.find(x => x[0] !== '-'), p = a.filter(x => x[0] !== '-' && x !== c); if (c === 'update') return s.say('OK: 25398 distinct packages available\n'); if (c !== 'add') return s.err(`apk: ${c || ''}: not simulated here`); if (!a.includes('--no-cache')) s.fs.set('/var/cache/apk/index', BIG(2.5)); return pkg(s, p, 'apk') || s.say(p.map((x, i) => `(${i + 1}/${p.length}) Installing ${x}\n`).join('') + 'OK\n'); },
  npm: (s, a) => {
    if (/^(-v|--version)$/.test(a[0])) return s.say('11.6.2\n');
    const c = a[0], o = a.filter(x => x[0] === '-').join(' '), p = norm(s.cwd, 'package.json'), raw = s.fs.get(p);
    if (/^(install|i|ci|add)$/.test(c)) {
      const extra = a.slice(1).filter(x => x[0] !== '-');
      if (typeof raw !== 'string' && !extra.length) return s.err(`npm error code ENOENT\nnpm error path ${p}\nnpm error enoent Could not read package.json: Error: ENOENT: no such file or directory, open '${p}'`, 254);
      const j = typeof raw === 'string' ? DEPS(raw) : {};
      if (!j) return s.err('npm error code EJSONPARSE\nnpm error Failed to parse JSON in package.json');
      if (c === 'ci' && !s.fs.isFile(norm(s.cwd, 'package-lock.json'))) return s.err('npm error code EUSAGE\nnpm error The `npm ci` command can only install with an existing package-lock.json');
      if (!s.may(norm(s.cwd, 'node_modules'))) return s.err(`npm error code EACCES\nnpm error Error: EACCES: permission denied, mkdir '${norm(s.cwd, 'node_modules')}'`, 243);
      const d = [...Object.keys(j.dependencies || {}), ...(/omit=dev|production/.test(o) ? [] : Object.keys(j.devDependencies || {})), ...extra.map(x => x.replace(/(?!^)@.*/, ''))];
      for (const x of d) s.fs.set(norm(s.cwd, 'node_modules/' + x), BIG({ vite: 60, typescript: 65, nodemon: 9 }[x] || 4.5));
      return s.say(`added ${d.length * 34 + (d.length ? 1 : 0)} packages in 2s\n`);
    }
    if (c === 'start' || c === 'run' || c === 'test') {
      const n = c === 'run' ? a[1] : c, j = DEPS(raw || ''), k = j?.scripts?.[n];
      if (!k) return s.err(`npm error Missing script: "${n || ''}"`);
      s.say(`> ${k}\n`);
      return s.run(k);
    }
    return s.err(`npm ${c || ''}: not simulated here`);
  },
  vite: (s, a) => { if (!s.fs.isFile(norm(s.cwd, 'node_modules/vite'))) return s.nf('vite'); if (a[0] !== 'build') return s.err('vite: only `vite build` is simulated'); const h = s.fs.get(norm(s.cwd, 'index.html')); if (typeof h !== 'string') return s.err('[vite] Could not resolve entry module "index.html".'); s.fs.set(norm(s.cwd, 'dist/index.html'), h); s.fs.set(norm(s.cwd, 'dist/assets/index.js'), BIG(.15)); return s.say('✓ built in 1.20s\n'); },
  node: (s, a) => {
    if (/^(-v|--version)$/.test(a[0])) return s.say('v24.11.1\n');
    if (!a[0]) return s.err('The node prompt is not simulated. Try `node --version` or give a file.');
    const r = startProgram(s, ['node', ...a]);
    r.logs.forEach(x => r.code ? s.err(x) : s.say(x + '\n'));
    return r.code || 0;
  },
  python: (s, a) => { if (/^(-V|--version)$/.test(a[0])) return s.say('Python 3.14.2\n'); if (!a[0]) return s.err('The Python prompt is not simulated. Try `python --version` or give a file.'); const r = startProgram(s, ['python', ...a]); r.logs.forEach(x => r.code ? s.err(x) : s.say(x + '\n')); return r.code || 0; },
  pip: (s, a) => {
    if (a[0] !== 'install') return s.err(`pip ${a[0] || ''}: not simulated here`);
    const i = a.indexOf('-r'); let l = a.slice(1).filter((x, k) => x[0] !== '-' && k + 1 !== i + 1);
    if (i > 0) { const t = s.fs.get(s.at(a[i + 1] || '')); if (typeof t !== 'string') return s.err(`ERROR: Could not open requirements file: [Errno 2] No such file or directory: '${a[i + 1]}'`); l = lines(t).filter(Boolean); }
    if (!s.may(SITE + 'x')) return s.err('ERROR: Could not install packages due to an OSError: [Errno 13] Permission denied');
    for (const x of l) s.fs.set(SITE + x.split(/[=<>~[]/)[0].toLowerCase(), BIG(6));
    if (!a.includes('--no-cache-dir')) s.fs.set('/root/.cache/pip/http', BIG(3 * l.length));
    return s.say(`Successfully installed ${l.join(' ').replace(/==/g, '-')}\n`);
  },
  go: (s, a) => { if (a[0] === 'version') return s.say('go version go1.27.5 linux/amd64\n'); if (a[0] === 'mod') return 0; if (a[0] !== 'build') return s.err(`go ${a[0] || ''}: not simulated here`); const m = s.fs.get(norm(s.cwd, 'main.go')), o = a[a.indexOf('-o') + 1]; if (typeof m !== 'string') return s.err('no Go files in ' + s.cwd); if (!s.fs.isFile(norm(s.cwd, 'go.mod'))) return s.err('go: go.mod file not found in current directory or any parent directory'); s.fs.set(a.includes('-o') ? s.at(o) : norm(s.cwd, 'app'), BIG(7.2, 'go:' + m)); },
  sh: (s, a) => { const i = a.findIndex(x => /^-\w*c$/.test(x)); if (i >= 0) return s.run(a[i + 1] || ''); if (a[0]) return eachText(s, [a[0]], '', 'sh', t => s.run(t)); return 0; },
  ping: (s, a) => { const h = a.filter((x, i) => x[0] !== '-' && a[i - 1] !== '-c')[0]; if (!h) return s.err('ping: a host is needed'); const c = s.host ? null : s.find?.(h); if (!c && !/^(localhost|127\.0\.0\.1)$/.test(h)) return s.err(s.host && !/\./.test(h) || !s.host ? `ping: bad address '${h}'` : `ping: ${h}: no network in this game`); s.log.push({ ev: { k: 'talk', a: s.cid, b: c?.id, ok: true } }); return s.say(`PING ${h} (${c?.ip || '127.0.0.1'}): 56 data bytes\n64 bytes from ${c?.ip || '127.0.0.1'}: seq=0 ttl=64 time=0.089 ms\n`); },
  curl: (s, a) => {
    const u = a.filter(x => x[0] !== '-')[0], m = /^(?:https?:\/\/)?([^/:]+)(?::(\d+))?(\/.*)?$/.exec(u || '');
    if (!m) return s.err('curl: give an address, such as localhost:8080', 2);
    const r = s.fetch ? s.fetch(m[1], +(m[2] || 80), m[3] || '/') : { e: `curl: (6) Could not resolve host: ${m[1]}`, code: 6 };
    return r.e ? s.err(r.e, r.code) : s.say(r.body.endsWith('\n') ? r.body : r.body + '\n');
  },
  wget: (s, a) => CMDS.curl(s, a.filter(x => x[0] !== '-' && x !== '-')),
  'redis-cli': (s, a) => { const i = a.indexOf('-h'), h = i >= 0 ? a[i + 1] : 'localhost', c = h === 'localhost' ? s.self : s.find?.(h), r = a.filter((x, k) => x[0] !== '-' && !(i >= 0 && k === i + 1)); if (!c || c.kind !== 'redis') return s.err(`Could not connect to Redis at ${h}:6379: ${c ? 'Connection refused' : 'Name does not resolve'}`); s.log.push({ ev: { k: 'talk', a: s.cid, b: c.id, ok: true } }); const fs = s.fsOf(c), k = '/data/dump.rdb', d = JSON.parse(fs.get(k) || '{}'), op = (r[0] || '').toLowerCase(); if (op === 'ping') return s.say('PONG\n'); if (op === 'set') { d[r[1]] = r[2]; fs.set(k, JSON.stringify(d)); return s.say('OK\n'); } if (op === 'get') return s.say(d[r[1]] ? `"${d[r[1]]}"\n` : '(nil)\n'); return s.err('redis-cli: try PING, SET key value, or GET key'); },
  nano: (s, a) => { if (!s.host) return s.nf('nano'); if (!a[0]) return s.err('nano: give a file name'); s.log.push({ ev: { k: 'edit', f: a[0] } }); },
  tee: (s, a, i) => { for (const f of split(a)[1]) if (!s.write(s.at(f), i || '')) return 1; return s.say(i || ''); },
  exit: s => { s.gone = true; return 0; },
};
Object.assign(CMDS, { apt: CMDS['apt-get'], python3: CMDS.python, bash: CMDS.sh, useradd: CMDS.adduser, vi: CMDS.nano, vim: CMDS.nano, code: CMDS.nano, test: () => 0 });

// Starts the main program of a container. Returns what it prints, and either an exit code or what it serves.
function startProgram(s, argv, depth = 0) {
  const [n, ...a] = argv, die = (code, ...logs) => ({ code, logs }), fs = s.fs;
  const bin = n.includes('/') ? (fs.isFile(s.at(n)) ? s.at(n) : null) : fs.bin(n);
  const base = n.split('/').pop();
  if (!bin && !(Object.hasOwn(CMDS, base) && !NEEDS[base] && fs.isFile('/bin/sh'))) return { missing: n, code: 127, logs: [] };
  const own = bin ? dataOf(fs.get(bin)) : '';
  if (own.startsWith('go:')) { const m = /ListenAndServe\("[^"]*:(\d+)"/.exec(own), t = /Fprint(?:ln|f)?\(w,\s*"([^"]*)"/.exec(own); return m ? { run: true, kind: 'go', serve: { port: +m[1], open: true, body: () => t ? t[1] : 'ok' }, logs: [`listening on ${m[1]}`] } : die(0, 'done'); }
  if (own.startsWith('text:')) return die(0, own.slice(5));
  if ((base === 'sh' || base === 'bash') && depth < 5) {
    const i = a.findIndex(x => /^-\w*c$/.test(x));
    if (i < 0 && !a.length) return s.tty ? { run: true, kind: 'shell', logs: [] } : die(0);
    let t;
    try { t = words(i >= 0 ? a[i + 1] || '' : dataOf(fs.get(s.at(a[0])) || ''), s.env); } catch (e) { return die(2, 'sh: ' + e.message); }
    const k = t.map(x => x.op).lastIndexOf('&&'), k2 = Math.max(k, t.map(x => x.op).lastIndexOf(';')), last = t.slice(k2 + 1);
    if (last.some(x => x.op) || !last.length) { s.log = []; const code = s.run(a[i + 1]); return die(code, ...logged(s)); }
    let pre = [];
    if (k2 > 0) { s.log = []; const code = s.run((a[i + 1] || '').split(/&&|;/).slice(0, -1).join('&&')); pre = logged(s); if (code) return die(code, ...pre); }
    const r = startProgram(s, last, depth + 1);
    return r.missing ? die(127, ...pre, `/bin/sh: ${r.missing}: not found`) : { ...r, logs: [...pre, ...r.logs] };
  }
  if (base === 'docker-entrypoint.sh' && a.length) return startProgram(s, a, depth + 1);
  if (base === 'nginx') return { run: true, kind: 'nginx', serve: { port: 80, open: true, body: p => { const f = fs.get('/usr/share/nginx/html' + (p.endsWith('/') ? p + 'index.html' : p)); return typeof f === 'string' ? f : null; } }, logs: ['/docker-entrypoint.sh: Configuration complete; ready for start up', 'nginx: start worker processes'] };
  if (base === 'redis-server') return { run: true, kind: 'redis', port: 6379, logs: ['* Redis version=8.4.0, just started', '* Ready to accept connections tcp'] };
  if (base === 'postgres') return s.env.POSTGRES_PASSWORD ? { run: true, kind: 'postgres', port: 5432, logs: ['database system is ready to accept connections'] } : die(1, 'Error: Database is uninitialized and superuser password is not specified.', '       You must specify POSTGRES_PASSWORD to a non-empty value for the superuser. For example, "-e POSTGRES_PASSWORD=password" on "docker run".');
  if (base === 'sleep') return +a[0] === 0 ? die(0) : { run: true, kind: 'sleep', logs: [] };
  if (base === 'tail' && a.includes('-f')) return { run: true, kind: 'sleep', logs: [] };
  if (base === 'npm' && (a[0] === 'start' || a[0] === 'run') && depth < 5) { const j = DEPS(fs.get(norm(s.cwd, 'package.json')) || ''), k = j?.scripts?.[a[0] === 'run' ? a[1] : 'start']; if (!k) return die(1, j ? `npm error Missing script: "${a[0] === 'run' ? a[1] : 'start'}"` : `npm error enoent Could not read package.json in ${s.cwd}`); const r = startProgram(s, ['/bin/sh', '-c', k], depth + 1); return { ...r, logs: [`> ${k}`, ...r.logs] }; }
  if ((base === 'node' || base === 'python' || base === 'python3') && a.length && a[0][0] !== '-') {
    const py = base !== 'node', p = s.at(a[0]), src = fs.get(p) ?? (py ? undefined : fs.get(p + '.js'));
    if (typeof src !== 'string') return py ? die(2, `python: can't open file '${p}': [Errno 2] No such file or directory`) : die(1, 'node:internal/modules/cjs/loader:1423', '  throw err;', `Error: Cannot find module '${p}'`);
    const g = readProgram(src, s.env, s.name, py);
    for (const m of g.need) {
      const top = m.split('/')[0]; let ok = false;
      if (py) ok = fs.isFile(SITE + m.toLowerCase());
      else for (let d = p.slice(0, p.lastIndexOf('/')); ; d = d.slice(0, d.lastIndexOf('/'))) { if (fs.has(norm(d || '/', 'node_modules/' + top))) { ok = true; break; } if (!d) break; }
      if (!ok) return py ? die(1, 'Traceback (most recent call last):', `ModuleNotFoundError: No module named '${m}'`) : die(1, 'node:internal/modules/cjs/loader:1423', '  throw err;', `Error: Cannot find module '${m}'`, `Require stack:`, `- ${p}`);
    }
    return g.port ? { run: true, kind: base, serve: { port: g.port, open: g.open, body: () => g.body }, logs: py ? [' * Running on http://' + (g.open ? '0.0.0.0' : '127.0.0.1') + ':' + g.port] : g.prints } : die(0, ...g.prints);
  }
  s.log = [];
  const code = s.exec(argv);
  return die(code, ...logged(s));
}
const logged = s => { const t = s.log.map(x => x.o ?? x.e ?? '').join(''); s.log = []; return t ? lines(t) : []; };
