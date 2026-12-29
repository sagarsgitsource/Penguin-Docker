// The page: the film, the workshop and the challenges. Runs what is typed and keeps progress.
(() => {
const $ = id => document.getElementById(id), esc = html;
const md = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');
const FISH = on => `<svg viewBox="0 0 38 20" aria-hidden="true"><path fill="${on ? '#1d63ed' : '#b9cbe6'}" d="M2 10Q14-4 27 9L36 2v16L27 11Q14 24 2 10z"/><circle cx="9" cy="8.500" r="1.700" fill="#fff"/></svg>`;
const KEY = 'penguin-docker';
let save = { done: {}, cards: {}, cur: LEVELS[0].id, mode: 'live', film: 0, shop: { from: 'node', ev: [] } };
try { save = Object.assign(save, JSON.parse(localStorage.getItem(KEY))); } catch {}
const review = new Review(save.cards), byId = id => LEVELS.find(l => l.id === id);
for (const id of Object.keys(save.cards)) if (!byId(id)) delete save.cards[id];
const store = () => { try { localStorage.setItem(KEY, JSON.stringify(save)); } catch {} };
const touch = matchMedia('(pointer: coarse)').matches, stage = new Stage($('stage'));

const live = new Live($('live'));
let mode = 'film', L = LEVELS[0], w, ev = [], tab = 0, won = false, help = 3, queue = [], scheduled = false, hist = [], at = 0, draft = '', busy = 0, chain = Promise.resolve(), file = 'Dockerfile', pick = 0, mark = null, texts = {};
const solved = () => LEVELS.filter(l => save.done[l.id]);

// ---- the terminal ----
function say(text, cls = '') {
  if (!text) return;
  const d = document.createElement('div');
  d.className = cls;
  if (cls === '' && / => |^FROM/.test(text)) d.innerHTML = esc(text.replace(/\n$/, '')).replace(/CACHED/g, '<span class="hl">CACHED</span>'); else d.textContent = text.replace(/\n$/, '');
  $('log').append(d);
  while ($('log').childElementCount > 400) $('log').firstChild.remove();
  $('scr').scrollTop = $('scr').scrollHeight;
}
const prompt = () => w.prompt() || '(attached, press Ctrl+C to stop) ';
const setPrompt = () => { $('ps').textContent = prompt(); $('brk').hidden = !w.tty; $('brk').textContent = w.tty?.sh ? 'exit' : 'Ctrl+C'; };
const focus = () => { if (!touch && mode !== 'film' && document.activeElement !== $('src')) $('cmd').focus({ preventScroll: true }); };
const tip = s => { $('tip').hidden = !s; $('tip').innerHTML = s ? md(s) : ''; };

// Plays what a command printed, together with its moments in the picture. Pressing Enter again skips ahead.
async function play(r) {
  busy++;
  $('skip').hidden = stage.calm.matches || !r.log.some(x => x.ev);
  mark = null;
  await stage.leave(w);
  stage.draw(w, true);
  editor();
  for (const x of r.log) {
    if (x.ev?.k === 'clear') $('log').textContent = '';
    else if (x.ev?.k === 'edit') openFile(norm(w.sh.cwd, x.ev.f).replace(HOME + '/', ''), true);
    else if (x.ev) { try { await stage.show(x.ev); } catch (e) { console.error(e); } }
    else say(x.o ?? x.e, x.e && r.code ? 'e' : '');
  }
  stage.finish();
  $('skip').hidden = true;
  setPrompt();
  busy--;
}
// Edits are remembered together with the commands, so that undo can start again and stop one step earlier.
function flush() { for (const f in texts) if (texts[f] !== w.files[f]) texts[f] = w.files[f], ev.push({ f, s: w.files[f] }); for (const f in w.files) if (!(f in texts) && typeof w.files[f] === 'string') texts[f] = w.files[f]; keep(); }
const keep = () => { if (mode === 'shop') { save.shop.ev = ev; store(); } };
const sync = () => { texts = {}; for (const f in w.files) if (typeof w.files[f] === 'string') texts[f] = w.files[f]; };
const start = () => mode === 'shop' ? new Docker((RECIPES[save.shop.from] || RECIPES.node)[1]) : mode === 'film' ? new Docker(FILM_FILES) : newWorld(L);
function rebuild() { w = start(); step = 0; for (const e of ev) advance(act(w, e.c ?? e)); sync(); stage.draw(w); setPrompt(); if (!(file in w.files)) file = firstFile(); editor(true); if (mode === 'shop') shopGuide(); }

function enter(line) { if (busy) stage.hurry(); chain = chain.then(() => run(line)).catch(e => console.error(e)); }
async function run(line) {
  if (mode === 'film') return;
  if (!line.trim() && !(w.tty && !w.tty.sh)) { if (won) return $('won').querySelector('.go').click(); say(prompt()); return; }
  say(prompt() + line, 'in');
  if (line.trim() && hist[hist.length - 1] !== line) hist.push(line);
  at = hist.length;
  const game = { hint, answer, reset, next, undo }[line.trim()];
  if (game && !w.tty) return game();
  flush();
  ev.push({ c: line });
  const r = act(w, line);
  sync(); keep();
  await play(r);
  if (advance(r)) shopGuide();
  if (won || mode === 'shop') { if (mode === 'shop' && r.code) tip('Something went wrong. The message in the terminal says what.'); else if (mode === 'shop') tip(''); return; }
  if (solvedBy(L, w, r)) win();
  else if (r.code) tip(/^ERROR|failed to (build|solve)/m.test(r.err) ? 'The build stopped. The last lines in the terminal say why, and the line is marked in the Dockerfile.' : 'Something went wrong. The message in the terminal says what.');
  else if (help === 3) tip('');
}
function undo() { flush(); if (!ev.length) return; const e = ev.pop(); keep(); rebuild(); say(e.c ? `Undone: ${e.c}` : `Undone: the edit of ${e.f}`, 'g'); if (won) { won = false; $('won').hidden = true; $('acts').hidden = false; } focus(); }
function reset() { ev = []; keep(); rebuild(); tip(''); say('Everything is back as it was at the start.', 'g'); focus(); }

// ---- the editor, and the line by line explanation ----
const firstFile = () => L?.open && mode !== 'shop' && mode !== 'film' && L.open in w.files ? L.open : 'Dockerfile' in w.files ? 'Dockerfile' : Object.keys(w.files).find(f => typeof w.files[f] === 'string') || '';
const isDf = f => /(^|\/)(Dockerfile|.*\.Dockerfile|Dockerfile\..*)$/.test(f);
function openFile(f, jump) { if (typeof w.files[f] !== 'string') { w.files[f] = ''; } file = f; pick = 0; $('code').hidden = false; $('play').classList.add('has'); editor(true); if (jump) $('src').focus(); }
function paintSrc() {
  const t = $('src').value, df = isDf(file), all = df ? parseDockerfile(t) : [], now = all[pick];
  $('back').innerHTML = t.split('\n').map((l, n) => { const i = all.find(i => n >= i.line && n <= i.end), c = [i && i === now ? 'pick' : '', mark && mark.file === file && n >= mark.line && n <= (mark.end ?? mark.line) ? (mark.bad ? 'bad' : 'run') : ''].join(' '); let h = esc(l); if (/^\s*#/.test(l)) h = `<i>${h}</i>`; else if (df && i?.line === n) h = h.replace(/^(\s*)(\S+)/, (_, a, b) => `${a}<b class="${i.known ? '' : 'no'}">${b}</b>`); return `<div class="${c}"><span>${n + 1}</span>${h || ' '}</div>`; }).join('');
  $('src').style.height = $('back').style.minHeight = Math.max(4, t.split('\n').length) * 24 + 20 + 'px';
  if (df) $('src').style.width = '';
}
function editor(fresh) {
  const names = Object.keys(w.files).filter(f => typeof w.files[f] === 'string').sort((a, b) => isDf(b) - isDf(a) || a.localeCompare(b));
  if (!(file in w.files)) file = firstFile();
  $('files').innerHTML = names.map(f => `<button role="tab" data-f="${esc(f)}" aria-selected="${f === file}">${esc(f)}</button>`).join('') + (mode === 'film' ? '' : '<button id="newf" title="New file" aria-label="New file">+</button>');
  if (fresh || $('src').value !== w.files[file]) $('src').value = w.files[file] ?? '';
  $('bld').textContent = mode === 'live' ? 'Run the lines' : /compose/.test(file) ? 'Start' : 'Build';
  $('src').readOnly = mode === 'film';
  $('src').setAttribute('aria-label', 'Text of ' + file);
  paintSrc();
  lesson();
}
function lesson() {
  const x = $('why');
  if (!isDf(file)) { x.innerHTML = `<p class="quiet">${file === '.dockerignore' ? 'Names listed here are left out when the folder is copied into an image. One name or pattern on each line.' : /compose/.test(file) ? 'Compose reads this file. Indent with two spaces: `services:`, then a name, then its settings.'.replace(/`([^`]+)`/g, '<code>$1</code>') : 'This file is part of the app. Open the Dockerfile to see every line explained.'}</p>`; return; }
  const all = parseDockerfile($('src').value);
  if (!all.length) { x.innerHTML = '<p class="quiet">The Dockerfile is empty. Type a line such as <code>FROM node:24-alpine</code>, and its explanation appears here.</p>'; return; }
  pick = Math.min(pick, all.length - 1);
  x.innerHTML = all.map((i, k) => {
    const e = explain(i, all, w.files), on = k === pick, d = DOCS[i.op];
    return `<li class="${on ? 'on' : ''}"><button data-n="${k}" aria-expanded="${on}"><small>${i.line + 1}</small><code>${esc(i.raw.replace(/\s+/g, ' '))}</code>${e.warn ? '<em>check</em>' : ''}</button>${on ? `<div>${d ? `<p><b class="when">${WHEN[d[2]]}</b>, adds ${d[3]}.</p>` : ''}<dl>${e.parts.map(p => `<div><dt><code>${esc(p[0])}</code></dt><dd>${md(p[1])}</dd></div>`).join('')}</dl><p>${md(e.why)}</p>${e.warn ? `<p class="warn">${md(e.warn)}</p>` : ''}</div>` : e.warn ? `<p class="warn">${md(e.warn)}</p>` : ''}</li>`;
  }).join('');
}
function choose(k, scroll) { pick = k; paintSrc(); lesson(); if (scroll) { const o = $('why').querySelector('.on'); if (o) $('why').scrollTo({ top: o.offsetTop - $('why').offsetTop - 8, behavior: 'smooth' }); } }
stage.on = e => { if (!e && mark?.bad) return paintSrc(); mark = e; if (e && isDf(e.file)) { if (e.file !== file && e.file in w.files) { file = e.file; editor(true); } const k = parseDockerfile($('src').value).findIndex(i => i.line === e.line); if (k >= 0) return choose(k, true); } paintSrc(); };
$('src').oninput = e => { w.files[file] = $('src').value; mark = null; caret(); stage.fast || paintSrc(); lesson(); if (mode === 'live') typed(e); if (advance({ line: '', code: 0 })) shopGuide(); };
const caret = () => { if (!isDf(file)) return; const n = $('src').value.slice(0, $('src').selectionStart).split('\n').length - 1, k = parseDockerfile($('src').value).findIndex(i => n >= i.line && n <= i.end); if (k >= 0 && k !== pick) choose(k, true); };
$('src').onkeyup = $('src').onclick = caret;
$('src').onkeydown = e => { if (e.key === 'Tab' && !e.shiftKey && /\.ya?ml$/.test(file)) { e.preventDefault(); $('src').setRangeText('  ', $('src').selectionStart, $('src').selectionEnd, 'end'); $('src').oninput(); } if (e.key === 'Tab' && !e.shiftKey && mode === 'live' && !$('src').value.trim()) { e.preventDefault(); return $('lfill').click(); } if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('bld').click(); } };
$('why').onclick = e => { const b = e.target.closest('[data-n]'); if (b) choose(+b.dataset.n); };
$('files').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.id === 'newf') { $('nf').hidden = false; $('nfn').focus(); return; } file = b.dataset.f; pick = 0; editor(true); };
$('nf').onsubmit = e => { e.preventDefault(); const n = $('nfn').value.trim().replace(/^\.?\//, ''); if (n && !/\.\./.test(n)) { openFile(n, true); stage.draw(w); } $('nfn').value = ''; $('nf').hidden = true; };
$('bld').onclick = () => { if (mode === 'live') return liveRun(); if (mode !== 'film') enter(/compose/.test(file) ? 'docker compose up -d' : `docker build -t ${tagOf()}${file !== 'Dockerfile' && isDf(file) ? ' -f ' + file : ''} .`); };
const tagOf = () => { const s = mode === 'shop' ? '' : (L.sol.find(x => /docker build/.test(x)) || ''); return /-t (\S+)/.exec(s)?.[1] || 'igloo'; };

// ---- the film ----
let playing = false, token = 0;
function filmText(i) { const s = FILM[i]; $('where').textContent = `Watch, step ${i + 1} of ${FILM.length}`; $('name').textContent = s.t; $('what').innerHTML = md(s.say); }
function filmTo(i) { // jump: do everything before step i without animation
  token++; stage.hurry(); mark = null;
  w = new Docker(FILM_FILES);
  $('log').textContent = '';
  for (const s of FILM.slice(0, i)) { if (s.add) w.files.Dockerfile = (w.files.Dockerfile || '') + s.add + '\n'; else { const r = act(w, s.do || s.file); if (s.do) say('~/app $ ' + s.do, 'in'); r.log.forEach(x => say(x.o ?? x.e)); } }
  stage.fast = false;
  stage.draw(w);
  file = FILM[i].file?.f || ('Dockerfile' in w.files ? 'Dockerfile' : 'server.js');
  pick = Math.max(0, parseDockerfile(w.files.Dockerfile || '').length - 1);
  editor(true); setPrompt(); filmText(i);
  save.film = i; store(); map();
}
const nap = (ms, t) => new Promise(r => { const z = Date.now(), f = () => t !== token || Date.now() - z >= ms ? r() : setTimeout(f, 40); f(); });
async function filmStep(i) { // plays step i. Returns false when something else took over.
  const t = ++token, s = FILM[i], calm = stage.calm.matches;
  filmText(i); save.film = i; store(); map();
  await nap(calm ? 100 : 700, t);
  if (t !== token) return false;
  if (s.do) {
    if (!calm) for (let k = 1; k <= s.do.length; k += s.do.length > 60 ? 2 : 1) { $('cmd').value = s.do.slice(0, k); await nap(24, t); if (t !== token) { $('cmd').value = ''; return false; } }
    $('cmd').value = '';
    say('~/app $ ' + s.do, 'in');
    const r = act(w, s.do); sync();
    await play(r);
  } else if (s.add) {
    const b = w.files.Dockerfile || '';
    file = 'Dockerfile';
    if (!('Dockerfile' in w.files)) { w.files.Dockerfile = ''; stage.draw(w); }
    for (let k = calm ? s.add.length : 1; k <= s.add.length; k++) { w.files.Dockerfile = b + s.add.slice(0, k); editor(true); await nap(28, t); if (t !== token) return false; }
    w.files.Dockerfile = b + s.add + '\n';
    editor(true);
    choose(parseDockerfile(w.files.Dockerfile).length - 1, true);
  } else { file = s.file.f; editor(true); await nap(500, t); if (t !== token) return false; act(w, s.file); editor(true); }
  return t === token;
}
let done = -1; // the last step that has been played on this picture
async function filmNext() { const i = done + 1; if (i >= FILM.length) { playing = false; buttons(); return false; } done = i; const ok = await filmStep(i); if (ok && i === FILM.length - 1) { playing = false; save.seen = true; store(); } buttons(); return ok; }
async function filmPlay() {
  if (playing) { playing = false; return buttons(); }
  if (done >= FILM.length - 1) { done = -1; filmTo(0); }
  playing = true; buttons();
  while (playing && mode === 'film') { if (!await filmNext()) break; const t = token; if (playing) await nap(1400 + FILM[done].say.length * 32, t); if (t !== token) break; }
}
function buttons() {
  $('fplay').textContent = playing ? 'Pause' : done >= FILM.length - 1 ? 'Watch again' : done < 0 ? 'Play' : 'Go on';
  $('fback').disabled = done < 0; $('fnext').disabled = done >= FILM.length - 1;
  $('fend').hidden = done < FILM.length - 1;
}
function jump(i) { playing = false; done = i - 1; filmTo(i); buttons(); }
$('fplay').onclick = filmPlay;
$('fnext').onclick = () => { playing = false; if (busy) { stage.hurry(); return; } token++; const i = done + 1; if (i < FILM.length) { filmTo(i); done = i - 1; filmNext(); } buttons(); };
$('fback').onclick = () => jump(Math.max(0, done));
$('fend').onclick = () => openLive();

// ---- write line by line ----
let shown = [], turn = 0, going = Promise.resolve(), later = 0;
const lines_ = () => parseDockerfile(w.files.Dockerfile || '').filter(i => i.args.trim() || !i.known);
function typed(e) {
  save.live.text = w.files.Dockerfile; store();
  clearTimeout(later);
  const t = $('src').value, head = t.slice(0, $('src').selectionStart).replace(/\n[^\n]*$/, '');
  if (file === 'Dockerfile' && (/insertLineBreak|insertFromPaste/.test(e?.inputType || '')) && !/\\\s*$/.test(head)) liveRun();
  else later = setTimeout(() => { const l = lines_(); if (l.length < shown.length) liveRun(); }, 700); // a deleted line leaves the picture too
}
// Runs every line that is new or changed. Lines above it stay as they are.
function liveRun(all) { const t = ++turn; live.hurry(); going = going.then(() => liveGo(t, all)).catch(e => console.error(e)); return going; }
async function liveGo(t, all) {
  if (t !== turn || mode !== 'live') return;
  live.fast = false;
  const l = lines_(), files = { ...w.files };
  let k = 0;
  if (!all) while (k < shown.length && k < l.length && shown[k] === l[k].raw) k++;
  shown = shown.slice(0, k); mark = null;
  let a = snapshot(files, l, k);
  live.put(a, files); live.$('.lrun').hidden = true;
  if (k === l.length) { if (!l.length) note(''); return guide(); }
  busy++;
  for (; k < l.length; k++) {
    const i = l[k], b = snapshot(files, l, k + 1);
    if (t !== turn) break;
    mark = { line: i.line, end: i.end, file: 'Dockerfile', bad: !!b.err };
    if (file === 'Dockerfile') { const n = parseDockerfile($('src').value).findIndex(x => x.line === i.line); if (n >= 0) choose(n, true); }
    if (b.err) { const x = explain(i, l, files); note(`**Line ${i.line + 1} did not work.** ${x.warn || (/not found$/.test(b.err) && i.op === 'COPY' ? 'There is no file with this name in your folder. Check the spelling.' : '')}\n\`${b.err.split('\n').pop().replace(/^ERROR: failed to build: failed to solve: /, '').replace(/`/g, '')}\`\nCorrect the line, then press Enter at its end.`, true); break; }
    note(`**${i.op}:** ${happened(i, a, b, files)}`);
    if (innerWidth < 1100) $('live').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    await live.step(i, a, b, files);
    shown.push(i.raw); a = b;
    if (t !== turn) break;
    if (k < l.length - 1) await live.wait(1300);
  }
  busy--;
  if (t === turn && !mark?.bad) { mark = null; paintSrc(); }
  guide();
}
const note = (s, bad) => { $('lsaid').hidden = !s; $('lsaid').className = bad ? 'bad' : ''; $('lsaid').innerHTML = s ? md(s) : ''; };
function guide() {
  const S = save.live, T = LESSONS[S.from], l = lines_().slice(0, shown.length), n = stepsDone(S.from, l), s = T.steps[n], end = !!T.steps.length && !s;
  $('where').textContent = T.steps.length ? (end ? `${T.name}, all ${T.steps.length} lines written` : `${T.name}, line ${n + 1} of ${T.steps.length}`) : 'Free writing';
  $('name').textContent = end ? 'Your Dockerfile is ready' : s ? `Write ${s.line.split(' ')[0]}` : 'Write any line';
  $('what').innerHTML = md(end ? 'Now start a container from it and see your app answer. Or change a line and press Enter to see what is different.' : s ? s.ask : 'Type a line and press Enter. It runs at once. Try `ENV`, `USER`, or a mistake on purpose.');
  $('lex').hidden = !s; $('lline').hidden = !S.help; $('lline').textContent = s?.line || '';
  $('lkeys').hidden = !s; $('lfill').hidden = !S.help;
  $('lskip').innerHTML = s ? md(`**Without this line** ${s.skip}`) : '';
  $('lhelp').textContent = S.help ? 'Hide the example' : 'Show the example';
  $('lstart').hidden = !shown.length; $('lstart').className = end ? 'go' : '';
  map();
}
function openLive(from) {
  common('live'); L = null; turn++; live.hurry();
  if (from) save.live = { from, text: '', help: save.live?.help ?? true };
  save.live ||= { from: 'node', text: '', help: true };
  if (!LESSONS[save.live.from]) save.live.from = 'node';
  w = new Docker(lessonFiles(save.live.from)); w.files.Dockerfile = save.live.text; file = 'Dockerfile'; ev = []; sync();
  $('lpick').innerHTML = Object.entries(LESSONS).map(([k, x]) => `<button data-l="${k}" aria-pressed="${k === save.live.from}">${x.name}</button>`).join('');
  note(''); mark = null;
  const l = lines_(); let k = l.length; // what was written before is shown at once
  while (k && snapshot(w.files, l, k).err) k--;
  shown = l.slice(0, k).map(i => i.raw);
  live.put(snapshot(w.files, l, k), w.files); live.$('.lrun').hidden = true; live.fast = false;
  panelsFilm(); editor(true); guide(); finishOpen2();
  if (!touch) { $('src').focus({ preventScroll: true }); $('src').setSelectionRange($('src').value.length, $('src').value.length); }
}
$('lpick').onclick = e => { const b = e.target.closest('[data-l]'); if (b) openLive(b.dataset.l); };
$('lhelp').onclick = () => { save.live.help = !save.live.help; store(); guide(); $('src').focus({ preventScroll: true }); };
$('lfill').onclick = async () => { // types the example, then runs it
  const s = LESSONS[save.live.from].steps[stepsDone(save.live.from, lines_().slice(0, shown.length))];
  if (!s || busy) return;
  if (file !== 'Dockerfile') { file = 'Dockerfile'; editor(true); }
  const keep = lines_().slice(0, shown.length), old = $('src').value.split('\n').slice(0, keep.length ? keep.at(-1).end + 1 : 0), b = old.length ? old.join('\n') + '\n' : '', n = turn;
  for (let k = stage.calm.matches ? s.line.length : 1; k <= s.line.length; k++) { w.files.Dockerfile = b + s.line.slice(0, k); editor(true); await new Promise(r => setTimeout(r, 22)); if (n !== turn || mode !== 'live') return; }
  w.files.Dockerfile = b + s.line + '\n'; editor(true); save.live.text = w.files.Dockerfile; store();
  $('src').focus({ preventScroll: true }); $('src').setSelectionRange(1e6, 1e6);
  liveRun();
};
$('lagain').onclick = () => liveRun(true);
$('lclear').onclick = () => openLive(save.live.from);
$('lstart').onclick = async () => {
  await liveRun();
  if (mark?.bad || mode !== 'live' || !shown.length) return;
  const x = new Docker(w.files), port = RECIPES[LESSONS[save.live.from].from][2];
  x.run('docker build -t igloo .'); x.run(`docker run -d -p 8000:${port} --name me igloo`);
  const c = x.con('me'), page = x.run('curl localhost:8000');
  if (!c) return note('**The container could not be made.**', true);
  note(c.state !== 'running' ? '**The container started and stopped again.** What it printed is in the picture. Which line is missing?' : page.code ? '**The container runs, but nothing answers.** Look at what it started.' : `**CMD runs now.** The container started \`${c.argv.join(' ')}\`, and your page answers.`, c.state !== 'running' || !!page.code);
  busy++; await live.container(x, c, page, port); busy--;
};

// ---- opening things ----
function common(m) {
  token++; playing = false; stage.hurry();
  mode = m; save.mode = m === 'review' ? 'level' : m; won = false; help = 3; mark = null; pick = 0;
  $('film').hidden = m !== 'film'; $('lguide').hidden = $('live').hidden = m !== 'live'; $('stage').hidden = $('term').hidden = m === 'live'; $('play').classList.toggle('live', m === 'live'); if (m !== 'live') { turn++; live.hurry(); } $('starts').hidden = m !== 'shop'; $('acts').hidden = m === 'film' || m === 'shop' || m === 'live'; $('redo').hidden = m === 'film' || m === 'live';
  $('won').hidden = true; $('nf').hidden = true; $('log').textContent = ''; $('cmd').value = ''; $('cmd').disabled = m === 'film'; $('bld').hidden = m === 'film';
  $('cmd').placeholder = m === 'film' ? '' : 'Type a command'; tip('');
}
function panels() {
  const show = mode === 'film' || mode === 'shop' || CHAPTERS[L.c].code || !!L.open;
  $('code').hidden = !show; $('play').classList.toggle('has', show);
}
function finishOpen() { store(); panels(); map(); status(); document.querySelector('#tabs [aria-current=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); stage.fast = false; }
function openFilm(i = 0) { common('film'); L = null; panelsFilm(); done = i - 1; filmTo(i); buttons(); finishOpen2(); }
const panelsFilm = () => { $('code').hidden = false; $('play').classList.add('has'); };
const finishOpen2 = () => { store(); map(); status(); stage.fast = false; };
function openShop(from) {
  common('shop'); L = null;
  if (from) save.shop = { from, ev: [] };
  ev = save.shop.ev; file = 'Dockerfile';
  if (!RECIPES[save.shop.from]) save.shop = { from: 'node', ev: [] };
  rebuild(); panelsFilm(); finishOpen2(); shopGuide(); focus();
}
// The walk: which step comes next, and what the last one meant.
let step = 0;
function advance(r) { if (mode === 'shop' && EDITS[save.shop.from] && planDone(step, w, r, save.shop.from)) { step++; return true; } return false; }
function shopGuide() {
  const k = save.shop.from, walk = !!EDITS[k], s = walk && PLAN[step], last = walk && step && PLAN[step - 1];
  $('where').textContent = !walk ? 'Workshop, on your own' : s ? `Workshop, step ${step + 1} of ${PLAN.length}` : 'Workshop, all steps done';
  $('name').textContent = !walk ? 'Your own Dockerfile' : s ? s.t : 'You know the daily work';
  $('what').innerHTML = md(!walk ? 'Write a Dockerfile for `server.js`, press **Build**, and then run it. If you do not know how to begin, go back to **Write line by line**.' : s ? s.say(k) : 'Try the same with another app below, or go on to the challenges, where you type the commands yourself.');
  $('starts').innerHTML = (last ? `<div class="after">${md(last.after)}</div>` : '') + (s ? (s.edit ? '<button class="go" data-edit="1">Change it for me</button>' : `<p class="lead">Type this in the terminal and press Enter</p><pre class="line">${esc(s.go(k))}</pre><button class="go" data-run="${esc(s.go(k))}">Run it for me</button>`) : walk ? '<button class="go" data-ch="1">Go to the first challenge</button>' : '')
    + '<p class="lead">Practice with</p>' + Object.entries(RECIPES).map(([q, x]) => `<button data-r="${q}" aria-pressed="${q === k}">${x[0]}</button>`).join('');
  map();
}
function open(l, m = 'level') {
  common(m); L = l; tab = l.c; ev = [];
  scheduled = m === 'review' && review.due(Date.now()).includes(l.id);
  if (m === 'level') save.cur = l.id;
  const c = CHAPTERS[l.c];
  $('where').textContent = m === 'level' ? `${c.name}, challenge ${l.i + 1} of ${c.levels.length}` : `From memory${queue.length ? `, ${queue.length} more after this` : ''}`;
  $('name').textContent = l.t; $('what').innerHTML = md(l.task);
  $('hint').hidden = m !== 'level'; $('ans').textContent = m === 'level' ? 'Show the answer' : 'I forgot';
  file = '';
  rebuild(); file = firstFile(); editor(true); finishOpen(); focus();
  if (l.id === 'hello' && !solved().length) say('Welcome aboard. Type a command below and press Enter.\nThe picture above shows what Docker does.', 'g');
}
function hint() { if (won || mode !== 'level') return; help = Math.min(help, 2); tip(L.hint); }
function answer() {
  if (won || !L) return;
  help = 1;
  $('tip').hidden = false;
  $('tip').innerHTML = `<p>${mode === 'level' ? 'Type this yourself, it helps you remember:' : 'It was this. Type it now, and it will come back in ten minutes.'}</p>` + solution();
  if (mode === 'review') { review.grade(L.id, false, Date.now()); scheduled = false; store(); status(); }
  focus();
}
const solution = () => L.sol.map(s => typeof s === 'string' ? `<pre>${esc(s)}</pre>` : `<p><code>${esc(s.f)}</code></p><pre>${esc(s.s.trimEnd())}</pre>`).join('');
function win() {
  won = true;
  const t = Date.now(); let head, nx, extra = '';
  if (mode === 'level') {
    save.done[L.id] = Math.max(save.done[L.id] || 0, help); review.learn(L.id, t);
    head = `<div class="fish" role="img" aria-label="${help} of 3 fish">${[1, 2, 3].map(i => FISH(i <= help)).join('')}</div><h3>Solved</h3>`;
    const due = review.due(t).length, n = LEVELS[LEVELS.indexOf(L) + 1];
    nx = due >= 3 ? `<button class="go" data-do="review">Review ${due} from memory</button>${n ? '<button data-do="next">Next challenge</button>' : ''}` : n ? '<button class="go" data-do="next">Next challenge</button>' : '<button class="go" data-do="know">Practice what I know</button>';
    extra = '<button data-do="again">Once more from memory</button>';
  } else {
    if (scheduled) review.grade(L.id, true, t);
    const q = save.cards[L.id].at - t, d = Math.round(q / 864e5);
    head = `<h3>${help === 3 ? 'You remembered' : 'Got it'}</h3><p>Next review in ${d >= 1 ? `${d} day${d > 1 ? 's' : ''}` : `${Math.max(1, Math.round(q / 6e4))} minutes`}.</p>`;
    nx = `<button class="go" data-do="next">${queue.length ? 'Next one' : 'Back to the challenges'}</button>`;
  }
  store(); tip('');
  $('won').innerHTML = `${head}<p>${md(L.learn)}</p><details><summary>One way to do it</summary>${solution()}</details><div class="row">${nx}${extra}</div>`;
  $('won').hidden = false; $('acts').hidden = true;
  if (innerWidth < 1100) $('won').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  say(touch ? 'Solved!' : 'Solved! Press Enter to go on.', 'g');
  $('pen').classList.remove('yay'); void $('pen').offsetWidth; $('pen').classList.add('yay');
  map(); status(); sheet();
}
function next() {
  if (mode === 'review') return queue.length ? open(byId(queue.shift()), 'review') : open(LEVELS.find(l => !save.done[l.id]) || byId(save.cur));
  const n = LEVELS[LEVELS.indexOf(L) + 1];
  if (n) open(n);
}
const startReview = ids => { if (ids.length) { queue = ids.slice(0, 10); open(byId(queue.shift()), 'review'); scrollTo({ top: 0 }); } };
const DO = { next, review: () => startReview(review.due(Date.now())), again: () => { queue = []; open(L, 'review'); }, know: () => startReview(solved().map(l => l.id).sort((a, b) => save.cards[a].at - save.cards[b].at)) };

// ---- the ship, the chapters, and the lists below ----
function status() {
  const n = review.due(Date.now()).length;
  $('score').textContent = `${solved().length} of ${LEVELS.length} solved, ${Object.values(save.done).reduce((a, b) => a + b, 0)} fish caught`;
  $('rev').textContent = `Review ${n} from memory`; $('rev').hidden = !n;
}
function map() {
  const lv = mode === 'level' || mode === 'review';
  $('tabs').innerHTML = `<button data-go="film" aria-current="${mode === 'film'}">Watch</button><button data-go="live" aria-current="${mode === 'live'}">Write line by line</button><button data-go="shop" aria-current="${mode === 'shop'}">Workshop</button>` + CHAPTERS.map((c, i) => `<button data-c="${i}" aria-current="${lv && i === tab}">${esc(c.name)}<small>${c.levels.filter(l => save.done[l.id]).length}/${c.levels.length}</small></button>`).join('');
  const N = mode === 'film' ? FILM.map((s, i) => ({ t: s.t, on: i === save.film, done: i < save.film, d: `data-s="${i}"`, n: `Step ${i + 1}` })) : mode === 'live' ? LESSONS[save.live.from].steps.map((s, i, A) => { const n = stepsDone(save.live.from, lines_().slice(0, shown.length)); return { t: s.line, on: i === Math.min(n, A.length - 1), done: i < n, d: '', n: `Line ${i + 1}`, x: s.line.split(' ')[0] }; }) : mode === 'shop' ? (EDITS[save.shop.from] ? PLAN.map((p, i) => ({ t: p.t, on: i === Math.min(step, PLAN.length - 1), done: i < step, d: '', n: `Step ${i + 1}`, x: p.n })) : []) : CHAPTERS[tab].levels.map((l, i) => ({ t: l.t, on: l.id === L.id, done: !!save.done[l.id], d: `data-id="${l.id}"`, n: `Challenge ${i + 1}` }));
  $('track').innerHTML = N.map((x, i) => `<button ${x.d} class="${x.on ? 'on' : ''} ${x.done ? 'done' : ''}" title="${esc(x.t)}" aria-label="${x.n}: ${esc(x.t)}${x.done ? ', done' : ''}"><span>${x.x || i + 1}</span></button>`).join('');
  $('track').className = mode === 'film' ? 'many' : mode === 'live' || mode === 'shop' ? 'words' : '';
  const k = N.findIndex(x => x.on), left = N.length ? `${(k + .5) / N.length * 100}%` : '50%';
  if ($('pen').style.left !== left) { $('pen').style.left = left; $('pen').classList.remove('hop', 'yay'); void $('pen').offsetWidth; $('pen').classList.add('hop'); }
}
function sheet() {
  const s = solved();
  $('none').hidden = !!s.length; $('all').hidden = !s.length;
  $('mine').innerHTML = s.map(l => `<div><h3>${esc(l.t)}</h3><code>${esc(l.sol.map(x => typeof x === 'string' ? x : `${x.f}: ${x.s.trim().split('\n').length} lines`).join('\n'))}</code><p>${md(l.learn)}</p></div>`).join('');
}
function ref() {
  const q = $('find').value.trim().toLowerCase(), hit = (...t) => !q || t.join(' ').toLowerCase().includes(q), card = (h, p, c) => `<div><h3><code>${esc(h)}</code></h3><p>${md(p)}</p><code>${esc(c)}</code></div>`;
  const a = Object.entries(DOCS).filter(([k, d]) => k !== 'MAINTAINER' && hit(k, d[0])).map(([k, d]) => card(k, d[0], d[1])), b = Object.entries(REF).filter(([k, d]) => hit('docker ' + k, ...d)).map(([k, d]) => card('docker ' + k, d[0], d[2])), c = FLAGREF.filter(f => hit(...f)).map(f => `<div><h3><code>${esc(f[0])}</code></h3><p>${esc(f[1])}</p></div>`);
  $('ref').innerHTML = [['In a Dockerfile', a], ['Commands', b], ['Options of docker run', c]].filter(x => x[1].length).map(x => `<h3 class="wide">${x[0]}</h3>${x[1].join('')}`).join('') || '<p>Nothing matches. Try a shorter word.</p>';
}
$('tabs').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.go === 'film') openFilm(0); else if (b.dataset.go === 'live') openLive(); else if (b.dataset.go === 'shop') openShop(); else { const c = CHAPTERS[+b.dataset.c]; open(c.levels.find(l => !save.done[l.id]) || c.levels[0]); } };
$('track').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.s) jump(+b.dataset.s); else if (b.dataset.id) { queue = []; open(byId(b.dataset.id)); } };
$('starts').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.r) openShop(b.dataset.r); else if (b.dataset.ch) open(LEVELS.find(l => !save.done[l.id]) || LEVELS[0]);
  else if (b.dataset.edit) { const [f, a, z] = EDITS[save.shop.from]; file = f; editor(true); const at = $('src').value.indexOf(a); if (at < 0) return; $('src').setRangeText(z, at, at + a.length, 'select'); $('src').focus({ preventScroll: true }); $('src').oninput(); }
  else if (!busy) enter(b.dataset.run); };
