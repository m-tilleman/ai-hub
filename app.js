// Chat page with a Memory view. Generic on purpose: no hub address or keys are baked in.
// The hub address and access token are typed in once and stored only in this browser.
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const log = $('log');
  const input = $('input');
  const sendBtn = $('send');
  const status = $('status');
  const settingsDialog = $('settings');
  const memoryDialog = $('memory');

  // One continuous chat, kept by the hub (so every device shows the same one). The page only
  // remembers the latest message, for "Ask the big model" / "Send anyway".
  let lastAsked = '';
  let lastAttachment = null; // sent again with "Send anyway"
  let pendingAttachment = null; // chosen, not sent yet
  let inflight = null; // the reply being waited for (Stop cancels it)
  let threadLoaded = false;
  let topicsCache = ['profile', 'preferences', 'habits', 'people', 'projects', 'tools', 'other'];

  const store = {
    get(k) { try { return localStorage.getItem(k) || ''; } catch { return ''; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
  };

  // When the page is served by the hub itself, default to that address.
  const servedByHub = location.protocol !== 'file:' && !location.hostname.endsWith('github.io');
  const hubUrl = () => {
    const saved = store.get('hubUrl');
    if (!saved) return servedByHub ? location.origin : '';
    try { return new URL(saved).origin; } catch { return ''; } // an address saved with a path still works
  };
  const token = () => store.get('hubToken');

  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'className') node.className = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else if (v !== undefined && v !== null && v !== false) node.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children) if (c !== null && c !== undefined) node.append(c); // strings become text, never HTML
    return node;
  }

  // Message text with simple lists ("- ", "• ", "1. ") and **bold**, built as DOM nodes (never HTML).
  const BULLET = /^\s*[-*•·]\s+(.*)$/;
  const NUMBERED = /^\s*\d{1,3}[.)]\s+(.*)$/;
  const FILE_LABEL = /^\[attached (photo|file): (.+)\]$/;
  function inline(text) {
    const frag = document.createDocumentFragment();
    text.split(/(\*\*[^*\n]+\*\*)/).forEach((part, i) => {
      if (i % 2) frag.append(el('strong', {}, part.slice(2, -2)));
      else if (part) frag.append(part);
    });
    return frag;
  }
  function richText(text) {
    const frag = document.createDocumentFragment();
    let para = [];
    let list = null;
    const flushPara = () => { if (para.length) frag.append(inline(para.join('\n'))); para = []; };
    for (const line of String(text).split('\n')) {
      const b = BULLET.exec(line);
      const n = b ? null : NUMBERED.exec(line);
      const f = FILE_LABEL.exec(line.trim());
      if (b || n) {
        flushPara();
        const tag = b ? 'ul' : 'ol';
        if (!list || list.tagName.toLowerCase() !== tag) { list = el(tag); frag.append(list); }
        list.append(el('li', {}, inline((b || n)[1])));
      } else if (f) {
        flushPara(); list = null;
        frag.append(el('span', { className: 'file-tag' }, `📎 ${f[2]}`));
      } else {
        if (list && !line.trim()) continue; // a blank line right after a list
        list = null;
        para.push(line);
      }
    }
    flushPara();
    return frag;
  }

  function setStatus(text, cls) {
    status.textContent = text;
    status.className = 'status' + (cls ? ' ' + cls : '');
  }

  function when(iso) {
    const d = new Date(iso);
    const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    const today = new Date();
    const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    if (d.toDateString() === today.toDateString()) return `Today ${time}`;
    if (d.toDateString() === yesterday.toDateString()) return `Yesterday ${time}`;
    return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) + ` ${time}`;
  }

  /** Draw the chat so far, with a time line wherever there was a quiet gap. */
  async function loadThread() {
    if (threadLoaded) return;
    const r = await call('/chat');
    threadLoaded = true;
    const gap = (r.sittingGapMinutes || 30) * 60_000;
    let prev = 0;
    const rows = [];
    for (const m of r.messages) {
      const t = Date.parse(m.time);
      if (!prev || t - prev >= gap) rows.push(el('div', { className: 'sitting' }, when(m.time)));
      prev = t;
      const div = el('div', { className: `msg ${m.role === 'user' ? 'user' : 'hub'}` }, richText(m.content));
      if (m.meta) div.append(el('span', { className: 'meta' }, m.meta));
      rows.push(div);
    }
    log.prepend(...rows);
    log.scrollTop = log.scrollHeight;
  }

  function addMessage(role, text, opts = {}) {
    const div = el('div', { className: `msg ${role}` + (opts.extraClass ? ' ' + opts.extraClass : '') }, opts.image ? el('img', { className: 'attached', src: opts.image, alt: 'attached photo' }) : null, richText(text));
    if (opts.notice) div.append(el('span', { className: 'notice' }, opts.notice));
    if (opts.memories && opts.memories.length) {
      const list = el('ul');
      for (const m of opts.memories) list.append(el('li', {}, `${m.text} `, el('span', { className: 'tag' }, m.local ? `${m.topic} · private` : m.topic)));
      div.append(el('details', { className: 'used' }, el('summary', {}, `used ${opts.memories.length} ${opts.memories.length === 1 ? 'memory' : 'memories'}`), list));
    }
    if (opts.meta) div.append(el('span', { className: 'meta' }, opts.meta));
    if (opts.action) div.append(opts.action);
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
    return div;
  }

  async function call(path, options = {}) {
    const res = await fetch(hubUrl() + path, {
      ...options,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token()}`, ...(options.headers || {}) },
    });
    let body = {};
    try { body = await res.json(); } catch { /* empty */ }
    if (res.status === 404 && !body.error)
      throw new Error(`Nothing found at ${hubUrl()}. Check the hub address in Settings: it should be just https://…ts.net with nothing after it.`);
    if (!res.ok) throw new Error(body.message || `Hub returned HTTP ${res.status}`);
    return body;
  }

  const unreachable = (err) => (err instanceof TypeError ? 'Could not reach the hub. Is Tailscale on and the hub running?' : err.message);

  async function checkConnection() {
    if (!hubUrl() || !token()) { setStatus('not connected', 'bad'); return; }
    try {
      const s = await call('/status');
      loadBriefing(false);
      const brains = s.local ? `${s.local.model} + ${s.model}` : `${s.adapter} · ${s.model}`;
      const tools = s.tools && s.tools.length ? ` · tools: ${[...new Set(s.tools.map((t) => t.split('_')[0]))].join(', ')}` : '';
      setStatus(`${brains} · ${s.memory.facts} facts${tools}`, 'ok');
      loadThread().catch(() => { /* the chat still works; history shows next time */ }).then(showWaitingSuggestions);
      const hb = $('healthBadge');
      const problems = s.health ? s.health.problems : 0;
      hb.textContent = problems ? String(problems) : '';
      hb.hidden = !problems;
      hb.classList.toggle('bad', !!(s.health && s.health.bad));
      voiceOn = !!s.voice;
      micBtn.hidden = !voiceOn;
      $('playBriefing').hidden = !voiceOn;
      showWaitingApprovals();
      showRecentJobs();
    } catch (err) {
      setStatus(err instanceof TypeError ? 'hub unreachable (is Tailscale on?)' : err.message, 'bad');
    }
  }

  // ---------- settings ----------

  function openSettings() {
    $('hubUrl').value = hubUrl();
    $('hubToken').value = token();
    settingsDialog.showModal();
  }

  $('openSettings').addEventListener('click', openSettings);

  // ---------- menu ----------
  // Briefing, Memory, Map, Health and Settings live behind the ☰ button.
  const menu = $('menu');
  const menuBtn = $('menuButton');
  function setMenu(open) {
    menu.hidden = !open;
    menuBtn.setAttribute('aria-expanded', String(open));
    if (open) menu.querySelector('button').focus({ preventScroll: true });
  }
  menuBtn.addEventListener('click', (e) => { e.stopPropagation(); setMenu(menu.hidden); });
  menu.addEventListener('click', (e) => { if (e.target.closest('button')) setMenu(false); });
  document.addEventListener('click', (e) => { if (!menu.hidden && !menu.contains(e.target)) setMenu(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { setMenu(false); menuBtn.focus(); } });
  // A dot on the ☰ button when Health has something to say, so it isn't hidden away.
  const syncDot = () => {
    const b = $('healthBadge');
    $('menuDot').hidden = b.hidden;
    $('menuDot').classList.toggle('bad', b.classList.contains('bad'));
  };
  new MutationObserver(syncDot).observe($('healthBadge'), { attributes: true });

  // iPhone: keep the page exactly the size of what's visible, so the message box sits right on
  // top of the keyboard instead of being pushed off screen.
  if (window.visualViewport) {
    const fit = () => {
      document.documentElement.style.setProperty('--app-h', `${window.visualViewport.height}px`);
      window.scrollTo(0, 0);
    };
    window.visualViewport.addEventListener('resize', fit);
    fit();
  }
  /** Keep only the https://host part of the hub address; anything after it (a path, a slash) is dropped. */
  function cleanHubUrl(raw) {
    try {
      const u = new URL(raw.trim());
      return u.protocol === 'https:' || u.hostname === 'localhost' || u.hostname === '127.0.0.1' ? u.origin : '';
    } catch { return ''; }
  }

  $('settingsForm').addEventListener('submit', (e) => {
    const url = cleanHubUrl($('hubUrl').value);
    const tok = $('hubToken').value.trim();
    if (!url || /^https?:/i.test(tok)) {
      e.preventDefault(); // keep the box open
      $('settingsError').textContent = !url
        ? 'The hub address should look like https://your-mac.your-tailnet.ts.net (nothing after it).'
        : 'The access token box has a web address in it. The token is a long code of letters and numbers.';
      $('settingsError').hidden = false;
      return;
    }
    $('settingsError').hidden = true;
    $('hubUrl').value = url;
    store.set('hubUrl', url);
    store.set('hubToken', tok);
    checkConnection();
  });
  $('forget').addEventListener('click', () => {
    store.del('hubUrl');
    store.del('hubToken');
    settingsDialog.close();
    setStatus('not connected', 'bad');
  });

  // ---------- chat ----------

  // The box grows with what you type (up to a few lines), and shrinks back after sending.
  const fitInput = () => {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 160) + 'px';
    $('chat').classList.toggle('has-text', !!input.value.trim() || !!pendingAttachment);
  };
  input.addEventListener('input', fitInput);
  $('chat').addEventListener('submit', () => setTimeout(fitInput, 0));

  // On a phone, Return makes a new line (the Send button sends); on a keyboard, Enter sends.
  const touch = window.matchMedia('(pointer: coarse)').matches;
  // Bullets: the list button starts or ends "• " on the current line; Return continues the list,
  // and Return on an empty bullet ends it (like Notes).
  const lineAt = (pos) => {
    const start = input.value.lastIndexOf('\n', pos - 1) + 1;
    const nl = input.value.indexOf('\n', pos);
    return { start, end: nl === -1 ? input.value.length : nl };
  };
  const replaceRange = (from, to, text, caret) => {
    input.setRangeText(text, from, to, 'end');
    if (caret !== undefined) input.setSelectionRange(caret, caret);
    fitInput();
  };
  $('bullet').addEventListener('click', () => {
    const pos = input.selectionStart;
    const { start } = lineAt(pos);
    const m = /^\s*[-*•]\s/.exec(input.value.slice(start));
    if (m) replaceRange(start, start + m[0].length, '', Math.max(start, pos - m[0].length));
    else replaceRange(start, start, '• ', pos + 2);
    input.focus();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && input.selectionStart === input.selectionEnd) {
      const pos = input.selectionStart;
      const { start, end } = lineAt(pos);
      const m = /^(\s*)([-*•])\s/.exec(input.value.slice(start, end));
      if (m) {
        e.preventDefault();
        if (input.value.slice(start, end).trim() === m[2]) replaceRange(start, end, ''); // empty bullet: end the list
        else replaceRange(pos, pos, `\n${m[1]}${m[2]} `);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !touch) {
      e.preventDefault();
      $('chat').requestSubmit();
    }
  });

  function metaFor(r) {
    const who = r.answeredBy === 'local' ? 'local' : r.answeredBy === 'cloud' ? 'big model' : r.adapter;
    const parts = [`${who} · ${r.model}`];
    if (r.routeReason) parts.push(r.routeReason);
    if (r.tool) parts.push(`used ${r.tool.name.replace('_', ' ')}${r.tool.status === 'done' ? '' : ` (${r.tool.status.replace('_', ' ')})`}`);
    if (r.masked) parts.push(`${r.masked} private ${r.masked === 1 ? 'detail' : 'details'} hidden from the cloud`);
    return parts.join(' · ');
  }

  /** Send your message (the hub adds the chat so far) and show the reply. */
  async function ask(extra = {}) {
    // Only the latest answer can be re-asked; older buttons would cut the conversation short.
    for (const b of log.querySelectorAll('.ask-big, .send-anyway')) b.remove();
    const pending = addMessage('hub', 'thinking…', { extraClass: 'pending' });
    const stopper = new AbortController();
    inflight = stopper;
    $('chat').classList.add('busy');
    sendBtn.setAttribute('aria-label', 'Stop');
    try {
      const { spoken: _spoken, ...send } = extra; // "spoken" is for this page only
      const attachment = lastAttachment ? { kind: lastAttachment.kind, name: lastAttachment.name, mime: lastAttachment.mime, data: lastAttachment.data, text: lastAttachment.text } : undefined;
      const r = await call('/chat', { method: 'POST', body: JSON.stringify({ message: lastAsked, ...send, attachment }), signal: stopper.signal });
      pending.remove();
      if (extra.retry) for (const old of log.querySelectorAll('.msg.hub.latest')) old.classList.add('replaced');
      for (const old of log.querySelectorAll('.msg.hub.latest')) old.classList.remove('latest');
      const notices = [r.remembered ? `Saved to memory (${r.remembered.topic}${r.remembered.local ? ', private' : ''}).` : r.rememberedCount ? `Saved ${r.rememberedCount} facts to memory.` : r.memoryNotice, r.routeNotice, r.characterNotice].filter(Boolean);
      let action = null;
      if (r.canAskBig) {
        action = el('button', {
          type: 'button', className: 'ghost small ask-big',
          onclick: () => {
            // Replace this local answer with the big model's (the hub swaps it in the chat too).
            action.remove();
            ask({ forceCloud: true, retry: true });
          },
        }, 'Ask the big model');
      } else if (r.canSendAnyway) {
        action = el('button', {
          type: 'button', className: 'ghost small send-anyway',
          onclick: () => {
            const ok = confirm(
              `Send this to the big model anyway?\n\n` +
              `It touches ${r.privateLabel}. Those details will leave the Mini for this one message, along with any private memory facts that match. ` +
              `Names, email addresses, phone numbers and other numbers are still hidden.`);
            if (!ok) return;
            action.remove();
            ask({ forceCloud: true, allowPrivate: true, retry: true });
          },
        }, 'Send anyway');
      }
      const msg = addMessage('hub', r.reply, { meta: metaFor(r), memories: r.memories, notice: notices.join(' '), action, extraClass: 'latest' });
      const meta = msg.querySelector('.meta');
      if (meta && voiceOn) meta.append(el('button', { type: 'button', className: 'ghost small speak', title: 'Read this reply aloud', onclick: () => speak(r.reply) }, 'Speak'));
      if (extra.spoken) speak(r.reply); // asked by voice: answer by voice
      if (r.approval) msg.append(approvalCard(r.approval));
      if (r.characterProposal) msg.append(characterCard(r.characterProposal));
      log.scrollTop = log.scrollHeight; // cards make the reply taller
      if (r.remembered || r.rememberedCount) checkConnection();
      return true;
    } catch (err) {
      pending.remove();
      if (stopper.signal.aborted) {
        // Stopped: the hub saves nothing, so put the message back to edit or send again.
        const mine = [...log.querySelectorAll('.msg.user')].pop();
        if (mine && !extra.retry) {
          mine.classList.add('stopped');
          mine.append(el('span', { className: 'meta' }, 'stopped · not saved'));
          if (!input.value.trim()) { input.value = lastAsked; if (lastAttachment) setAttachment(lastAttachment); fitInput(); }
        } else addMessage('hub', 'Stopped.', { extraClass: 'pending' });
        return false;
      }
      addMessage('hub', unreachable(err), { extraClass: 'error' });
      return false;
    } finally {
      if (inflight === stopper) inflight = null;
      $('chat').classList.remove('busy');
      sendBtn.setAttribute('aria-label', 'Send');
      input.focus();
    }
  }

  // ---------- approvals ----------

  /** A card for an action that needs your tap. Nothing happens until Approve is pressed. */
  function approvalCard(a) {
    const box = el('div', { className: 'approval', 'data-approval': a.id });
    const result = el('p', { className: 'approval-result' });
    const expires = new Date(a.expiresAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    const decide = async (decision) => {
      for (const b of box.querySelectorAll('button')) b.disabled = true;
      box.querySelector('strong').textContent = decision === 'approve' ? 'Approved' : 'Declined';
      result.textContent = decision === 'approve' ? 'Working…' : '';
      try {
        const r = await call(`/approvals/${a.id}`, { method: 'POST', body: JSON.stringify({ decision }) });
        result.textContent = r.message;
        box.classList.add(r.status === 'done' ? 'done' : r.status === 'failed' ? 'failed' : 'declined');
        if (r.status === 'done' && String(a.tool).startsWith('code_')) watchJob(a.id, box);
      } catch (err) {
        result.textContent = unreachable(err);
        box.classList.add('failed');
      }
      for (const b of box.querySelectorAll('button')) b.remove();
    };
    box.append(
      el('strong', {}, 'Needs your approval'),
      el('p', {}, a.summary),
      el('span', { className: 'meta' }, `expires at ${expires}`),
      el('div', { className: 'approval-buttons' },
        el('button', { type: 'button', className: 'small', onclick: () => decide('approve') }, 'Approve'),
        el('button', { type: 'button', className: 'ghost small', onclick: () => decide('decline') }, 'Decline'),
      ),
      result,
    );
    return box;
  }

  /**
   * A suggested change to how the hub talks (Stage 8). Approve applies it; Reword lets you change the
   * wording first. Nothing changes from typing or saying "yes".
   */
  function characterCard(p) {
    const box = el('div', { className: 'approval character', 'data-proposal': p.id });
    const result = el('p', { className: 'approval-result' });
    const decide = async (decision, text) => {
      for (const b of box.querySelectorAll('button, input')) b.disabled = true;
      try {
        const r = await call(`/character/proposals/${p.id}`, { method: 'POST', body: JSON.stringify(text ? { decision, text } : { decision }) });
        result.textContent = r.message;
        box.classList.add(r.status === 'done' ? 'done' : 'declined');
        for (const b of box.querySelectorAll('.approval-buttons, input')) b.remove();
      } catch (err) {
        result.textContent = unreachable(err);
        for (const b of box.querySelectorAll('button, input')) b.disabled = false;
      }
    };
    const buttons = el('div', { className: 'approval-buttons' },
      el('button', { type: 'button', className: 'small', onclick: () => decide('approve') }, 'Approve'),
      p.action !== 'remove'
        ? el('button', { type: 'button', className: 'ghost small', onclick: () => {
            const input = el('input', { value: p.text, 'aria-label': 'New wording' });
            buttons.replaceChildren(
              el('button', { type: 'button', className: 'small', onclick: () => decide('approve', input.value) }, 'Approve this wording'),
              el('button', { type: 'button', className: 'ghost small', onclick: () => decide('decline') }, 'Decline'),
            );
            box.insertBefore(input, buttons);
            input.focus();
          } }, 'Reword')
        : null,
      el('button', { type: 'button', className: 'ghost small', onclick: () => decide('decline') }, 'Decline'),
    );
    box.append(
      el('strong', {}, 'Change how I talk?'),
      el('p', {}, p.summary),
      el('span', { className: 'meta' }, p.source === 'weekly' ? `From the weekly check: ${p.reason}` : 'Nothing changes unless you tap Approve.'),
      buttons,
      result,
    );
    return box;
  }

  /** After a reload, show personality suggestions still waiting (including the weekly one). */
  async function showWaitingSuggestions() {
    try {
      const r = await call('/character');
      for (const p of r.pending) {
        if (log.querySelector(`[data-proposal="${p.id}"]`)) continue;
        log.append(el('div', { className: 'msg hub' }, p.source === 'weekly' ? 'I noticed something this week:' : 'Still waiting for your answer:', characterCard(p)));
      }
      log.scrollTop = log.scrollHeight;
    } catch { /* not important enough to show an error */ }
  }

  // ---------- Claude Code jobs ----------

  const watching = new Set();
  /** Follow a Claude Code job on its card: a timer while it works, then its summary. */
  function watchJob(id, box) {
    if (watching.has(id)) return;
    watching.add(id);
    box.dataset.job = id;
    const line = el('p', { className: 'job-status meta' }, 'Claude Code is working…');
    box.append(line);
    const tick = async () => {
      let job;
      try { job = await call(`/code/jobs/${id}`); } catch { setTimeout(tick, 10000); return; }
      const mins = Math.max(0, Math.round((Date.now() - Date.parse(job.startedAt)) / 60000));
      if (job.status === 'running') {
        line.textContent = `Claude Code is working… ${mins < 1 ? 'just started' : `${mins} min so far`}`;
        setTimeout(tick, 5000);
        return;
      }
      watching.delete(id);
      showJobResult(job, box, line);
    };
    tick();
  }
  function showJobResult(job, box, line) {
    box.classList.remove('done');
    box.classList.add(job.status === 'done' ? 'done' : 'failed');
    const out = el('div', { className: 'job-result' }, richText(job.status === 'done' ? job.result : job.error || 'It didn’t finish.'));
    const facts = [];
    if (job.branch) facts.push(`branch ${job.branch} (not live until you merge it)`);
    if (job.changed && job.changed.length) facts.push(`changed: ${job.changed.join(', ')}`);
    if (job.refused) facts.push(`${job.refused} ${job.refused === 1 ? 'step was' : 'steps were'} blocked by its limits`);
    line.textContent = `Claude Code ${job.status === 'done' ? 'finished' : 'stopped'}${facts.length ? ' · ' + facts.join(' · ') : ''}`;
    box.append(out);
    log.scrollTop = log.scrollHeight;
  }
  /** After a reload, show recent Claude Code jobs that aren't on the page. */
  async function showRecentJobs() {
    try {
      const r = await call('/code/jobs');
      for (const job of r.jobs) {
        if (log.querySelector(`[data-job="${job.id}"]`)) continue;
        const box = el('div', { className: 'approval done', 'data-job': job.id }, el('strong', {}, job.mode === 'ask' ? 'Asked Claude Code' : 'Claude Code build'), el('p', {}, `“${job.task}”`));
        log.append(el('div', { className: 'msg hub' }, box));
        if (job.status === 'running') { box.dataset.job = ''; watchJob(job.id, box); } else showJobResult(job, box, (() => { const l = el('p', { className: 'job-status meta' }); box.append(l); return l; })());
      }
    } catch { /* not important enough to show an error */ }
  }

  /** After a reload, show any approvals still waiting (they expire after 15 minutes). */
  async function showWaitingApprovals() {
    try {
      const r = await call('/approvals');
      for (const a of r.approvals) {
        if (log.querySelector(`[data-approval="${a.id}"]`)) continue;
        log.append(el('div', { className: 'msg hub' }, 'Still waiting for your approval:', approvalCard(a)));
      }
    } catch { /* not important enough to show an error */ }
  }

  async function sendText(text, opts = {}) {
    if (inflight) return;
    const att = opts.spoken ? null : pendingAttachment;
    if (!text && !att) return;
    if (!hubUrl() || !token()) { openSettings(); return; }
    input.value = '';
    setAttachment(null);
    const shown = att ? (text ? `${text}\n` : '') + `[attached ${att.kind === 'image' ? 'photo' : 'file'}: ${att.name}]` : text;
    addMessage('user', shown, { ...(opts.spoken ? { meta: 'spoken' } : {}), image: att?.preview });
    lastAsked = text;
    lastAttachment = att;
    await ask(opts.spoken ? { spoken: true } : {}); // an unanswered message isn't saved: just send it again
  }

  $('chat').addEventListener('submit', (e) => {
    e.preventDefault();
    sendText(input.value.trim());
  });
  // While the hub is thinking, the Send button is a Stop button.
  sendBtn.addEventListener('click', (e) => {
    if (!inflight) return;
    e.preventDefault();
    inflight.abort();
  });

  // ---------- attachments: one photo or text file per message, as a reference ----------
  const fileInput = $('file');
  const chip = $('attachChip');
  const MAX_TEXT = 12000; // matches the hub: the Mini's model reads about 4,000 tokens at once
  function setAttachment(att, error) {
    pendingAttachment = att;
    chip.replaceChildren();
    chip.classList.toggle('error', !!error);
    chip.hidden = !att && !error;
    if (att || error) {
      if (att?.preview) chip.append(el('img', { src: att.preview, alt: '' }));
      else if (att) chip.append('📄');
      chip.append(el('span', { className: 'name' }, error || att.name));
      chip.append(el('button', { type: 'button', className: 'icon-btn', 'aria-label': 'Remove attachment', onclick: () => setAttachment(null) }, '✕'));
    }
    fitInput();
  }
  const loadImage = (src) => new Promise((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => fail(new Error('Couldn’t open that photo. Try a JPEG or PNG.')); i.src = src; });
  async function readAttachment(f) {
    if (f.type.startsWith('image/')) {
      // Shrink on the phone: smaller to send, and plenty for the model to read.
      // A data: address, which the page's security policy allows (blob: isn't).
      const url = await new Promise((ok, fail) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => fail(new Error('Couldn’t read that photo.')); r.readAsDataURL(f); });
      {
        const img = await loadImage(url);
        const scale = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * scale);
        c.height = Math.round(img.naturalHeight * scale);
        const g = c.getContext('2d');
        g.fillStyle = '#fff';
        g.fillRect(0, 0, c.width, c.height);
        g.drawImage(img, 0, 0, c.width, c.height);
        const dataUrl = c.toDataURL('image/jpeg', 0.85);
        return { kind: 'image', name: f.name || 'photo.jpg', mime: 'image/jpeg', data: dataUrl.split(',')[1], preview: dataUrl };
      }
    }
    if (!/^text\//.test(f.type) && !/\.(txt|md|csv|tsv|json|log)$/i.test(f.name) && f.type !== 'application/json')
      throw new Error('Attach a photo or a text file (.txt, .md, .csv, .json). PDFs and Word files aren’t supported yet.');
    if (f.size > 4 * MAX_TEXT) throw new Error(`That file is too long. Text files can be up to about ${MAX_TEXT.toLocaleString()} characters.`);
    const text = await f.text();
    if (!text.trim()) throw new Error('That file is empty.');
    if (text.length > MAX_TEXT) throw new Error(`That file is too long (${text.length.toLocaleString()} characters; up to ${MAX_TEXT.toLocaleString()}). Paste the part you need instead.`);
    return { kind: 'text', name: f.name, text };
  }
  $('attach').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!f) return;
    try { setAttachment(await readAttachment(f)); input.focus(); } catch (err) { setAttachment(null, err.message); }
  });

  // ---------- voice (Stage 6) ----------
  // Tap Talk, speak, and it stops by itself when you pause. Whisper on the Mini turns it into text,
  // which is sent like a typed message; the reply is read aloud by the Mini's voice.
  // A spoken "yes" never approves anything: approvals and "Send anyway" are buttons only.

  let voiceOn = false;
  const micBtn = $('mic');
  const stopBtn = $('stopSpeaking');
  const player = new Audio();
  player.preload = 'auto';
  let speakRun = 0; // bumps to cancel whatever is being spoken
  const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';

  /** iPhones only play sound started by a tap: play a silent clip during the tap to unlock the player. */
  function unlockAudio() {
    player.src = SILENT_WAV;
    player.play().catch(() => {});
  }

  function stopSpeaking() {
    speakRun++;
    player.pause();
    stopBtn.hidden = true;
  }
  stopBtn.addEventListener('click', stopSpeaking);

  /** Split into sentence-sized pieces so the first one starts playing quickly. */
  function chunks(text) {
    const parts = text.replace(/\s+/g, ' ').match(/[^.!?\n]+[.!?]*\s*/g) || [text];
    const out = [];
    for (const p of parts) {
      const last = out.length - 1;
      if (last >= 0 && (out[last].length < 60 || out[last].length + p.length < 180) && out.length > 1) out[last] += p;
      else out.push(p);
    }
    return out.map((c) => c.trim()).filter(Boolean);
  }

  async function fetchSpeech(text) {
    const res = await fetch(hubUrl() + '/voice/speak', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token()}` },
      body: JSON.stringify({ text }),
    });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try { msg = (await res.json()).message || msg; } catch { /* audio error */ }
      throw new Error(msg);
    }
    return URL.createObjectURL(await res.blob());
  }

  function playUrl(url, run) {
    return new Promise((resolve) => {
      if (run !== speakRun) return resolve();
      const done = () => { player.onended = player.onerror = player.onpause = null; resolve(); };
      player.onended = done;
      player.onerror = done;
      player.onpause = done;
      player.src = url;
      player.play().catch(done);
    });
  }

  async function speak(text) {
    if (!voiceOn || !text) return;
    stopSpeaking();
    const run = ++speakRun;
    stopBtn.hidden = false;
    const pieces = chunks(text);
    let next = fetchSpeech(pieces[0]);
    try {
      for (let i = 0; i < pieces.length && run === speakRun; i++) {
        const url = await next;
        if (i + 1 < pieces.length) next = fetchSpeech(pieces[i + 1]); // make the next while this one plays
        await playUrl(url, run);
        URL.revokeObjectURL(url);
      }
    } catch (err) {
      if (run === speakRun) setStatus(`Couldn't speak: ${unreachable(err)}`, 'bad');
    } finally {
      if (run === speakRun) stopBtn.hidden = true;
    }
  }

  let recording = null; // { recorder, stream, ctx, timer }

  function pickMime() {
    for (const t of ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus']) {
      if (window.MediaRecorder && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) return t;
    }
    return '';
  }

  function setMic(state) {
    micBtn.classList.toggle('listening', state === 'listening');
    micBtn.classList.toggle('working', state === 'working');
    micBtn.setAttribute('aria-label', state === 'listening' ? 'Stop listening' : state === 'working' ? 'Working out what you said' : 'Talk');
    micBtn.disabled = state === 'working';
  }

  async function startListening() {
    if (!window.isSecureContext || !navigator.mediaDevices || !window.MediaRecorder) {
      addMessage('hub', 'The browser only allows the microphone on a secure page. Open the hub through its Tailscale https://… address (or at http://localhost:8787 on the Mini itself).', { extraClass: 'error' });
      return;
    }
    if (!hubUrl() || !token()) { openSettings(); return; }
    stopSpeaking();
    unlockAudio();
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch {
      addMessage('hub', 'Microphone access was blocked. Allow it for this page in the browser settings, then try again.', { extraClass: 'error' });
      return;
    }
    const mimeType = pickMime();
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const parts = [];
    recorder.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    recorder.onstop = () => finishListening(parts, recorder.mimeType || mimeType || 'audio/webm');

    // Stop by itself after ~1.5 s of quiet once you've started talking (or 8 s of nothing at all).
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    const started = Date.now();
    let heard = false;
    let quietSince = Date.now();
    const timer = setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      const loud = Math.sqrt(sum / buf.length) > 0.02;
      const now = Date.now();
      if (loud) { heard = true; quietSince = now; }
      if ((heard && now - quietSince > 1500) || (!heard && now - started > 8000) || now - started > 60000) stopListening();
    }, 100);

    recording = { recorder, stream, ctx, timer };
    recorder.start(250);
    setMic('listening');
  }

  function stopListening() {
    if (!recording) return;
    const { recorder, stream, ctx, timer } = recording;
    recording = null;
    clearInterval(timer);
    ctx.close().catch(() => {});
    stream.getTracks().forEach((t) => t.stop());
    if (recorder.state !== 'inactive') recorder.stop();
    setMic('working');
  }

  async function finishListening(parts, mimeType) {
    try {
      const blob = new Blob(parts, { type: mimeType });
      if (blob.size < 2000) { setMic('idle'); return; } // nothing recorded
      const res = await fetch(hubUrl() + '/voice/transcribe', {
        method: 'POST',
        headers: { 'content-type': mimeType.split(';')[0], authorization: `Bearer ${token()}` },
        body: blob,
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.message || `HTTP ${res.status}`);
      setMic('idle');
      if (!body.text) { setStatus("Didn't catch that. Tap Talk and try again.", 'bad'); return; }
      await sendText(body.text, { spoken: true });
    } catch (err) {
      setMic('idle');
      addMessage('hub', `Voice didn't work: ${unreachable(err)}`, { extraClass: 'error' });
    }
  }

  micBtn.addEventListener('click', () => (recording ? stopListening() : startListening()));
  $('playBriefing').addEventListener('click', () => {
    unlockAudio();
    speak($('briefingText').textContent);
  });

  // ---------- routine (phone signals) ----------
  // What the iPhone's Shortcuts automations have sent, and the habits counted from it.

  const routineDialog = $('routineDialog');
  const signalWhen = (iso) => new Date(iso).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  const signalText = (s) => (s.value !== undefined ? `${s.type} ${s.value.toLocaleString()}${s.type === 'sleep' ? ' h' : ''}` : `${s.type}${s.label ? ' ' + s.label : ''}`);

  async function loadRoutine() {
    $('routineNote').textContent = 'Loading…';
    $('setupUrl').textContent = `${hubUrl()}/signals`;
    try {
      const [r, s] = await Promise.all([call('/routine'), call('/signals?days=14')]);
      $('routineNote').textContent = r.signals
        ? `${r.signals} ${r.signals === 1 ? 'signal' : 'signals'} in the last ${r.weeks} weeks${r.since ? `, since ${new Date(r.since).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : ''}.`
        : 'Nothing yet. Set up your iPhone below; habits appear after about two weeks.';
      $('routineSetup').open = !r.signals;
      $('routineTodayBox').hidden = !r.today.length;
      $('routineToday').replaceChildren(...r.today.map((l) => el('li', {}, l)));
      $('routineHabits').replaceChildren(...(r.habits.length ? r.habits.map((h) => el('li', {},
        el('span', { className: 'fact-text' }, `${h.what[0].toUpperCase()}${h.what.slice(1)} around ${clockText(h.minutes)}, ${dayWords(h.days)}`,
          el('span', { className: 'tag' }, `${h.seen} of ${h.outOf} times${h.spread ? ` · usually within ${h.spread} min` : ''}`)),
        el('span', { className: 'actions' }, el('button', { type: 'button', className: 'ghost small', onclick: async () => {
          await call('/routine/forget', { method: 'POST', body: JSON.stringify({ id: h.id }) });
          loadRoutine();
        } }, 'Forget')),
      )) : [el('li', { className: 'hint' }, r.signals ? 'Not enough repeats yet.' : 'None yet.')]));
      $('routineTrendsBox').hidden = !r.trends.length;
      $('routineTrends').replaceChildren(...r.trends.map((l) => el('li', {}, l)));
      $('routineSignals').replaceChildren(...(s.signals.length ? s.signals.slice(0, 40).map((x) => el('li', {},
        el('span', { className: 'fact-text' }, signalText(x), el('span', { className: 'tag' }, signalWhen(x.at))),
        el('span', { className: 'actions' }, el('button', { type: 'button', className: 'ghost small danger', 'aria-label': 'Delete this signal', onclick: async () => {
          await call(`/signals/${x.id}`, { method: 'DELETE' });
          loadRoutine();
        } }, 'Delete')),
      )) : [el('li', { className: 'hint' }, 'No signals in the last 14 days.')]));
    } catch (err) {
      $('routineNote').textContent = unreachable(err);
    }
  }
  const clockText = (m) => { const h = Math.floor((m % 1440) / 60); return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`; };
  const dayWords = (days) => { const j = days.join(','); return j === 'mon,tue,wed,thu,fri' ? 'weekdays' : j === 'sun,sat' ? 'weekends' : days.length === 7 ? 'every day' : days.map((d) => d[0].toUpperCase() + d.slice(1)).join(', '); };

  $('openRoutine').addEventListener('click', () => {
    if (!hubUrl() || !token()) { openSettings(); return; }
    routineDialog.showModal();
    loadRoutine();
  });
  $('closeRoutine').addEventListener('click', () => routineDialog.close());
  $('signalTest').addEventListener('click', async () => {
    try {
      const r = await call('/signals', { method: 'POST', body: JSON.stringify({ signal: 'test' }) });
      $('routineNote').textContent = r.message;
    } catch (err) {
      $('routineNote').textContent = unreachable(err);
    }
  });
  $('signalsClear').addEventListener('click', async () => {
    if (!confirm('Delete every signal your phone has sent? The habits learned from them go too. This cannot be undone.')) return;
    await call('/signals', { method: 'DELETE' }).catch((err) => { $('routineNote').textContent = unreachable(err); });
    loadRoutine();
  });
  $('copyToken').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(`Bearer ${token()}`);
      $('copyToken').textContent = 'Copied';
      setTimeout(() => { $('copyToken').textContent = 'Copy “Bearer + token”'; }, 2000);
    } catch {
      $('copyToken').textContent = 'Couldn’t copy';
    }
  });

  // ---------- health (Stage 9) ----------

  function renderHealth(checks) {
    const icon = { ok: '✓', warn: '!', bad: '✕' };
    $('healthList').replaceChildren(...checks.map((c) =>
      el('li', { className: c.level },
        el('span', { className: 'health-icon', 'aria-hidden': 'true' }, icon[c.level]),
        el('div', {}, el('strong', {}, c.title), el('p', {}, c.detail), c.fix ? el('p', { className: 'fix' }, c.fix) : null),
      )));
    const n = checks.filter((c) => c.level !== 'ok').length;
    $('healthBadge').textContent = n ? String(n) : '';
    $('healthBadge').hidden = !n;
  }

  $('openHealth').addEventListener('click', async () => {
    if (!hubUrl() || !token()) { openSettings(); return; }
    $('healthNote').textContent = 'Checking…';
    $('healthDialog').showModal();
    try {
      const r = await call('/health/details');
      renderHealth(r.checks);
      $('healthNote').textContent = '';
    } catch (err) { $('healthNote').textContent = unreachable(err); }
  });
  $('closeHealth').addEventListener('click', () => $('healthDialog').close());
  $('backupNow').addEventListener('click', async () => {
    $('backupNow').disabled = true;
    $('healthNote').textContent = 'Backing up…';
    try {
      const r = await call('/backup', { method: 'POST' });
      renderHealth(r.checks);
      $('healthNote').textContent = `Done: ${r.name} (${Math.max(1, Math.round(r.bytes / 1024))} KB, encrypted).`;
    } catch (err) { $('healthNote').textContent = unreachable(err); }
    $('backupNow').disabled = false;
  });

  // ---------- memory view ----------

  function topicSelect(selected) {
    const sel = el('select', { 'aria-label': 'Topic' });
    for (const t of topicsCache) sel.append(el('option', { value: t, selected: t === selected }, t));
    return sel;
  }

  function showMemoryError(msg) {
    const p = $('memoryError');
    p.textContent = msg || '';
    p.hidden = !msg;
  }

  async function memoryAction(fn) {
    showMemoryError('');
    try {
      await fn();
      await renderMemory();
      checkConnection();
    } catch (err) {
      showMemoryError(unreachable(err));
    }
  }

  function factRow(f) {
    const text = el('span', { className: 'fact-text' }, f.text);
    const label = (f.origin === 'stated' ? 'you said' : f.confirmed ? 'inferred · confirmed' : 'inferred') + (f.local ? ' · private' : '');
    const li = el('li', {}, text, el('span', { className: 'tag' }, `${label} · ${f.date}`));
    const actions = el('span', { className: 'actions' });
    actions.append(
      el('button', {
        type: 'button', className: 'ghost small',
        onclick: () => {
          const edit = el('input', { value: f.text });
          const sel = topicSelect(f.topic);
          const save = el('button', { type: 'button', className: 'small', onclick: () => memoryAction(() => call(`/memory/${f.id}`, { method: 'PATCH', body: JSON.stringify({ text: edit.value, topic: sel.value }) })) }, 'Save');
          const cancel = el('button', { type: 'button', className: 'ghost small', onclick: () => renderMemory() }, 'Cancel');
          li.replaceChildren(el('div', { className: 'edit-row' }, edit, sel, save, cancel));
          edit.focus();
        },
      }, 'Edit'),
      el('button', {
        type: 'button', className: 'ghost small',
        title: f.local ? 'Allow this fact to be sent to the big model' : 'Only ever show this fact to the local model',
        onclick: () => memoryAction(() => call(`/memory/${f.id}`, { method: 'PATCH', body: JSON.stringify({ local: !f.local }) })),
      }, f.local ? 'Make shareable' : 'Make private'),
      el('button', {
        type: 'button', className: 'ghost small danger',
        onclick: () => { if (confirm(`Delete this fact?\n\n${f.text}`)) memoryAction(() => call(`/memory/${f.id}`, { method: 'DELETE' })); },
      }, 'Delete'),
    );
    li.append(actions);
    return li;
  }

  async function renderMemory() {
    const m = await call('/memory');
    topicsCache = m.suggestedTopics;

    const addTopic = $('addTopic');
    const current = addTopic.value;
    addTopic.replaceChildren(el('option', { value: '' }, 'auto topic'), ...topicsCache.map((t) => el('option', { value: t, selected: t === current }, t)));


    const topics = $('topics');
    topics.replaceChildren();
    const names = Object.keys(m.topics).filter((t) => m.topics[t].length);
    if (!names.length) topics.append(el('p', { className: 'hint' }, 'Nothing yet. Just chat: the hub saves what’s worth keeping when the chat goes quiet. You can also add a fact above.'));
    for (const t of names) {
      topics.append(el('h4', {}, `${t} (${m.topics[t].length})`), el('ul', { className: 'facts' }, ...m.topics[t].map(factRow)));
    }
  }

  $('openMemory').addEventListener('click', async () => {
    if (!hubUrl() || !token()) { openSettings(); return; }
    showMemoryError('');
    memoryDialog.showModal();
    try { await renderMemory(); } catch (err) { showMemoryError(unreachable(err)); }
  });
  $('closeMemory').addEventListener('click', () => memoryDialog.close());

  $('addFact').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = $('addText').value.trim();
    if (!text) return;
    memoryAction(async () => {
      await call('/memory', { method: 'POST', body: JSON.stringify({ text, topic: $('addTopic').value || undefined }) });
      $('addText').value = '';
    });
  });

  // ---------- morning briefing ----------

  const card = $('briefingCard');

  function showBriefing(b, today) {
    if (!b) {
      $('briefingTitle').textContent = 'Morning briefing';
      $('briefingText').textContent = 'No briefing yet. Tap Refresh to make one now.';
      $('briefingMeta').textContent = '';
    } else {
      const day = new Date(b.createdAt).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
      $('briefingTitle').textContent = b.date === today ? 'This morning' : `Briefing from ${day}`;
      $('briefingText').textContent = b.text; // plain text, never HTML
      const when = new Date(b.createdAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
      $('briefingMeta').textContent = `made at ${when} by ${b.composedBy === 'template' ? 'the plain template' : b.composedBy}` +
        (b.problems && b.problems.length ? ` · problems: ${b.problems.join('; ')}` : '');
    }
    card.dataset.date = b ? b.date : '';
    card.hidden = false;
  }

  async function loadBriefing(force) {
    if (!hubUrl() || !token()) return;
    try {
      const r = await call('/briefing');
      const dismissed = store.get('briefingHidden') === (r.briefing && r.briefing.date);
      if (force || (r.briefing && r.briefing.date === r.today && !dismissed)) showBriefing(r.briefing, r.today);
    } catch { /* the chat still works without it */ }
  }

  $('openBriefing').addEventListener('click', () => loadBriefing(true));
  $('hideBriefing').addEventListener('click', () => {
    card.hidden = true;
    store.set('briefingHidden', card.dataset.date || '');
  });
  $('refreshBriefing').addEventListener('click', async () => {
    $('briefingText').textContent = 'Making a fresh briefing (weather, calendar, pending)… this takes a little while.';
    $('briefingMeta').textContent = '';
    try {
      const b = await call('/briefing', { method: 'POST' });
      showBriefing(b, b.date);
    } catch (err) {
      $('briefingText').textContent = unreachable(err);
    }
  });

  // A small, read-only handle for map.js (same page, same token). Nothing else is exposed.
  window.AIHub = Object.freeze({ call, el, unreachable, ready: () => !!(hubUrl() && token()), openSettings, refreshStatus: () => checkConnection() });

  checkConnection(); // also loads today's briefing once connected
  if (!hubUrl() || !token()) openSettings();
})();
