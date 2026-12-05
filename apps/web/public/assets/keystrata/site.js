// Keystrata landing motion: entrance reveals, scroll-linked marquees, text fill, counters, the particle key,
// the floating card, the step line, the media card, the roadmap wheel and the giant letters.
window.__keystrata = true;
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const vh = () => innerHeight;
/** 0 when the element's top reaches the bottom of the screen, 1 when its bottom leaves the top */
const progress = (el) => { const r = el.getBoundingClientRect(); return clamp((vh() - r.top) / (vh() + r.height)); };

/* ---------------- header and menu */
const hdr = $('[data-hdr]');
const btn = $('[data-menu-btn]'), menu = $('[data-menu]');
btn.addEventListener('click', () => { const open = btn.getAttribute('aria-expanded') !== 'true'; btn.setAttribute('aria-expanded', String(open)); menu.hidden = !open; });
menu.addEventListener('click', (e) => { if (e.target.closest('a')) { btn.setAttribute('aria-expanded', 'false'); menu.hidden = true; } });
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { btn.click(); btn.focus(); } });

/* ---------------- headings: split into words that rise out of a mask */
$$('.hero__title, h2.big, .guides__cap, .guides__lead, .newscard h2').forEach((el) => {
  let i = 0;
  const walk = (node) => {
    for (const n of [...node.childNodes]) {
      if (n.nodeType === 3) {
        const frag = document.createDocumentFragment();
        n.textContent.split(/(\s+)/).forEach((part) => {
          if (!part) return;
          if (/^\s+$/.test(part)) { frag.append(' '); return; }
          const wd = document.createElement('span'); wd.className = 'wd';
          const inner = document.createElement('span'); inner.textContent = part; inner.style.setProperty('--i', i++);
          wd.append(inner); frag.append(wd);
        });
        n.replaceWith(frag);
      } else if (n.nodeType === 1 && n.tagName !== 'BR') walk(n);
    }
  };
  walk(el);
  el.classList.add('split');
  if (!el.matches('[data-rise],[data-reveal]')) el.setAttribute('data-rise', '');
});

/* ---------------- entrances: the hero on load (staggered), the rest as they enter */
$$('.hero [data-rise]').forEach((el, i) => setTimeout(() => el.classList.add('is-in'), reduce ? 0 : 150 + i * 120));
const io = new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting) {
    const sibs = [...e.target.parentElement.children].filter((c) => c.matches('[data-rise],[data-reveal]'));
    const i = Math.max(0, sibs.indexOf(e.target));
    setTimeout(() => e.target.classList.add('is-in'), reduce ? 0 : i * 110);
    io.unobserve(e.target);
  }
}, { rootMargin: '0px 0px -12% 0px' });
$$('[data-rise],[data-reveal]').forEach((el) => { if (!el.closest('.hero')) io.observe(el); });

/* ---------------- counters */
const countIO = new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting) {
    const el = e.target, to = Number(el.dataset.count), t0 = performance.now(), dur = reduce ? 0 : 1600;
    const step = (t) => { const k = dur ? clamp((t - t0) / dur) : 1; el.textContent = String(Math.round(Number(el.dataset.count) * (1 - Math.pow(1 - k, 3)))); if (k < 1) requestAnimationFrame(step); else el.dataset.done = ''; };
    requestAnimationFrame(step); countIO.unobserve(el);
  }
}, { threshold: .6 });
$$('[data-count]').forEach((el) => countIO.observe(el));

/* ---------------- orbit rings */
const orbit = $('[data-orbit]');
new IntersectionObserver(([e], o) => { if (e.isIntersecting) { orbit.classList.add('is-in'); o.disconnect(); } }, { threshold: .3 }).observe(orbit);

/* ---------------- text fill: words go from grey to ink with the scroll */
const fill = $('[data-fill]');
const words = fill.textContent.trim().split(/\s+/);
fill.setAttribute('aria-label', fill.textContent.trim());
fill.innerHTML = words.map((w) => `<span class="w" aria-hidden="true">${w}</span>`).join(' ');
const fillWords = $$('.w', fill);

