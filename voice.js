// One audio-only peer connection per other voice participant.
// Only the lower voice ID offers, preventing simultaneous offers.
export function voiceMesh({ stream, id, send, notice, changed }) {
  const peers = new Map(),
    meters = new Map(),
    speakers = new Set(),
    processed = new Set();
  let closed = false,
    context;
  try {
    context = new AudioContext();
    context.resume().catch(() => {});
  } catch {}
  function meter(key, source) {
    if (!context) return;
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    const input = context.createMediaStreamSource(source);
    input.connect(analyser);
    meters.set(key, { input, analyser, buf: new Uint8Array(analyser.fftSize) });
  }
  meter(id, stream);
  const scan = setInterval(() => {
    for (const [key, m] of meters) {
      m.analyser.getByteTimeDomainData(m.buf);
      const speaking = m.buf.some((x) => Math.abs(x - 128) > 9);
      if (speaking === speakers.has(key)) continue;
      if (speaking) speakers.add(key);
      else speakers.delete(key);
      changed();
    }
  }, 180);
  function remove(key) {
    const p = peers.get(key);
    if (!p) return;
    peers.delete(key);
    clearTimeout(p.timeout);
    p.pc.close();
    p.audio.pause();
    p.audio.srcObject = null;
    meters.get(key)?.input.disconnect();
    meters.delete(key);
    speakers.delete(key);
  }
  function fail() {
    if (!closed)
      notice(
        "Voice connection failed. Try leaving and rejoining voice, or switch networks.",
      );
  }
  function create(key) {
    const pc = new RTCPeerConnection({
      iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
    });
    const p = { pc, audio: new Audio(), ice: [], queue: Promise.resolve() };
    peers.set(key, p);
    p.timeout = setTimeout(() => {
      if (pc.connectionState !== "connected") fail();
    }, 18000);
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed") fail();
      if (!closed) changed();
    };
    pc.ontrack = (e) => {
      if (closed || e.track.kind !== "audio") return;
      const audioStream = new MediaStream([e.track]);
      p.audio.srcObject = audioStream;
      meter(key, audioStream);
      p.audio.play().catch(() => {
        if (!closed) notice("Tap Enable sound to hear the room.", true);
      });
    };
    pc.onicecandidate = (e) => {
      if (e.candidate && peers.get(key) === p)
        send(key, { type: "ice", candidate: e.candidate.toJSON() }).catch(fail);
    };
    pc.addTrack(stream.getAudioTracks()[0], stream);
    if (id < key) p.queue = describe(key, p).catch(fail);
    return p;
  }
  async function describe(key, p) {
    await p.pc.setLocalDescription(
      await (id < key ? p.pc.createOffer() : p.pc.createAnswer()),
    );
    if (peers.get(key) === p)
      await send(key, {
        type: p.pc.localDescription.type,
        sdp: p.pc.localDescription.sdp,
      });
  }
  async function receive(key, p, data) {
    const pc = p.pc;
    if (peers.get(key) !== p) return;
    if (data.type === "ice") {
      if (!pc.remoteDescription) p.ice.push(data.candidate);
      else await pc.addIceCandidate(data.candidate);
      return;
    }
    if (data.type !== (key < id ? "offer" : "answer") || pc.remoteDescription)
      return;
    await pc.setRemoteDescription(data);
    if (data.type === "offer") await describe(key, p);
    for (const candidate of p.ice.splice(0))
      await pc.addIceCandidate(candidate);
  }
  return {
    id,
    speakers,
    state: (key) => peers.get(key)?.pc.connectionState,
    enable() {
      context?.resume();
      for (const p of peers.values())
        if (p.audio.srcObject) p.audio.play().catch(fail);
    },
    update(keys, signals) {
      if (closed) return;
      for (const key of peers.keys()) if (!keys.has(key)) remove(key);
      for (const key of keys) if (key !== id && !peers.has(key)) create(key);
      for (const s of signals) {
        const p = peers.get(s.sender);
        if (!p || s.recipient !== id || processed.has(s.id)) continue;
        processed.add(s.id);
        p.queue = p.queue
          .then(() => receive(s.sender, p, s.payload))
          .catch(fail);
      }
    },
    close() {
      closed = true;
      clearInterval(scan);
      for (const key of peers.keys()) remove(key);
      context?.close().catch(() => {});
      stream.getTracks().forEach((t) => t.stop());
    },
  };
}
