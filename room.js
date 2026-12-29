import {
  createElement,
  Users,
  Mic,
  MicOff,
  Headphones,
  Send,
  MessagesSquare,
  ChevronDown,
  PhoneOff,
} from "lucide";
import { voiceMesh } from "./voice.js";
import styles from "./room.css?inline";
const icon = (shape) =>
  createElement(shape, { "aria-hidden": "true" }).outerHTML;
const esc = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
const stamp = (value) =>
  new Date(value).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });

export function openRoom(host, db, session, ended) {
  const peer =
      crypto.randomUUID?.() ??
      "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (kind) => {
        const n = crypto.getRandomValues(new Uint8Array(1))[0] & 15;
        return (kind === "x" ? n : (n & 3) | 8).toString(16);
      }),
    topic = session.topic_id,
    sid = session.id;
  const root = host.shadowRoot || host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>${styles}</style>
 <section>
 <div class="people">
 <div class="title">${icon(Users)} Study room <span id="count"></span></div>
 <div id="online">Joining…</div>
 <div class="controls">
 <button id="join">${icon(Headphones)} Join voice</button>
 <button id="mute" hidden></button><button id="exit" hidden aria-label="Leave voice" title="Leave voice">${icon(PhoneOff)}</button>
 </div>
 <p id="hint">Join muted · Up to 6 in voice</p>
 <p role="status" id="info"></p><button id="sound" hidden>Enable sound</button>
 </div>
 <div class="chat">
 <button id="toggle" aria-expanded="true">${icon(MessagesSquare)} Topic chat <span id="unread"></span>${icon(ChevronDown)}</button>
 <div id="thread">
 <div id="log" role="log" aria-label="Topic messages" tabindex="0"></div>
 <div id="typing"></div>
 <form><textarea rows="1" aria-label="Message" maxlength="1000" placeholder="Message the room…"></textarea>
 <button id="send" aria-label="Send message">${icon(Send)}</button></form><p class="privacy">Messages are saved for students who join this topic.</p>
 </div>
 </div>
 </section><div id="network" role="status"></div>`;
  const $ = (s) => root.querySelector(s);
  const box = $("textarea"),
    log = $("#log");
  let closed = false,
    joined = false,
    loading = false,
    again = false,
    live = false,
    people = [],
    stream,
    mesh,
    changing = false;
  let lastTyping = 0,
    unread = 0,
    messages = new Map(),
    syncTimeout,
    channel,
    beat,
    offlineAt = 0;
  let clockOffset = 0;
  const serverTime = () => Date.now() + clockOffset;
  async function request(action, data = {}) {
    const { error, data: result } = await db.rpc("nook_room", {
      p_session: sid,
      p_peer: peer,
      p_op: action,
      p_data: data,
    });
    if (error) {
      if (error.message.includes("Study session ended") && !closed) {
        close();
        ended();
      }
      throw error;
    }
    return result;
  }
  function notice(msg, blocked = false) {
    if (closed) return;
    $("#info").textContent = msg;
    $("#sound").hidden = !blocked;
  }
  function renderPeople() {
    if (closed) return;
    const roster = new Map();
    for (const p of people) {
      if (serverTime() - Date.parse(p.seen) > 75000) continue;
      if (!roster.has(p.session_id) || p.voice) roster.set(p.session_id, p);
    }
    const list = [...roster.values()];
    $("#count").textContent = list.length;
    const markup = list
      .map((p) => {
        const state = mesh?.state(p.voice);
        const speaking = !p.muted && mesh?.speakers.has(p.voice);
        const status = !p.voice
          ? ""
          : speaking
            ? "Speaking"
            : state === "failed"
              ? "Failed"
              : state && state !== "connected"
                ? "Connecting…"
                : p.muted
                  ? "Muted"
                  : "In voice";
        return `<div class="person ${speaking ? "speaking" : ""}"><span class="initial">${esc(Array.from(p.nickname)[0]?.toUpperCase() || "?")}</span><span>${esc(p.nickname)}${p.session_id === sid ? " (you)" : ""}</span>${status ? `<small>${icon(p.muted ? MicOff : Mic)}${status}</small>` : ""}</div>`;
      })
      .join("");
    if ($("#online").innerHTML !== markup) $("#online").innerHTML = markup;
    const writers = list.filter(
      (p) => p.session_id !== sid && Date.parse(p.typing_until) > serverTime(),
    );
    $("#typing").textContent =
      writers.length === 1
        ? writers[0].nickname + " is typing…"
        : writers.length
          ? "Several people are typing…"
          : "";
  }
  function append(rows, initial = false) {
    if (closed) return;
    const near = log.scrollHeight - log.scrollTop - log.clientHeight < 55;
    let added = false;
    for (const m of rows) {
      if (messages.has(m.id) || m.topic !== topic) continue;
      messages.set(m.id, m);
      added = true;
      if (!initial && $("#thread").hidden && m.session_id !== sid) unread++;
    }
    if (!added && log.childElementCount) return;
    const sorted = [...messages.values()]
      .sort((a, b) => a.sent.localeCompare(b.sent))
      .slice(-100);
    messages = new Map(sorted.map((m) => [m.id, m]));
    log.innerHTML =
      sorted
        .map(
          (m) =>
            `<div class="line ${m.session_id === sid ? "own" : ""}"><small>${m.session_id === sid ? "You" : esc(m.nickname)} · ${esc(stamp(m.sent))}</small><div>${esc(m.body)}</div></div>`,
        )
        .join("") ||
      '<p class="empty">No messages yet. Say hello to your study group.</p>';
    $("#unread").textContent = unread ? unread + " new" : "";
    if (near || initial || sorted.at(-1)?.session_id === sid)
      log.scrollTop = log.scrollHeight;
  }
  async function rows(query) {
    const { data, error } = await query;
    if (error) throw error;
    return data;
  }
  function schedule() {
    if (closed || !joined) return;
    clearTimeout(syncTimeout);
    syncTimeout = setTimeout(() => sync(false), 100);
  }
  async function sync(history = false) {
    if (loading) {
      again = true;
      return;
    }
    if (closed || !joined) return;
    loading = true;
    try {
      const voice = mesh?.id;
      let recent;
      if (history) {
        recent = db
          .from("nook_chat")
          .select("*")
          .eq("topic", topic)
          .order("sent", { ascending: false })
          .limit(100);
        if (messages.size && live) {
          const latest = Array.from(messages.values()).at(-1);
          recent = recent.gte(
            "sent",
            new Date(Date.parse(latest.sent) - 5000).toISOString(),
          );
        }
      }
      const [members, chat, signals] = await Promise.all([
        rows(
          db
            .from("nook_people")
            .select("*")
            .eq("topic", topic)
            .order("nickname"),
        ),
        history ? rows(recent) : [],
        voice
          ? rows(
              db
                .from("nook_signals")
                .select("*")
                .eq("recipient", voice)
                .order("sent"),
            )
          : [],
      ]);
      if (closed) return;
      people = members.filter((p) => serverTime() - Date.parse(p.seen) < 75000);
      if (voice && mesh?.id === voice) {
        if (!people.some((p) => p.voice === voice) && !changing) {
          disconnect();
          notice("Voice disconnected. Join again when ready.");
        } else
          mesh.update(
            new Set(people.map((p) => p.voice).filter(Boolean)),
            signals,
          );
      }
      renderPeople();
      if (history) append(chat, !messages.size);
      $("#network").textContent = live ? "" : "Reconnecting to live updates…";
    } catch (e) {
      if (closed) return;
      $("#network").textContent = "Room connection interrupted. Retrying…";
    } finally {
      loading = false;
      if (again && !closed) {
        again = false;
        sync(true);
      }
    }
  }
  function voiceButtons() {
    const inCall = !!mesh;
    $("#join").hidden = inCall;
    $("#exit").hidden = $("#mute").hidden = !inCall;
    const on = stream?.getAudioTracks()[0]?.enabled;
    $("#mute").innerHTML = on ? icon(Mic) + " Mute" : icon(MicOff) + " Unmute";
    $("#hint").textContent = inCall
      ? on
        ? "Microphone on"
        : "Microphone muted"
      : "Join muted · Up to 6 in voice";
    for (const b of root.querySelectorAll(".controls button"))
      b.disabled = changing || !joined;
  }
  function disconnect() {
    mesh?.close();
    stream?.getTracks().forEach((t) => t.stop());
    stream = mesh = null;
    if (!closed) {
      notice("");
      voiceButtons();
    }
  }
  async function leave() {
    changing = true;
    disconnect();
    try {
      await request("voice", { voice: null });
    } catch {
      notice("Voice stopped locally. Reconnecting…");
    } finally {
      changing = false;
      if (!closed) {
        voiceButtons();
        schedule();
      }
    }
  }
  $("#exit").onclick = leave;
  $("#sound").onclick = () => {
    notice("");
    mesh?.enable();
  };
  $("#join").onclick = async () => {
    if (changing || closed) return;
    changing = true;
    voiceButtons();
    notice("Allow microphone access to join muted.");
    let admitted = false;
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection)
        throw Error("Voice needs a supported browser on HTTPS or localhost.");
      const media = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: false,
      });
      if (closed) {
        media.getTracks().forEach((t) => t.stop());
        return;
      }
      stream = media;
      const track = stream.getAudioTracks()[0];
      track.enabled = false;
      const id = crypto.randomUUID();
      await request("voice", { voice: id });
      admitted = true;
      if (closed) {
        disconnect();
        return;
      }
      mesh = voiceMesh({
        id,
        stream,
        send: (to, payload) => request("signal", { to, payload }),
        changed: renderPeople,
        notice,
      });
      track.onended = () => {
        if (!closed && mesh) leave();
      };
      notice("");
      schedule();
    } catch (e) {
      disconnect();
      if (admitted) request("voice", { voice: null }).catch(() => {});
      if (!closed)
        notice(
          e.name === "NotAllowedError"
            ? "Microphone access is blocked. You can still chat."
            : e.message || "Could not join voice.",
        );
    } finally {
      changing = false;
      if (!closed) voiceButtons();
    }
  };
  $("#mute").onclick = async () => {
    if (!mesh || changing) return;
    const track = stream.getAudioTracks()[0];
    changing = true;
    track.enabled = !track.enabled;
    voiceButtons();
    try {
      await request("mute", { muted: !track.enabled });
      schedule();
    } catch {
      track.enabled = false;
      notice("Microphone muted. Check your connection.");
    } finally {
      changing = false;
      if (!closed) voiceButtons();
    }
  };
  $("#toggle").onclick = () => {
    const panel = $("#thread");
    panel.hidden = !panel.hidden;
    $("#toggle").setAttribute("aria-expanded", String(!panel.hidden));
    if (!panel.hidden) {
      unread = 0;
      $("#unread").textContent = "";
      log.scrollTop = log.scrollHeight;
    }
  };
  box.oninput = () => {
    if (box.value.trim() && Date.now() - lastTyping > 2600) {
      lastTyping = Date.now();
      request("typing").catch(() => {});
    }
  };
  box.onkeydown = (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      $("form").requestSubmit();
    }
  };
  $("form").onsubmit = async (e) => {
    e.preventDefault();
    const body = box.value.trim();
    if (!joined || !body || $("#send").disabled) return;
    $("#send").disabled = true;
    const original = box.value;
    try {
      const m = await request("chat", { body });
      if (!closed) {
        append([m]);
        if (box.value === original) box.value = "";
        log.scrollTop = log.scrollHeight;
        $("#network").textContent = "";
      }
    } catch (e) {
      if (!closed)
        $("#network").textContent = e.message || "Send failed. Please retry.";
    } finally {
      if (!closed) $("#send").disabled = false;
    }
  };
  function subscribe() {
    const filter = { schema: "public", filter: "topic=eq." + topic };
    channel = db
      .channel("study-" + peer)
      .on(
        "postgres_changes",
        { ...filter, event: "INSERT", table: "nook_chat" },
        (e) => append([e.new]),
      )
      .on(
        "postgres_changes",
        { ...filter, event: "INSERT", table: "nook_people" },
        schedule,
      )
      .on(
        "postgres_changes",
        { ...filter, event: "UPDATE", table: "nook_people" },
        schedule,
      )
      .on(
        "postgres_changes",
        { schema: "public", event: "INSERT", table: "nook_signals" },
        () => {
          if (mesh) schedule();
        },
      )
      .subscribe((status) => {
        if (closed) return;
        live = status === "SUBSCRIBED";
        if (live) sync(true);
        else $("#network").textContent = "Reconnecting to live updates…";
      });
  }
  async function pulse() {
    if (closed || beat) return;
    beat = true;
    try {
      const stamp = await request(joined ? "heartbeat" : "join");
      if (stamp?.now) clockOffset = Date.parse(stamp.now) - Date.now();
      if (closed) return;
      if (!joined) {
        joined = true;
        subscribe();
        voiceButtons();
        box.disabled = false;
        $("#send").disabled = false;
      }
      offlineAt = 0;
      await sync(true);
    } catch (e) {
      if (!offlineAt) offlineAt = Date.now();
      if (!closed)
        $("#network").textContent = "Cannot reach the study room. Retrying…";
    } finally {
      beat = false;
    }
  }
  function visibility() {
    if (!document.hidden) pulse();
  }
  function hide() {
    if (mesh) leave();
    request("leave").catch(() => {});
  }
  const heartbeat = setInterval(pulse, 24000);
  const retry = setInterval(() => {
    if (offlineAt && Date.now() - offlineAt > 30000 && mesh) disconnect();
    if (!joined || offlineAt) pulse();
    else if (!live) sync(true);
    renderPeople();
  }, 2500);
  function close() {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    clearInterval(retry);
    clearTimeout(syncTimeout);
    window.removeEventListener("pagehide", hide);
    document.removeEventListener("visibilitychange", visibility);
    disconnect();
    if (channel) db.removeChannel(channel).catch(() => {});
    if (joined) request("leave").catch(() => {});
    root.replaceChildren();
  }
  window.addEventListener("pagehide", hide);
  document.addEventListener("visibilitychange", visibility);
  box.disabled = $("#send").disabled = true;
  voiceButtons();
  pulse();
  return { id: sid, close };
}