/* ---------------- giant letters */
const giant = $('[data-giant] span');
const chars = [...giant.textContent];
giant.innerHTML = chars.map((c) => (c === ' ' ? '&nbsp;' : `<span class="ch">${c}</span>`)).join('');
const giantChars = $$('.ch', giant);

/* ---------------- marquees: a slow drift plus the scroll's speed */
const marquees = $$('[data-marquee]').map((m) => {
  const track = $('.marquee__track', m);
  track.innerHTML += track.innerHTML; // two copies, so the loop is seamless
  return { m, track, dir: Number(m.dataset.speed || 1), x: Math.random() * -400 };
});

/* ---------------- floating card */
const floatStrip = $('[data-float]'), floatCard = $('[data-float-card]');

/* ---------------- step line: advances on its own, pauses on hover, arrows and clicks pick */
const steps = $('[data-steps]'), stepItems = $$('li', steps);
let stepI = 0, stepTimer;
const setStep = (i) => {
  stepI = (i + stepItems.length) % stepItems.length;
  stepItems.forEach((li, k) => li.classList.toggle('is-on', k === stepI));
  steps.style.setProperty('--prog', `${(stepI / (stepItems.length - 1)) * 100}%`);
};
const runSteps = () => { clearInterval(stepTimer); if (!reduce) stepTimer = setInterval(() => setStep(stepI + 1), 2800); };
stepItems.forEach((li, k) => li.querySelector('button').addEventListener('click', () => { setStep(k); runSteps(); }));
$('[data-step-prev]').addEventListener('click', () => { setStep(stepI - 1); runSteps(); });
$('[data-step-next]').addEventListener('click', () => { setStep(stepI + 1); runSteps(); });
steps.addEventListener('mouseenter', () => clearInterval(stepTimer));
steps.addEventListener('mouseleave', runSteps);
setStep(0); runSteps();

/* ---------------- model cards: arrows scroll the row */
const row = $('[data-models]');
const page = (d) => row.scrollBy({ left: d * (row.firstElementChild.getBoundingClientRect().width + 18), behavior: reduce ? 'auto' : 'smooth' });
$('[data-models-prev]').addEventListener('click', () => page(-1));
$('[data-models-next]').addEventListener('click', () => page(1));

/* ---------------- roadmap wheel: the scroll turns it, a click picks a year */
const history = $('[data-history]'), wheel = $$('[data-wheel] li'), wheelText = $('[data-wheel-text]'), fig = $('.history__fig');
let wheelI = -1, wheelPinned = false;
const setWheel = (i) => {
  if (i === wheelI) return; wheelI = i;
  wheel.forEach((li, k) => {
    const d = k - i;
    li.classList.toggle('is-on', d === 0); li.classList.toggle('is-near', Math.abs(d) === 1);
    li.style.setProperty('--rx', `${clamp(d * -22, -60, 60)}deg`);
  });
  fig.classList.add('is-swap');
  setTimeout(() => { wheelText.textContent = wheel[i].dataset.text; fig.classList.remove('is-swap'); }, reduce ? 0 : 260);
};
wheel.forEach((li, k) => li.addEventListener('click', () => { wheelPinned = true; setWheel(k); }));
setWheel(3);

