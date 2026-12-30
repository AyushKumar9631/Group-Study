import { createProfile, avatar } from "./profile.js";
import { openRoom } from "./room.js";
import css from "./study.css?inline";
import {
  createElement,
  Leaf,
  Stethoscope,
  ArrowRight,
  ArrowLeft,
  ChevronRight,
  Pencil,
  Trash2,
  Plus,
  History,
  LogOut,
  BookOpen,
  Timer,
  Play,
  Pause,
  Square,
  RefreshCw,
  Sprout,
  BookMarked,
  Flower2,
  Trophy,
  Circle,
  CircleCheck,
} from "lucide";

const courses = ["BAMS", "MBBS"];
const levels = ["Course", "Section", "Chapter", "Topic", "Subtopic"];
const titles = [
  "Choose your course",
  "Choose a section",
  "Choose a chapter",
  "Choose a topic",
  "Choose a subtopic",
];
const icon = (shape) =>
  createElement(shape, { "aria-hidden": "true" }).outerHTML;
const esc = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const duration = (ms) =>
  [ms / 3600000, (ms / 60000) % 60, (ms / 1000) % 60]
    .map((n) => String(Math.floor(n)).padStart(2, "0"))
    .join(":");
const pageSize = 20;

// Decorative herb sprigs. The two course cards use different leaf shapes.
function sprig(round) {
  return `<svg class="sprig" viewBox="0 0 220 240" aria-hidden="true">
 <g fill="none" stroke="currentColor" stroke-width="2"><path d="M195 255Q75 140 119 24M139 177Q69 145 42 87M155 202Q139 145 192 102"/></g>
 ${[
   [116, 46, 5],
   [109, 80, -48],
   [106, 104, 47],
   [114, 137, -54],
   [121, 157, 34],
   [60, 114, -31],
   [88, 146, -79],
   [97, 152, -130],
   [165, 142, 40],
   [153, 176, 70],
   [151, 195, -3],
   [180, 230, 75],
 ]
   .map(
     ([x, y, r], i) =>
       `<g transform="translate(${x} ${y}) rotate(${r})" opacity="${i % 3 === 0 ? 0.95 : 0.65}"><path fill="currentColor" d="${round ? "M0 0C-62-51 42-80 0 0" : "M0 0Q-32-25 -5-60Q21-28 0 0"}"/><path stroke="white" opacity=".7" fill="none" d="M0 1Q-5-22 -5-46"/></g>`,
   )
   .join("")}</svg>`;
}

