// "Write line by line": each finished line of the Dockerfile runs at once, and the picture shows what it did.
//   ask   what to write next.   line  the example.   re  what counts as done.   skip  what goes wrong without it.
const LESSONS = {
  node: { name: 'Node server', from: 'node', steps: [
    { line: 'FROM node:24-alpine', re: /^FROM\s+node/i, ask: 'Every Dockerfile starts with a base. Take the `node` image, version `24-alpine`.', skip: 'the build stops at once, because there is nothing to build on.' },
    { line: 'WORKDIR /app', re: /^WORKDIR\s+\/\w/i, ask: 'Now choose a directory to work in. Make `/app` and go into it.', skip: 'your files land in `/`, mixed up with the files of Linux.' },
    { line: 'COPY package*.json ./', re: /^COPY\s+(\.\/)?package/i, ask: 'The image cannot see your folder. Copy the package list into it first.', skip: '`npm install` finds no list, so it does not know what to install.' },
    { line: 'RUN npm install', re: /^RUN\s+npm\s+(i|install|ci)\b/i, ask: 'Run the install inside the image.', skip: 'the server stops with “Cannot find module express”.' },
    { line: 'COPY . .', re: /^COPY\s+(\.|\.\/|(\.\/)?server\.js)\s+\S+/i, ask: 'Now copy the rest of your code.', skip: 'there is no `server.js` in the image, so nothing can start.' },
    { line: 'EXPOSE 3000', re: /^EXPOSE\s+3000/i, ask: 'Leave a note that the app uses port `3000`.', skip: 'it still works. This line is only a note.' },
    { line: 'CMD ["node", "server.js"]', re: /^CMD\s+.*server\.js|^CMD\s+.*npm.*start/i, ask: 'Last line: say what a container starts.', skip: 'the container starts plain `node`, not your server.' },
  ] },
  python: { name: 'Python with Flask', from: 'python', steps: [
    { line: 'FROM python:3.14-slim', re: /^FROM\s+python/i, ask: 'Start from the `python` image, version `3.14-slim`.', skip: 'the build stops at once, because there is nothing to build on.' },
    { line: 'WORKDIR /app', re: /^WORKDIR\s+\/\w/i, ask: 'Make the directory `/app` and work there.', skip: 'your files land in `/`, mixed up with the files of Linux.' },
    { line: 'COPY requirements.txt .', re: /^COPY\s+(\.\/)?requirements/i, ask: 'Copy the list of Python packages.', skip: '`pip install` cannot find the list.' },
    { line: 'RUN pip install --no-cache-dir -r requirements.txt', re: /^RUN\s+pip\s+install/i, ask: 'Install what is on the list.', skip: 'the app stops with “No module named flask”.' },
    { line: 'COPY app.py .', re: /^COPY\s+(\.|\.\/|(\.\/)?app\.py)\s+\S+/i, ask: 'Copy your program.', skip: 'Python has no file to run.' },
    { line: 'EXPOSE 5000', re: /^EXPOSE\s+5000/i, ask: 'Note the port, which is `5000` here.', skip: 'it still works. This line is only a note.' },
    { line: 'CMD ["python", "app.py"]', re: /^CMD\s+.*app\.py/i, ask: 'Say what a container starts.', skip: 'the container starts plain `python`, not your app.' },
  ] },
  web: { name: 'Plain website', from: 'web', steps: [
    { line: 'FROM nginx:alpine', re: /^FROM\s+nginx/i, ask: 'Start from the web server `nginx`, version `alpine`.', skip: 'the build stops at once, because there is nothing to build on.' },
    { line: 'WORKDIR /usr/share/nginx/html', re: /^WORKDIR\s+\/usr\/share\/nginx\/html/i, ask: 'nginx shows the pages in `/usr/share/nginx/html`. Go there.', skip: 'you have to write that long path in the COPY line.' },
    { line: 'COPY index.html .', re: /^COPY\s+(\.|(\.\/)?index\.html)\s+\S+/i, ask: 'Put your page there. It replaces the page that came with nginx.', skip: 'visitors see “Welcome to nginx!” and not your page.' },
  ] },
  free: { name: 'Free writing', from: 'node', steps: [] },
};
const lessonFiles = k => { const f = { ...RECIPES[LESSONS[k].from][1] }; delete f['.dockerignore']; f.Dockerfile = ''; return f; };
// How many steps of a lesson are done by these instructions, in order.
const stepsDone = (k, list) => { let n = 0; for (const i of list) if (LESSONS[k].steps[n]?.re.test(i.raw)) n++; return n; };

