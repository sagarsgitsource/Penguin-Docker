// The moving picture: Docker Hub and your folder on the left, images as stacks of layers, containers, and a browser.
const html = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
class Stage {
  constructor(el) {
    this.el = el; this.keys = new Set(); this.fast = false; this.calm = matchMedia('(prefers-reduced-motion: reduce)');
    el.innerHTML = `<div class="z src"><section data-z="hub"><h3>Docker Hub</h3><div class="chips"></div></section><section data-z="dir"><h3>Your folder</h3><div class="chips"></div></section></div>
<section class="z" data-z="img"><h3>Images</h3><div class="stacks"></div></section>
<section class="z" data-z="con"><h3>Containers</h3><div class="boxes"></div><div class="vols"></div></section>
<section class="z" data-z="web"><h3>Browser</h3><div class="win"><p class="bar"></p><p class="doc"></p></div></section><button id="skip" hidden>Skip ahead</button>`;
  }
  $(s) { return this.el.querySelector(s); }
  all(s) { return [...this.el.querySelectorAll(s)]; }
  get still() { return this.fast || this.calm.matches; }
  wait(ms) { return this.fast ? Promise.resolve() : new Promise(r => { this.wake = r; setTimeout(r, this.calm.matches ? Math.min(ms, 60) : ms); }); }
  hurry() { this.fast = true; this.wake?.(); }
  stack(i, o) {
    const lay = (l, n) => `<li class="${l.base ? 'base' : l.meta ? 'meta' : ''}" data-k="l:${o.k}:${n}" data-l="${l.key}" title="${html(l.by)}"><code>${html(l.base ? l.by : l.by.replace(/\s+/g, ' ').replace(/ && /g, ' && '))}</code>${l.meta ? '' : `<small>${l.size ? mb(l.size) : '0B'}</small>`}</li>`;
    return `<figure class="${o.cls || ''}" data-k="i:${o.k}" data-i="${i.id || ''}"><ol>${i.layers.map(lay).join('')}</ol><figcaption>${o.name}<small>${o.sub}</small></figcaption></figure>`;
  }
  // Shows the world as it is. With "hold", things that are new stay hidden until their moment comes.
  draw(w, hold) {
    this.w = w;
    const before = this.keys, base = new Set(w.images.map(i => splitRef(i.tags[0] || '')[0]));
    this.$('[data-z=hub] .chips').innerHTML = [...w.pushed.map(p => p.ref), ...Object.keys(HUB)].map(n => `<span class="${base.has(n) ? 'have' : ''}" data-hub="${html(n)}">${html(n)}</span>`).join('');
    const dirs = [...new Set(Object.keys(w.files).filter(f => typeof w.files[f] === 'string' || w.files[f] === null).map(f => f.includes('/') ? f.split('/')[0] + '/' : f))].sort();
    this.$('[data-z=dir] .chips').innerHTML = dirs.map(f => `<span class="file" data-k="f:${html(f)}" data-f="${html(f)}">${html(f)}</span>`).join('') || '<p class="quiet">Empty</p>';
    const L = w.last, ghosts = L ? L.stages.map((s, k) => [s, k]).filter(([s]) => L.failed || !s.final) : [];
    const use = i => w.conts.filter(c => c.img === i.id).length;
    const pics = w.images.slice().reverse().map(i => this.stack(i, { k: i.id.slice(0, 12), name: i.tags.length ? i.tags.map(t => `<b>${html(t.replace(/:latest$/, ''))}</b>`).join(' ') : '<b class="quiet">no name</b>', sub: `${mb(w.size(i))}${use(i) ? `, used by ${use(i)}` : ''}`, cls: i.built ? 'mine' : '' }));
    pics.splice(L?.failed ? 0 : 1, 0, ...ghosts.map(([s, k]) => this.stack(s, { k: `g${k}${s.layers.at(-1)?.key.slice(0, 8)}`, name: `<b>${html(s.name || 'unfinished')}</b>`, sub: L.failed ? 'the build stopped here' : 'left behind', cls: 'ghost' }))); // the newest image comes first, with its other stages beside it
    this.$('.stacks').innerHTML = pics.join('') || '<p class="quiet">No images on this computer yet</p>';
    this.$('.boxes').innerHTML = w.conts.map(c => this.box(c)).join('') || '<p class="quiet">No containers yet</p>';
    const V = Object.keys(w.vols).filter(v => !/^[0-9a-f]{64}$/.test(v)), N = Object.keys(w.nets).filter(n => !/^(bridge|host|none)$/.test(n));
    this.$('.vols').innerHTML = V.map(v => `<span class="vol" data-k="v:${html(v)}">volume <b>${html(v)}</b> ${Object.keys(w.vols[v]).length ? Object.keys(w.vols[v]).slice(0, 3).map(html).join(', ') : 'empty'}</span>`).join('') + N.map(n => `<span class="net" data-k="n:${html(n)}">network <b>${html(n)}</b></span>`).join('');
    this.keys = new Set(this.all('[data-k]').map(e => e.dataset.k));
    if (hold) for (const e of this.all('.stacks [data-k], .boxes [data-k]')) if (!before.has(e.dataset.k)) e.classList.add('wait');
    if (!hold) this.browser();
  }
  box(c, cls = '') {
    const net = c.nets.filter(n => !/^(bridge|host|none)$/.test(n));
    return `<article class="${c.state} ${cls}" data-k="c:${c.id}" data-c="${c.id}"><h4>${html(c.name)}</h4><p class="is">${c.state === 'exited' ? `stopped, code ${c.code}` : c.state}</p><p><code>${html(c.argv.join(' ').slice(0, 40))}</code></p><p class="quiet">from ${html(c.image)}</p>${c.ports.map(p => `<p class="port"><b>${p[0]}</b> leads to <b>${p[1]}</b></p>`).join('')}${c.mounts.filter(m => !m.anon).map(m => `<p class="quiet">${html(m.bind !== undefined ? 'your folder' : m.vol.slice(0, 16))} at ${html(m.dst)}</p>`).join('')}${net.length ? `<p class="quiet">on ${net.map(html).join(', ')}</p>` : ''}</article>`;
  }
  browser() {
    const p = this.w.page;
    this.$('.bar').textContent = p ? p.addr : 'localhost';
    this.$('.doc').textContent = p ? p.body.replace(/<[^>]+>/g, ' ').trim() : 'Nothing visited yet. Try curl localhost and a port.';
    this.$('.win').className = 'win ' + (p ? (p.ok ? 'good' : 'bad') : 'none');
  }
  async fly(a, b, text, cls = '') {
    if (this.still || !a || !b) return;
    const o = this.el.getBoundingClientRect(), mid = e => { const r = e.getBoundingClientRect(); return [Math.min(Math.max(r.left + r.width / 2 - o.left, 30), o.width - 30), r.top + r.height / 2 - o.top]; }, [x, y] = mid(a), [u, v] = mid(b);
    const d = document.createElement('div');
    d.className = 'fly ' + cls; d.textContent = text;
    this.el.append(d);
    const at = (p, q, s) => `translate(${p}px,${q}px) translate(-50%,-50%) scale(${s})`;
    const an = d.animate([{ transform: at(x, y, .7), opacity: 0 }, { transform: at(x, y, 1), opacity: 1, offset: .15 }, { transform: at((x + u) / 2, Math.min(y, v) - 24, 1.05), opacity: 1, offset: .55 }, { transform: at(u, v, .9), opacity: 1 }], { duration: 620, easing: 'ease-in-out' });
    await Promise.race([an.finished, new Promise(r => { this.wake = r; setTimeout(r, 900); })]);
    d.remove();
  }
  pop(e, k = 'drop') { if (!e) return; e.classList.remove('wait'); if (this.still) return; e.classList.remove(k); void e.offsetWidth; e.classList.add(k); setTimeout(() => e.classList.remove(k), 900); }
  see(e) { if (!e) return; const p = e.closest('.stacks,.boxes'); if (p) p.scrollTo({ left: Math.max(0, e.offsetLeft - p.offsetLeft - 20), behavior: this.still ? 'auto' : 'smooth' }); }
  async show(e) {
    const con = id => this.$(`[data-c="${id}"]`), img = id => this.$(`[data-i="${id}"]`), name = id => splitRef(this.w.images.find(i => i.id === id)?.tags[0] || 'image')[0];
    if (e.k === 'pull' || e.k === 'push') {
      const f = img(e.img), n = name(e.img), h = this.$(`[data-hub="${CSS.escape(n)}"]`) || this.$('[data-z=hub]');
      this.see(f);
      if (e.k === 'pull') { if (f?.classList.contains('wait') || !f) await this.fly(h, f || this.$('.stacks'), n); if (f && !(this.w.last?.img === e.img)) { this.pop(f); f.querySelectorAll('.wait').forEach(x => this.pop(x)); } } else { await this.fly(f, h, n); this.pop(h, 'ping'); }
    } else if (e.k === 'step') {
      const L = this.w.last, st = L.stages[e.stage], own = L.failed || !st.final ? this.$(`[data-k^="i:g${e.stage}"]`) : L.img && img(L.img);
      this.on?.(e);
      const lay = e.layer.map(k => own?.querySelector(`[data-l="${k}"]`)).filter(Boolean);
      if (own?.classList.contains('wait')) own.classList.remove('wait');
      this.see(own);
      const from = { hub: '[data-z=hub]', folder: '[data-z=dir]', run: null, meta: null, stage: '.ghost', image: '.ghost' }[e.src];
      if (!e.cached && from) await this.fly(this.$(from), lay[0] || own, e.op);
      for (const l of lay) { this.pop(l, e.cached ? 'ping' : 'drop'); if (e.cached) l.classList.add('hit'); else l.classList.add('hot'); }
      await this.wait(e.cached ? 260 : e.op === 'RUN' ? 1000 : 420);
    } else if (e.k === 'fail') { this.on?.({ ...e, bad: true }); await this.wait(400);
    } else if (e.k === 'built') { const f = img(e.img); f?.classList.remove('wait'); f?.querySelectorAll('.wait').forEach(x => x.classList.remove('wait')); this.pop(f, 'ping'); await this.wait(300);
    } else if (e.k === 'create') {
      let c = con(e.c);
      if (!c && !this.still) { this.$('.boxes').insertAdjacentHTML('beforeend', this.box({ id: e.c, name: e.name, state: 'running', argv: [e.cmd], image: name(e.img), ports: [], mounts: [], nets: [] }, 'temp wait')); c = con(e.c); this.$('.boxes > .quiet')?.remove(); }
      this.see(c);
      await this.fly(img(e.img), c, e.name);
      this.pop(c);
    } else if (e.k === 'start') { this.pop(con(e.c), 'ping'); await this.wait(350);
    } else if (e.k === 'exit') { await this.wait(350);
    } else if (e.k === 'rm') { const c = con(e.c); if (c) { if (!this.still) await c.animate([{}, { opacity: 0, transform: 'translateY(30px)' }], { duration: 300 }).finished.catch(() => {}); c.remove(); }
    } else if (e.k === 'visit') {
      const b = this.$('.win'), c = con(e.c);
      await this.fly(b, c || this.$('[data-z=con]'), `:${e.port}`, 'req');
      if (c) this.pop(c, 'ping');
      if (e.ok) await this.fly(c, b, 'page', 'req');
      this.browser(); this.pop(b, 'ping');
    } else if (e.k === 'talk') { const a = con(e.a), b = con(e.b); if (a && b && a !== b) { await this.fly(a, b, 'hello', 'req'); this.pop(b, 'ping'); }
    } else if (e.k === 'enter') this.pop(con(e.c), 'ping');
    else if (e.k === 'copy') await this.fly(e.out ? con(e.c) : this.$('[data-z=dir]'), e.out ? this.$('[data-z=dir]') : con(e.c), 'file');
  }
  // Things that are about to disappear leave first, while the old picture is still there.
  async leave(w) {
    if (this.still) return;
    const ids = new Set(w.conts.map(c => c.id)), im = new Set(w.images.map(i => i.id));
    const out = [...this.all('[data-c]').filter(e => !ids.has(e.dataset.c)), ...this.all('figure[data-i]:not(.ghost)').filter(e => !im.has(e.dataset.i))];
    if (out.length) await Promise.race([Promise.all(out.map(e => e.animate([{}, { opacity: 0, transform: 'translateY(30px)' }], { duration: 320, fill: 'forwards' }).finished)), new Promise(r => setTimeout(r, 500))]);
  }
  finish() { this.all('.wait').forEach(e => e.classList.remove('wait')); this.all('.temp').forEach(e => e.remove()); if (!this.w.conts.length && !this.$('.boxes .quiet')) this.$('.boxes').innerHTML = '<p class="quiet">No containers yet</p>'; this.browser(); this.on?.(null); this.fast = false; }
}
