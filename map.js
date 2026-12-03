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
  };
  const KIND_LABEL = { person: 'person', pet: 'pet', project: 'project', place: 'place', organization: 'organization', tool: 'tool', activity: 'activity', other: 'thing' };

  function textColor() {
    return getComputedStyle(document.documentElement).getPropertyValue('--text').trim() || '#1d1d1b';
  }

  function elements(d) {
    return [
      ...d.nodes.map((n) => ({
        data: { ...n, label: (n.private ? '🔒 ' : '') + n.label, color: COLORS[n.kind] || COLORS.other, w: 18 + n.size * 14, opacity: 0.25 + 0.75 * n.strength },
        classes: [n.kind, n.private ? 'private' : ''].join(' '),
      })),
      ...d.edges.map((e) => ({ data: { ...e, width: e.weight ? Math.min(10, 1 + Math.log2(1 + e.weight) * 1.6) : 1.2 } })),
    ];
  }

  function draw(d) {
    data = d;
    if (cy) cy.destroy();
    const fg = textColor();
    cy = window.cytoscape({
      container: $('cy'),
      elements: elements(d),
      minZoom: 0.2,
      maxZoom: 3,
      style: [
        { selector: 'node', style: {
          'background-color': 'data(color)', 'background-opacity': 'data(opacity)', width: 'data(w)', height: 'data(w)',
          label: 'data(label)', color: fg, 'font-size': 11, 'text-wrap': 'wrap', 'text-max-width': 140, 'text-valign': 'bottom', 'text-margin-y': 4,
          'text-opacity': 'data(opacity)', 'border-width': 0,
        } },
        { selector: 'node.me', style: { 'font-size': 14, 'font-weight': 'bold' } },
        { selector: 'node.topic, node.router, node.model', style: { shape: 'round-rectangle', 'font-weight': 'bold' } },
        { selector: 'node.fact, node.trait, node.suggestion', style: { 'font-size': 10, 'text-max-width': 120 } },
        { selector: 'node.character, node.core', style: { shape: 'round-rectangle', 'font-weight': 'bold' } },
        { selector: 'node.core', style: { 'border-width': 2, 'border-color': fg } },
        { selector: 'node.suggestion', style: { 'border-width': 2, 'border-style': 'dashed', 'border-color': COLORS.suggestion, 'background-opacity': 0.25 } },
        { selector: 'node.private', style: { 'border-width': 2, 'border-color': '#a33b2b' } },
        { selector: 'node:selected', style: { 'border-width': 3, 'border-color': fg } },
        { selector: 'edge', style: {
          width: 'data(width)', 'line-color': fg, opacity: 0.22, 'curve-style': 'bezier',
          'target-arrow-shape': view === 'ai' ? 'triangle' : 'none', 'target-arrow-color': fg,
        } },
        { selector: 'edge[label]', style: { label: 'data(label)', 'font-size': 10, color: fg, 'text-background-color': getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#fff', 'text-background-opacity': 0.8, 'text-background-padding': 2 } },
      ],
      layout: view === 'ai'
        ? { name: 'breadthfirst', directed: true, roots: '#me', spacingFactor: 1.2, animate: false, padding: 30 }
        : { name: 'cose', animate: false, nodeRepulsion: 9000, idealEdgeLength: 70, padding: 30, randomize: true },
    });
    cy.on('tap', 'node', (e) => showDetail(e.target.data()));
    cy.on('tap', (e) => { if (e.target === cy) detail.hidden = true; });
  }

  // ---------- detail panel ----------

  async function act(fn) {
    try {
      await fn();
      detail.hidden = true;
      await load();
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
    const ids = new Set(n.detail?.facts || cy.$id(n.id).neighborhood('node.fact').map((x) => x.id()));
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

  async function load() {
    note.textContent = 'Loading…';
    try {
      if (view === 'ai') {
        const d = await call('/map/ai');
        note.textContent = d.requests
          ? `How your ${d.requests} chat ${d.requests === 1 ? 'request' : 'requests'} since ${d.since} were handled, plus background jobs. Thicker lines = more use. Tap anything for details.`
          : 'No requests in the last 30 days yet.';
        draw(d);
        return;
      }
      const d = await call(`/map${$('mapPrivate').checked ? '?private=1' : ''}`);
      const facts = d.nodes.filter((n) => n.kind === 'fact').length;
      const parts = [];
      if (!facts) parts.push('Nothing in memory yet. As you chat, the hub saves what\'s worth keeping and it appears here.');
      else parts.push('Bright = used recently or something you told it directly; faint = not used for a while. Tap anything to see it, edit or delete.');
      if (d.hiddenPrivate) parts.push(`${d.hiddenPrivate} private ${d.hiddenPrivate === 1 ? 'fact is' : 'facts are'} hidden.`);
      if (d.linksPending) parts.push(`${d.linksPending} new ${d.linksPending === 1 ? 'fact is' : 'facts are'} waiting to be linked (tap Update links, or it happens on its own when the chat is quiet).`);
      note.textContent = parts.join(' ');
      draw(d);
    } catch (err) {
      note.textContent = unreachable(err);
    }
  }

  function setView(v) {
    view = v;
    $('mapTabMemory').className = v === 'memory' ? 'small' : 'ghost small';
    $('mapTabAi').className = v === 'ai' ? 'small' : 'ghost small';
    $('mapTabMemory').setAttribute('aria-selected', String(v === 'memory'));
    $('mapTabAi').setAttribute('aria-selected', String(v === 'ai'));
    $('mapPrivateLabel').hidden = v !== 'memory';
    $('mapRefresh').hidden = v !== 'memory';
    detail.hidden = true;
    load();
  }

  $('openMap').addEventListener('click', () => {
    if (!hub.ready()) { hub.openSettings(); return; }
    $('mapPrivate').checked = false; // private stays hidden until asked for, every time
    dialog.showModal();
    setView('memory');
  });
  $('closeMap').addEventListener('click', () => {
    dialog.close();
    if (cy) { cy.destroy(); cy = null; }
  });
  $('mapTabMemory').addEventListener('click', () => setView('memory'));
  $('mapTabAi').addEventListener('click', () => setView('ai'));
  $('mapPrivate').addEventListener('change', () => { detail.hidden = true; load(); });
  $('mapRefresh').addEventListener('click', async () => {
    const b = $('mapRefresh');
    b.disabled = true;
    note.textContent = 'Linking new facts with the local model… this can take a little while.';
    try {
      const r = await call('/map/refresh', { method: 'POST' });
      note.textContent = `Linked ${r.linked} ${r.linked === 1 ? 'fact' : 'facts'}.`;
      await load();
    } catch (err) {
      note.textContent = unreachable(err);
    } finally {
      b.disabled = false;
    }
  });
})();