/* ---------------- live network: everything below comes from the coordinator's /v1/status */
const live = $('[data-live]');
// mirrors chatTier() in packages/config/src/pricing.ts: the tier comes from the model tag's size
const chatTier = (m) => { const b = Number((/(\d+(?:\.\d+)?)b\b/i.exec(m) || [])[1] || 3); return b >= 30 ? 'large' : b >= 10 ? 'medium' : 'small'; };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const setStat = (key, v) => {
  const el = $(`[data-stat="${key}"]`);
  if (!el || v === null || v === undefined) return;
  el.dataset.count = String(v);
  if ('done' in el.dataset) el.textContent = String(v);
};
function renderModels(st) {
  const p = st.prices, cards = [];
  const add = (name, role, text) => cards.push({ name, role, text });
  for (const m of st.models.chat) add(m, `Chat and code · ${plural(p.chat[chatTier(m)], 'credit', 'credits')}`, 'Answers stream back token by token from one worker.');
  for (const m of st.models.image) add(m, `Images · ${plural(p.image, 'credit', 'credits')}`, 'One picture per job, refunded if the worker drops.');
  const vids = Object.values(p.video);
  for (const m of st.models.video) add(m, `Clips · ${Math.min(...vids)} to ${Math.max(...vids)} credits`, 'Clips of 5, 8 or 10 seconds.');
  const row = $('[data-models]');
  if (!cards.length) {
    row.innerHTML = '<article class="mcard mcard--lead"><span class="mcard__art" aria-hidden="true"></span><div class="mcard__body"><h3>No models online</h3><p class="mcard__role">Live from the network</p><p>No worker is connected right now. Models appear here as soon as one joins.</p></div></article>';
    return;
  }
  row.innerHTML = cards.map((c, i) => i === 0
    ? `<article class="mcard mcard--lead"><span class="mcard__art" aria-hidden="true"></span><div class="mcard__body"><h3>${esc(c.name)}</h3><p class="mcard__role">${esc(c.role)}</p><p>${esc(c.text)}</p></div></article>`
    : `<article class="mcard"><h3>${esc(c.name)}</h3><p class="mcard__role">${esc(c.role)}</p><span class="mcard__dot" aria-hidden="true"></span><p>${esc(c.text)}</p></article>`).join('');
}
function renderStatus(st) {
  const n = st.workersOnline;
  $('[data-status="line"]').classList.toggle('is-up', n > 0);
  $('[data-status-text]').textContent = n > 0
    ? `${plural(n, 'worker', 'workers')} online · ${plural(st.totalJobs, 'job', 'jobs')} answered`
    : 'No workers online right now';
  setStat('free', st.prices.freeCreditsPerDay);
  setStat('worker', st.prices.workerBps / 100);
  setStat('confirmations', st.chain.confirmations);
  $('[data-avatars]').innerHTML = Array.from({ length: Math.min(n, 3) }, (_, i) => `<span style="--h:${[262, 200, 320][i]}">${i + 1}</span>`).join('') + (n > 3 ? `<span style="--h:240">+${n - 3}</span>` : '');
  $('[data-workers-text]').textContent = n > 0 ? `${plural(n, 'volunteer worker', 'volunteer workers')} online now` : 'Volunteer workers join here';
  if (st.answer) {
    live.textContent = (st.answer.totalMs / 1000).toFixed(1);
    $('[data-answer-sub]').textContent = `First token in ${(st.answer.firstTokenMs / 1000).toFixed(1)} s · last ${plural(st.answer.samples, 'chat', 'chats')}`;
  } else {
    live.textContent = '–';
    $('[data-answer-sub]').textContent = 'Measured by the coordinator once a chat is answered';
  }
  renderModels(st);
}
let statusTimer = 0;
async function pollStatus() {
  clearTimeout(statusTimer);
  try {
    const r = await fetch('/api/c/v1/status', { cache: 'no-store', headers: { 'x-public-read': '1' } });
    if (r.status === 503 && (await r.clone().json().catch(() => ({}))).prelaunch) {
      $('[data-status="line"]').classList.remove('is-up');
      $('[data-status-text]').textContent = 'Launching soon on Robinhood Chain';
      return; // nothing changes until launch, so no polling
    }
    if (!r.ok) throw new Error(String(r.status));
    renderStatus(await r.json());
  } catch {
    $('[data-status="line"]').classList.remove('is-up');
    $('[data-status-text]').textContent = 'Network unreachable, retrying';
  }
  if (!document.hidden) statusTimer = setTimeout(pollStatus, 10000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) pollStatus(); });
pollStatus();

/* ---------------- canvases */
function fit(cv) {
  const dpr = Math.min(2, devicePixelRatio || 1), r = cv.getBoundingClientRect();
  const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  return { w, h, dpr, ctx: cv.getContext('2d') };
}
const visible = new WeakMap();
const visIO = new IntersectionObserver((es) => es.forEach((e) => visible.set(e.target, e.isIntersecting)));

// the Keystrata mark as SVG path data (same shape as /logo.svg, 64 x 64 units)
const MARK = 'M32 1 41.2 22.8 63 32 41.2 41.2 32 63 22.8 41.2 1 32 22.8 22.8Z M32 21.8a6.4 6.4 0 0 0-3.1 12L27.2 43h9.6l-1.7-9.2A6.4 6.4 0 0 0 32 21.8Z';