// The image after the first n instructions: its layers, files and settings, or the error.
function snapshot(files, list, n) {
  if (!n) return { n, layers: [], fs: {}, base: {}, cfg: null };
  const mk = m => { const w = new Docker({ ...files, Dockerfile: list.slice(0, m).map(i => i.raw).join('\n') + '\n' }), r = w.run('docker build -t igloo .'); return { w, r, img: w.img('igloo') }; };
  const { r, img } = mk(n);
  if (!img || r.code) return { n, err: r.err.trim().split('\n').map(l => l.trim()).join('\n') || 'The build stopped.' };
  const f = list.slice(0, n).map(i => i.op).lastIndexOf('FROM') + 1;
  return { n, layers: img.layers, fs: img.fs, cfg: img.cfg, base: f === n ? img.fs : mk(f).img.fs };
}
// The files worth showing: the top directories of Linux, where you are, and all that is not from the base image.
function treeRows(s) {
  if (!s.cfg) return [];
  const root = {}, put = p => { let t = root; for (const x of p.split('/').filter(Boolean)) t = t[x] ||= {}; };
  for (const p in s.fs) if (p[0] === '/') { if (s.fs[p] !== s.base[p]) put(p.replace(/(\/node_modules)\/.*/, '$1')); else put('/' + p.split('/')[1]); }
  put(s.cfg.wd);
  const rows = [{ p: '/', name: '/', d: 0, dir: true }], isDir = p => s.fs[p] === null || Object.keys(s.fs).some(x => x.startsWith(p + '/'));
  (function walk(t, p, d) {
    for (const k of Object.keys(t).sort()) {
      let q = p + '/' + k, name = k, u = t[k];
      while (Object.keys(u).length === 1 && q !== s.cfg.wd) { const j = Object.keys(u)[0]; q += '/' + j; name += '/' + j; u = u[j]; } // a long path with one thing in it takes one row
      const mine = !(q in s.base) && !Object.keys(s.base).some(x => x.startsWith(q + '/')) || typeof s.fs[q] === 'string' && s.fs[q] !== s.base[q];
      rows.push({ p: q, name, d, dir: isDir(q) || q === s.cfg.wd, mine });
      walk(u, q, d + 1);
    }
  })(root, '', 1);
  return rows;
}
// Says in words what one instruction did, by comparing the image before and after it.
function happened(i, a, b, files) {
  const fresh = Object.keys(b.fs).filter(p => p[0] === '/' && typeof b.fs[p] === 'string' && b.fs[p] !== (a.fs || {})[p]), size = b.layers.at(-1)?.size || 0, names = l => l.slice(0, 4).map(p => `\`${p}\``).join(', ') + (l.length > 4 ? ` and ${l.length - 4} more` : '');
  switch (i.op) {
    case 'FROM': return a.n ? 'A new stage began. The picture starts again from this base, and the earlier stage waits to be copied from.' : `Docker fetched \`${b.layers[0]?.by || 'the base'}\` and laid it down as the first layer. The image now holds a small Linux${/node|python|nginx|golang/.test(b.layers[0]?.by || '') ? ` with \`${b.layers[0].by.split(':')[0]}\` installed` : ''}. You stand in \`${b.cfg.wd}\`.`;
    case 'WORKDIR': return `${(a.fs || {})[b.cfg.wd] === undefined && !Object.keys(a.fs || {}).some(p => p.startsWith(b.cfg.wd + '/')) ? `The directory \`${b.cfg.wd}\` did not exist, so Docker made it. Then the` : 'The'} penguin moved there. From now on \`.\` means \`${b.cfg.wd}\`.`;
    case 'COPY': case 'ADD': return fresh.length ? `${fresh.length === 1 ? 'One file went' : `${fresh.length} files went`} ${i.flags.from ? `from \`${i.flags.from}\`` : 'from your folder'} into the image: ${names(fresh)}.` : 'These files were already in the image, just the same, so nothing changed.';
    case 'RUN': return fresh.length ? `The command ran inside the image and left new files: ${names([...new Set(fresh.map(p => p.replace(/(\/node_modules)\/.*/, '$1')))])}. The new layer is ${mb(size)}.` : 'The command ran and ended without changing any files. The layer is empty.';
    case 'CMD': case 'ENTRYPOINT': return 'Nothing ran. The image only remembers this command. It starts when a container starts.';
    case 'ENV': return 'No files changed. The image now remembers this variable, and every program in it can read it.';
    case 'EXPOSE': return 'No files changed and no port was opened. The image only carries this note.';
    case 'USER': return `No files changed. From here on, commands run as \`${b.cfg.user}\`${b.cfg.user === 'root' ? '' : ', no longer as root'}.`;
    default: return 'No files changed. The image remembers this setting.';
  }
}