$('won').onclick = e => { const b = e.target.closest('[data-do]'); if (b) DO[b.dataset.do](); };
$('rev').onclick = DO.review; $('all').onclick = DO.know; $('find').oninput = ref;
$('hint').onclick = hint; $('ans').onclick = answer; $('undo').onclick = undo; $('reset').onclick = reset;
$('skip').onclick = () => stage.hurry();
$('brk').onclick = () => enter(w.tty?.sh ? 'exit' : '^C');
let sure = 0;
$('wipe').onclick = () => { if (Date.now() - sure > 4000) { sure = Date.now(); $('wipe').textContent = 'Press again to erase'; setTimeout(() => { $('wipe').textContent = 'Erase my progress'; }, 4000); return; } sure = 0; try { localStorage.removeItem(KEY); } catch {} location.reload(); };
$('f').onsubmit = e => { e.preventDefault(); const v = $('cmd').value; $('cmd').value = ''; enter(v); };
$('scr').onclick = () => { if (!String(getSelection())) focus(); };
$('cmd').onkeydown = e => {
  const c = $('cmd');
  if (e.key === 'ArrowUp' && at > 0) { if (at === hist.length) draft = c.value; c.value = hist[--at]; e.preventDefault(); }
  else if (e.key === 'ArrowDown' && at < hist.length) { at++; c.value = at === hist.length ? draft : hist[at]; e.preventDefault(); }
  else if (e.key === 'c' && e.ctrlKey && !String(getSelection())) { e.preventDefault(); if (w.tty && !w.tty.sh) enter('^C'); else { say(prompt() + c.value + '^C', 'in'); c.value = ''; } }
  else if (e.key === 'l' && e.ctrlKey) { e.preventDefault(); $('log').textContent = ''; }
  else if (e.key === 'Tab' && !e.shiftKey && c.value.trim()) {
    e.preventDefault();
    const p = c.value.split(' '), q = p.pop(), first = p.filter(Boolean), D = ['build', 'compose', 'container', 'cp', 'diff', 'exec', 'history', 'image', 'images', 'inspect', 'kill', 'login', 'logs', 'network', 'ps', 'pull', 'push', 'rename', 'restart', 'rm', 'rmi', 'run', 'start', 'stats', 'stop', 'system', 'tag', 'volume'];
    const pool = !first.length ? ['docker', 'curl', 'cat', 'ls', 'nano', 'clear'] : first[0] === 'docker' && first.length === 1 ? D : [...w.conts.map(x => x.name), ...w.images.flatMap(i => i.tags.map(t => t.replace(/:latest$/, ''))), ...Object.keys(HUB), ...Object.keys(w.files), ...Object.keys(w.vols), 'localhost:'];
    const m = [...new Set(pool.filter(x => q && x.startsWith(q)))];
    if (m.length === 1) c.value = [...p, m[0]].join(' ') + (m[0].endsWith(':') ? '' : ' ');
    else if (m.length) { let s = m[0]; while (!m.every(x => x.startsWith(s))) s = s.slice(0, -1); if (s.length > q.length) c.value = [...p, s].join(' '); else say(m.join('  ')); }
  }
};
ref(); sheet(); status();
window.PENGUIN = { get w() { return w; }, get busy() { return busy; } };
const boot = byId(save.cur) || LEVELS[0];
if (save.mode === 'live' || !save.live) openLive(); else if (save.mode === 'shop') openShop(); else if (save.mode === 'level') open(boot); else openFilm(Math.min(save.film || 0, FILM.length - 1));
})();