// a particle picture of a silhouette drawn on a small offscreen canvas, turning slowly in 3D.
// With `scatter`, scrolling scrambles it: each dot first swaps toward another dot's place, then flies off
// and fades on its own delay, so the shape dissolves into noise instead of fading as one piece.
function makeShape(cv, opts) {
  if (!cv) return () => {};
  let s = opts.seed || 11; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const { W, H } = opts, off = document.createElement('canvas');
  off.width = W; off.height = H;
  const o = off.getContext('2d');
  o.fillStyle = '#000';
  opts.draw(o);
  const img = o.getImageData(0, 0, W, H).data, on = (x, y) => x >= 0 && y >= 0 && x < W && y < H && img[(y * W + x) * 4 + 3] > 128;
  const edge = [], fill = [];
  for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
    if (!on(x, y)) continue;
    (on(x - 3, y) && on(x + 3, y) && on(x, y - 3) && on(x, y + 3) ? fill : edge).push([x, y]);
  }
  // crisp outline: edge dots weigh more than their share of the area
  const N = opts.n, home = [], unit = Math.max(W, H);
  for (let i = 0; i < N; i++) {
    const src = rnd() < .5 ? edge : fill, [x, y] = src[Math.floor(rnd() * src.length)];
    home.push({ x: (x + rnd() * 2 - W / 2) / unit, y: (y + rnd() * 2 - H / 2) / unit, z: (rnd() - .5) * .06, sz: 1.1 + rnd() * 1.9 });
  }
  for (const p of home) {
    const other = home[Math.floor(rnd() * N)], a = rnd() * Math.PI * 2;
    Object.assign(p, { sx: other.x, sy: other.y, dx: Math.cos(a), dy: Math.sin(a), far: .5 + rnd() * .9, delay: rnd() * .45, spin: (rnd() - .5) * 4 });
  }
  const dust = Array.from({ length: opts.dust }, () => ({ a: rnd() * 6.28, r: .28 + rnd() * .5, y: rnd() - .5, sz: .4 + rnd() * 1.2, sp: .3 + rnd() * .9 }));
  const ease = (k) => k * k * (3 - 2 * k);
  const [l0, l1] = opts.light || [46, 66];
  visIO.observe(cv);
  return (time, scroll) => {
    if (visible.get(cv) === false) return;
    const { w, h, dpr, ctx } = fit(cv);
    ctx.clearRect(0, 0, w, h);
    const { size, cx, cy, fade = 1, dotScale = 1 } = opts.layout(w, h, dpr, w / dpr < 700);
    const hp = opts.scatter ? clamp(scroll / (innerHeight * .75)) : 0;
    const turn = Math.sin(time * .00045) * (opts.swing ?? .55) + (opts.turn0 ?? .25), ct = Math.cos(turn), st = Math.sin(turn);
    const bob = Math.sin(time * .0011) * 6 * dpr, tilt = opts.tilt ?? -.18;
    const ctl = Math.cos(tilt), stl = Math.sin(tilt);
    const dot = (x, y, z, sz, t, alpha) => {
      const light = lerp(l0, l1, (z + 1) / 2);
      ctx.fillStyle = `hsla(${lerp(272, 226, t)} 86% ${light}% / ${fade * alpha * lerp(.55, 1, (z + 1) / 2)})`;
      const r = dotScale * sz * dpr * lerp(.75, 1.25, (z + 1) / 2);
      ctx.fillRect(x - r / 2, y - r / 2, r, r);
    };
    for (const p of home) {
      const k = hp <= p.delay ? 0 : ease(clamp((hp - p.delay) / .55));
      if (k >= 1) continue;
      // scramble toward another dot's place first, then fly out along the dot's own direction
      const mix = ease(clamp(k * 2.2));
      let x = lerp(p.x, p.sx, mix) + p.dx * p.far * k * k, y = lerp(p.y, p.sy, mix) + p.dy * p.far * k * k;
      const jitter = k * .02; x += Math.sin(time * .01 + p.spin * 9) * jitter; y += Math.cos(time * .012 + p.spin * 7) * jitter;
      const rx = x * ct + p.z * st, rz = -x * st + p.z * ct;              // turn around the vertical axis
      const px = rx * ctl - y * stl, py = rx * stl + y * ctl;             // lean a little
      const depth = clamp(rz * 8 + Math.cos(turn) * .3, -1, 1);
      dot(cx + px * size, cy + py * size + bob, depth, p.sz * (1 + k * .6), p.y + .5, 1 - k);
    }
    for (const d of dust) {
      const a = d.a + time * .00012 * d.sp, drift = (time * .00003 * d.sp + d.r) % 1;
      const x = Math.cos(a) * d.r * (1 + hp), y = d.y * (1 + hp * .8) - drift * .1, z = Math.sin(a);
      dot(cx + x * size * .7, cy + y * size + bob, z, d.sz, d.y + .5, (1 - drift) * .7);
    }
  };
}

