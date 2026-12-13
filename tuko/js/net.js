'use strict';
/* Réseau en ligne : relais publics gratuits, tout est chiffré de bout en bout (NIP-44).
   Les relais ne voient que du texte illisible. */
const Net = (() => {
  const NT = window.NostrTools;
  const RELAYS = [
    'wss://relay.damus.io',
    'wss://nos.lol',
    'wss://relay.primal.net',
    'wss://offchain.pub',
    'wss://relay.snort.social',
  ];
  const pool = new NT.SimplePool();
  const enc = new TextEncoder();
  const hex = b => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  const unhex = h => new Uint8Array(h.match(/../g).map(x => parseInt(x, 16)));
  const now = () => Math.floor(Date.now() / 1000);
  let me = null, sub = null;
  const keys = new Map();
  const seen = new Set();

  function toB64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function fromB64(b64) {
    const s = atob(b64), out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  const normUser = u => (u || '').trim().toLowerCase().replace(/^@/, '').replace(/\s+/g, '');
  function normPhone(p) {
    let d = (p || '').replace(/[^\d+]/g, '');
    if (d.startsWith('00')) d = '+' + d.slice(2);
    else if (d.startsWith('0')) d = '+243' + d.slice(1);
    else if (d && !d.startsWith('+')) d = '+' + d;
    return d;
  }
  async function sha(s) { return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)))); }

  /* Le compte = identifiant + mot de passe. La clé est recalculée à chaque connexion,
     donc on peut se reconnecter sur un autre téléphone. */
  async function deriveSecret(username, password) {
    const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('tuko/v1/' + normUser(username)), iterations: 210000 }, base, 256);
    return new Uint8Array(bits);
  }
  function setMe(skHex) { me = { sk: unhex(skHex), pub: NT.getPublicKey(unhex(skHex)) }; keys.clear(); return me.pub; }
  function key(pub) {
    let k = keys.get(pub);
    if (!k) { k = NT.nip44.getConversationKey(me.sk, pub); keys.set(pub, k); }
    return k;
  }
  const sign = t => NT.finalizeEvent(t, me.sk);

  function withTimeout(p, ms) { return Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error('délai')), ms))]); }
  async function publish(ev) {
    if (!navigator.onLine) throw new Error('hors ligne');
    return Promise.any(pool.publish(RELAYS, ev).map(p => withTimeout(p, 8000)));
  }
  const query = (filter, maxWait = 4500) => pool.querySync(RELAYS, filter, { maxWait });

  /* Annuaire : identifiant et numéro de téléphone (le numéro est haché, jamais publié en clair). */
  function owner(evs) {
    const list = evs.map(e => { let c = {}; try { c = JSON.parse(e.content); } catch (_) {} return { e, c }; })
      .sort((a, b) => (a.c.since || a.e.created_at) - (b.c.since || b.e.created_at));
    if (!list.length) return null;
    return { pub: list[0].e.pubkey, name: list[0].c.name || '', user: list[0].c.user || '' };
  }
  async function findUser(u) { return owner(await query({ kinds: [30078], '#d': ['tuko:u:' + normUser(u)] })); }
  async function findPhone(p) {
    const h = await sha('tuko/phone/' + normPhone(p));
    return owner(await query({ kinds: [30078], '#d': ['tuko:p:' + h] }));
  }
  async function findPub(pub) {
    const evs = await query({ kinds: [30078], authors: [pub], '#d': ['tuko:me'] });
    const e = evs.sort((a, b) => b.created_at - a.created_at)[0];
    if (!e) return null;
    try { const c = JSON.parse(e.content); return { pub, name: c.name || '', user: c.user || '' }; } catch (_) { return null; }
  }
  function directoryEvents(profile) {
    const content = JSON.stringify({ name: profile.name, user: profile.user, since: profile.since });
    const evs = [
      sign({ kind: 30078, created_at: now(), tags: [['d', 'tuko:u:' + profile.user]], content }),
      sign({ kind: 30078, created_at: now(), tags: [['d', 'tuko:me']], content }),
    ];
    if (profile.phoneHash) evs.push(sign({ kind: 30078, created_at: now(), tags: [['d', 'tuko:p:' + profile.phoneHash]], content }));
    return evs;
  }

  /* Messages : un exemplaire chiffré par destinataire (et un pour soi, pour les autres appareils). */
  function wrap(target, payload) {
    return sign({ kind: 4, created_at: now(), tags: [['p', target]], content: NT.nip44.encrypt(JSON.stringify(payload), key(target)) });
  }
  /* Pièces jointes : découpées, chiffrées une seule fois avec une clé à usage unique. */
  function makeParts(bytes) {
    const K = NT.generateSecretKey();
    const b64 = toB64(bytes), size = 24000, evs = [];
    for (let i = 0; i * size < b64.length; i++) {
      const content = NT.nip44.v2.encrypt(JSON.stringify({ i, d: b64.slice(i * size, (i + 1) * size) }), K);
      evs.push(sign({ kind: 4, created_at: now(), tags: [['p', hex(NT.generateSecretKey())]], content }));
    }
    return { key: hex(K), ids: evs.map(e => e.id), evs };
  }
  async function fetchParts(att) {
    const evs = await query({ ids: att.ids }, 7000);
    const got = new Map(evs.map(e => [e.id, e]));
    if (att.ids.some(id => !got.has(id))) return null;
    const K = unhex(att.key);
    const parts = att.ids.map(id => JSON.parse(NT.nip44.v2.decrypt(got.get(id).content, K))).sort((a, b) => a.i - b.i);
    return fromB64(parts.map(p => p.d).join(''));
  }

  function listen(since, onPayload, onEose) {
    if (sub) sub.close();
    sub = pool.subscribeMany(RELAYS, [{ kinds: [4], '#p': [me.pub], since }], {
      onevent(ev) {
        if (seen.has(ev.id)) return;
        seen.add(ev.id);
        try {
          const other = ev.pubkey === me.pub ? me.pub : ev.pubkey;
          const p = JSON.parse(NT.nip44.decrypt(ev.content, key(other)));
          onPayload(p, ev);
        } catch (_) { /* pas pour nous */ }
      },
      oneose() { onEose && onEose(); },
    });
  }
  function relayCount() {
    try { return [...pool.listConnectionStatus().values()].filter(Boolean).length; } catch (_) { return 0; }
  }
  function reconnect() { pool.close(RELAYS); }

  return {
    RELAYS, hex, unhex, toB64, fromB64, normUser, normPhone, sha, deriveSecret, setMe, getPub: () => me && me.pub,
    publish, findUser, findPhone, findPub, directoryEvents, wrap, makeParts, fetchParts, listen, relayCount, reconnect,
    npub: pub => NT.nip19.npubEncode(pub),
    fromNpub: s => { const d = NT.nip19.decode(s.trim()); if (d.type !== 'npub') throw new Error('code'); return d.data; },
  };
})();
