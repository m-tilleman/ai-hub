/* Hub Map: a living picture of your notes.
   Nodes are notes, lines are links, glowing "synapses" join notes that get used together.
   Notes grow with connections and use, and fade as they go unused.
   Five views: Network, Clusters, Heat, Growth, 3D. No libraries. */
(function () {
  'use strict';

  var PALETTE = { areas: '#e07a5f', sessions: '#6fa8dc', tasks: '#81c995', topics: '#c39bd3', people: '#f2c14e', root: '#e8e3d3' };
  var EXTRA = ['#5fc9c9', '#e07a9b', '#a3b86a', '#f0a35e', '#8c9eff', '#d4a373'];
  var VIEWS = [
    { id: 'network', label: 'Network', tip: 'Every note and link, laid out like a neural network.' },
    { id: 'clusters', label: 'Clusters', tip: 'Notes grouped by folder, so overlaps between areas stand out.' },
    { id: 'heat', label: 'Heat', tip: 'What you actually use. Hot notes are used often and recently, cold ones are fading.' },
    { id: 'growth', label: 'Growth', tip: 'Watch the hub grow, note by note, from the first one to today.' },
    { id: '3d', label: '3D', tip: 'Fly around the network in 3D. Drag to orbit, two fingers or right-drag to pan, scroll or pinch to zoom.' },
  ];
  var DAY = 86400000;

  function hash(s) { var h = 0; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); }
  function colorFor(g) { return PALETTE[g] || EXTRA[hash(g) % EXTRA.length]; }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function hex2rgb(h) { return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]; }
  function rgb2hex(c) { return '#' + c.map(function (v) { v = Math.max(0, Math.min(255, Math.round(v / 8) * 8)); if (v > 255) v = 248; return (v < 16 ? '0' : '') + v.toString(16); }).join(''); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  var HEAT_STOPS = [[0, [76, 94, 128]], [0.35, [111, 168, 220]], [0.62, [242, 193, 78]], [0.85, [255, 124, 76]], [1, [255, 236, 214]]];
  function heatRGB(t) {
    t = clamp(t, 0, 1);
    for (var i = 1; i < HEAT_STOPS.length; i++) if (t <= HEAT_STOPS[i][0]) {
      var a = HEAT_STOPS[i - 1], b = HEAT_STOPS[i], u = (t - a[0]) / (b[0] - a[0]);
      return [a[1][0] + (b[1][0] - a[1][0]) * u, a[1][1] + (b[1][1] - a[1][1]) * u, a[1][2] + (b[1][2] - a[1][2]) * u];
    }
    return HEAT_STOPS[HEAT_STOPS.length - 1][1];
  }
  function rel(ts) {
    if (!ts) return 'never';
    var m = Math.round((Date.now() - ts) / 60000);
    if (m < 1) return 'just now'; if (m < 60) return m + ' min ago';
    var h = Math.round(m / 60); if (h < 24) return h + ' h ago';
    var d = Math.round(h / 24); if (d < 14) return d + ' days ago';
    return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  var CSS = '\
#mapview{position:fixed;inset:0;z-index:70;background:#0c0d0f;color:#ece9e1;font:14px/1.45 -apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif;display:none;overflow:hidden;touch-action:none;-webkit-user-select:none;user-select:none}\
#mapview.open{display:block;animation:mvIn .25s ease both}@keyframes mvIn{from{opacity:0}to{opacity:1}}\
#mapview canvas{position:absolute;inset:0;width:100%;height:100%;display:block;cursor:grab}#mapview canvas.drag{cursor:grabbing}#mapview canvas.pointer{cursor:pointer}\
#mapview{--mv:1}:where(#mapview button){font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer;touch-action:manipulation}\
#mapview svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round;flex:none}\
.mv-top{position:absolute;left:0;right:0;top:0;padding:calc(env(safe-area-inset-top) + 10px) calc(12px + env(safe-area-inset-right)) 8px calc(12px + env(safe-area-inset-left));display:flex;align-items:center;gap:10px;pointer-events:none;background:linear-gradient(#0c0d0fe6,#0c0d0f00)}\
.mv-top>*{pointer-events:auto}\
.mv-x{width:40px;height:40px;border-radius:12px;display:inline-flex;align-items:center;justify-content:center;background:#ffffff12;transition:background .15s}.mv-x:hover{background:#ffffff22}\
.mv-title{font:600 17px/1 ui-serif,"New York",Georgia,serif;letter-spacing:-.01em;margin-right:4px}\
.mv-tabs{flex:none;display:flex;gap:4px;padding:4px;border-radius:14px;background:#ffffff0f;overflow-x:auto;scrollbar-width:none;max-width:100%}.mv-tabs::-webkit-scrollbar{display:none}\
.mv-tab{flex:none;height:34px;padding:0 14px;border-radius:10px;font-weight:500;font-size:13.5px;color:#b9b5aa;white-space:nowrap;transition:background .15s,color .15s}\
.mv-tab:hover{color:#fff}.mv-tab.on{background:#e8e3d3;color:#161513}\
.mv-find{margin-left:auto;position:relative;flex:0 1 220px;min-width:0}\
.mv-find input{width:100%;height:38px;border-radius:11px;border:1px solid transparent;background:#ffffff12;color:#fff;font:inherit;font-size:16px;padding:0 12px 0 34px;outline:none;-webkit-user-select:text;user-select:text}\
.mv-find input:focus{border-color:#ffffff3a;background:#ffffff1c}.mv-find input::placeholder{color:#8f8b81}\
.mv-find svg{position:absolute;left:10px;top:9px;width:18px;height:18px;color:#8f8b81}\
.mv-hits{position:absolute;top:44px;left:0;right:0;background:#1b1c1f;border:1px solid #ffffff1f;border-radius:12px;overflow:hidden;box-shadow:0 12px 32px #000a;z-index:5}\
.mv-hit{display:flex;align-items:center;gap:9px;width:100%;text-align:left;padding:9px 12px;font-size:14px}.mv-hit:hover,.mv-hit.on{background:#ffffff14}.mv-hit i{width:9px;height:9px;border-radius:50%;flex:none}.mv-hit span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\
.mv-legend{position:absolute;left:calc(12px + env(safe-area-inset-left));top:calc(env(safe-area-inset-top) + 64px);display:flex;flex-direction:column;gap:2px;max-height:50vh;overflow-y:auto;padding:6px;border-radius:14px;background:#0c0d0fb3;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);border:1px solid #ffffff12}\
.mv-chip{display:flex;align-items:center;gap:9px;padding:6px 10px 6px 8px;border-radius:9px;font-size:13px;color:#d8d4c9;text-align:left;min-height:30px}.mv-chip:hover{background:#ffffff10}.mv-chip i{width:10px;height:10px;border-radius:50%;flex:none;box-shadow:0 0 10px currentColor}.mv-chip b{font-weight:500;color:#8f8b81;margin-left:auto;padding-left:10px;font-variant-numeric:tabular-nums}.mv-chip.off{opacity:.4}.mv-chip.off i{box-shadow:none;background:#555!important}\
.mv-sep{height:1px;background:#ffffff14;margin:4px 6px}\
.mv-tip{position:absolute;left:50%;transform:translateX(-50%);top:calc(env(safe-area-inset-top) + 64px);max-width:min(92vw,520px);padding:8px 14px;border-radius:12px;background:#ffffff14;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);font-size:13px;color:#cfcbc0;text-align:center;pointer-events:none;transition:opacity .4s}\
.mv-stats{position:absolute;left:calc(14px + env(safe-area-inset-left));bottom:calc(env(safe-area-inset-bottom) + 12px);font-size:12.5px;color:#8f8b81;pointer-events:none;font-variant-numeric:tabular-nums}\
.mv-ctl{position:absolute;right:calc(12px + env(safe-area-inset-right));bottom:calc(env(safe-area-inset-bottom) + 12px);display:flex;gap:8px}\
.mv-pill{display:inline-flex;align-items:center;gap:7px;height:38px;padding:0 14px;border-radius:12px;background:#ffffff14;font-size:13.5px;font-weight:500;color:#e6e2d8;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px)}.mv-pill:hover{background:#ffffff24}.mv-pill.on{background:#e8e3d3;color:#161513}\
.mv-growth{position:absolute;left:50%;transform:translateX(-50%);bottom:calc(env(safe-area-inset-bottom) + 58px);width:min(640px,calc(100vw - 28px));display:flex;align-items:center;gap:12px;padding:10px 14px;border-radius:16px;background:#16171adb;border:1px solid #ffffff14;backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}\
.mv-growth input[type=range]{flex:1;min-width:0;accent-color:#e07a5f;height:28px}.mv-date{min-width:104px;text-align:right;font-size:13px;color:#e6e2d8;font-variant-numeric:tabular-nums}.mv-play{width:38px;height:38px;border-radius:50%;background:#e8e3d3;color:#161513;display:inline-flex;align-items:center;justify-content:center}\
.mv-panel{position:absolute;right:calc(12px + env(safe-area-inset-right));top:calc(env(safe-area-inset-top) + 64px);width:min(340px,calc(100vw - 24px));max-height:calc(100% - 190px);overflow-y:auto;padding:16px 16px 14px;border-radius:18px;background:#16171aeb;border:1px solid #ffffff18;box-shadow:0 18px 48px #000a;backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);animation:mvIn .18s ease both;-webkit-user-select:text;user-select:text}\
.mv-panel h3{margin:0 24px 2px 0;font:600 18px/1.25 ui-serif,"New York",Georgia,serif;overflow-wrap:anywhere}.mv-path{font:12px ui-monospace,Menlo,monospace;color:#8f8b81;overflow-wrap:anywhere}\
.mv-kv{display:grid;grid-template-columns:1fr 1fr;gap:8px 12px;margin:14px 0 6px}.mv-kv div{font-size:12px;color:#8f8b81}.mv-kv b{display:block;font-size:15px;font-weight:600;color:#f1eee6;margin-top:1px}\
.mv-panel h4{margin:14px 0 6px;font-size:11px;letter-spacing:.07em;text-transform:uppercase;color:#8f8b81;font-weight:600}\
.mv-li{display:flex;align-items:center;gap:8px;width:100%;text-align:left;padding:6px 8px;margin:0 -8px;border-radius:9px;font-size:14px}.mv-li:hover{background:#ffffff12}.mv-li i{width:8px;height:8px;border-radius:50%;flex:none}.mv-li span{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.mv-li em{font-style:normal;font-size:11.5px;color:#8f8b81}\
.mv-ask{margin-top:14px;width:100%;height:42px;border-radius:12px;background:#d97757;color:#1b1210;font-weight:600}.mv-ask:hover{background:#e48a6b}\
.mv-pclose{position:absolute;right:8px;top:8px;width:34px;height:34px;border-radius:10px;display:inline-flex;align-items:center;justify-content:center;color:#8f8b81}.mv-pclose:hover{background:#ffffff14;color:#fff}\
.mv-msg{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;text-align:center;padding:30px;color:#a9a599;pointer-events:none}.mv-msg button{pointer-events:auto}\
@media (max-width:820px){.mv-title{display:none}.mv-find{flex-basis:44px;margin-left:0}.mv-find input{padding-left:34px}\
.mv-top{flex-wrap:wrap;row-gap:8px}.mv-tabs{order:3;width:100%}.mv-find{order:2;flex:1 1 0}.mv-x{order:1}\
.mv-legend{top:calc(env(safe-area-inset-top) + 118px);max-height:30vh;max-width:46vw}.mv-tip{top:calc(env(safe-area-inset-top) + 112px);font-size:12.5px}\
.mv-panel{left:calc(8px + env(safe-area-inset-left));right:calc(8px + env(safe-area-inset-right));top:auto;bottom:calc(env(safe-area-inset-bottom) + 8px);width:auto;max-height:46%}\
.mv-growth{bottom:calc(env(safe-area-inset-bottom) + 54px)}.mv-stats{bottom:calc(env(safe-area-inset-bottom) + 58px)}.mv-chip{font-size:12px;min-height:26px;padding:4px 8px}.mv-chip b{display:none}.mv-legend{max-width:34vw}}\
@media (prefers-reduced-motion:reduce){#mapview.open,.mv-panel{animation:none}}';

  var ICON = {
    close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/></svg>',
    play: '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none"/></svg>',
    pause: '<svg viewBox="0 0 24 24"><rect x="7" y="5.5" width="3.6" height="13" rx="1" fill="currentColor" stroke="none"/><rect x="13.4" y="5.5" width="3.6" height="13" rx="1" fill="currentColor" stroke="none"/></svg>',
    fit: '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
    eye: '<svg viewBox="0 0 24 24"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/></svg>',
    orbit: '<svg viewBox="0 0 24 24"><ellipse cx="12" cy="12" rx="9" ry="3.8" transform="rotate(-24 12 12)"/><circle cx="12" cy="12" r="2.4" fill="currentColor"/></svg>',
  };

  var M = null; // state, created on first open

  function init() {
    var st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    var root = document.createElement('div'); root.id = 'mapview'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'Hub map');
    root.innerHTML = '<canvas></canvas>\
<div class="mv-top"><button class="mv-x" data-act="close" aria-label="Close map">' + ICON.close + '</button><span class="mv-title">Map</span>\
<div class="mv-tabs" role="tablist"></div>\
<div class="mv-find">' + ICON.search + '<input type="text" name="notefinder" placeholder="Find a note" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Find a note"><div class="mv-hits" hidden></div></div></div>\
<div class="mv-legend"></div><div class="mv-tip"></div>\
<div class="mv-growth" hidden><button class="mv-play" data-act="play" aria-label="Play">' + ICON.play + '</button><input type="range" min="0" max="1000" value="1000" aria-label="Time"><span class="mv-date"></span></div>\
<div class="mv-panel" hidden></div><div class="mv-stats"></div>\
<div class="mv-ctl"><button class="mv-pill" data-act="gaps" title="Ring notes that have no links yet">Gaps</button><button class="mv-pill" data-act="look" hidden>' + ICON.eye + 'Look around</button><button class="mv-pill" data-act="spin" hidden>' + ICON.orbit + 'Auto-orbit</button><button class="mv-pill" data-act="fit">' + ICON.fit + 'Fit</button></div>\
<div class="mv-msg" hidden></div>';
    document.body.appendChild(root);
    var $ = function (s) { return root.querySelector(s); };
    M = {
      root: root, canvas: $('canvas'), ctx: $('canvas').getContext('2d'), $: $,
      opts: null, graph: null, nodes: [], byId: {}, links: [], syn: [], groups: [], hidden: {},
      view: 'network', W: 0, H: 0, dpr: 1, t0: performance.now(), alpha: 1, raf: 0, open: false,
      cam: { x: 0, y: 0, k: 1 }, c3: { yaw: 0.6, pitch: 0.35, dist: 700, tx: 0, ty: 0, tz: 0, inside: false, auto: false },
      sel: null, hover: null, gaps: false, growth: { t0: 0, t1: 0, t: 0, playing: false }, ptrs: {}, gesture: null, refresh: 0, tipTimer: 0, sprites: {}, hitPos: [],
    };
    VIEWS.forEach(function (v) {
      var b = document.createElement('button'); b.className = 'mv-tab'; b.textContent = v.label; b.dataset.view = v.id; b.setAttribute('role', 'tab');
      $('.mv-tabs').appendChild(b);
    });
    root.addEventListener('click', onClick);
    var c = M.canvas;
    c.addEventListener('pointerdown', onDown); c.addEventListener('pointermove', onMove); c.addEventListener('pointerup', onUp); c.addEventListener('pointercancel', onUp);
    c.addEventListener('wheel', onWheel, { passive: false }); c.addEventListener('dblclick', onDbl); c.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    $('.mv-growth input').addEventListener('input', function (e) { M.growth.playing = false; setPlayIcon(); M.growth.t = M.growth.t0 + (M.growth.t1 - M.growth.t0) * (e.target.value / 1000); applyActive(); });
    var inp = $('.mv-find input');
    inp.addEventListener('input', onFind); inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { var f = M.root.querySelector('.mv-hit'); if (f) f.click(); } else if (e.key === 'Escape') { inp.value = ''; onFind(); inp.blur(); e.stopPropagation(); } });
    window.addEventListener('resize', resize);
    if (window.visualViewport) window.visualViewport.addEventListener('resize', resize);
    document.addEventListener('keydown', function (e) { if (M.open && e.key === 'Escape' && document.activeElement !== inp) { if (M.sel) select(null); else close(); } });
    document.addEventListener('visibilitychange', function () { if (!document.hidden && M.open) loop(); });
  }

  // ---------- data ----------
  function load(first) {
    return M.opts.fetchGraph().then(function (g) { M.graph = g; merge(g, first); showMsg(null); return true; })
      .catch(function (e) {
        if (first || !M.nodes.length) showMsg('Couldn’t load the map.<br><small>' + esc(e && e.message || 'Is the bridge reachable?') + '</small>', true);
        return false;
      });
  }
  function showMsg(html, retry) {
    var m = M.$('.mv-msg');
    if (!html) { m.hidden = true; m.innerHTML = ''; return; }
    m.hidden = false; m.innerHTML = '<div>' + html + '</div>' + (retry ? '<button class="mv-pill" data-act="retry">Try again</button>' : '');
  }
  function merge(g, first) {
    var old = M.byId, nodes = [], byId = {}, now = Date.now();
    var gnodes = g.nodes || [];
    gnodes.forEach(function (d, i) {
      var n = old[d.id];
      if (!n) {
        var a = i * 2.399963, rr = 16 * Math.sqrt(i + 1);
        n = { id: d.id, x: Math.cos(a) * rr + (Math.random() - .5) * 8, y: Math.sin(a) * rr + (Math.random() - .5) * 8, z: 0, vx: 0, vy: 0, vz: 0,
          x2: 0, y2: 0, x3: 0, y3: 0, z3: 0, has2: false, has3: false, r: 0, vis: 0, active: true, col: null, fresh: !first };
        n.x3 = n.x; n.y3 = n.y; n.z3 = (Math.random() - .5) * 120;
        if (!first) { n.vis = 0; n.r = 0; }
      }
      n.title = d.title || d.id; n.group = d.group || 'root'; n.folder = d.folder || ''; n.size = d.size || 0; n.degree = d.degree || 0;
      n.uses = d.uses || 0; n.heat = d.heat || 0; n.last = d.last || 0; n.born = d.born || d.mtime || now; n.mtime = d.mtime || 0;
      n.orphan = (d.degree || 0) === 0; n.nb = []; n.out = []; n.inn = []; n.co = [];
      nodes.push(n); byId[d.id] = n;
    });
    M.nodes = nodes; M.byId = byId;
    var seen = {}; M.links = [];
    (g.edges || []).forEach(function (e) {
      var a = byId[e.from], b = byId[e.to]; if (!a || !b || a === b) return;
      a.out.push(b); b.inn.push(a);
      var k = a.id < b.id ? a.id + '|' + b.id : b.id + '|' + a.id; if (seen[k]) return; seen[k] = 1;
      M.links.push({ a: a, b: b, kind: e.kind }); a.nb.push(b); b.nb.push(a);
    });
    M.syn = [];
    (g.synapses || []).forEach(function (s, i) {
      var a = byId[s.a], b = byId[s.b]; if (!a || !b) return;
      a.co.push({ n: b, w: s.w, c: s.n }); b.co.push({ n: a, w: s.w, c: s.n });
      M.syn.push({ a: a, b: b, w: s.w, n: s.n, last: s.last, ph: (hash(s.a + s.b) % 1000) / 1000, sign: hash(s.a) % 2 ? 1 : -1 });
    });
    var counts = {}; nodes.forEach(function (n) { counts[n.group] = (counts[n.group] || 0) + 1; });
    M.groups = Object.keys(counts).sort().map(function (k) { return { id: k, n: counts[k], color: colorFor(k) }; });
    var born = nodes.map(function (n) { return n.born; });
    M.growth.t0 = born.length ? Math.min.apply(null, born) : now - DAY;
    M.growth.t1 = now; if (M.growth.t1 - M.growth.t0 < DAY) M.growth.t0 = M.growth.t1 - DAY;
    if (M.view === 'growth' && !first) { /* keep the current time position */ } else M.growth.t = M.growth.t1;
    buildLegend(); updateStats(); applyActive();
    if (!first) M.alpha = Math.max(M.alpha, 0.45);
    if (M.sel && !byId[M.sel.id]) select(null); else if (M.sel) M.sel = byId[M.sel.id], renderPanel();
  }
  function updateStats() {
    var orph = M.nodes.filter(function (n) { return n.orphan; }).length;
    M.$('.mv-stats').textContent = M.nodes.length + ' notes · ' + M.links.length + ' links · ' + M.syn.length + ' synapses' + (orph ? ' · ' + orph + ' unlinked' : '');
  }
  function buildLegend() {
    var h = M.groups.map(function (g) {
      return '<button class="mv-chip' + (M.hidden[g.id] ? ' off' : '') + '" data-group="' + esc(g.id) + '"><i style="background:' + g.color + ';color:' + g.color + '"></i>' + esc(g.id === 'root' ? 'top level' : g.id) + '<b>' + g.n + '</b></button>';
    }).join('');
    M.$('.mv-legend').innerHTML = h;
  }
  function applyActive() {
    var g = M.growth, grow = M.view === 'growth';
    M.nodes.forEach(function (n) {
      var should = !M.hidden[n.group] && (!grow || n.born <= g.t);
      if (should && !n.active) {
        n.active = true; n.vis = 0; n.r = 0;
        var near = n.nb.filter(function (m) { return m.active && m !== n; })[0];
        if (near) { n.x = near.x + (Math.random() - .5) * 30; n.y = near.y + (Math.random() - .5) * 30; n.z = near.z + (Math.random() - .5) * 30; n.vx = n.vy = n.vz = 0; }
        M.alpha = Math.max(M.alpha, 0.5);
      } else if (!should && n.active) n.active = false;
    });
    if (grow) {
      var vis = M.nodes.filter(function (n) { return n.active; }).length;
      M.$('.mv-date').textContent = new Date(g.t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) + ' · ' + vis;
      M.$('.mv-growth input').value = Math.round(1000 * (g.t - g.t0) / (g.t1 - g.t0));
    }
  }

  // ---------- views ----------
  function setView(v, quiet) {
    var was = M.view; if (v === was && !quiet) return;
    var was3 = was === '3d', is3 = v === '3d';
    if (was3 !== is3 || quiet) saveLayout(was3);
    M.view = v;
    if (was3 !== is3) loadLayout(is3);
    M.root.querySelectorAll('.mv-tab').forEach(function (b) { b.classList.toggle('on', b.dataset.view === v); });
    M.$('.mv-growth').hidden = v !== 'growth'; M.$('.mv-stats').style.display = (v === 'growth' && M.W < 820) ? 'none' : '';
    M.$('[data-act="look"]').hidden = !is3; M.$('[data-act="spin"]').hidden = !is3;
    M.$('[data-act="look"]').classList.toggle('on', is3 && M.c3.inside); M.$('[data-act="spin"]').classList.toggle('on', is3 && M.c3.auto);
    if (v === 'growth') { M.growth.t = M.growth.t0; M.growth.playing = true; M.growth.last = performance.now(); setPlayIcon(); M.nodes.forEach(function (n) { n.active = false; }); }
    else { M.growth.playing = false; }
    applyActive();
    M.alpha = 1; if (v !== '3d') setTimeout(function () { fit(); }, 600);
    var meta = VIEWS.filter(function (x) { return x.id === v; })[0];
    tip(meta.tip);
    ({ network: 1 }); setPlayIcon();
  }
  function saveLayout(is3) {
    M.nodes.forEach(function (n) { if (is3) { n.x3 = n.x; n.y3 = n.y; n.z3 = n.z; n.has3 = true; } else { n.x2 = n.x; n.y2 = n.y; n.has2 = true; } });
  }
  function loadLayout(is3) {
    M.nodes.forEach(function (n) {
      if (is3) { if (n.has3) { n.x = n.x3; n.y = n.y3; n.z = n.z3; } else { n.z = (Math.random() - .5) * 140; } }
      else { if (n.has2) { n.x = n.x2; n.y = n.y2; } n.z = 0; }
      n.vx = n.vy = n.vz = 0;
    });
  }
  function tip(text) {
    var t = M.$('.mv-tip'); t.textContent = text; t.style.opacity = 1; clearTimeout(M.tipTimer);
    M.tipTimer = setTimeout(function () { t.style.opacity = 0; }, 5200);
  }
  function setPlayIcon() { M.$('.mv-play').innerHTML = M.growth.playing ? ICON.pause : ICON.play; M.$('.mv-play').setAttribute('aria-label', M.growth.playing ? 'Pause' : 'Play'); }

  // ---------- simulation ----------
  function step() {
    var is3 = M.view === '3d', act = M.nodes.filter(function (n) { return n.active; }), n = act.length;
    if (!n || M.alpha < 0.004) return;
    var A = M.alpha, i, j, a, b, dx, dy, dz, d2, d, f, R2 = 420 * 420, K = is3 ? 5200 : 4200;
    for (i = 0; i < n; i++) {
      a = act[i];
      for (j = i + 1; j < n; j++) {
        b = act[j]; dx = a.x - b.x; dy = a.y - b.y; dz = is3 ? a.z - b.z : 0; d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > R2) continue; if (d2 < 1) { dx = Math.random() - .5; dy = Math.random() - .5; d2 = 1; }
        f = K * A / (d2 + 40) * (1 + (a.r + b.r) * 0.02); d = Math.sqrt(d2) || 1;
        dx = dx / d * f; dy = dy / d * f; dz = dz / d * f;
        a.vx += dx; a.vy += dy; a.vz += dz; b.vx -= dx; b.vy -= dy; b.vz -= dz;
      }
    }
    var kL = 0.03 * A, L;
    for (i = 0; i < M.links.length; i++) {
      var l = M.links[i]; a = l.a; b = l.b; if (!a.active || !b.active) continue;
      dx = b.x - a.x; dy = b.y - a.y; dz = is3 ? b.z - a.z : 0; d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      L = 52 + (a.r + b.r) * 2.2; f = (d - L) * kL / d;
      a.vx += dx * f; a.vy += dy * f; a.vz += dz * f; b.vx -= dx * f; b.vy -= dy * f; b.vz -= dz * f;
    }
    for (i = 0; i < M.syn.length; i++) {
      var s = M.syn[i]; a = s.a; b = s.b; if (!a.active || !b.active) continue;
      dx = b.x - a.x; dy = b.y - a.y; dz = is3 ? b.z - a.z : 0; d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      f = (d - 95) * 0.012 * Math.min(s.w, 4) * A / d;
      a.vx += dx * f; a.vy += dy * f; a.vz += dz * f; b.vx -= dx * f; b.vy -= dy * f; b.vz -= dz * f;
    }
    var cl = M.view === 'clusters', gi = {}, gc = M.groups.length, ring = Math.min(560, 120 + gc * 60);
    M.groups.forEach(function (g, k) { gi[g.id] = k; });
    for (i = 0; i < n; i++) {
      a = act[i];
      var gx = 0, gy = 0, gz = 0, gk = cl ? 0.05 : 0.006, gg = cl ? 0.0016 : 0.0022;
      if (gc > 1) { var ang = gi[a.group] / gc * Math.PI * 2; gx = Math.cos(ang) * ring * (cl ? 1 : 0.55); gy = Math.sin(ang) * ring * (cl ? 1 : 0.55); if (is3) gz = Math.sin(ang * 2) * ring * 0.35; }
      a.vx += (gx - a.x) * gk * A + (-a.x) * gg * A; a.vy += (gy - a.y) * gk * A + (-a.y) * gg * A; a.vz += (gz - a.z) * gk * A + (-a.z) * gg * A;
      if (a.pin) { a.vx = a.vy = a.vz = 0; continue; }
      a.vx *= 0.8; a.vy *= 0.8; a.vz *= 0.8; var cap = 26; a.vx = clamp(a.vx, -cap, cap); a.vy = clamp(a.vy, -cap, cap); a.vz = clamp(a.vz, -cap, cap);
      a.x += a.vx; a.y += a.vy; if (is3) a.z += a.vz; else { a.z = 0; a.vz = 0; }
    }
    M.alpha *= 0.985;
  }
  function targetR(n) {
    var v = M.view;
    if (v === 'heat') return 2.2 + Math.sqrt(n.heat * 1.2 + n.uses * 0.12) * 5.4;
    return 3 + Math.sqrt(n.degree) * 1.7 + Math.sqrt(n.heat) * 2.8;
  }
  function targetColor(n) {
    if (M.view === 'heat') {
      if (!n.uses) return [74, 82, 98];
      var rec = Math.exp(-(Date.now() - n.last) / (6 * DAY)), t = clamp(n.heat / 4, 0, 1) * 0.62 + rec * 0.38;
      return heatRGB(t);
    }
    return hex2rgb(colorFor(n.group));
  }

  // ---------- projection ----------
  function project() {
    var W = M.W, H = M.H, is3 = M.view === '3d', pts = [], i, n, p = M.hitPos = [];
    if (!is3) {
      var k = M.cam.k, cx = W / 2, cy = H / 2;
      for (i = 0; i < M.nodes.length; i++) { n = M.nodes[i]; n.sx = (n.x - M.cam.x) * k + cx; n.sy = (n.y - M.cam.y) * k + cy; n.sc = k; n.d = 0; n.fog = 1; }
      return;
    }
    var c = M.c3, cY = Math.cos(c.yaw), sY = Math.sin(c.yaw), cP = Math.cos(c.pitch), sP = Math.sin(c.pitch), f = 0.85 * Math.min(W, H), dmin = 1e9, dmax = -1e9;
    for (i = 0; i < M.nodes.length; i++) {
      n = M.nodes[i]; var dx = n.x - c.tx, dy = n.y - c.ty, dz = n.z - c.tz;
      var x1 = dx * cY + dz * sY, z1 = -dx * sY + dz * cY, y2 = dy * cP - z1 * sP, z2 = dy * sP + z1 * cP, d = z2 + c.dist;
      n.d = d; n.ok = d > 4;
      if (n.ok) { var q = f / d; n.sx = W / 2 + x1 * q; n.sy = H / 2 + y2 * q; n.sc = q; if (n.active) { if (d < dmin) dmin = d; if (d > dmax) dmax = d; } }
    }
    M.fogMin = dmin; M.fogSpan = Math.max(60, dmax - dmin);
    for (i = 0; i < M.nodes.length; i++) { n = M.nodes[i]; n.fog = n.ok ? clamp(1.1 - (n.d - dmin) / M.fogSpan * 0.85, 0.18, 1) : 0; }
  }
  function visible(n) { return n.active && (M.view !== '3d' || n.ok) && n.sx > -80 && n.sx < M.W + 80 && n.sy > -80 && n.sy < M.H + 80; }

  // ---------- drawing ----------
  function sprite(hex) {
    var s = M.sprites[hex]; if (s) return s;
    s = document.createElement('canvas'); s.width = s.height = 64; var g = s.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, hex + 'd0'); gr.addColorStop(0.22, hex + '60'); gr.addColorStop(0.6, hex + '16'); gr.addColorStop(1, hex + '00');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64); M.sprites[hex] = s; return s;
  }
  function rgbStr(c, a) { return 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + a + ')'; }
  function draw(now) {
    var ctx = M.ctx, W = M.W, H = M.H, t = (now - M.t0) / 1000, is3 = M.view === '3d', i, n;
    // growth clock
    if (M.growth.playing) {
      var dt = Math.min(0.1, (now - (M.growth.last || now)) / 1000); M.growth.last = now;
      M.growth.t += (M.growth.t1 - M.growth.t0) * dt / 14;
      if (M.growth.t >= M.growth.t1) { M.growth.t = M.growth.t1; M.growth.playing = false; setPlayIcon(); }
      applyActive();
    }
    if (is3 && M.c3.auto && !M.gesture) M.c3.yaw += 0.0022;
    step();
    for (i = 0; i < M.nodes.length; i++) {
      n = M.nodes[i]; var tr = n.active ? targetR(n) : 0, tc = targetColor(n);
      n.r += (tr - n.r) * 0.1; n.vis += ((n.active ? 1 : 0) - n.vis) * 0.09;
      n.col = n.col ? [n.col[0] + (tc[0] - n.col[0]) * 0.1, n.col[1] + (tc[1] - n.col[1]) * 0.1, n.col[2] + (tc[2] - n.col[2]) * 0.1] : tc;
    }
    project();
    // background
    var g = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H) * 0.75);
    g.addColorStop(0, '#17181c'); g.addColorStop(1, '#0a0b0d'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    var sel = M.sel || M.hover, near = null;
    if (sel) { near = {}; near[sel.id] = 1; sel.nb.forEach(function (m) { near[m.id] = 1; }); sel.co.forEach(function (c) { near[c.n.id] = 1; }); }
    var dim = function (n) { return near && !near[n.id] ? 0.16 : 1; };

    // links
    ctx.lineCap = 'round';
    for (i = 0; i < M.links.length; i++) {
      var l = M.links[i], a = l.a, b = l.b; if (!a.active || !b.active || (is3 && (!a.ok || !b.ok))) continue;
      var al = Math.min(a.vis, b.vis) * (is3 ? (a.fog + b.fog) / 2 : 1) * (near ? (near[a.id] && near[b.id] && (a === sel || b === sel) ? 1.6 : 0.12) : 1);
      ctx.strokeStyle = rgbStr([200, 205, 215], 0.17 * al + (near && al > 0.5 ? 0.25 : 0)); ctx.lineWidth = Math.max(0.5, 0.7 * (is3 ? Math.min(2, a.sc * 90) : Math.sqrt(M.cam.k)));
      ctx.beginPath(); ctx.moveTo(a.sx, a.sy); ctx.lineTo(b.sx, b.sy); ctx.stroke();
    }
    // synapses with travelling signals
    ctx.globalCompositeOperation = 'lighter';
    for (i = 0; i < M.syn.length; i++) {
      var s = M.syn[i]; a = s.a; b = s.b; if (!a.active || !b.active || (is3 && (!a.ok || !b.ok))) continue;
      var sw = Math.min(s.w, 4), fresh = Math.exp(-(Date.now() - s.last) / (4 * DAY)), base = Math.min(a.vis, b.vis) * (is3 ? (a.fog + b.fog) / 2 : 1) * (near ? (near[a.id] && near[b.id] ? 1.3 : 0.1) : 1);
      var mx = (a.sx + b.sx) / 2, my = (a.sy + b.sy) / 2, cxp = mx, cyp = my;
      if (!is3) { var ex = b.sx - a.sx, ey = b.sy - a.sy; cxp = mx - ey * 0.16 * s.sign; cyp = my + ex * 0.16 * s.sign; }
      ctx.strokeStyle = 'rgba(255,196,120,' + (0.1 + 0.07 * sw + 0.12 * fresh) * base * (is3 ? 0.6 : 1) + ')'; ctx.lineWidth = (0.8 + sw * 0.7) * (is3 ? Math.min(2, a.sc * 90) : Math.sqrt(M.cam.k));
      ctx.beginPath(); ctx.moveTo(a.sx, a.sy); if (is3) ctx.lineTo(b.sx, b.sy); else ctx.quadraticCurveTo(cxp, cyp, b.sx, b.sy); ctx.stroke();
      var cnt = sw > 2.4 ? 3 : sw > 1.1 ? 2 : 1, spd = 0.1 + sw * 0.05 + fresh * 0.12, pr = (1.5 + sw * 0.35) * (is3 ? Math.min(2.2, a.sc * 90) : Math.sqrt(M.cam.k));
      for (var j = 0; j < cnt; j++) {
        var u = (t * spd + s.ph + j / cnt) % 1, v = 1 - u, px, py;
        if (is3) { px = a.sx + (b.sx - a.sx) * u; py = a.sy + (b.sy - a.sy) * u; } else { px = v * v * a.sx + 2 * v * u * cxp + u * u * b.sx; py = v * v * a.sy + 2 * v * u * cyp + u * u * b.sy; }
        ctx.fillStyle = 'rgba(255,226,170,' + (0.55 + 0.4 * fresh) * base + ')'; ctx.beginPath(); ctx.arc(px, py, pr, 0, 6.2832); ctx.fill();
        ctx.globalAlpha = is3 ? 0.5 : 1; ctx.drawImage(sprite('#ffc878'), px - pr * 3, py - pr * 3, pr * 6, pr * 6); ctx.globalAlpha = 1;
      }
    }
    // nodes: glow, then cores
    var order = M.nodes.filter(visible); if (is3) order.sort(function (p, q) { return q.d - p.d; });
    for (i = 0; i < order.length; i++) {
      n = order[i]; var rr = n.r * n.sc * (1 + 0.05 * Math.sin(t * 1.6 + hash(n.id) % 7)), hx = rgb2hex(n.col), alp = n.vis * n.fog * dim(n);
      var gr = Math.max(2, rr * (is3 ? 2.6 : 3.4)); ctx.globalAlpha = alp * (M.view === 'heat' ? 0.9 : is3 ? 0.4 : 0.6); ctx.drawImage(sprite(hx), n.sx - gr, n.sy - gr, gr * 2, gr * 2);
    }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    for (i = 0; i < order.length; i++) {
      n = order[i]; rr = Math.max(1.6, n.r * n.sc); alp = n.vis * n.fog * dim(n);
      ctx.fillStyle = rgbStr(n.col, alp); ctx.beginPath(); ctx.arc(n.sx, n.sy, rr, 0, 6.2832); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,' + 0.35 * alp + ')'; ctx.beginPath(); ctx.arc(n.sx - rr * 0.25, n.sy - rr * 0.25, rr * 0.38, 0, 6.2832); ctx.fill();
      if (M.gaps && n.orphan) { ctx.strokeStyle = 'rgba(255,255,255,' + 0.7 * alp + ')'; ctx.setLineDash([3, 3]); ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(n.sx, n.sy, rr + 5, 0, 6.2832); ctx.stroke(); ctx.setLineDash([]); }
      if (n === M.sel) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(n.sx, n.sy, rr + 4, 0, 6.2832); ctx.stroke(); }
    }
    // labels
    ctx.font = '600 12px -apple-system,BlinkMacSystemFont,system-ui,sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    var lblMin = is3 ? 7 : (M.cam.k > 1.6 ? 4 : M.cam.k > 1 ? 7 : 10.5), drawn = 0, taken = [];
    var labelled = order.slice().sort(function (p, q) { return q.r * q.sc - p.r * p.sc; });
    for (i = 0; i < labelled.length && drawn < 30; i++) {
      n = labelled[i]; var isS = n === M.sel || n === M.hover || (sel && near[n.id] && n !== sel && sel.nb.length < 14);
      if (!isS && (n.r < lblMin || (is3 && n.fog < 0.5) || (near && !near[n.id]))) continue;
      var tw = Math.min(n.title.length, 30) * 6.4 + 6, bx = n.sx - tw / 2, by = n.sy + Math.max(1.4, n.r * n.sc) + 3, clash = false;
      for (var q2 = 0; q2 < taken.length; q2++) { var o = taken[q2]; if (bx < o[0] + o[2] && bx + tw > o[0] && by < o[1] + 15 && by + 15 > o[1]) { clash = true; break; } }
      if (clash && !isS) continue; taken.push([bx, by, tw]);
      var txt = n.title.length > 30 ? n.title.slice(0, 29) + '…' : n.title, ty = n.sy + Math.max(1.4, n.r * n.sc) + 5;
      ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(10,11,13,0.85)'; ctx.strokeText(txt, n.sx, ty);
      ctx.fillStyle = 'rgba(244,240,230,' + (isS ? 1 : 0.82) + ')'; ctx.fillText(txt, n.sx, ty); drawn++;
    }
    if (!M.nodes.length && !M.$('.mv-msg').innerHTML) showMsg('Nothing here yet.<br><small>Notes appear as soon as your hub has some.</small>');
    else if (M.nodes.length && !M.$('.mv-msg').hidden && M.$('.mv-msg').innerHTML.indexOf('Nothing') >= 0) showMsg(null);
  }
  function loop() {
    cancelAnimationFrame(M.raf);
    var f = function (now) { if (!M.open || document.hidden) return; draw(now); M.raf = requestAnimationFrame(f); };
    M.raf = requestAnimationFrame(f);
  }
  function resize() {
    if (!M) return; var r = M.root.getBoundingClientRect(); M.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    M.W = r.width; M.H = r.height; M.canvas.width = Math.round(M.W * M.dpr); M.canvas.height = Math.round(M.H * M.dpr);
    M.ctx.setTransform(M.dpr, 0, 0, M.dpr, 0, 0);
  }
  function fit() {
    var act = M.nodes.filter(function (n) { return n.active; }); if (!act.length) return;
    if (M.view === '3d') {
      var cx = 0, cy = 0, cz = 0; act.forEach(function (n) { cx += n.x; cy += n.y; cz += n.z; }); cx /= act.length; cy /= act.length; cz /= act.length;
      var rad = 0; act.forEach(function (n) { rad = Math.max(rad, Math.hypot(n.x - cx, n.y - cy, n.z - cz)); });
      var c = M.c3; c.tx = cx; c.ty = cy; c.tz = cz; c.inside = false; M.$('[data-act="look"]').classList.remove('on');
      c.dist = Math.max(260, rad * 2.8 + 80); return;
    }
    var x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; act.forEach(function (n) { x0 = Math.min(x0, n.x); x1 = Math.max(x1, n.x); y0 = Math.min(y0, n.y); y1 = Math.max(y1, n.y); });
    var bw = Math.max(80, x1 - x0) + 120, bh = Math.max(80, y1 - y0) + 220;
    M.cam.x = (x0 + x1) / 2; M.cam.y = (y0 + y1) / 2; M.cam.k = clamp(Math.min(M.W / bw, M.H / bh), 0.15, 2.6);
  }

  // ---------- interaction ----------
  function hit(px, py) {
    var best = null, bd = 1e9, is3 = M.view === '3d';
    for (var i = 0; i < M.nodes.length; i++) {
      var n = M.nodes[i]; if (!visible(n) || n.vis < 0.4) continue;
      var rr = Math.max(8, n.r * n.sc + 6), dx = n.sx - px, dy = n.sy - py, d2 = dx * dx + dy * dy;
      if (d2 > rr * rr) continue; var key = is3 ? n.d : d2; if (key < bd) { bd = key; best = n; }
    }
    return best;
  }
  function localXY(e) { var r = M.canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  function onDown(e) {
    M.canvas.setPointerCapture(e.pointerId); var p = localXY(e); M.ptrs[e.pointerId] = { x: p.x, y: p.y, sx: p.x, sy: p.y, t: performance.now(), btn: e.button, shift: e.shiftKey };
    var ids = Object.keys(M.ptrs);
    if (ids.length === 1) {
      var h = M.view !== '3d' ? hit(p.x, p.y) : null;
      M.gesture = { type: h ? 'node' : (M.view === '3d' ? ((e.button === 2 || e.shiftKey) ? 'pan3' : 'orbit') : 'pan'), node: h, moved: 0 };
      if (h) { h.pin = true; M.alpha = Math.max(M.alpha, 0.3); }
    } else if (ids.length === 2) {
      var a = M.ptrs[ids[0]], b = M.ptrs[ids[1]]; if (M.gesture && M.gesture.node) M.gesture.node.pin = false;
      M.gesture = { type: 'pinch', d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, moved: 99 };
    }
    M.canvas.classList.add('drag');
  }
  function onMove(e) {
    var p = localXY(e), q = M.ptrs[e.pointerId];
    if (!q) { var h = hit(p.x, p.y); if (h !== M.hover) { M.hover = h; M.canvas.classList.toggle('pointer', !!h); } return; }
    var dx = p.x - q.x, dy = p.y - q.y; q.x = p.x; q.y = p.y; var g = M.gesture; if (!g) return;
    g.moved += Math.abs(dx) + Math.abs(dy);
    if (g.type === 'node') { var k = M.cam.k; g.node.x += dx / k; g.node.y += dy / k; g.node.vx = g.node.vy = 0; M.alpha = Math.max(M.alpha, 0.25); }
    else if (g.type === 'pan') { M.cam.x -= dx / M.cam.k; M.cam.y -= dy / M.cam.k; }
    else if (g.type === 'orbit') { M.c3.yaw += dx * 0.006; M.c3.pitch = clamp(M.c3.pitch + dy * 0.006, -1.45, 1.45); M.c3.auto = false; M.$('[data-act="spin"]').classList.remove('on'); }
    else if (g.type === 'pan3') pan3(dx, dy);
    else if (g.type === 'pinch') {
      var ids = Object.keys(M.ptrs); if (ids.length < 2) return; var a = M.ptrs[ids[0]], b = M.ptrs[ids[1]], d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      if (g.d > 0) zoomBy(d / g.d, mx, my);
      if (M.view === '3d') pan3(mx - g.mx, my - g.my); else { M.cam.x -= (mx - g.mx) / M.cam.k; M.cam.y -= (my - g.my) / M.cam.k; }
      g.d = d; g.mx = mx; g.my = my;
    }
  }
  function onUp(e) {
    var q = M.ptrs[e.pointerId]; if (!q) return; delete M.ptrs[e.pointerId]; var g = M.gesture;
    if (g && g.type === 'node') g.node.pin = false;
    if (g && g.moved < 8 && performance.now() - q.t < 450 && g.type !== 'pinch') { var h = hit(q.x, q.y); select(h || null); }
    if (!Object.keys(M.ptrs).length) { M.gesture = null; M.canvas.classList.remove('drag'); }
    else if (g && g.type === 'pinch') { M.gesture = { type: M.view === '3d' ? 'orbit' : 'pan', moved: 99 }; }
  }
  function pan3(dx, dy) {
    var c = M.c3, f = 0.85 * Math.min(M.W, M.H), s = c.dist / f, vx = -dx * s, vy = -dy * s;
    var cY = Math.cos(c.yaw), sY = Math.sin(c.yaw), cP = Math.cos(c.pitch), sP = Math.sin(c.pitch), ay = vy * cP, az = -vy * sP;
    c.tx += vx * cY - az * sY; c.ty += ay; c.tz += vx * sY + az * cY;
  }
  function zoomBy(r, mx, my) {
    r = clamp(r, 0.5, 2);
    if (M.view === '3d') {
      var c = M.c3;
      if (c.inside) { var cP = Math.cos(c.pitch), sP = Math.sin(c.pitch), cY = Math.cos(c.yaw), sY = Math.sin(c.yaw), amt = (r - 1) * 160; c.tx += -sY * cP * amt * -1 * -1; c.tx += sY * cP * amt * 0; }
      if (c.inside) { var fwd = forward(), amt2 = (r - 1) * 180; c.tx += fwd[0] * amt2; c.ty += fwd[1] * amt2; c.tz += fwd[2] * amt2; }
      else c.dist = clamp(c.dist / r, 40, 4000);
      return;
    }
    var cam = M.cam, nk = clamp(cam.k * r, 0.1, 6), wx = (mx - M.W / 2) / cam.k + cam.x, wy = (my - M.H / 2) / cam.k + cam.y;
    cam.k = nk; cam.x = wx - (mx - M.W / 2) / nk; cam.y = wy - (my - M.H / 2) / nk;
  }
  function forward() {
    var c = M.c3, cY = Math.cos(c.yaw), sY = Math.sin(c.yaw), cP = Math.cos(c.pitch), sP = Math.sin(c.pitch), ay = sP, az = cP;
    return [-az * sY, ay, az * cY];
  }
  function onWheel(e) { e.preventDefault(); var p = localXY(e), r = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)); zoomBy(r, p.x, p.y); }
  function onDbl(e) {
    var p = localXY(e), h = hit(p.x, p.y); if (!h) return; select(h); focusNode(h);
  }
  function focusNode(n) {
    if (M.view === '3d') { M.c3.tx = n.x; M.c3.ty = n.y; M.c3.tz = n.z; if (!M.c3.inside) M.c3.dist = Math.min(M.c3.dist, 220); }
    else { M.cam.x = n.x; M.cam.y = n.y; M.cam.k = Math.max(M.cam.k, 1.8); }
  }
  function select(n) {
    M.sel = n; var p = M.$('.mv-panel');
    if (!n) { p.hidden = true; return; }
    renderPanel(); p.hidden = false;
  }
  function renderPanel() {
    var n = M.sel, p = M.$('.mv-panel'); if (!n) return;
    var col = colorFor(n.group), li = function (m, extra) { return '<button class="mv-li" data-node="' + esc(m.id) + '"><i style="background:' + colorFor(m.group) + '"></i><span>' + esc(m.title) + '</span>' + (extra ? '<em>' + extra + '</em>' : '') + '</button>'; };
    var uniq = function (arr) { var s = {}; return arr.filter(function (x) { return s[x.id] ? false : (s[x.id] = 1); }); };
    var out = uniq(n.out).slice(0, 8), inn = uniq(n.inn).slice(0, 8), co = n.co.slice().sort(function (a, b) { return b.w - a.w; }).slice(0, 6);
    p.innerHTML = '<button class="mv-pclose" data-act="deselect" aria-label="Close details">' + ICON.close + '</button><h3>' + esc(n.title) + '</h3><div class="mv-path">' + esc(n.id) + '</div>' +
      '<div class="mv-kv"><div>Links out<b>' + n.out.length + '</b></div><div>Linked from<b>' + n.inn.length + '</b></div><div>Times used<b>' + n.uses + '</b></div><div>Last used<b>' + rel(n.last) + '</b></div></div>' +
      (n.orphan ? '<div class="mv-path" style="margin:8px 0 0;color:#e8c66a">Not linked to anything yet. Add a [[link]] from another note.</div>' : '') +
      (out.length ? '<h4>Links to</h4>' + out.map(function (m) { return li(m); }).join('') : '') +
      (inn.length ? '<h4>Linked from</h4>' + inn.map(function (m) { return li(m); }).join('') : '') +
      (co.length ? '<h4>Often used together</h4>' + co.map(function (c) { return li(c.n, c.c + '×'); }).join('') : '') +
      '<button class="mv-ask" data-act="ask">Ask Claude about this note</button>';
    p.style.borderColor = col + '55';
  }
  function onFind() {
    var q = M.$('.mv-find input').value.trim().toLowerCase(), box = M.$('.mv-hits');
    if (!q) { box.hidden = true; box.innerHTML = ''; return; }
    var hits = M.nodes.filter(function (n) { return n.title.toLowerCase().indexOf(q) >= 0 || n.id.toLowerCase().indexOf(q) >= 0; }).slice(0, 7);
    box.hidden = false;
    box.innerHTML = hits.length ? hits.map(function (n) { return '<button class="mv-hit" data-node="' + esc(n.id) + '" data-focus="1"><i style="background:' + colorFor(n.group) + '"></i><span>' + esc(n.title) + '</span></button>'; }).join('') : '<div class="mv-hit" style="color:#8f8b81">No matches</div>';
  }
  function onClick(e) {
    var t = e.target.closest('[data-act],[data-view],[data-group],[data-node]'); if (!t) return;
    if (t.dataset.view) return setView(t.dataset.view);
    if (t.dataset.group) {
      var g = t.dataset.group; M.hidden[g] = !M.hidden[g]; t.classList.toggle('off', !!M.hidden[g]); applyActive(); M.alpha = Math.max(M.alpha, 0.5); return;
    }
    if (t.dataset.node) {
      var n = M.byId[t.dataset.node]; if (!n) return; if (!n.active) { M.hidden[n.group] = false; buildLegend(); if (M.view === 'growth') { M.growth.t = Math.max(M.growth.t, n.born); } applyActive(); }
      select(n); focusNode(n);
      if (t.dataset.focus) { var inp = M.$('.mv-find input'); inp.value = ''; M.$('.mv-hits').hidden = true; inp.blur(); }
      return;
    }
    switch (t.dataset.act) {
      case 'close': return close();
      case 'deselect': return select(null);
      case 'retry': showMsg('Loading…'); return load(true).then(function () { M.alpha = 1; setTimeout(fit, 700); });
      case 'play': var gr = M.growth; if (gr.t >= gr.t1 - 1) { gr.t = gr.t0; M.nodes.forEach(function (n) { n.active = false; }); } gr.playing = !gr.playing; gr.last = performance.now(); setPlayIcon(); return;
      case 'gaps': M.gaps = !M.gaps; t.classList.toggle('on', M.gaps); return;
      case 'fit': return fit();
      case 'spin': M.c3.auto = !M.c3.auto; t.classList.toggle('on', M.c3.auto); return;
      case 'look':
        var c = M.c3; c.inside = !c.inside; t.classList.toggle('on', c.inside);
        if (c.inside) { c.savedDist = c.dist; c.dist = 2; var s = M.sel; if (s) { c.tx = s.x; c.ty = s.y; c.tz = s.z + 0; } c.auto = false; M.$('[data-act="spin"]').classList.remove('on'); tip('Drag to look around. Scroll or pinch to move forward and back. Two fingers or right-drag to slide sideways.'); }
        else { var f = forward(); c.dist = c.savedDist || 500; c.tx += f[0] * c.dist; c.ty += f[1] * c.dist; c.tz += f[2] * c.dist; }
        return;
      case 'ask': var s2 = M.sel; if (s2 && M.opts.onAsk) { close(); M.opts.onAsk('Tell me about [[' + s2.id.replace(/\.md$/i, '') + ']]: what it connects to, and what else it should connect to.'); } return;
    }
  }

  // ---------- open / close ----------
  function open(opts) {
    if (!M) init();
    M.opts = opts; M.root.classList.add('open'); M.open = true; resize();
    if (!M.view || !M.root.querySelector('.mv-tab.on')) { M.view = 'network'; M.root.querySelector('.mv-tab[data-view="network"]').classList.add('on'); }
    var first = !M.graph;
    if (first) showMsg('Loading your map…');
    load(first).then(function (ok) { if (ok && first) { M.alpha = 1; setTimeout(fit, 900); setTimeout(fit, 2400); tip(VIEWS[0].tip); } });
    clearInterval(M.refresh); M.refresh = setInterval(function () { if (M.open && !document.hidden) load(false); }, 45000);
    loop(); document.body.style.overflow = 'hidden';
  }
  function close() {
    if (!M) return; M.open = false; M.root.classList.remove('open'); clearInterval(M.refresh); cancelAnimationFrame(M.raf);
    M.growth.playing = false; document.body.style.overflow = ''; if (M.opts && M.opts.onClose) M.opts.onClose();
  }

  window.HubMap = { open: open, close: close, _state: function () { return M; }, _setView: function (v) { setView(v); }, _fit: function () { fit(); } };
})();