// the hero: a key standing upright (round bow with a hole, collar, shaft, three-tooth bit) that scatters on scroll
const drawKey = (o) => {
  const bow = new Path2D();
  bow.arc(110, 92, 86, 0, Math.PI * 2);
  bow.arc(110, 92, 34, 0, Math.PI * 2, true);
  o.fill(bow, 'evenodd');
  o.beginPath(); o.roundRect(66, 172, 88, 26, 8); o.fill();            // collar
  o.fillRect(95, 190, 30, 290);                                          // shaft
  o.beginPath(); o.roundRect(95, 468, 30, 22, [0, 0, 10, 10]); o.fill(); // rounded tip
  for (const [y, len, hgt] of [[372, 50, 26], [408, 34, 20], [436, 56, 30]]) o.fillRect(125, y, len, hgt); // bit teeth
};
// the workers card: the Keystrata mark, drawn from the logo's own path
const drawMark = (o) => { o.scale(4, 4); o.fill(new Path2D(MARK), 'evenodd'); };

// the roadmap card: "strata", translucent plates stacked in isometric view and drifting apart and back,
// with the Keystrata mark floating above the top plate
function makeStrata(cv) {
  if (!cv) return () => {};
  const mark = new Path2D(MARK);
  visIO.observe(cv);
  return (time) => {
    if (visible.get(cv) === false) return;
    const { w, h, dpr, ctx } = fit(cv);
    ctx.clearRect(0, 0, w, h);
    const cx = w * .5, base = h * .8, R = Math.min(w * .32, h * .4), layers = 5;
    const breathe = (Math.sin(time * .0009) + 1) / 2;
    for (let i = 0; i < layers; i++) {
      const gap = R * (.15 + breathe * .05), y = base - i * gap;
      const k = i / (layers - 1);
      // an isometric plate: a rhombus with a thin front edge for thickness
      const plate = (dy) => { ctx.beginPath(); ctx.moveTo(cx, y - R * .5 + dy); ctx.lineTo(cx + R, y + dy); ctx.lineTo(cx, y + R * .5 + dy); ctx.lineTo(cx - R, y + dy); ctx.closePath(); };
      plate(R * .05); ctx.fillStyle = `hsla(${lerp(234, 268, k)} 60% ${lerp(42, 58, k)}% / .55)`; ctx.fill();
      plate(0);
      const g = ctx.createLinearGradient(cx - R, y - R * .5, cx + R, y + R * .5);
      g.addColorStop(0, `hsla(${lerp(228, 262, k)} 90% ${lerp(78, 86, k)}% / ${lerp(.55, .85, k)})`);
      g.addColorStop(1, `hsla(${lerp(246, 276, k)} 80% ${lerp(62, 72, k)}% / ${lerp(.5, .8, k)})`);
      ctx.fillStyle = g; ctx.fill();
      ctx.strokeStyle = `rgba(255,255,255,${lerp(.35, .7, k)})`; ctx.lineWidth = 1.2 * dpr; ctx.stroke();
    }
    // the mark above the top plate, with a soft glow under it
    const top = base - (layers - 1) * R * (.15 + breathe * .05), ms = R * .8 / 64, my = top - R * .58 + Math.sin(time * .0013) * 5 * dpr;
    const glow = ctx.createRadialGradient(cx, top, 0, cx, top, R * .7);
    glow.addColorStop(0, 'rgba(142,124,246,.45)'); glow.addColorStop(1, 'rgba(142,124,246,0)');
    ctx.fillStyle = glow; ctx.fillRect(cx - R, top - R, R * 2, R * 2);
    ctx.save();
    ctx.translate(cx - 32 * ms, my - 32 * ms); ctx.scale(ms, ms);
    const mg = ctx.createLinearGradient(14, 4, 50, 60);
    mg.addColorStop(0, '#a796ff'); mg.addColorStop(.55, '#8e7cf6'); mg.addColorStop(1, '#5b45e0');
    ctx.shadowColor = 'rgba(60,40,160,.35)'; ctx.shadowBlur = 18 * dpr / ms; ctx.shadowOffsetY = 8 * dpr / ms;
    ctx.fillStyle = mg; ctx.fill(mark, 'evenodd');
    ctx.restore();
  };
}

