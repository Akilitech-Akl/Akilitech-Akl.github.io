'use strict';
/* Mode Proximité : discussion directe entre téléphones sur le même Wi-Fi ou le même
   point d'accès (partage de connexion), SANS internet. On échange un code QR,
   comme pour un jeu en réseau local, puis les messages passent d'un téléphone à l'autre. */
const Local = (() => {
  let pc = null, dc = null, handlers = {};

  async function pack(obj) {
    const data = new TextEncoder().encode(JSON.stringify(obj));
    let bytes = data;
    if (window.CompressionStream) {
      const s = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'));
      bytes = new Uint8Array(await new Response(s).arrayBuffer());
      return 'TKZ' + Net.toB64(bytes);
    }
    return 'TKJ' + Net.toB64(bytes);
  }
  async function unpack(code) {
    code = (code || '').trim();
    const kind = code.slice(0, 3), bytes = Net.fromB64(code.slice(3));
    let data = bytes;
    if (kind === 'TKZ') {
      const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      data = new Uint8Array(await new Response(s).arrayBuffer());
    } else if (kind !== 'TKJ') throw new Error('Code non reconnu');
    return JSON.parse(new TextDecoder().decode(data));
  }
  /* SDP allégé pour que le QR reste lisible */
  const slim = sdp => sdp.split('\r\n').filter(l => !/^a=(extmap|rtcp-fb|ssrc|msid)/.test(l)).join('\r\n');

  async function newPC() {
    close();
    // Sur Android, l'accès micro autorise l'adresse locale réelle (plus fiable sans internet).
    try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach(t => t.stop()); } catch (_) {}
    pc = new RTCPeerConnection({ iceServers: [] });
    pc.onconnectionstatechange = () => {
      handlers.state && handlers.state(pc.connectionState);
    };
    return pc;
  }
  function gathered() {
    return new Promise(res => {
      if (pc.iceGatheringState === 'complete') return res();
      const t = setTimeout(res, 5000);
      pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); res(); } });
    });
  }
  function bind(channel) {
    dc = channel;
    dc.onopen = () => handlers.open && handlers.open();
    dc.onclose = () => handlers.close && handlers.close();
    dc.onmessage = e => { try { handlers.message && handlers.message(JSON.parse(e.data)); } catch (_) {} };
  }

  async function host() {
    await newPC();
    bind(pc.createDataChannel('tuko', { ordered: true }));
    await pc.setLocalDescription(await pc.createOffer());
    await gathered();
    return pack({ t: 'o', s: slim(pc.localDescription.sdp) });
  }
  async function join(offerCode) {
    const o = await unpack(offerCode);
    if (o.t !== 'o') throw new Error("Ce code n'est pas une invitation");
    await newPC();
    pc.ondatachannel = e => bind(e.channel);
    await pc.setRemoteDescription({ type: 'offer', sdp: o.s });
    await pc.setLocalDescription(await pc.createAnswer());
    await gathered();
    return pack({ t: 'a', s: slim(pc.localDescription.sdp) });
  }
  async function accept(answerCode) {
    const a = await unpack(answerCode);
    if (a.t !== 'a') throw new Error("Ce code n'est pas une réponse");
    await pc.setRemoteDescription({ type: 'answer', sdp: a.s });
  }
  function send(obj) {
    if (!dc || dc.readyState !== 'open') return false;
    dc.send(JSON.stringify(obj));
    return true;
  }
  function close() { try { dc && dc.close(); } catch (_) {} try { pc && pc.close(); } catch (_) {} dc = null; pc = null; }
  return { host, join, accept, send, close, on: h => { handlers = h; }, isOpen: () => !!dc && dc.readyState === 'open' };
})();

/* Codes QR : affichage et lecture par la caméra */
const QR = (() => {
  function svg(text) {
    const q = qrcode(0, 'L');
    q.addData(text);
    q.make();
    return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  }
  let stream = null, raf = 0;
  async function scan(video, onCode) {
    stop();
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    video.srcObject = stream;
    video.setAttribute('playsinline', '');
    await video.play();
    const detector = 'BarcodeDetector' in window ? new BarcodeDetector({ formats: ['qr_code'] }) : null;
    const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
    const tick = async () => {
      if (!stream) return;
      try {
        let value = null;
        if (detector) {
          const r = await detector.detect(video);
          if (r[0]) value = r[0].rawValue;
        } else if (video.videoWidth) {
          canvas.width = video.videoWidth; canvas.height = video.videoHeight;
          ctx.drawImage(video, 0, 0);
          const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const r = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
          if (r) value = r.data;
        }
        if (value) { stop(); onCode(value); return; }
      } catch (_) {}
      raf = requestAnimationFrame(tick);
    };
    tick();
  }
  function stop() {
    cancelAnimationFrame(raf);
    if (stream) stream.getTracks().forEach(t => t.stop());
    stream = null;
  }
  return { svg, scan, stop };
})();