export function openStudy(db, account, logout, emailRedirectTo) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>${css}</style><header><nav><button data-act="home" class="brand">${icon(Sprout)}Study Nook</button><button data-act="boards" aria-label="Leaderboards" title="Leaderboards">${icon(Trophy)}<span>Leaderboards</span></button><button data-act="history" aria-label="History">${icon(History)}<span>History</span></button><button data-act="profile" title="My profile" aria-label="My profile"></button><button data-act="logout" title="Log out" aria-label="Log out">${icon(LogOut)}</button></nav></header>
 <main><div id="navigation"></div><div role="alert"></div><div id="active"></div><div id="profile-page" hidden></div><div id="study-room"></div><div id="view">Loading your courses…</div><section id="board" hidden></section></main>
 <dialog aria-labelledby="label"><form><h2 id="label"></h2><p></p><input maxlength="120" aria-label="Name" required autocomplete="off"><footer><button type="button" data-act="cancel">Cancel</button><button class="solid" type="submit"></button></footer></form></dialog>
 <dialog id="student-dialog" aria-label="Student profile"><button class="go-back" id="close-student" autofocus>${icon(ArrowLeft)} Back</button><div id="student-details" aria-live="polite"></div></dialog>`;
  const $ = (s) => root.querySelector(s);
  const dialog = $("dialog"),
    input = $("input"),
    view = $("#view");
  let path = [],
    items = [],
    admin = false,
    active,
    base = 0,
    mode = "browse",
    offset = 0,
    busy = false,
    edit,
    disposed = false;
  const profile = createProfile(
    db,
    account,
    $("#profile-page"),
    $('nav [data-act="profile"]'),
    emailRedirectTo,
    (user) => {
      account = user;
    },
    () => {
      if (!busy) perform(goBack);
    },
  );
  const trail = [];
  function remember() {
    trail.push({
      mode,
      path: [...path],
      filters: [...filters],
      offset,
      page: boardPage,
      y: window.scrollY,
      session: active?.id,
    });
    if (trail.length > 60) trail.shift();
  }
  async function goBack() {
    const prev = trail.pop();
    if (prev) {
      mode = prev.mode;
      path = prev.path;
      filters = prev.filters;
      offset = prev.offset;
      if (mode === "browse" && active && prev.session !== active.id)
        mode = "explore";
    } else {
      mode = active && mode === "browse" ? "explore" : "browse";
      path = path.slice(0, -1);
    }
    await draw(prev?.page || 0, true);
    window.scrollTo(0, prev?.y || 0);
  }
  const level = () => path.length;
  const current = () => path.at(-1);
  const btn = (action, label, cls = "", idx = "") =>
    `<button class="${cls}" data-act="${action}" data-i="${idx}">${label}</button>`;
  const control = (act, shape, name, i) =>
    `<button data-act="${act}" data-i="${i}" title="${esc(name)}" aria-label="${esc(name)}">${icon(shape)}</button>`;
  const crumb = () =>
    `<div class="crumb">${btn("home", "Courses")}${path.map((p, i) => icon(ChevronRight) + btn("back", esc(p.name), "", i)).join("")}</div>`;
  const request = async (query) => {
    const { data, error } = await query;
    if (error) throw error;
    return data;
  };
  function tick() {
    const el = $("time");
    if (el && active)
      el.textContent = duration(
        active.elapsed_ms +
          (active.running_since ? Math.max(0, Date.now() - base) : 0),
      );
  }
  let room;
  async function timer(op = "status", target = null) {
    const result = await request(db.rpc("nook_timer", { op, target }));
    const session = result.session;
    active = session?.ended_at ? null : session;
    if (active)
      base =
        Date.now() -
        (Date.parse(result.now) - Date.parse(active.running_since));
    const running = active?.running_since;
    $("#active").innerHTML = active
      ? `<article><div><small>${running ? "Studying" : "Paused"} · ${esc(active.path[0])}</small><h3>${esc(active.path.at(-1))}</h3><p>${esc(active.path.slice(1, -1).join(" / "))}</p></div><time></time><div class="controls">${running ? btn("pause", icon(Pause) + "Pause") : btn("resume", icon(Play) + "Resume")}${btn("finish", icon(Square) + "Finish & save", "solid")}</div></article>`
      : "";
    tick();
    if (!disposed && room?.id !== active?.id) {
      room?.close();
      room = undefined;
      if (active)
        room = openRoom($("#study-room"), db, active, () => {
          if (!disposed) setTimeout(() => perform(refresh), 0);
        });
    }
    return session;
  }
  const board = $("#board");
  let boardScope,
    boardPage = 0,
    version = 0,
    filters = [],
    choices = [];
  const scopeOf = (parts) => ({
    course: parts[0]?.name ?? null,
    id: parts.at(-1)?.id ?? null,
    label: parts.at(-1)?.name ?? "Overall",
  });
  const photos = new Map();
  const studentDialog = $("#student-dialog");
  const studentBody = $("#student-details");
  let studentToken = 0;
  async function loadPhotos(rows) {
    const missing = rows.filter(
      (r) =>
        r.student && r.picture && photos.get(r.student)?.version !== r.picture,
    );
    if (!missing.length) return;
    const result = await request(
      db.rpc("nook_pictures", { p_students: missing.map((r) => r.student) }),
    );
    for (const r of missing) {
      if (!result[r.student]) continue;
      if (photos.size >= 60) photos.delete(photos.keys().next().value);
      photos.set(r.student, { version: r.picture, src: result[r.student] });
    }
  }
  function paintPortraits(rows) {
    for (const [i, node] of board.querySelectorAll(".portrait").entries()) {
      const r = rows[i];
      const cached = photos.get(r.student);
      avatar(
        node,
        r.name,
        r.picture && cached?.version === r.picture ? cached.src : null,
      );
    }
  }
  async function showStudent(id) {
    const ticket = ++studentToken;
    studentBody.textContent = "Loading student profile…";
    studentDialog.showModal();
    studentDialog.scrollTop = 0;
    try {
      const p = await request(db.rpc("nook_student", { p_student: id }));
      if (ticket !== studentToken || disposed || !studentDialog.open) return;
      const year = /^[1-5]$/.test(p.study_year)
        ? "Year " + p.study_year
        : p.study_year;
      const details = [p.course, year, p.college]
        .filter(Boolean)
        .map(esc)
        .join(" · ");
      const stats = [
        ["Overall rank", "#" + p.rank],
        ["Study time", duration(p.seconds * 1000)],
        ["Sessions finished", p.sessions],
      ];
      studentBody.innerHTML = `<div class="student-hero"><span class="portrait"></span><div><small>${icon(Leaf)} Student profile</small><h2>${esc(p.name)}</h2>${details ? `<p>${details}</p>` : ""}</div></div>
      <dl>${stats.map(([label, value]) => `<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl>
      <div class="student-progress">${meter(p, "Overall progress")}${p.courses.map((c) => meter(c, c.course)).join("")}</div>`;
      avatar(studentBody.querySelector(".portrait"), p.name, p.photo);
    } catch {
      if (ticket === studentToken)
        studentBody.textContent =
          "Could not load this profile. Go back and try again.";
    }
  }
  $("#close-student").onclick = () => studentDialog.close();
  studentDialog.onclose = () => {
    studentToken++;
    studentBody.replaceChildren();
  };
  function row(r, i) {
    const medal = r.place <= 3 ? "medal m" + r.place : "";
    const name = `<span class="portrait" aria-hidden="true"></span><span class="student-name">${esc(r.name)}${r.me ? ' <span class="you">You</span>' : ""}</span>`;
    return `<tr class="${r.me ? "mine" : ""}"><td><span class="${medal}">${r.place}</span></td><td><button class="student-link" data-student="${esc(r.student || "")}" aria-haspopup="dialog" ${r.student ? "" : "disabled"}>${name}</button></td><td>${duration(r.seconds * 1000)}</td></tr>`;
  }
  async function ranks() {
    if (!boardScope || disposed || studentDialog.open) return;
    const token = ++version;
    const { course, id, label } = boardScope;
    try {
      const result = await request(
        db.rpc("nook_leaderboard", {
          p_course: course,
          p_item: id,
          p_page: boardPage,
        }),
      );
      if (token !== version || disposed) return;
      const { rows, count, mine } = result;
      if (!rows.length && boardPage) {
        boardPage = 0;
        return ranks();
      }
      const pages = Math.ceil(count / 10);
      const title = esc(label);
      const content = `<div class="boardhead"><div><small>${icon(Trophy)} All-time leaderboard</small><h2>${title}</h2></div>${mine ? '<span class="place">Your rank · #' + mine + "</span>" : ""}<button data-rank="refresh" aria-label="Refresh rankings" title="Refresh rankings">${icon(RefreshCw)}</button></div>
        ${count ? `<table aria-label="${title} leaderboard"><thead><tr><th>Rank</th><th>Student</th><th>Study time</th></tr></thead><tbody>${rows.map(row).join("")}</tbody></table>` : '<p class="empty">No study time yet. Start a timer to join this leaderboard.</p>'}
        <div class="boardfoot"><span>${count} ${count === 1 ? "student" : "students"} · Updates every 15s</span>${pages > 1 ? `<div><button data-rank="previous" ${boardPage ? "" : "disabled"} aria-label="Previous rankings">‹</button>${boardPage + 1} / ${pages}<button data-rank="next" ${boardPage + 1 >= pages ? "disabled" : ""} aria-label="Next rankings">›</button></div>` : ""}</div>`;
      if (studentDialog.open) return;
      if (
        board.dataset.last !== content ||
        !board.querySelector(".boardhead")
      ) {
        board.dataset.last = content;
        const focusedStudent = root.activeElement?.dataset.student;
        const focus = root.activeElement?.dataset.rank;
        board.innerHTML = content;
        paintPortraits(rows);
        if (focusedStudent)
          Array.from(board.querySelectorAll("[data-student]"))
            .find((n) => n.dataset.student === focusedStudent)
            ?.focus({ preventScroll: true });

        if (focus)
          board
            .querySelector('[data-rank="' + focus + '"]')
            ?.focus({ preventScroll: true });
      }
      try {
        await loadPhotos(rows);
        if (token === version && !disposed) paintPortraits(rows);
      } catch {
        /* Initial avatars remain usable if the photo request fails. */
      }
    } catch {
      if (token === version)
        board.innerHTML =
          '<div class="boardhead">Rankings unavailable. <button data-rank="refresh">Retry</button></div>';
    }
  }
  board.onclick = (e) => {
    const student = e.target.closest("[data-student]");
    if (student?.dataset.student) {
      showStudent(student.dataset.student);
      return;
    }
    const button = e.target.closest("[data-rank]");
    if (!button || button.disabled) return;
    boardPage +=
      button.dataset.rank === "next"
        ? 1
        : button.dataset.rank === "previous"
          ? -1
          : 0;
    ranks();
  };
  async function children(parts) {
    const d = parts.length;
    const query = db
      .from("nook_items")
      .select("id,name")
      .eq("course", parts[0].name)
      .eq("depth", d)
      .order("created_at")
      .order("id");
    return request(
      d === 1
        ? query.is("parent_id", null)
        : query.eq("parent_id", parts.at(-1).id),
    );
  }
  async function showFilters() {
    choices = [courses.map((name) => ({ name }))];
    for (let d = 1; d < levels.length && d <= filters.length; d++) {
      const options = await children(filters.slice(0, d));
      choices.push(options);
      if (filters[d]) {
        const match = options.find((o) => o.id === filters[d].id);
        if (match) filters[d] = match;
        else filters = filters.slice(0, d);
      }
    }
    view.innerHTML =
      '<h1>Leaderboards</h1><div class="filters">' +
      levels
        .slice(0, choices[4]?.length ? 5 : 4)
        .map(
          (name, d) =>
            `<label>${name}<select data-filter="${d}" ${choices[d]?.length ? "" : "disabled"}><option value="">${d === 0 ? "All courses" : "All " + name.toLowerCase() + "s"}</option>${(choices[d] || []).map((o, i) => `<option value="${i}" ${filters[d]?.name === o.name ? "selected" : ""}>${esc(o.name)}</option>`).join("")}</select></label>`,
        )
        .join("") +
      "</div>";
  }
  view.onchange = (e) => {
    const select = e.target;
    if (!select.matches("[data-filter]") || busy) return;
    const d = Number(select.dataset.filter);
    perform(async () => {
      filters = filters.slice(0, d);
      if (select.value !== "") filters.push(choices[d][Number(select.value)]);
      await draw();
      view
        .querySelector('[data-filter="' + d + '"]')
        ?.focus({ preventScroll: true });
    });
  };
  async function draw(page = 0, restoring = false) {
    version++;
    boardScope = null;
    board.hidden = true;
    boardPage = page;
    const inRoom = active && mode === "browse";
    const nav = $("#navigation");
    nav.innerHTML =
      mode !== "profile" &&
      (trail.length || mode !== "browse" || path.length || active)
        ? btn("previous", icon(ArrowLeft) + "Back", "go-back")
        : "";
    if (active && !inRoom)
      nav.innerHTML += btn(
        "return-room",
        icon(Timer) + "Return to room",
        "go-back",
      );
    $("#study-room").toggleAttribute("compact", !inRoom);
    if (mode === "profile") {
      view.replaceChildren();
      profile.open();
      return;
    }
    profile.hide();
    const focus = active && mode === "browse";
    if (mode === "boards") await showFilters();
    else if (focus) view.replaceChildren();
    else await drawContent();
    if (mode === "history") return;
    boardScope = focus
      ? {
          course: active.path[0],
          id: active.topic_id,
          label: active.path.at(-1),
        }
      : scopeOf(mode === "boards" ? filters : path);
    board.hidden = false;
    board.innerHTML = '<p class="empty">Loading rankings…</p>';
    if (restoring) await ranks();
    else ranks();
  }
  function meter({ done = 0, total = 0 } = {}, label = "") {
    const percent = total ? Math.floor((100 * done) / total) : 0;
    return `<span class="meter"><span class="numbers"><span>${label ? `<span class="scope">${esc(label)}</span>` : ""}${done} of ${total} completed</span><span>${percent}%</span></span><span class="track" aria-hidden="true"><span style="width:${percent}%"></span></span></span>`;
  }
  function summary(label) {
    const counts = items.reduce(
      (sum, row) => ({
        done: sum.done + row.done,
        total: sum.total + row.total,
      }),
      { done: 0, total: 0 },
    );
    return `<div class="summary" aria-live="polite">${meter(counts, label)}</div>`;
  }
  function completion(id, name, done) {
    return `<button type="button" data-act="completion" data-item="${esc(id)}" aria-label="Completed · ${esc(name)}" aria-pressed="${!!done}" class="completion">${icon(done ? CircleCheck : Circle)}${done ? "Completed" : "Not completed"}</button>`;
  }
  async function setCompletion(button) {
    const id = button.dataset.item;
    const done = button.getAttribute("aria-pressed") === "true";
    button.disabled = true;
    try {
      const table = db.from("nook_completions");
      if (done)
        await request(
          table.delete().eq("item_id", id).eq("user_id", account.id),
        );
      else
        await request(
          table.upsert(
            { item_id: id },
            { onConflict: "user_id,item_id", ignoreDuplicates: true },
          ),
        );
      await drawContent();
      view
        .querySelector('[data-item="' + id + '"]')
        ?.focus({ preventScroll: true });
    } catch (error) {
      button.disabled = false;
      const note = document.createElement("div");
      note.setAttribute("role", "status");
      note.className = "progress-error";
      note.textContent =
        "Unable to confirm this change. Refresh the page and try again.";
      view.querySelector(".progress-error")?.remove();
      button.closest(".syllabus,.ready").after(note);
    }
  }
  async function drawContent() {
    const depth = level();
    if (mode === "history") {
      const list = await request(
        db
          .from("nook_sessions")
          .select("id,path,elapsed_ms,ended_at")
          .not("ended_at", "is", null)
          .order("ended_at", { ascending: false })
          .range(offset, offset + pageSize),
      );
      view.innerHTML =
        "<h1>Study history</h1>" +
        (list.length
          ? list
              .slice(0, pageSize)
              .map(
                (s) =>
                  `<div class="row"><div class="grow"><small>${esc(new Date(s.ended_at).toLocaleString())}</small><h3>${esc(s.path.at(-1))}</h3><p>${esc(s.path.slice(0, -1).join(" / "))}</p></div><strong>${duration(s.elapsed_ms)}</strong></div>`,
              )
              .join("")
          : "<p>Your finished sessions will appear here.</p>") +
        `<footer>${offset ? btn("newer", "Newer") : ""}${list.length > pageSize ? btn("older", "Older") : ""}</footer>`;
      return;
    }
    const progress = await request(
      db.rpc("nook_progress", {
        p_course: path[0]?.name ?? null,
        p_parent: current()?.id ?? null,
      }),
    );
    items = progress.items;
    if (!depth) {
      const name = account.user_metadata?.full_name?.trim?.().split(/\s+/)[0];
      view.innerHTML = `<small>${icon(Leaf)} Namaste${name ? ", " + esc(name) : ""}</small><h1>What will you study today?</h1><p>Choose a course to explore your syllabus.</p>
   ${summary("Overall progress")}<div class="courses">${courses.map((c, i) => btn("course", `${sprig(i)}<span class="badge">${icon(i ? Stethoscope : Flower2)}</span><b>${c}</b><span>${i ? "Medicine & Surgery" : "Ayurvedic Medicine & Surgery"}</span>${meter(items.find((row) => row.id === c))}<strong>View sections ${icon(ArrowRight)}</strong>`, "card", i)).join("")}</div>`;
      return;
    }

    if (depth === 5 || (depth === 4 && !items.length)) {
      const addFirst =
        admin && depth === 4
          ? '<div class="first-child">' +
            btn("add", icon(Plus) + "Add subtopic") +
            "</div>"
          : "";
      view.innerHTML =
        crumb() +
        addFirst +
        `<div class="ready"><small>${icon(Timer)} Focus timer</small><h1>${esc(current().name)}</h1>${active ? "<p>Finish the current session before starting another.</p>" : btn("start", icon(Play) + "Start timer", "solid")}${completion(current().id, current().name, progress.marked)}</div>`;
      return;
    }
    const noun = levels[depth].toLowerCase();
    view.innerHTML =
      crumb() +
      `<div class="heading"><h1>${titles[depth]}</h1>${admin ? btn("add", icon(Plus) + "Add " + noun, "solid") : ""}</div>` +
      summary(current().name) +
      (items.length
        ? items
            .map(
              (item, i) =>
                `<div class="row syllabus">${btn("select", icon([null, BookMarked, BookOpen, Leaf, Sprout][depth]) + '<span class="item-name"><span>' + esc(item.name) + "</span>" + (item.leaf ? "" : meter(item)) + "</span>" + icon(ChevronRight), "grow", i)}${item.leaf ? completion(item.id, item.name, item.done) : ""}${admin ? control("edit", Pencil, "Edit " + item.name, i) + control("delete", Trash2, "Delete " + item.name, i) : ""}</div>`,
            )
            .join("")
        : `<div class="ready">No ${noun}s yet. ${admin ? "Add the first " + noun + " above." : "Your admin can add them here."}</div>`);
  }
  function editor(action, item) {
    edit = { action, item };
    const remove = action === "delete";
    $("#label").textContent =
      action[0].toUpperCase() +
      action.slice(1) +
      " " +
      levels[level()].toLowerCase();
    $("form p").textContent = remove
      ? "Delete “" +
        item.name +
        "”" +
        (level() < 4 ? " and everything inside it" : "") +
        "? This cannot be undone. Study records will be kept."
      : "Under " + current().name;
    input.disabled = input.hidden = remove;
    input.value = item?.name || "";
    input.setCustomValidity("");
    $("form .solid").textContent = remove ? "Delete" : "Save";
    dialog.showModal();
    if (!remove) input.select();
  }
  async function save() {
    const { action, item } = edit;
    const name = input.value.trim();
    const table = db.from("nook_items");
    const mutation =
      action === "add"
        ? table.insert({
            course: path[0].name,
            depth: level(),
            parent_id: current().id ?? null,
            name,
          })
        : action === "edit"
          ? table.update({ name }).eq("id", item.id)
          : table.delete().eq("id", item.id);
    await request(mutation.select("id").single());
    await draw();
  }
  async function refresh() {
    const roles = await request(db.from("nook_admin").select("user_id"));
    admin = roles.some((r) => r.user_id === account.id);
    await timer();
    await draw(boardPage);
  }
  async function perform(fn) {
    if (busy || disposed) return;
    busy = true;
    $("[role=alert]").innerHTML = "";
    $("main").setAttribute("aria-busy", "true");
    try {
      await fn();
    } catch (e) {
      view.replaceChildren();
      version++;
      boardScope = null;
      board.hidden = true;
      $("[role=alert]").innerHTML =
        esc(
          e.code === "23505"
            ? "That name or timer already exists."
            : e.message || "Connection lost.",
        ) +
        " " +
        btn("refresh", icon(RefreshCw) + "Refresh");
    } finally {
      busy = false;
      $("main").removeAttribute("aria-busy");
    }
  }
  input.oninput = () => input.setCustomValidity("");
  $("form").onsubmit = (e) => {
    e.preventDefault();
    if (!input.disabled && !input.value.trim()) {
      input.setCustomValidity("Enter a name.");
      input.reportValidity();
      return;
    }
    dialog.close();
    perform(save);
  };
  root.addEventListener("click", (e) => {
    const button = e.target.closest("button[data-act]");
    if (!button || busy || profile.saving()) return;
    const act = button.dataset.act,
      i = Number(button.dataset.i);
    perform(async () => {
      if (act === "previous") return goBack();
      if (
        [
          "profile",
          "boards",
          "history",
          "home",
          "course",
          "select",
          "back",
          "return-room",
        ].includes(act)
      ) {
        if (
          !(["profile", "boards", "history"].includes(act) && act === mode) &&
          !(act === "home" && !path.length && mode === "browse")
        )
          remember();
      }
      switch (act) {
        case "cancel":
          return dialog.close();
        case "logout":
          room?.close();
          room = undefined;
          try {
            return await logout();
          } catch (error) {
            await timer();
            throw error;
          }
        case "refresh":
          path = [];
          mode = "browse";
          return refresh();
        case "profile":
          if (mode !== "profile") {
            mode = "profile";
          }
          break;
        case "return-room":
        case "home":
          mode = "browse";
          path = [];
          break;
        case "boards":
          mode = "boards";
          filters = [];
          break;
        case "history":
          mode = "history";
          offset = 0;
          break;
        case "older":
          offset += pageSize;
          break;
        case "newer":
          offset -= pageSize;
          break;
        case "completion":
          return setCompletion(button);
        case "course":
          path = [{ name: courses[i] }];
          break;
        case "select":
          path.push(items[i]);
          break;
        case "back":
          path = path.slice(0, i + 1);
          break;
        case "add":
        case "delete":
        case "edit":
          return editor(act, items[i]);
        case "start":
          const prior = active?.id;
          await timer("start", current().id);
          remember();
          trail.at(-1).session = prior;
          path = [];
          mode = "browse";
          break;
        case "pause":
        case "resume":
          await timer(act, active.id);
          return;
        case "finish":
          await timer(act, active.id);
          if (trail.at(-1)?.mode === "explore") trail.at(-1).mode = "browse";
          mode = "history";
          offset = 0;
          break;
      }
      await draw();
      if (!["pause", "resume"].includes(act)) window.scrollTo(0, 0);
    });
  });
  const sync = () => {
    if (!document.hidden && !dialog.open && !studentDialog.open) {
      if (mode === "profile") profile.checkEmail();
      perform(refresh);
    }
  };
  document.addEventListener("visibilitychange", sync);
  const polling = setInterval(() => {
    if (!document.hidden && !busy && !dialog.open && !studentDialog.open)
      ranks();
  }, 15000);
  const interval = setInterval(tick, 300);
  const start = setTimeout(() => perform(refresh), 0);
  return {
    id: account.id,
    dispose() {
      disposed = true;
      studentDialog.close();
      photos.clear();
      profile.dispose();
      room?.close();
      clearInterval(interval);
      clearInterval(polling);
      clearTimeout(start);
      document.removeEventListener("visibilitychange", sync);
      host.remove();
    },
  };
}