class Live extends Stage {
  constructor(el) {
    super(el);
    el.innerHTML = `<div class="lsrc"><section data-z="hub"><h3>Docker Hub</h3><div class="chips"></div></section><section data-z="dir"><h3>Your folder</h3><div class="chips"></div></section></div>
<section class="lstack"><h3>Layers</h3><ol></ol></section>
<section class="linside"><h3>Inside the image</h3><ul class="tree"></ul><dl class="facts"></dl></section>
<section class="lrun" hidden><h3>Container</h3><div></div></section>`;
  }
  get pen() { return '<svg viewBox="0 0 76 92" aria-label="You are here" role="img"><path fill="#0d1d3f" stroke="#cfe3ff" stroke-width="3" d="M38 3q22 0 22 25 6 12 6 30 0 28-28 28T10 58q0-18 6-30Q16 3 38 3z"/><path fill="#fff" d="M38 46q20 0 20 18 0 19-20 19T18 64q0-18 20-18zM38 22q4-9 11-7 7 3 5 13-3 10-16 10T22 28q-2-10 5-13 7-2 11 7z"/><path fill="#ff9d3c" d="M31 29h14l-7 8z"/></svg>'; }
  put(s, files, fresh = new Set()) {
    const base = s.layers[0]?.base ? splitRef(s.layers[0].by)[0] : '';
    this.$('[data-z=hub] .chips').innerHTML = ['node', 'python', 'nginx', 'golang', 'alpine', 'ubuntu'].map(n => `<span class="${n === base ? 'have' : ''}" data-hub="${n}">${n}</span>`).join('');
    this.$('[data-z=dir] .chips').innerHTML = Object.keys(files).filter(f => f !== 'Dockerfile').sort().map(f => `<span class="file" data-f="${html(f)}">${html(f)}</span>`).join('');
    this.$('.lstack ol').innerHTML = s.layers.map((l, k) => `<li class="${l.base ? 'base' : l.meta ? 'meta' : ''}" data-n="${k}"><code>${html(l.base ? 'FROM ' + l.by : l.by.replace(/\s+/g, ' '))}</code>${l.meta ? '' : `<small>${mb(l.size)}</small>`}</li>`).join('') || '<li class="none">Empty. Write FROM to lay the first layer.</li>';
    const rows = treeRows(s);
    this.$('.tree').innerHTML = rows.map(r => `<li class="${r.mine ? 'mine' : ''} ${fresh.has(r.p) ? 'wait' : ''}" data-p="${html(r.p)}" style="padding-left:${r.d * 16}px"><code>${html(r.name)}${r.dir && r.p !== '/' ? '/' : ''}</code>${s.cfg.wd === r.p ? `<span class="here">${this.pen}you are here</span>` : ''}</li>`).join('') || '<li class="quiet">There is no image yet.</li>';
    const c = s.cfg;
    this.$('.facts').innerHTML = c ? [['Works in', c.wd, 'WORKDIR'], ['Runs as', c.user, 'USER'], ['Variables', Object.entries(c.env).map(e => e.join('=')).join(', ') || 'none', 'ENV'], ['Port note', c.expose.map(p => parseInt(p)).join(', ') || 'none', 'EXPOSE'], ['Starts', [...c.entry || [], ...c.cmd || []].join(' ') || 'nothing yet', 'CMD']].map(([a, b, k]) => `<div data-fact="${k}"><dt>${a}</dt><dd><code>${html(b)}</code></dd></div>`).join('') : '';
    return rows;
  }
  // One instruction happens: something travels, a layer lands, and the inside changes.
  async step(i, a, b, files) {
    this.$('.lrun').hidden = true;
    const old = new Set(treeRows(a).map(r => r.p)), changed = r => !old.has(r.p) || (typeof b.fs[r.p] === 'string' && b.fs[r.p] !== (a.fs || {})[r.p]), rows = treeRows(b), fresh = new Set(rows.filter(changed).map(r => r.p));
    this.put(b, files, fresh);
    const li = this.$(`.lstack li[data-n="${b.layers.length - 1}"]`), at = p => this.$(`.tree [data-p="${CSS.escape(p)}"]`);
    if (!li) return;
    li.classList.add('wait');
    if (i.op === 'FROM') await this.fly(this.$(`[data-hub="${CSS.escape(splitRef(b.layers[0].by || '')[0])}"]`) || this.$('[data-z=hub]'), li, b.layers[0].by || i.args);
    else if (i.op === 'RUN') { this.pop(li); li.classList.add('work'); await this.wait(1100); li.classList.remove('work'); }
    this.pop(li); li.classList.add('hot');
    if ((i.op === 'COPY' || i.op === 'ADD') && !i.flags.from) {
      for (const r of rows.filter(r => fresh.has(r.p)).slice(0, 5)) { const f = r.p.split('/').pop(), src = this.$(`[data-f="${CSS.escape(f)}"]`); await this.fly(src || this.$('[data-z=dir]'), at(r.p), f); this.pop(at(r.p)); }
    } else for (const r of rows.filter(r => fresh.has(r.p))) { this.pop(at(r.p)); if (r.mine) await this.wait(220); }
    this.all('.tree .wait').forEach(e => e.classList.remove('wait'));
    if (i.op === 'WORKDIR') { const h = this.$('.here'); if (h && !this.still) { h.classList.add('land'); h.closest('li').classList.add('glow'); } }
    const fact = this.$(`[data-fact="${i.op === 'ENTRYPOINT' ? 'CMD' : i.op}"]`);
    if (fact) { fact.classList.add('glow'); this.pop(fact, 'ping'); }
    await this.wait(500);
  }
  async container(w, c, page, port) {
    const box = this.$('.lrun'); box.hidden = false;
    const ok = c.state === 'running';
    box.lastElementChild.innerHTML = `<article class="${c.state} wait"><h4>${html(c.name)}</h4><p class="is">${ok ? 'running' : `stopped, code ${c.code}`}</p><p>started <code>${html(c.argv.join(' '))}</code></p><pre>${html(c.logs.slice(-3).join('\n')) || 'printed nothing'}</pre></article><div class="win ${page.code ? 'bad' : 'good'} wait"><p class="bar">localhost:8000</p><p class="doc">${html(page.code ? 'This page does not answer' : page.out.replace(/<[^>]+>/g, ' ').trim())}</p></div>`;
    box.scrollIntoView({ block: 'nearest', behavior: this.still ? 'auto' : 'smooth' });
    const [art, win] = box.lastElementChild.children;
    await this.fly(this.$('.lstack ol'), box, 'igloo'); this.pop(art); await this.wait(700);
    if (ok) await this.fly(win, art, `8000 to ${port}`, 'req');
    this.pop(win); if (ok) this.pop(win, 'ping');
  }
}