// a machine's lens: segmented metal rings turning at different speeds
function makeGpu(cv) {
  visIO.observe(cv);
  return (time) => {
    if (visible.get(cv) === false) return;
    const { w, h, dpr, ctx } = fit(cv);
    ctx.clearRect(0, 0, w, h);
    const cx = w * (w / dpr < 700 ? .62 : .66), cy = h * .46, base = Math.min(w, h) * .55;
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, base * .9);
    glow.addColorStop(0, 'rgba(255,255,255,.95)'); glow.addColorStop(.18, 'rgba(235,240,255,.6)'); glow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, w, h);
    for (let k = 0; k < 7; k++) {
      const r = base * (.22 + k * .13), segs = 3 + (k % 4), dir = k % 2 ? 1 : -1, rot = time * .00012 * (1 + k * .35) * dir;
      ctx.lineWidth = (k % 3 === 0 ? 14 : 5) * dpr;
      for (let s = 0; s < segs; s++) {
        const a0 = rot + (s / segs) * Math.PI * 2, a1 = a0 + (Math.PI * 2 / segs) * .72;
        const g = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
        g.addColorStop(0, `rgba(255,255,255,${.85 - k * .06})`); g.addColorStop(1, `rgba(120,135,160,${.5 - k * .04})`);
        ctx.strokeStyle = g; ctx.beginPath(); ctx.arc(cx, cy, r, a0, a1); ctx.stroke();
      }
    }
    ctx.fillStyle = 'rgba(142,124,246,.85)';
    ctx.beginPath(); ctx.arc(cx, cy, 6 * dpr + Math.sin(time * .004) * 2 * dpr, 0, Math.PI * 2); ctx.fill();
  };
}

