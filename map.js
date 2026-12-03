// Memory map (Stage 7). Two views: what the hub knows (you → topics → facts → the people, projects
// and things they mention), and the AI connections (which model answers which kinds of request).
// Nodes are bright when recently used or confirmed and fade when stale. Fading is only how they're
// drawn: nothing is deleted unless you tap Delete. Private facts stay hidden until "Show private".
(() => {
  'use strict';
  const hub = window.AIHub;
  if (!hub || !window.cytoscape) return;
  const { call, el, unreachable } = hub;
  const $ = (id) => document.getElementById(id);
  const dialog = $('mapDialog');
  const detail = $('mapDetail');
  const note = $('mapNote');
  let cy = null;
  let view = 'memory';
  let data = null;

  const COLORS = {
    me: '#2f6f5e', topic: '#5b7fa6', fact: '#8a8f98',
    character: '#b08d3c', core: '#7a6a4f', trait: '#c9a54a', suggestion: '#c9a54a',
    person: '#c0642f', pet: '#c0642f', project: '#7d5ba6', place: '#3d8b8b', organization: '#7a6a4f',
    tool: '#4f7a3d', activity: '#a6466b', other: '#6b6b66',
    model: '#2f6f5e', router: '#5b7fa6', reason: '#8a8f98', job: '#b08d3c',
    routine: '#3d7fa6', habit: '#5aa0c8',
  };
  const KIND_LABEL = { person: 'person', pet: 'pet', project: 'project', place: 'place', organization: 'organization', tool: 'tool', activity: 'activity', other: 'thing' };

  function textColor() {
    return getComputedStyle(document.documentElement).getPropertyValue('--text').trim() || '#1d1d1b';
  }

  function elements(d) {
    return [
      ...d.nodes.map((n) => ({
        data: { ...n, label: (n.private ? '🔒 ' : '') + (n.kind === 'topic' ? n.label.charAt(0).toUpperCase() + n.label.slice(1) : n.label), color: COLORS[n.kind] || COLORS.other, w: 18 + n.size * 14, opacity: 0.25 + 0.75 * n.strength },
        classes: [n.kind, n.private ? 'private' : ''].join(' '),
      })),
      ...d.edges.map((e) => ({ data: { ...e, width: e.weight ? Math.min(10, 1 + Math.log2(1 + e.weight) * 1.6) : 1.2 } })),
    ];
  }

  // ---------- what to show ----------
  // The memory map opens centred on you. Tap anything to centre on it: its direct links form the
  // inner ring, and (for people, places, topics…) the things connected through those facts form an
  // outer ring. "Everything" shows the whole map, laid out once and then kept where it was.

  if (window.cytoscapeFcose && !window.cytoscape.__fcose) { window.cytoscape.use(window.cytoscapeFcose); window.cytoscape.__fcose = true; }
  const hasFcose = !!window.cytoscape.__fcose;

  const GROUPS = { people: ['person', 'pet'], projects: ['project'], places: ['place'], things: ['organization', 'tool', 'activity', 'other'] };
  const GROUP_NAME = { people: 'People', projects: 'Projects', places: 'Places', things: 'Things' };
  const ENTITY = new Set(Object.values(GROUPS).flat());
  const ALL = '*all*';
  let focus = 'me';
  let trail = []; // where you came from, for Back
  let kindFilter = 'all';
  let since = 'any';
  let mode = 'map';
  let adj = new Map();
  const byId = new Map();

  function index(d) {
    adj = new Map();
    byId.clear();
    for (const n of d.nodes) { byId.set(n.id, n); adj.set(n.id, new Set()); }
    for (const e of d.edges) { adj.get(e.source)?.add(e.target); adj.get(e.target)?.add(e.source); }
  }
  const neighbours = (id) => [...(adj.get(id) || [])].map((x) => byId.get(x)).filter(Boolean);

  function cutoff() {
    if (since === 'any') return 0;
    const d = new Date();
    if (since === 'week') d.setDate(d.getDate() - 7);
    else d.setMonth(d.getMonth() - 1);
    return d.setHours(0, 0, 0, 0);
  }
  function factOk(n, cut) {
    if (!cut) return true;
    const t = Date.parse(n.detail?.date || '');
    return Number.isFinite(t) && t >= cut;
  }
  function nodeOk(n, cut) {
    if (n.kind === 'fact') return factOk(n, cut);
    if (ENTITY.has(n.kind)) {
      if (kindFilter !== 'all' && !GROUPS[kindFilter].includes(n.kind)) return false;
      return !cut || neighbours(n.id).some((f) => f.kind === 'fact' && factOk(f, cut));
    }
    if (n.kind === 'topic') return !cut || neighbours(n.id).some((f) => f.kind === 'fact' && factOk(f, cut));
    return true;
  }

  /** The nodes to show around the focus, each with its ring (0 centre, 1 inner, 2 outer). */
  function visible() {
    const cut = cutoff();
    const ring = new Map();
    const extra = []; // edges drawn only in this view (you → each person, when a filter is on)
    if (focus === ALL) {
      for (const n of data.nodes) if (nodeOk(n, cut)) ring.set(n.id, 1);
    } else if (focus === 'me' && kindFilter !== 'all') {
      ring.set('me', 0);
      for (const n of data.nodes) if (ENTITY.has(n.kind) && nodeOk(n, cut)) { ring.set(n.id, 1); extra.push({ id: `me~${n.id}`, source: 'me', target: n.id }); }
    } else {
      ring.set(focus, 0);
      const inner = neighbours(focus).filter((n) => nodeOk(n, cut));
      for (const n of inner) ring.set(n.id, 1);
      if (focus === 'me' && cut) {
        for (const t of inner) for (const f of neighbours(t.id)) if (f.kind === 'fact' && factOk(f, cut)) ring.set(f.id, 2);
      } else if (!['me', 'character', 'core', 'trait', 'suggestion', 'routine', 'habit'].includes(byId.get(focus)?.kind)) {
        for (const f of inner) if (f.kind === 'fact') for (const x of neighbours(f.id)) if (!ring.has(x.id) && (ENTITY.has(x.kind) || (byId.get(focus)?.kind !== 'topic' && x.kind === 'topic')) && nodeOk(x, cut)) ring.set(x.id, 2);
      }
    }
    const edges = [...data.edges.filter((e) => ring.has(e.source) && ring.has(e.target)), ...extra];
    return { ring, nodes: data.nodes.filter((n) => ring.has(n.id)), edges };
  }

  // Positions in the "Everything" view are remembered on this device, so the map doesn't reshuffle.
  const POS_KEY = 'hubMapPositions';
  const loadPos = () => { try { return JSON.parse(localStorage.getItem(POS_KEY) || '{}'); } catch { return {}; } };
  const savePos = () => {
    if (!cy || focus !== ALL || view !== 'memory') return;
    const pos = loadPos();
    cy.nodes().forEach((n) => { pos[n.id()] = { x: Math.round(n.position('x')), y: Math.round(n.position('y')) }; });
    try { localStorage.setItem(POS_KEY, JSON.stringify(pos)); } catch { /* storage full: just reshuffle next time */ }
  };

  function styles() {
    const fg = textColor();
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#fff';
    return [
      { selector: 'node', style: {
        'background-color': 'data(color)', 'background-opacity': 'data(opacity)', width: 'data(w)', height: 'data(w)',
        label: 'data(label)', color: fg, 'font-size': 12, 'text-wrap': 'wrap', 'text-max-width': 130, 'text-valign': 'bottom', 'text-margin-y': 5,
        'text-opacity': 'data(opacity)', 'border-width': 0, 'text-background-color': bg, 'text-background-opacity': 0.75, 'text-background-padding': 2, 'text-background-shape': 'round-rectangle',
        'transition-property': 'opacity', 'transition-duration': 200,
      } },
      { selector: 'node.me', style: { 'font-size': 15, 'font-weight': 'bold' } },
      { selector: 'node.topic, node.router, node.model', style: { shape: 'round-rectangle', 'font-weight': 'bold' } },
      { selector: 'node.fact, node.trait, node.suggestion', style: { 'font-size': 11, 'text-max-width': 120, shape: 'round-rectangle' } },
      { selector: 'node.everything.fact', style: { 'min-zoomed-font-size': 9 } }, // fact labels appear as you zoom in
      { selector: 'node.character, node.core, node.routine', style: { shape: 'round-rectangle', 'font-weight': 'bold' } },
      { selector: 'node.habit', style: { shape: 'round-rectangle', 'font-size': 11, 'text-max-width': 130 } },
      { selector: 'node.core', style: { 'border-width': 2, 'border-color': fg } },
      { selector: 'node.suggestion', style: { 'border-width': 2, 'border-style': 'dashed', 'border-color': COLORS.suggestion, 'background-opacity': 0.25 } },
      { selector: 'node.private', style: { 'border-width': 2, 'border-color': '#a33b2b' } },
      { selector: 'node.centre', style: { 'border-width': 4, 'border-color': fg, 'border-opacity': 0.25, 'font-size': 15, 'font-weight': 'bold', 'text-max-width': 200, 'z-index': 10 } },
      { selector: 'node.outer', style: { 'font-size': 11 } },
      { selector: 'node:selected', style: { 'border-width': 3, 'border-color': fg, 'border-opacity': 1 } },
      { selector: 'edge', style: {
        width: 'data(width)', 'line-color': fg, opacity: 0.2, 'curve-style': view === 'ai' ? 'bezier' : 'straight',
        'target-arrow-shape': view === 'ai' ? 'triangle' : 'none', 'target-arrow-color': fg,
      } },
      { selector: 'edge.outer', style: { opacity: 0.1, 'line-style': 'dashed' } },
      { selector: 'edge[label]', style: { label: 'data(label)', 'font-size': 10, color: fg, 'text-background-color': bg, 'text-background-opacity': 0.8, 'text-background-padding': 2 } },
    ];
  }

  function draw() {
    if (cy) { savePos(); cy.destroy(); cy = null; }
    renderChrome();
    if (view === 'ai') {
      // Rings outward from you: the router and background jobs, then kinds of request, then the models.
      const level = { me: 4, router: 3, job: 3, reason: 2, tool: 2, model: 1 };
      return drawGraph({ nodes: data.nodes, edges: data.edges, ring: null }, {
        name: 'concentric', concentric: (n) => level[n.data('kind')] ?? 2, levelWidth: () => 1, minNodeSpacing: 40,
        startAngle: (3 / 2) * Math.PI, animate: false, padding: 30, avoidOverlap: true,
      }, null, true);
    }
    const v = visible();
    renderLegend(v.nodes);
    if (mode === 'list') { $('cy').hidden = true; $('mapList').hidden = false; return renderList(v); }
    $('cy').hidden = false;
    $('mapList').hidden = true;
    if (focus === ALL) {
      const pos = loadPos();
      const known = v.nodes.filter((n) => pos[n.id]).length;
      const reuse = known >= v.nodes.length * 0.6; // mostly laid out before: keep it, settle the new ones in
      const layout = hasFcose
        ? { name: 'fcose', quality: 'proof', randomize: !reuse, animate: false, nodeRepulsion: 6500, idealEdgeLength: 70, nodeSeparation: 90, padding: 30, nodeDimensionsIncludeLabels: false }
        : { name: 'cose', animate: false, nodeRepulsion: 9000, idealEdgeLength: 70, padding: 30, randomize: !reuse };
      return drawGraph(v, layout, reuse ? pos : null);
    }
    const ringOf = (n) => v.ring.get(n.id());
    return drawGraph(v, {
      name: 'concentric', concentric: (n) => 3 - ringOf(n), levelWidth: () => 1, minNodeSpacing: 46,
      startAngle: (3 / 2) * Math.PI, animate: false, padding: 40, avoidOverlap: true, nodeDimensionsIncludeLabels: false,
    }, null, true);
  }

  function drawGraph(v, layout, preset, readable = false) {
    const els = elements({ nodes: v.nodes, edges: v.edges });
    for (const e of els) {
      if (!e.classes && e.data.source) {
        const outer = v.ring && (v.ring.get(e.data.source) === 2 || v.ring.get(e.data.target) === 2);
        if (outer) e.classes = 'outer';
        continue;
      }
      if (e.data.source) continue;
      const r = v.ring ? v.ring.get(e.data.id) : 1;
      if (focus === ALL && view === 'memory') e.classes += ' everything';
      if (r === 0) e.classes += ' centre';
      if (r === 2) e.classes += ' outer';
      if (preset) {
        const p = preset[e.data.id] || neighbours(e.data.id).map((x) => preset[x.id]).find(Boolean);
        if (p) e.position = { x: p.x + (preset[e.data.id] ? 0 : (Math.random() - 0.5) * 60), y: p.y + (preset[e.data.id] ? 0 : (Math.random() - 0.5) * 60) };
      }
    }
    cy = window.cytoscape({ container: $('cy'), elements: els, minZoom: 0.15, maxZoom: 3, style: styles(), layout: { name: 'preset' }, wheelSensitivity: 0.3 });
    cy.layout(layout).run();
    // Never shrink the words too small to read on a phone: zoom in on the centre instead.
    if (readable && (cy.zoom() < 0.85 || cy.zoom() > 1.4)) { cy.zoom(cy.zoom() < 0.85 ? 0.85 : 1.4); cy.center(cy.$id(view === 'ai' ? 'me' : focus)); }
    savePos();
    const born = Date.now();
    cy.on('dragfree', 'node', savePos);
    cy.on('tap', 'node', (e) => tapNode(e.target.data()));
    // The tap that opened this view can arrive here too; don't let it close the details at once.
    cy.on('tap', (e) => { if (e.target === cy && Date.now() - born > 400) detail.hidden = true; });
  }

  function tapNode(n) {
    if (view === 'ai') return showDetail(n);
    const node = byId.get(n.id) || n;
    if (n.id !== focus) go(n.id);
    showDetail(node);
  }

  /** Centre the map on a node (or ALL), remembering where you were. */
  function go(id, opts = {}) {
    if (!opts.back && id !== focus) trail.push(focus);
    if (trail.length > 30) trail.shift();
    focus = id;
    if (!opts.keepDetail) detail.hidden = true;
    draw();
  }

  const labelOf = (id) => {
    if (id === ALL) return 'Everything';
    const l = (byId.get(id)?.label || '').replace('🔒 ', '').replace(/\n.*/, '');
    return byId.get(id)?.kind === 'topic' ? l.charAt(0).toUpperCase() + l.slice(1) : l;
  };

  function renderChrome() {
    const memory = view === 'memory';
    $('mapTools').hidden = !memory;
    $('mapChips').hidden = !memory;
    $('mapCrumbs').hidden = !memory;
    $('mapLegend').hidden = !memory || mode === 'list';
    $('mapRefresh').hidden = !memory;
    if (!memory) { $('cy').hidden = false; $('mapList').hidden = true; return; }
    for (const c of $('mapChips').querySelectorAll('button.chip')) c.classList.toggle('on', c.dataset.kind === kindFilter);
    const crumbs = $('mapCrumbs');
    const back = el('button', { type: 'button', className: 'crumb-back', disabled: !trail.length, onclick: () => { if (trail.length) go(trail.pop(), { back: true }); } }, '‹ Back');
    const path = [];
    if (focus !== 'me') path.push(el('button', { type: 'button', className: 'crumb', onclick: () => go('me') }, labelOf('me')));
    const here = kindFilter !== 'all' && focus === 'me' ? `${labelOf('me')} · ${GROUP_NAME[kindFilter]}` : labelOf(focus);
    path.push(el('span', { className: 'crumb here' }, here));
    const all = el('button', { type: 'button', className: 'crumb-all' + (focus === ALL ? ' on' : ''), onclick: () => go(focus === ALL ? 'me' : ALL) }, focus === ALL ? 'Focus view' : 'Everything');
    crumbs.replaceChildren(back, el('span', { className: 'crumb-path' }, ...path.flatMap((p, i) => (i ? [el('span', { className: 'sep' }, '›'), p] : [p]))), all);
  }

  const KIND_NAMES = { routine: 'routine', habit: 'habit', me: 'you', topic: 'topic', fact: 'fact', character: 'how I talk', person: 'person', pet: 'pet', project: 'project', place: 'place', organization: 'organization', tool: 'tool', activity: 'activity', other: 'thing', trait: 'personality', suggestion: 'suggestion', core: 'fixed core' };
  function renderLegend(nodes) {
    const kinds = [...new Set(nodes.map((n) => n.kind))].filter((k) => KIND_NAMES[k] && k !== 'me');
    $('mapLegend').replaceChildren(...kinds.map((k) => el('span', {}, el('i', { className: `swatch k-${k}` }), KIND_NAMES[k])));
  }

  /** The same view as cards: easier to read on a phone than a drawing. */
  function renderList(v) {
    const list = $('mapList');
    const groups = new Map();
    const order = ['routine', 'habit', 'topic', 'fact', 'person', 'pet', 'project', 'place', 'organization', 'tool', 'activity', 'other', 'character', 'core', 'trait', 'suggestion'];
    const TITLE = { topic: 'Topics', fact: 'Facts', person: 'People', pet: 'Pets', project: 'Projects', place: 'Places', organization: 'Organizations', tool: 'Tools', activity: 'Activities', other: 'Things', routine: 'My routine', habit: 'Habits', character: 'How I talk', core: 'Fixed core', trait: 'Personality', suggestion: 'Suggestions' };
    for (const n of v.nodes) {
      const r = v.ring.get(n.id);
      if (r === 0) continue;
      const key = r === 2 ? 'outer' : n.kind;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(n);
    }
    const card = (n) => {
      const text = n.kind === 'fact' ? n.detail.text : labelOf(n.id);
      const sub = n.kind === 'fact' ? [n.detail.topic, n.private ? 'private' : null].filter(Boolean).join(' · ')
        : ENTITY.has(n.kind) ? `${KIND_NAMES[n.kind]} · ${neighbours(n.id).filter((x) => x.kind === 'fact').length} facts`
        : n.kind === 'topic' ? `${neighbours(n.id).filter((x) => x.kind === 'fact').length} facts` : KIND_NAMES[n.kind] || '';
      return el('li', {}, el('button', { type: 'button', className: 'list-card', onclick: () => tapNode(n) },
        el('i', { className: `swatch k-${n.kind}` }), el('span', { className: 'list-text' }, text, sub ? el('small', {}, sub) : null), el('span', { className: 'chev', 'aria-hidden': 'true' }, '›')));
    };
    const sections = [];
    const centre = focus === ALL ? null : byId.get(focus);
    if (centre) sections.push(el('div', { className: 'list-centre' }, el('i', { className: `swatch k-${centre.kind}` }), el('strong', {}, centre.kind === 'fact' ? centre.detail.text : labelOf(focus)),
      el('button', { type: 'button', className: 'ghost small', onclick: () => showDetail(centre) }, 'Details')));
    for (const k of [...order, 'outer']) {
      const items = groups.get(k);
      if (!items?.length) continue;
      sections.push(el('h4', {}, k === 'outer' ? 'Connected through these' : TITLE[k]), el('ul', { className: 'list-cards' }, ...items.sort((a, b) => b.strength - a.strength).map(card)));
    }
    if (sections.length <= 1) sections.push(el('p', { className: 'hint' }, 'Nothing here with these filters.'));
    list.replaceChildren(...sections);
    list.scrollTop = 0;
  }

  // ---------- search ----------
  const search = $('mapSearch');
  const results = $('mapResults');
  function runSearch() {
    const q = search.value.trim().toLowerCase();
    if (!q || !data || view !== 'memory') { results.hidden = true; return; }
    const hits = data.nodes
      .map((n) => ({ n, text: n.kind === 'fact' ? n.detail.text : labelOf(n.id) }))
      .filter((h) => h.text.toLowerCase().includes(q))
      .sort((a, b) => (a.n.kind === 'fact') - (b.n.kind === 'fact') || a.text.length - b.text.length)
      .slice(0, 8);
    results.replaceChildren(...(hits.length ? hits.map((h) => el('li', {}, el('button', { type: 'button', onclick: () => pick(h.n) },
      el('i', { className: `swatch k-${h.n.kind}` }), el('span', {}, h.text), el('small', {}, KIND_NAMES[h.n.kind] || '')))) : [el('li', { className: 'none' }, 'No matches')]));
    results.hidden = false;
  }
  function pick(n) {
    search.value = '';
    results.hidden = true;
    search.blur();
    if (kindFilter !== 'all' && ENTITY.has(n.kind) && !GROUPS[kindFilter].includes(n.kind)) kindFilter = 'all';
    since = 'any';
    $('mapSince').value = 'any';
    go(n.id, { keepDetail: true });
    showDetail(n);
  }
  search.addEventListener('input', runSearch);
  search.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); results.querySelector('button')?.click(); } if (e.key === 'Escape') { search.value = ''; results.hidden = true; } });
  search.addEventListener('blur', () => setTimeout(() => { results.hidden = true; }, 200));
  search.addEventListener('focus', runSearch);

  $('mapChips').addEventListener('click', (e) => {
    const b = e.target.closest('button.chip');
    if (!b) return;
    kindFilter = b.dataset.kind;
    if (kindFilter !== 'all' && focus !== ALL) { focus = 'me'; trail = []; }
    detail.hidden = true;
    draw();
  });
  $('mapSince').addEventListener('change', () => { since = $('mapSince').value; detail.hidden = true; draw(); });
  function setMode(m) {
    mode = m;
    $('mapModeMap').setAttribute('aria-selected', String(m === 'map'));
    $('mapModeList').setAttribute('aria-selected', String(m === 'list'));
    draw();
  }
  $('mapModeMap').addEventListener('click', () => setMode('map'));
  $('mapModeList').addEventListener('click', () => setMode('list'));

  // ---------- detail panel ----------

  async function act(fn) {
    try {
      await fn();
      detail.hidden = true;
      await load(true);
      hub.refreshStatus();
    } catch (err) {
      detail.append(el('p', { className: 'error' }, unreachable(err)));
    }
  }

  function factActions(n) {
    const d = n.detail;
    return [
      el('button', { type: 'button', className: 'ghost small', onclick: () => {
        const input = el('input', { value: d.text });
        const save = el('button', { type: 'button', className: 'small', onclick: () => act(() => call(`/memory/${n.id}`, { method: 'PATCH', body: JSON.stringify({ text: input.value }) })) }, 'Save');
        detail.replaceChildren(el('h3', {}, 'Edit fact'), input, el('div', { className: 'actions' }, save, el('button', { type: 'button', className: 'ghost small', onclick: () => showDetail(n) }, 'Cancel')));
        input.focus();
      } }, 'Edit'),
      el('button', { type: 'button', className: 'ghost small', onclick: () => act(() => call(`/memory/${n.id}`, { method: 'PATCH', body: JSON.stringify({ local: !n.private }) })) }, n.private ? 'Make shareable' : 'Make private'),
      el('button', { type: 'button', className: 'ghost small danger', onclick: () => { if (confirm(`Delete this fact?\n\n${d.text}`)) act(() => call(`/memory/${n.id}`, { method: 'DELETE' })); } }, 'Delete'),
    ];
  }

  function strengthWords(s) {
    return s >= 0.8 ? 'strong' : s >= 0.5 ? 'steady' : s >= 0.3 ? 'fading' : 'faint';
  }

  function factsAbout(n) {
    const ids = new Set(n.detail?.facts || neighbours(n.id).filter((x) => x.kind === 'fact').map((x) => x.id));
    return data.nodes.filter((x) => ids.has(x.id));
  }

  /** The character (Stage 8): the fixed core is read-only; personality lines can be reworded or removed. */
  function showCharacter(n, close) {
    const d = n.detail;
    if (n.kind === 'core') {
      detail.append(
        el('h3', {}, 'Fixed core'),
        el('p', { className: 'hint' }, 'These rules come first for every model and never change through feedback. Only you can change them, by editing character/core.md.'),
        el('ol', {}, ...d.rules.map((r) => el('li', {}, r))),
        el('div', { className: 'actions' }, close),
      );
      return;
    }
    if (n.kind === 'trait') {
      detail.append(
        el('h3', {}, d.text),
        el('p', { className: 'tag' }, 'personality · how the hub talks to you'),
        el('div', { className: 'actions' },
          el('button', { type: 'button', className: 'ghost small', onclick: () => {
            const input = el('input', { value: d.text });
            const save = el('button', { type: 'button', className: 'small', onclick: () => act(() => call(`/character/lines/${n.id}`, { method: 'PATCH', body: JSON.stringify({ text: input.value }) })) }, 'Save');
            detail.replaceChildren(el('h3', {}, 'Reword'), input, el('div', { className: 'actions' }, save, el('button', { type: 'button', className: 'ghost small', onclick: () => showDetail(n) }, 'Cancel')));
            input.focus();
          } }, 'Reword'),
          el('button', { type: 'button', className: 'ghost small danger', onclick: () => { if (confirm(`Remove this from the hub's personality?\n\n${d.text}`)) act(() => call(`/character/lines/${n.id}`, { method: 'DELETE' })); } }, 'Remove'),
          close,
        ),
      );
      return;
    }
    if (n.kind === 'suggestion') {
      detail.append(
        el('h3', {}, d.summary),
        el('p', { className: 'tag' }, `${d.source === 'weekly' ? 'weekly check' : 'from the chat'} · ${d.reason}`),
        el('div', { className: 'actions' },
          el('button', { type: 'button', className: 'small', onclick: () => act(() => call(`/character/proposals/${n.id}`, { method: 'POST', body: JSON.stringify({ decision: 'approve' }) })) }, 'Approve'),
          el('button', { type: 'button', className: 'ghost small', onclick: () => act(() => call(`/character/proposals/${n.id}`, { method: 'POST', body: JSON.stringify({ decision: 'decline' }) })) }, 'Decline'),
          close,
        ),
      );
      return;
    }
    // The "How I talk" node: what it is, and the recent changes.
    const history = el('ul', {}, el('li', {}, 'Loading changes…'));
    detail.append(
      el('h3', {}, 'How I talk'),
      el('p', {}, `${d.traits} personality ${d.traits === 1 ? 'line' : 'lines'}${d.pending ? `, ${d.pending} ${d.pending === 1 ? 'suggestion' : 'suggestions'} waiting` : ''}. Tell the hub in the chat ("too chatty", "be blunter") and it suggests a change here and under its reply. Nothing changes until you tap Approve.`),
      el('h4', {}, 'Recent changes'),
      history,
      el('div', { className: 'actions' }, close),
    );
    call('/character').then((c) => {
      const when = (iso) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      history.replaceChildren(...(c.history.length ? c.history.map((h) => el('li', {}, `${when(h.date)}: ${h.message.replace(/^character: /, '')}`)) : [el('li', {}, 'No changes yet.')]));
    }).catch(() => history.replaceChildren(el('li', {}, 'Couldn’t load the history.')));
  }

  function showDetail(n) {
    detail.replaceChildren();
    detail.hidden = false;
    const close = el('button', { type: 'button', className: 'ghost small', onclick: () => { detail.hidden = true; } }, 'Close');
    if (['character', 'core', 'trait', 'suggestion'].includes(n.kind)) return showCharacter(n, close);
    if (n.kind === 'habit') {
      const d = n.detail;
      detail.append(
        el('h3', {}, `${d.what[0].toUpperCase()}${d.what.slice(1)} around ${d.clock}`),
        el('p', { className: 'tag' }, `${d.dayList} · seen ${d.seen} of ${d.outOf} times${d.spread ? ` · usually within ${d.spread} min` : ''}`),
        el('p', {}, 'Counted from the signals your iPhone sends. It shows up in the morning briefing on these days.'),
        el('div', { className: 'actions' },
          el('button', { type: 'button', className: 'ghost small danger', onclick: () => act(() => call('/routine/forget', { method: 'POST', body: JSON.stringify({ id: d.id }) })) }, 'Forget this'),
          close),
      );
      return;
    }
    if (n.kind === 'routine') {
      const d = n.detail;
      detail.append(
        el('h3', {}, 'My routine'),
        el('p', {}, `${d.habits} ${d.habits === 1 ? 'habit' : 'habits'} from ${d.signals} phone ${d.signals === 1 ? 'signal' : 'signals'}. Open Routine in the menu to see the signals or set up your iPhone.`),
        d.trends.length ? el('ul', {}, ...d.trends.map((t) => el('li', {}, t))) : null,
        el('div', { className: 'actions' }, close),
      );
      return;
    }
    if (n.kind === 'fact') {
      const d = n.detail;
      const used = d.used ? `used in ${d.used} ${d.used === 1 ? 'answer' : 'answers'}, last ${d.lastUsed}` : 'not used in an answer yet';
      detail.append(
        el('h3', {}, d.text),
        el('p', { className: 'tag' }, [d.origin === 'stated' ? 'you said' : d.confirmed ? 'picked up from chat · confirmed' : 'picked up from chat', d.topic, d.date, n.private ? 'private (local model only)' : null].filter(Boolean).join(' · ')),
        el('p', { className: 'tag' }, `${strengthWords(n.strength)} · ${used}`),
        el('div', { className: 'actions' }, ...factActions(n), close),
      );
      return;
    }
    if (view === 'ai') {
      const where = n.detail?.where === 'cloud' ? 'Runs in the cloud. Gets only what the router lets through, with names and numbers masked.' : n.kind === 'model' ? 'Runs on the Mini. Everything private is answered here.' : '';
      detail.append(el('h3', {}, n.label.replace('\n', ' · ')), el('p', { className: 'tag' }, `${n.detail?.requests ?? 0} in the last 30 days`), where ? el('p', {}, where) : null, el('div', { className: 'actions' }, close));
      return;
    }
    const facts = factsAbout(n);
    const heading = n.kind === 'me' ? 'Everything the hub knows about you' : n.kind === 'topic' ? `Topic: ${n.label}` : `${n.label.replace('🔒 ', '')} (${KIND_LABEL[n.kind] || 'thing'})`;
    const list = n.kind === 'me'
      ? el('p', {}, `${data.nodes.filter((x) => x.kind === 'fact').length} facts in ${data.nodes.filter((x) => x.kind === 'topic').length} topics. Tap a topic or a fact to see more.`)
      : el('ul', {}, ...facts.map((f) => el('li', {}, f.detail.text)));
    detail.append(el('h3', {}, heading), list, el('div', { className: 'actions' }, close));
  }

  // ---------- loading ----------

  async function load(keepPlace = false) {
    note.textContent = 'Loading…';
    try {
      if (view === 'ai') {
        const d = await call('/map/ai');
        note.textContent = d.requests
          ? `How your ${d.requests} chat ${d.requests === 1 ? 'request' : 'requests'} since ${d.since} were handled, plus background jobs. Thicker lines = more use.`
          : 'No requests in the last 30 days yet.';
        data = d;
        draw();
        return;
      }
      const d = await call(`/map${$('mapPrivate').checked ? '?private=1' : ''}`);
      data = d;
      index(d);
      if (!keepPlace || (focus !== ALL && !byId.has(focus))) { focus = 'me'; trail = []; }
      trail = trail.filter((id) => id === ALL || byId.has(id));
      const facts = d.nodes.filter((n) => n.kind === 'fact').length;
      const parts = [];
      if (!facts) parts.push('Nothing in memory yet. As you chat, the hub saves what\'s worth keeping and it appears here.');
      else if (!keepPlace) parts.push('Tap anything to centre on it. Bright = used recently; faint = not used for a while.');
      if (d.hiddenPrivate) parts.push(`${d.hiddenPrivate} private hidden.`);
      if (d.linksPending) parts.push(`${d.linksPending} new ${d.linksPending === 1 ? 'fact' : 'facts'} waiting to be linked (↻).`);
      note.textContent = parts.join(' ');
      draw();
    } catch (err) {
      note.textContent = unreachable(err);
    }
  }

  function setView(v) {
    view = v;
    $('mapTabMemory').setAttribute('aria-selected', String(v === 'memory'));
    $('mapTabAi').setAttribute('aria-selected', String(v === 'ai'));
    detail.hidden = true;
    results.hidden = true;
    load();
  }

  $('openMap').addEventListener('click', () => {
    if (!hub.ready()) { hub.openSettings(); return; }
    $('mapPrivate').checked = false; // private stays hidden until asked for, every time
    $('mapPrivateLabel').classList.remove('on');
    kindFilter = 'all';
    since = 'any';
    $('mapSince').value = 'any';
    dialog.showModal();
    setView('memory');
  });
  $('closeMap').addEventListener('click', () => {
    savePos();
    dialog.close();
    if (cy) { cy.destroy(); cy = null; }
  });
  $('mapTabMemory').addEventListener('click', () => setView('memory'));
  $('mapTabAi').addEventListener('click', () => setView('ai'));
  $('mapPrivate').addEventListener('change', () => { $('mapPrivateLabel').classList.toggle('on', $('mapPrivate').checked); detail.hidden = true; load(true); });
  $('mapRefresh').addEventListener('click', async () => {
    const b = $('mapRefresh');
    b.disabled = true;
    b.classList.add('spinning');
    note.textContent = 'Linking new facts with the local model… this can take a little while.';
    try {
      const r = await call('/map/refresh', { method: 'POST' });
      await load(true);
      note.textContent = `Linked ${r.linked} ${r.linked === 1 ? 'fact' : 'facts'}.`;
    } catch (err) {
      note.textContent = unreachable(err);
    } finally {
      b.disabled = false;
      b.classList.remove('spinning');
    }
  });
})();
