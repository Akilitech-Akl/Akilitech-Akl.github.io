'use strict';
/* Tuko : interface et logique de l'application */
(() => {
  const $ = s => document.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const icon = (id, cls) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); if (cls) s.setAttribute('class', cls); const u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', '#' + id); s.appendChild(u); return s; };
  const rid = () => Net.hex(crypto.getRandomValues(new Uint8Array(12)));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const APP = window.TukoAndroid || null; // présent dans l'application Android
  if (APP) { const l = document.getElementById('apk-link'); if (l) l.remove(); }

  const S = { me: null, contacts: {}, chats: {}, open: null, localPeer: null, since: 0 };
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} },
    del(k) { try { localStorage.removeItem(k); } catch (_) {} },
  };

  /* ───────── navigation ───────── */
  const stack = [];
  const views = ['auth', 'home', 'chat', 'new', 'group', 'me', 'near'];
  function showOnly(v) { views.forEach(x => $('#v-' + x).classList.toggle('hidden', x !== v)); }
  function go(v) { stack.push(v); history.pushState({ v }, ''); showOnly(v); }
  function reset(v) { stack.length = 0; stack.push(v); history.replaceState({ v }, ''); showOnly(v); }
  window.addEventListener('popstate', () => {
    if (stack.length <= 1) { history.pushState({}, ''); return; }
    const left = stack.pop();
    if (left === 'chat') { S.open = null; renderChats(); }
    if (left === 'near') QR.stop();
    closeSheet();
    showOnly(stack[stack.length - 1]);
  });
  document.querySelectorAll('[data-back]').forEach(b => b.addEventListener('click', () => history.back()));

  let toastT = 0;
  function toast(t) { const e = $('#toast'); e.textContent = t; e.classList.remove('hidden'); clearTimeout(toastT); toastT = setTimeout(() => e.classList.add('hidden'), 3200); }
  function openSheet(title, body) { $('#sheet-title').textContent = title; const b = $('#sheet-body'); b.innerHTML = ''; b.appendChild(body); $('#sheet').classList.remove('hidden'); }
  function closeSheet() { $('#sheet').classList.add('hidden'); QR.stop(); }
  $('#sheet-x').onclick = closeSheet;
  $('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });
  $('#viewer').onclick = () => $('#viewer').classList.add('hidden');

  /* ───────── utilitaires d'affichage ───────── */
  const COLORS = ['#2f7f6f', '#7a5c9e', '#a0603a', '#3a6ea0', '#8a4a5f', '#5f7d3a', '#3d8a8f', '#9b7a2f'];
  function avatar(name, key, group) {
    const a = el('div', 'av');
    let h = 0; for (const c of key || name || '') h = (h * 31 + c.charCodeAt(0)) >>> 0;
    a.style.background = COLORS[h % COLORS.length];
    if (group) a.appendChild(icon('i-group'));
    else a.textContent = (name || '?').trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
    return a;
  }
  const hm = ts => new Date(ts).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  function dayLabel(ts) {
    const d = new Date(ts), t = new Date(); t.setHours(0, 0, 0, 0);
    const diff = Math.round((t - new Date(d).setHours(0, 0, 0, 0)) / 864e5);
    if (diff === 0) return "Aujourd'hui";
    if (diff === 1) return 'Hier';
    return d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  }
  function shortTime(ts) {
    if (!ts) return '';
    const d = new Date(ts), t = new Date();
    if (d.toDateString() === t.toDateString()) return hm(ts);
    return d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
  }
  const contactName = pub => pub === S.me.pub ? 'Moi' : (S.contacts[pub] && S.contacts[pub].name) || 'Contact';
  const otherOf = chat => chat.members.find(m => m !== S.me.pub) || S.me.pub;
  const chatTitle = chat => chat.type === 'group' ? (chat.name || 'Groupe') : contactName(otherOf(chat));
  const preview = m => m.type === 'image' ? 'Photo' : m.type === 'audio' ? 'Message vocal' : (m.text || '');

  /* ───────── enregistrement ───────── */
  const saveContacts = () => DB.put('kv', S.contacts, 'contacts');
  const saveChats = () => DB.put('kv', S.chats, 'chats');
  function ensureContact(pub, info) {
    if (!pub || pub === S.me.pub) return;
    const c = S.contacts[pub] || { pub };
    let changed = !S.contacts[pub];
    if (info && info.name && info.name !== c.name) { c.name = info.name; changed = true; }
    if (info && info.user && info.user !== c.user) { c.user = info.user; changed = true; }
    S.contacts[pub] = c;
    if (changed) saveContacts();
  }
  const dmId = a => 'd' + [a, S.me.pub].sort().join('');
  function ensureDM(pub) {
    const id = dmId(pub);
    if (!S.chats[id]) { S.chats[id] = { id, type: 'dm', members: [S.me.pub, pub], last: null, unread: 0 }; saveChats(); }
    return S.chats[id];
  }

  /* ───────── compte ───────── */
  document.querySelectorAll('.tab').forEach(t => t.onclick = () => {
    document.querySelectorAll('.tab').forEach(x => x.classList.toggle('on', x === t));
    $('#f-login').classList.toggle('hidden', t.dataset.tab !== 'login');
    $('#f-signup').classList.toggle('hidden', t.dataset.tab !== 'signup');
    $('#auth-msg').textContent = '';
  });
  function authMsg(t, ok) { const m = $('#auth-msg'); m.textContent = t; m.classList.toggle('ok', !!ok); }
  async function busy(form, fn) {
    const b = form.querySelector('button[type=submit]'), label = b.textContent;
    b.disabled = true; b.textContent = 'Patientez…';
    try { await fn(); } catch (e) { authMsg(e.message || String(e)); } finally { b.disabled = false; b.textContent = label; }
  }
  $('#f-signup').onsubmit = e => {
    e.preventDefault();
    const f = e.target;
    busy(f, async () => {
      const name = f.name.value.trim(), user = Net.normUser(f.user.value), phone = f.phone.value.trim(), pass = f.pass.value;
      if (!/^[a-z0-9_.-]{3,24}$/.test(user)) throw new Error('Identifiant : 3 à 24 lettres ou chiffres, sans espace.');
      if (pass.length < 8) throw new Error('Mot de passe trop court (8 caractères minimum).');
      if (pass !== f.pass2.value) throw new Error('Les deux mots de passe ne sont pas identiques.');
      if (!navigator.onLine) throw new Error('Il faut internet pour créer le compte (une seule fois).');
      authMsg('Vérification de l’identifiant…', true);
      if (await Net.findUser(user)) throw new Error('Cet identifiant est déjà pris. Choisissez-en un autre.');
      let phoneHash = '';
      if (phone) {
        const p = Net.normPhone(phone);
        if (p.replace(/\D/g, '').length < 8) throw new Error('Numéro de téléphone incomplet.');
        if (await Net.findPhone(p)) throw new Error('Ce numéro est déjà utilisé par un autre compte.');
        phoneHash = await Net.sha('tuko/phone/' + p);
      }
      authMsg('Création du compte sécurisé…', true);
      const sk = Net.hex(await Net.deriveSecret(user, pass));
      const pub = Net.setMe(sk);
      const acc = { sk, pub, name, user, phone: phone ? Net.normPhone(phone) : '', phoneHash, since: Math.floor(Date.now() / 1000), dirAt: 0 };
      for (const ev of Net.directoryEvents(acc)) await Net.publish(ev);
      acc.dirAt = Date.now();
      await startSession(acc);
    });
  };
  $('#f-login').onsubmit = e => {
    e.preventDefault();
    const f = e.target;
    busy(f, async () => {
      const user = Net.normUser(f.user.value), pass = f.pass.value;
      authMsg('Connexion…', true);
      const sk = Net.hex(await Net.deriveSecret(user, pass));
      const pub = Net.setMe(sk);
      const known = LS.get('tuko.known', {});
      let acc = known[user] && known[user].pub === pub ? known[user] : null;
      if (navigator.onLine) {
        const found = await Net.findUser(user);
        if (!found && !acc) throw new Error('Compte introuvable. Vérifiez l’identifiant ou créez un compte.');
        if (found && found.pub !== pub) throw new Error('Mot de passe incorrect.');
        const prof = (await Net.findPub(pub)) || found;
        acc = Object.assign({ since: Math.floor(Date.now() / 1000) }, acc || {}, { name: (prof && prof.name) || user, user });
      } else if (!acc) throw new Error('Pas d’internet : impossible de vérifier ce compte sur ce téléphone.');
      acc.sk = sk; acc.pub = pub;
      await startSession(acc);
    });
  };

  async function startSession(acc) {
    S.me = acc;
    Net.setMe(acc.sk);
    LS.set('tuko.account', acc);
    const known = LS.get('tuko.known', {});
    known[acc.user] = { pub: acc.pub, name: acc.name, user: acc.user, since: acc.since, phoneHash: acc.phoneHash, phone: acc.phone };
    LS.set('tuko.known', known);
    DB.use(acc.pub);
    S.contacts = (await DB.get('kv', 'contacts')) || {};
    S.chats = (await DB.get('kv', 'chats')) || {};
    S.since = (await DB.get('kv', 'since')) || 0;
    authMsg('');
    reset('home');
    renderChats();
    connect();
    flush();
    if (Date.now() - (acc.dirAt || 0) > 864e5 && navigator.onLine) {
      Promise.all(Net.directoryEvents(acc).map(ev => Net.publish(ev).catch(() => {})))
        .then(() => { acc.dirAt = Date.now(); LS.set('tuko.account', acc); });
    }
    handleInviteHash();
    if (APP) { setTimeout(() => { if (!APP.canNotify()) APP.askNotify(); }, 3000); APP.ready(); }
    else if ('Notification' in window && Notification.permission === 'default') setTimeout(askNotif, 4000);
  }

  /* ───────── réception ───────── */
  let saveSinceT = 0;
  function connect() {
    const since = S.since ? S.since - 3600 : 0;
    Net.listen(since, onPayload, () => retryMedia());
  }
  function bumpSince(ts) {
    if (ts > S.since) { S.since = ts; clearTimeout(saveSinceT); saveSinceT = setTimeout(() => DB.put('kv', S.since, 'since'), 1500); }
  }

  async function onPayload(p, ev) {
    bumpSince(ev.created_at);
    const from = ev.pubkey;
    if (p.k === 'msg') await receiveMsg(p, from, 'net');
    else if (p.k === 'ack' && from !== S.me.pub) await markStatus(p.ids || [], 'delivered');
    else if (p.k === 'read' && from !== S.me.pub) await markRead(p.chat, p.upto);
  }

  async function receiveMsg(p, from, via) {
    if (!p || !p.id || !p.chat) return;
    const mine = from === S.me.pub;
    const existing = await DB.get('msgs', p.id);
    if (existing) {
      if (mine && existing.status === 'pending') { existing.status = 'sent'; await DB.put('msgs', existing); refreshBubble(existing); }
      return;
    }
    // la discussion
    let chat = S.chats[p.chat];
    if (!chat) {
      if (p.g) chat = { id: p.chat, type: 'group', members: p.members || [], name: p.gname || 'Groupe', last: null, unread: 0 };
      else {
        const other = mine ? (p.members || []).find(m => m !== S.me.pub) : from;
        chat = ensureDM(other);
      }
      S.chats[chat.id] = chat;
    } else if (p.g) {
      if (Array.isArray(p.members) && p.members.length) chat.members = p.members;
      if (p.gname) chat.name = p.gname;
    }
    if (!mine) ensureContact(from, { name: p.fname, user: p.fuser });
    if (p.names) Object.entries(p.names).forEach(([pub, name]) => { if (!S.contacts[pub]) ensureContact(pub, { name }); });

    const m = { id: p.id, chat: chat.id, from, type: p.type || 'text', text: p.text || '', att: p.att || null, ts: p.ts || Date.now(), mine, status: mine ? 'sent' : 'recv', via };
    if (p.inline) {
      const blob = new Blob([Net.fromB64(p.inline)], { type: p.att && p.att.mime || 'application/octet-stream' });
      await DB.put('media', blob, m.id);
    }
    await DB.put('msgs', m);
    if (!chat.last || m.ts >= chat.last.ts) chat.last = { text: preview(m), ts: m.ts, from };
    const visible = S.open === chat.id && !document.hidden;
    if (!mine && !visible) chat.unread = (chat.unread || 0) + 1;
    saveChats();
    if (S.open === chat.id) appendMsg(m, true);
    renderChats();
    if (m.att && !p.inline) fetchMedia(m);
    if (!mine && m.type !== 'sys') {
      if (via === 'local') Local.send({ t: 'ack', id: m.id });
      else queueAck(from, m.id);
      if (!visible) notify(chat, m);
      else sendRead(chat);
    }
  }

  /* mises à jour d'état faites l'une après l'autre, et seulement vers l'avant */
  const RANK = { pending: 0, sent: 1, delivered: 2, read: 3 };
  let chain = Promise.resolve();
  const serial = fn => (chain = chain.then(fn, fn));
  function markStatus(ids, status) {
    return serial(async () => {
      for (const id of ids) {
        const m = await DB.get('msgs', id);
        if (!m || !m.mine || RANK[m.status] >= RANK[status]) continue;
        m.status = status;
        await DB.put('msgs', m);
        refreshBubble(m);
      }
    });
  }
  function markRead(chatId, upto) {
    if (!S.chats[chatId]) return;
    return serial(async () => {
      const list = await DB.byChat(chatId);
      for (const m of list) if (m.mine && m.ts <= upto && m.status !== 'read') { m.status = 'read'; await DB.put('msgs', m); refreshBubble(m); }
    });
  }

  /* accusés de réception, regroupés */
  const ackQ = new Map(); let ackT = 0;
  function queueAck(to, id) {
    if (!ackQ.has(to)) ackQ.set(to, []);
    ackQ.get(to).push(id);
    clearTimeout(ackT);
    ackT = setTimeout(() => {
      ackQ.forEach((ids, pub) => enqueue([Net.wrap(pub, { k: 'ack', ids })], null));
      ackQ.clear();
      flush();
    }, 1500);
  }
  function sendRead(chat) {
    if (!chat.lastIn || (chat.readSent || 0) >= chat.lastIn) return;
    chat.readSent = chat.lastIn;
    saveChats();
    chat.members.filter(m => m !== S.me.pub).forEach(pub => enqueue([Net.wrap(pub, { k: 'read', chat: chat.id, upto: chat.lastIn })], null));
    flush();
  }

  /* ───────── envoi (avec file d'attente hors ligne) ───────── */
  let order = 0, flushing = false;
  async function enqueue(evs, msgId) {
    for (const ev of evs) await DB.put('outbox', { id: ev.id, ev, msg: msgId, order: Date.now() * 1000 + (order++ % 1000) });
  }
  async function flush() {
    if (flushing || !S.me) return;
    flushing = true;
    try {
      const items = (await DB.all('outbox')).sort((a, b) => a.order - b.order);
      const failedMsgs = new Set();
      for (const it of items) {
        if (it.msg && failedMsgs.has(it.msg)) continue;
        try { await Net.publish(it.ev); await DB.del('outbox', it.id); if (items.length > 3) await sleep(120); }
        catch (_) { if (it.msg) failedMsgs.add(it.msg); if (!navigator.onLine) break; }
      }
      const left = await DB.all('outbox');
      const pendingMsgs = new Set(left.map(x => x.msg).filter(Boolean));
      for (const it of items) {
        if (!it.msg || pendingMsgs.has(it.msg)) continue;
        const m = await DB.get('msgs', it.msg);
        if (m && m.status === 'pending') { m.status = 'sent'; await DB.put('msgs', m); refreshBubble(m); }
      }
      $('#me-outbox').textContent = left.length;
    } finally { flushing = false; }
  }
  window.addEventListener('online', () => { Net.reconnect(); setTimeout(() => { connect(); flush(); retryMedia(); }, 800); });
  setInterval(() => { if (navigator.onLine) flush(); }, 20000);

  async function sendMsg(chat, { type = 'text', text = '', bytes = null, mime = '', dur = 0 }) {
    const id = rid(), ts = Date.now();
    const m = { id, chat: chat.id, from: S.me.pub, type, text, ts, mine: true, status: 'pending', via: 'net', att: null };
    let parts = null;
    if (bytes) {
      parts = Net.makeParts(bytes);
      m.att = { mime, dur, size: bytes.length, key: parts.key, ids: parts.ids };
      await DB.put('media', new Blob([bytes], { type: mime }), id);
    }
    await DB.put('msgs', m);
    chat.last = { text: preview(m), ts, from: S.me.pub };
    saveChats();
    if (S.open === chat.id) appendMsg(m, true);
    renderChats();

    const names = {};
    if (chat.type === 'group') chat.members.forEach(p => { names[p] = p === S.me.pub ? S.me.name : contactName(p); });
    const payload = { k: 'msg', id, chat: chat.id, g: chat.type === 'group', members: chat.members, gname: chat.name, names: chat.type === 'group' ? names : undefined,
      fname: S.me.name, fuser: S.me.user, type, text, att: m.att, ts };

    // Proximité : envoi direct si la liaison locale est ouverte avec cette personne
    if (chat.type === 'dm' && S.localPeer === otherOf(chat) && Local.isOpen()) {
      const local = Object.assign({}, payload);
      if (bytes) { const b64 = Net.toB64(bytes); if (b64.length < 200000) local.inline = b64; }
      if (!bytes || local.inline) { Local.send({ t: 'msg', p: local }); m.via = 'local'; m.status = 'sent'; await DB.put('msgs', m); refreshBubble(m); }
    }
    const targets = [...new Set([...chat.members, S.me.pub])];
    await enqueue([...(parts ? parts.evs : []), ...targets.map(t => Net.wrap(t, payload))], id);
    flush();
  }

  /* ───────── pièces jointes ───────── */
  const inflight = new Set();
  async function fetchMedia(m) {
    if (inflight.has(m.id) || !navigator.onLine) return;
    if (await DB.get('media', m.id)) return;
    inflight.add(m.id);
    try {
      const bytes = await Net.fetchParts(m.att);
      if (bytes) { await DB.put('media', new Blob([bytes], { type: m.att.mime }), m.id); refreshBubble(m); }
    } catch (_) {} finally { inflight.delete(m.id); }
  }
  async function retryMedia() {
    if (!S.me) return;
    const all = await DB.all('msgs');
    for (const m of all.filter(x => x.att).slice(-40)) if (!(await DB.get('media', m.id))) fetchMedia(m);
  }

  /* ───────── liste des discussions ───────── */
  function renderChats() {
    if (!S.me) return;
    const ul = $('#chats'); ul.innerHTML = '';
    const list = Object.values(S.chats).filter(c => c.last || c.type === 'group').sort((a, b) => ((b.last && b.last.ts) || 0) - ((a.last && a.last.ts) || 0));
    $('#empty').classList.toggle('hidden', list.length > 0);
    for (const c of list) {
      const li = el('li', 'item');
      li.appendChild(avatar(chatTitle(c), c.type === 'group' ? c.id : otherOf(c), c.type === 'group'));
      const meta = el('div', 'meta'), top = el('div', 'top');
      top.appendChild(el('span', 'name', chatTitle(c)));
      top.appendChild(el('span', 'time', shortTime(c.last && c.last.ts)));
      const last = el('div', 'last');
      const who = c.last && c.last.from === S.me.pub ? 'Vous : ' : (c.type === 'group' && c.last ? contactName(c.last.from).split(' ')[0] + ' : ' : '');
      last.appendChild(el('span', 'grow', c.last ? who + c.last.text : 'Nouveau groupe'));
      if (c.unread) last.appendChild(el('span', 'badge', String(c.unread)));
      meta.append(top, last);
      li.appendChild(meta);
      li.onclick = () => openChat(c.id);
      ul.appendChild(li);
    }
    const total = list.reduce((n, c) => n + (c.unread || 0), 0);
    document.title = total ? `(${total}) Tuko` : 'Tuko';
    if (navigator.setAppBadge) (total ? navigator.setAppBadge(total) : navigator.clearAppBadge()).catch(() => {});
  }

  /* ───────── écran discussion ───────── */
  let lastDay = '';
  async function openChat(id, replace) {
    const chat = S.chats[id];
    if (!chat) return;
    S.open = id;
    chat.unread = 0;
    saveChats();
    $('#c-name').textContent = chatTitle(chat);
    updateSub();
    const box = $('#msgs'); box.innerHTML = ''; lastDay = '';
    if (replace && stack[stack.length - 1] !== 'chat') { stack[stack.length - 1] = 'chat'; history.replaceState({ v: 'chat' }, ''); showOnly('chat'); }
    else if (stack[stack.length - 1] !== 'chat') go('chat');
    const list = (await DB.byChat(id)).sort((a, b) => a.ts - b.ts);
    list.forEach(m => appendMsg(m, false));
    const lastIn = list.filter(m => !m.mine).pop();
    if (lastIn) { chat.lastIn = Math.max(chat.lastIn || 0, lastIn.ts); sendRead(chat); }
    box.scrollTop = box.scrollHeight;
    renderChats();
  }
  function updateSub() {
    const chat = S.chats[S.open];
    if (!chat) return;
    let sub = '';
    if (chat.type === 'group') sub = chat.members.map(contactName).join(', ');
    else {
      const o = otherOf(chat), c = S.contacts[o];
      sub = S.localPeer === o && Local.isOpen() ? 'Liaison de proximité active' : (c && c.user ? '@' + c.user : '');
    }
    $('#c-sub').textContent = sub;
  }
  function statusIcon(m) {
    const s = el('span', m.status === 'read' ? 'read' : '');
    if (m.status === 'pending') s.appendChild(icon('i-clock'));
    else if (m.status === 'sent') s.appendChild(icon('i-check'));
    else { const a = icon('i-check'), b = icon('i-check'); b.style.marginLeft = '-9px'; s.append(a, b); }
    s.style.display = 'inline-flex';
    return s;
  }
  function bubble(m) {
    const chat = S.chats[m.chat];
    if (m.type === 'sys') { const d = el('div', 'day', m.text); d.dataset.id = m.id; return d; }
    const b = el('div', 'b' + (m.mine ? ' mine' : ''));
    b.dataset.id = m.id;
    if (!m.mine && chat && chat.type === 'group') b.appendChild(el('div', 'from', contactName(m.from)));
    if (m.type === 'image' || m.type === 'audio') {
      const holder = el('div', 'loading', m.type === 'image' ? 'Photo en cours de chargement…' : 'Vocal en cours de chargement…');
      b.appendChild(holder);
      DB.get('media', m.id).then(blob => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        let node;
        if (m.type === 'image') { node = el('img'); node.src = url; node.alt = 'Photo'; node.onclick = () => { $('#viewer img').src = url; $('#viewer').classList.remove('hidden'); }; }
        else { node = el('audio'); node.controls = true; node.preload = 'metadata'; node.src = url; }
        holder.replaceWith(node);
      });
    }
    if (m.text) b.appendChild(el('div', 'txt', m.text));
    const foot = el('div', 'foot');
    if (m.via === 'local') foot.appendChild(el('span', 'via', 'proximité'));
    foot.appendChild(el('span', '', hm(m.ts)));
    if (m.mine) foot.appendChild(statusIcon(m));
    b.appendChild(foot);
    return b;
  }
  function appendMsg(m, scroll) {
    const box = $('#msgs');
    if (box.querySelector(`[data-id="${m.id}"]`)) return;
    const d = dayLabel(m.ts);
    if (d !== lastDay) { box.appendChild(el('div', 'day', d)); lastDay = d; }
    box.appendChild(bubble(m));
    if (!m.mine) { const c = S.chats[m.chat]; if (c) { c.lastIn = Math.max(c.lastIn || 0, m.ts); } }
    if (scroll) {
      const near = box.scrollHeight - box.scrollTop - box.clientHeight < 300;
      if (near || m.mine) requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; });
    }
  }
  function refreshBubble(m) {
    if (S.open !== m.chat) return;
    const old = $('#msgs').querySelector(`[data-id="${m.id}"]`);
    if (old) old.replaceWith(bubble(m));
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && S.open && S.chats[S.open]) { S.chats[S.open].unread = 0; saveChats(); renderChats(); sendRead(S.chats[S.open]); }
  });

  /* composer */
  const ta = $('#text');
  function syncComposer() {
    ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 130) + 'px'; ta.style.overflowY = ta.scrollHeight > 130 ? 'auto' : 'hidden';
    const has = ta.value.trim().length > 0;
    $('#b-send').classList.toggle('hidden', !has);
    $('#b-mic').classList.toggle('hidden', has);
  }
  ta.addEventListener('input', syncComposer);
  ta.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && matchMedia('(pointer:fine)').matches) { e.preventDefault(); $('#composer').requestSubmit(); }
  });
  $('#composer').onsubmit = e => {
    e.preventDefault();
    const text = ta.value.trim();
    if (!text || !S.open) return;
    ta.value = ''; syncComposer(); ta.focus();
    sendMsg(S.chats[S.open], { type: 'text', text });
  };

  /* photos */
  $('#b-img').onclick = () => $('#file').click();
  $('#file').onchange = async e => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file || !S.open) return;
    try {
      toast('Préparation de la photo…');
      const bytes = await shrinkImage(file);
      await sendMsg(S.chats[S.open], { type: 'image', bytes, mime: 'image/jpeg' });
    } catch (_) { toast("Impossible d'ouvrir cette image."); }
  };
  async function shrinkImage(file) {
    const url = URL.createObjectURL(file);
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    let max = 1280, q = 0.72, blob;
    for (let tries = 0; tries < 4; tries++) {
      const r = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * r); c.height = Math.round(img.naturalHeight * r);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      blob = await new Promise(res => c.toBlob(res, 'image/jpeg', q));
      if (blob.size < 260000) break;
      max = Math.round(max * 0.8); q -= 0.1;
    }
    URL.revokeObjectURL(url);
    return new Uint8Array(await blob.arrayBuffer());
  }

  /* messages vocaux */
  let rec = null, recChunks = [], recStart = 0, recTimer = 0, recCancel = false;
  $('#b-mic').onclick = async () => {
    if (!window.MediaRecorder) return toast("L'enregistrement n'est pas pris en charge sur ce téléphone.");
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch (_) { return toast('Autorisez le micro pour envoyer un vocal.'); }
    const types = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm'];
    const mimeType = types.find(t => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || '';
    rec = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 24000 } : { audioBitsPerSecond: 24000 });
    recChunks = []; recCancel = false; recStart = Date.now();
    rec.ondataavailable = e => e.data.size && recChunks.push(e.data);
    rec.onstop = async () => {
      stream.getTracks().forEach(t => t.stop());
      clearInterval(recTimer);
      $('#rec').classList.add('hidden'); $('#composer').classList.remove('hidden');
      if (recCancel || !S.open) return;
      const dur = Math.round((Date.now() - recStart) / 1000);
      if (dur < 1) return toast('Vocal trop court.');
      const blob = new Blob(recChunks, { type: (rec.mimeType || 'audio/webm').split(';')[0] });
      await sendMsg(S.chats[S.open], { type: 'audio', bytes: new Uint8Array(await blob.arrayBuffer()), mime: blob.type, dur });
    };
    rec.start(1000);
    $('#composer').classList.add('hidden'); $('#rec').classList.remove('hidden');
    $('#rec-time').textContent = '0:00';
    recTimer = setInterval(() => {
      const s = Math.floor((Date.now() - recStart) / 1000);
      $('#rec-time').textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
      if (s >= 120) rec.stop();
    }, 250);
  };
  $('#rec-send').onclick = () => rec && rec.state !== 'inactive' && rec.stop();
  $('#rec-cancel').onclick = () => { recCancel = true; rec && rec.state !== 'inactive' && rec.stop(); };

  /* ───────── nouvelle discussion, contacts ───────── */
  $('#b-new').onclick = () => { renderContacts(); $('#find-msg').textContent = ''; go('new'); };
  function renderContacts() {
    const ul = $('#contacts'); ul.innerHTML = '';
    const list = Object.values(S.contacts).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    if (!list.length) ul.appendChild(el('li', 'muted small', 'Vos contacts apparaîtront ici.'));
    for (const c of list) {
      const li = el('li', 'item');
      li.appendChild(avatar(c.name, c.pub));
      const meta = el('div', 'meta');
      meta.append(el('div', 'name', c.name || 'Contact'), el('div', 'last', c.user ? '@' + c.user : ''));
      li.appendChild(meta);
      li.onclick = () => openChat(ensureDM(c.pub).id, true);
      ul.appendChild(li);
    }
  }
  $('#f-find').onsubmit = async e => {
    e.preventDefault();
    const q = $('#find').value.trim(), msg = $('#find-msg');
    msg.classList.remove('ok');
    if (!navigator.onLine) { msg.textContent = 'Il faut internet pour chercher quelqu’un.'; return; }
    msg.textContent = 'Recherche…';
    try {
      let found = null;
      if (/^npub1/.test(q)) { const pub = Net.fromNpub(q); found = (await Net.findPub(pub)) || { pub, name: 'Contact' }; }
      else if (/^[+\d][\d\s.-]{5,}$/.test(q)) found = await Net.findPhone(q);
      else found = await Net.findUser(q);
      if (!found) { msg.textContent = 'Personne trouvée. Vérifiez l’identifiant ou le numéro : la personne doit avoir créé son compte Tuko.'; return; }
      if (found.pub === S.me.pub) { msg.textContent = "C'est vous."; return; }
      msg.textContent = '';
      ensureContact(found.pub, found);
      openChat(ensureDM(found.pub).id, true);
    } catch (_) { msg.textContent = 'Recherche impossible pour le moment. Réessayez.'; }
  };
  async function addByCode(code) {
    let pub = null;
    const m = /#add=(npub1[0-9a-z]+)/.exec(code) || /^(npub1[0-9a-z]+)$/.exec(code.trim());
    if (m) try { pub = Net.fromNpub(m[1]); } catch (_) {}
    if (!pub) return toast("Ce code n'est pas un code Tuko de contact.");
    if (pub === S.me.pub) return toast("C'est votre propre code.");
    ensureContact(pub, { name: (S.contacts[pub] && S.contacts[pub].name) || 'Contact' });
    if (navigator.onLine) Net.findPub(pub).then(info => { if (info) { ensureContact(pub, info); renderChats(); if (S.open) { $('#c-name').textContent = chatTitle(S.chats[S.open]); updateSub(); } } }).catch(() => {});
    closeSheet();
    openChat(ensureDM(pub).id, stack[stack.length - 1] === 'new');
  }
  const inviteLink = () => location.origin + location.pathname + '#add=' + Net.npub(S.me.pub);
  function handleInviteHash() {
    if (/#add=npub1/.test(location.hash)) { const h = location.hash; history.replaceState(history.state, '', location.pathname); addByCode(h); }
  }
  window.addEventListener('hashchange', () => S.me && handleInviteHash());
  $('#b-scan-contact').onclick = () => {
    const box = el('div');
    const v = el('video', 'scan'); v.muted = true;
    box.append(el('p', 'muted center', 'Visez le code QR de la personne.'), v);
    openSheet('Scanner un code', box);
    QR.scan(v, addByCode).catch(() => { closeSheet(); toast('Autorisez la caméra pour scanner.'); });
  };
  function showMyCode() {
    const box = el('div', 'center');
    const q = el('div', 'qr'); q.innerHTML = QR.svg(inviteLink());
    const b = el('button', 'btn wide', 'Partager mon lien');
    b.onclick = shareInvite;
    box.append(el('p', 'muted', 'Faites scanner ce code, ou envoyez votre lien.'), q, b);
    openSheet('Mon code Tuko', box);
  }
  $('#b-myqr').onclick = showMyCode;
  async function shareInvite() {
    const text = `Rejoins-moi sur Tuko, notre messagerie privée : ${inviteLink()}\nApplication Android : ${location.origin + location.pathname}android/`;
    if (APP) return APP.share(text);
    if (navigator.share) { try { await navigator.share({ title: 'Tuko', text }); return; } catch (_) { return; } }
    try { await navigator.clipboard.writeText(text); toast('Lien copié.'); } catch (_) { prompt('Copiez ce lien :', inviteLink()); }
  }

  /* groupes */
  $('#b-group').onclick = () => {
    const ul = $('#g-members'); ul.innerHTML = ''; $('#g-name').value = ''; $('#g-msg').textContent = '';
    const list = Object.values(S.contacts);
    if (!list.length) ul.appendChild(el('li', 'muted small', "Ajoutez d'abord des contacts."));
    for (const c of list) {
      const li = el('label', 'item');
      const cb = el('input'); cb.type = 'checkbox'; cb.value = c.pub;
      li.append(avatar(c.name, c.pub), el('div', 'meta name', c.name || 'Contact'), cb);
      ul.appendChild(li);
    }
    go('group');
  };
  $('#b-g-create').onclick = async () => {
    const name = $('#g-name').value.trim();
    const sel = [...document.querySelectorAll('#g-members input:checked')].map(i => i.value);
    if (!name) return ($('#g-msg').textContent = 'Donnez un nom au groupe.');
    if (!sel.length) return ($('#g-msg').textContent = 'Choisissez au moins une personne.');
    const chat = { id: 'g' + rid(), type: 'group', name, members: [S.me.pub, ...sel], last: null, unread: 0 };
    S.chats[chat.id] = chat; saveChats();
    history.back();
    setTimeout(async () => { await openChat(chat.id, true); sendMsg(chat, { type: 'sys', text: `${S.me.name} a créé le groupe « ${name} »` }); }, 60);
  };

  /* ───────── profil ───────── */
  $('#b-me').onclick = () => {
    const me = S.me;
    const av = $('#me-av'); av.replaceWith(Object.assign(avatar(me.name, me.pub), { id: 'me-av' })); $('#me-av').classList.add('big');
    $('#me-name').textContent = me.name;
    $('#me-user').textContent = '@' + me.user + (me.phone ? ' · ' + me.phone : '');
    $('#me-qr').innerHTML = QR.svg(inviteLink());
    $('#b-notif').textContent = notifOn() ? 'Activées' : 'Activer';
    updateNet();
    flush();
    go('me');
  };
  $('#b-share-link').onclick = shareInvite;
  $('#b-notif').onclick = askNotif;
  function notifOn() { return APP ? APP.canNotify() : 'Notification' in window && Notification.permission === 'granted'; }
  async function askNotif() {
    if (APP) { APP.askNotify(); setTimeout(() => { $('#b-notif').textContent = notifOn() ? 'Activées' : 'Activer'; }, 4000); return; }
    if (!('Notification' in window)) return toast('Notifications non prises en charge ici.');
    const r = await Notification.requestPermission();
    $('#b-notif').textContent = r === 'granted' ? 'Activées' : 'Activer';
  }
  window.tukoOpenChat = id => { if (S.me && S.chats[id]) openChat(id); };
  $('#b-logout').onclick = () => {
    if (!confirm('Se déconnecter ? Vous pourrez revenir avec votre identifiant et votre mot de passe.')) return;
    LS.del('tuko.account'); Local.close(); location.reload();
  };
  async function notify(chat, m) {
    const title = chat.type === 'group' ? `${chatTitle(chat)} · ${contactName(m.from)}` : contactName(m.from);
    if (APP) { try { APP.notify(title, preview(m), chat.id); } catch (_) {} return; }
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const opts = { body: preview(m), tag: chat.id, icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', data: { chat: chat.id }, renotify: true };
      if (reg) reg.showNotification(title, opts); else new Notification(title, opts);
    } catch (_) {}
  }
  if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.open && S.chats[e.data.open]) openChat(e.data.open); });

  /* état de la connexion */
  function updateNet() {
    if (!S.me) return;
    const n = Net.relayCount(), pill = $('#net-state');
    let t, cls;
    if (navigator.onLine && n > 0) { t = 'En ligne'; cls = 'on'; }
    else if (Local.isOpen()) { t = 'Proximité'; cls = 'on'; }
    else if (navigator.onLine) { t = 'Connexion…'; cls = ''; }
    else { t = 'Hors ligne'; cls = 'off'; }
    pill.textContent = t; pill.className = 'pill ' + cls;
    $('#me-net').textContent = navigator.onLine ? `${n} relais sur ${Net.RELAYS.length} connectés` : 'Pas d’internet (messages gardés et envoyés plus tard)';
  }
  setInterval(updateNet, 3000);
  window.addEventListener('offline', updateNet);

  /* ───────── proximité (sans internet) ───────── */
  let nearCode = '', nearRole = '';
  function nearReset() { $('#near-intro').classList.remove('hidden'); $('#near-step').classList.add('hidden'); $('#near-qr').innerHTML = ''; $('#near-video').classList.add('hidden'); $('#near-msg').textContent = ''; QR.stop(); }
  $('#b-near').onclick = () => { if (!Local.isOpen()) nearReset(); go('near'); };
  function nearShow(text, code) {
    $('#near-intro').classList.add('hidden'); $('#near-step').classList.remove('hidden');
    $('#near-text').textContent = text;
    nearCode = code || '';
    $('#near-qr').innerHTML = code ? QR.svg(code) : '';
    $('#b-near-copy').classList.toggle('hidden', !code);
    $('#b-near-scan').classList.toggle('hidden', nearRole !== 'host' || !code);
  }
  function nearMsg(t, ok) { const m = $('#near-msg'); m.textContent = t; m.classList.toggle('ok', !!ok); }
  $('#b-host').onclick = async () => {
    nearRole = 'host';
    nearShow('Préparation de la liaison…', '');
    try {
      const code = await Local.host();
      nearShow("Étape 1 : l'autre téléphone choisit « Je rejoins » et scanne ce code. Étape 2 : touchez « Scanner sa réponse ».", code);
    } catch (e) { nearMsg('Impossible de préparer la liaison : ' + e.message); }
  };
  $('#b-join').onclick = () => { nearRole = 'join'; nearShow("Visez le code QR affiché sur l'autre téléphone.", ''); startNearScan(); };
  function startNearScan() {
    const v = $('#near-video'); v.classList.remove('hidden'); $('#near-qr').innerHTML = '';
    QR.scan(v, code => { v.classList.add('hidden'); nearCodeIn(code); }).catch(() => { v.classList.add('hidden'); nearMsg('Autorisez la caméra, ou utilisez « Coller un code ».'); });
  }
  $('#b-near-scan').onclick = startNearScan;
  async function nearCodeIn(code) {
    try {
      if (nearRole === 'host') { await Local.accept(code); nearMsg('Connexion en cours…', true); }
      else {
        nearMsg('Code reçu, préparation de la réponse…', true);
        const answer = await Local.join(code);
        nearShow("Montrez maintenant ce code à l'autre téléphone pour qu'il le scanne.", answer);
        nearMsg('En attente de l’autre téléphone…', true);
      }
    } catch (e) { nearMsg(e.message || 'Code invalide.'); }
  }
  $('#b-near-copy').onclick = async () => {
    if (APP) return APP.share(nearCode);
    if (navigator.share) { try { await navigator.share({ text: nearCode }); return; } catch (_) { return; } }
    try { await navigator.clipboard.writeText(nearCode); toast('Code copié.'); } catch (_) { prompt('Code :', nearCode); }
  };
  $('#b-near-paste').onclick = () => { const c = prompt('Collez le code reçu :'); if (c) nearCodeIn(c.trim()); };
  $('#b-near-cancel').onclick = () => { Local.close(); S.localPeer = null; nearReset(); updateNet(); };

  Local.on({
    open() { Local.send({ t: 'hello', pub: S.me.pub, name: S.me.name, user: S.me.user }); nearMsg('Connecté !', true); updateNet(); },
    close() { const p = S.localPeer; S.localPeer = null; updateNet(); updateSub(); if (p) toast('Liaison de proximité terminée.'); },
    state(s) { if (s === 'failed') nearMsg("La liaison a échoué. Vérifiez que les deux téléphones sont sur le même Wi-Fi ou point d'accès, puis recommencez."); },
    async message(d) {
      if (d.t === 'hello' && d.pub) {
        S.localPeer = d.pub;
        ensureContact(d.pub, { name: d.name, user: d.user });
        toast('Proximité : connecté avec ' + (d.name || 'un contact'));
        updateNet();
        const chat = ensureDM(d.pub);
        if (!chat.last) { chat.last = { text: 'Liaison de proximité', ts: Date.now(), from: S.me.pub }; saveChats(); }
        openChat(chat.id, stack[stack.length - 1] === 'near');
      } else if (d.t === 'msg' && d.p && S.localPeer) {
        await receiveMsg(d.p, S.localPeer, 'local');
      } else if (d.t === 'ack' && d.id) {
        markStatus([d.id], 'delivered');
      }
    },
  });

  /* ───────── installation ───────── */
  let installEvt = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $('#install').classList.remove('hidden'); });
  $('#b-install').onclick = async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $('#install').classList.add('hidden'); };
  window.addEventListener('appinstalled', () => $('#install').classList.add('hidden'));
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

  /* ───────── démarrage ───────── */
  const acc = LS.get('tuko.account', null);
  if (acc && acc.sk) startSession(acc).catch(() => reset('auth'));
  else {
    reset('auth');
    if (/#add=npub1/.test(location.hash)) authMsg('Créez votre compte (ou connectez-vous) pour ajouter ce contact.', true);
  }
})();