// a pulse line, like a heart-rate trace, scrolling left
function makeWave(cv) {
  visIO.observe(cv);
  const beat = (u) => { const p = u % 1; return p < .06 ? Math.sin(p / .06 * Math.PI) * .25 : p < .1 ? -Math.sin((p - .06) / .04 * Math.PI) * .35 : p < .16 ? Math.sin((p - .1) / .06 * Math.PI) * 1 : p < .22 ? -Math.sin((p - .16) / .06 * Math.PI) * .45 : Math.sin(p * 18) * .03; };
  return (time) => {
    if (visible.get(cv) === false) return;
    const { w, h, dpr, ctx } = fit(cv);
    ctx.clearRect(0, 0, w, h);
    const g = ctx.createLinearGradient(0, 0, w, 0); g.addColorStop(0, 'rgba(20,20,20,0)'); g.addColorStop(.25, 'rgba(20,20,20,.55)'); g.addColorStop(1, 'rgba(20,20,20,.9)');
    ctx.strokeStyle = g; ctx.lineWidth = 1.4 * dpr; ctx.beginPath();
    for (let x = 0; x <= w; x += 2 * dpr) { const u = x / w * 2.2 + time * .0006; const y = h * .55 - beat(u) * h * .42; x ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    ctx.stroke();
  };
}


// the page's background: a particle galaxy around the same axis as the hero key, turning at the key's
// speed (time and scroll), inner stars faster than outer ones, with three faint orbits and a comet on each
function makeVortex(cv) {
  if (!cv) return () => {};
  let s = 29; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const stars = Array.from({ length: 1700 }, (_, i) => {
    const r = Math.pow(rnd(), .7) * .95 + .05, arm = i % 3;
    return { r, a: arm * 2.094 + Math.log(r) * 2.4 + (rnd() - .5) * .9, y: (rnd() - .5) * .09 * (1.2 - r), sz: 1 + rnd() * 2.4, tw: rnd() * 6.28 };
  });
  const rings = [.42, .66, .9];
  return (time, scroll) => {
    const { w, h, dpr, ctx } = fit(cv), vhh = h / dpr, narrow = w / dpr < 700;
    ctx.clearRect(0, 0, w, h);
    const R = Math.max(w, h) * (narrow ? .7 : .52), spin = time * .00035 + scroll * .0025;
    const sway = scroll / (vhh * 1.6);
    const cx = w * (narrow ? .7 : (.5 + .16 * Math.cos(sway))), cy = h * (.5 + .06 * Math.sin(sway * .7));
    const tilt = 1.12 + .22 * Math.sin(scroll / (vhh * 2.2)), ct = Math.cos(tilt), st = Math.sin(tilt);
    const roll = -.35 + .2 * Math.sin(sway * .5), cr = Math.cos(roll), sr = Math.sin(roll);
    const proj = (x, y, z) => {
      const y2 = y * ct - z * st, z2 = y * st + z * ct, f = 1 / (1 + z2 / (R * 2.4));
      const px = x * f, py = y2 * f;
      return { x: cx + px * cr - py * sr, y: cy + px * sr + py * cr, d: clamp(.5 - z2 / (R * 2)), f };
    };
    for (const ring of rings) {
      ctx.beginPath();
      for (let k = 0; k <= 96; k++) { const t = k / 96 * 6.2832, q = proj(Math.cos(t) * ring * R, 0, Math.sin(t) * ring * R); if (k) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); }
      ctx.strokeStyle = 'rgba(126,104,240,.28)'; ctx.lineWidth = 1.4 * dpr; ctx.stroke();
      const ca = spin * (1.6 / Math.sqrt(ring)) + ring * 9;
      for (let k = 0; k < 22; k++) {
        const t = ca - k * .022, q = proj(Math.cos(t) * ring * R, 0, Math.sin(t) * ring * R), al = (1 - k / 22) * (.45 + q.d * .55);
        ctx.fillStyle = `hsla(${lerp(275, 222, ring)} 90% 60% / ${al})`;
        const r = (4.6 - k * .17) * dpr * q.f; ctx.fillRect(q.x - r / 2, q.y - r / 2, r, r);
      }
    }
    const count = narrow ? 1000 : stars.length;
    for (let i = 0; i < count; i++) {
      const p = stars[i], a = p.a + spin * (.9 / Math.sqrt(p.r));
      const q = proj(Math.cos(a) * p.r * R, p.y * R, Math.sin(a) * p.r * R);
      if (q.x < -10 || q.y < -10 || q.x > w + 10 || q.y > h + 10) continue;
      const tw = .75 + .25 * Math.sin(time * .002 + p.tw);
      const hue = lerp(275, 222, p.r), light = lerp(52, 70, q.d);
      ctx.fillStyle = `hsla(${hue} 88% ${light}% / ${lerp(.38, 1, q.d) * tw * lerp(1, .78, p.r)})`;
      const r = p.sz * dpr * q.f * lerp(.7, 1.3, q.d); ctx.fillRect(q.x - r / 2, q.y - r / 2, r, r);
    }
  };
}

const draws = [
  makeVortex($('[data-vortex]')),
  // on a phone the key sits low and right, smaller and lighter, so it never fights the headline
  makeShape($('[data-helix]'), {
    W: 220, H: 500, draw: drawKey, n: 3400, dust: 140, scatter: true,
    layout: (w, h, dpr, narrow) => narrow
      ? { size: Math.min(h * .46, w * .95), cx: w * .72, cy: h * .66, fade: .5, dotScale: .75 }
      : { size: Math.min(h * .78, w * .62), cx: w * .66, cy: h * .52 },
  }),
  makeShape($('[data-mark]'), {
    W: 256, H: 256, draw: drawMark, n: 1500, dust: 70, seed: 23, light: [62, 84], tilt: 0, swing: .7, turn0: 0,
    layout: (w, h) => ({ size: Math.min(h * .78, w * .5), cx: w * .68, cy: h * .46, dotScale: .9 }),
  }),
  makeStrata($('[data-strata]')),
  makeGpu($('[data-gpu]')),
  makeWave($('[data-wave]')),
];

const progressBar = $('[data-progress]'), heroCopy = $('.hero__copy'), heroHelix = $('[data-helix]');
const parallax = $$('[data-parallax]');
const [auraA, auraB] = $$('.bg__aura i');

/* ---------------- one frame loop for everything that follows the scroll */
let lastY = scrollY, vel = 0;
function frame(time) {
  const y = scrollY; vel = lerp(vel, y - lastY, .12); lastY = y;
  hdr.classList.toggle('is-scrolled', y > 8);

  const docH = document.documentElement.scrollHeight - vh();
  progressBar.style.setProperty('--p', (docH > 0 ? clamp(y / docH) : 0).toFixed(4));
  const hp = reduce ? 0 : clamp(y / (vh() * .85));
  heroCopy.style.setProperty('--ho', (1 - hp * .9).toFixed(3));
  heroCopy.style.setProperty('--hy', `${(-hp * 90).toFixed(1)}px`);
  heroHelix.style.setProperty('--hs', (1 + hp * .08).toFixed(3));
  if (!reduce) for (const el of parallax) {
    const r = el.getBoundingClientRect();
    if (r.bottom < -200 || r.top > vh() + 200) continue;
    el.style.setProperty('--py', `${((r.top + r.height / 2 - vh() / 2) * Number(el.dataset.parallax)).toFixed(1)}px`);
  }
  auraA.style.setProperty('--ay', `${(-y * .06).toFixed(1)}px`); auraA.style.setProperty('--ax', `${(Math.sin(y / 900) * 60).toFixed(1)}px`);
  auraB.style.setProperty('--by', `${(-y * .03).toFixed(1)}px`); auraB.style.setProperty('--bx', `${(Math.cos(y / 1100) * 80).toFixed(1)}px`);

  for (const q of marquees) {
    q.x -= q.dir * (reduce ? 0 : .5 + Math.abs(vel) * .35);
    const half = q.track.scrollWidth / 2;
    if (q.x <= -half) q.x += half; if (q.x > 0) q.x -= half;
    q.track.style.transform = `translate3d(${q.x}px,0,0)`;
  }

  const fp = clamp((vh() * .85 - fill.getBoundingClientRect().top) / (vh() * .6));
  const on = Math.round(fp * fillWords.length);
  fillWords.forEach((w, i) => w.classList.toggle('is-on', reduce || i < on));

  const fsp = progress(floatStrip);
  floatCard.style.setProperty('--rot', `${lerp(-10, 8, fsp).toFixed(2)}deg`);
  floatCard.style.setProperty('--ty', `${lerp(40, -40, fsp).toFixed(1)}px`);

  const media = $('[data-media]'), mp = progress(media);
  media.style.setProperty('--ms', reduce ? '1' : lerp(.9, 1, clamp(mp * 2.2)).toFixed(3));
  media.style.setProperty('--clip', `${(clamp(1 - mp * 2.2) * 7).toFixed(2)}%`);

  if (!wheelPinned) {
    const r = history.getBoundingClientRect();
    const hp = clamp((vh() * .7 - r.top) / (r.height * .9));
    setWheel(Math.min(wheel.length - 1, Math.floor(hp * wheel.length)));
  }

  const gr = giant.getBoundingClientRect();
  const gp = clamp((vh() - gr.top) / (vh() * .65));
  const lit = Math.round(gp * giantChars.length);
  giantChars.forEach((c, i) => { c.classList.toggle('is-on', reduce || i < lit); c.style.setProperty('--y', reduce ? '0' : `${(i < lit ? 0 : 18)}px`); });

  for (const d of draws) d(reduce ? 0 : time, reduce ? 0 : y);
  if (!reduce) requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
if (reduce) { addEventListener('scroll', () => requestAnimationFrame(frame), { passive: true }); addEventListener('resize', () => requestAnimationFrame(frame)); }
