import css from "./study.css?inline";
import {
  createElement,
  Leaf,
  Stethoscope,
  ArrowRight,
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
} from "lucide";

const courses = ["BAMS", "MBBS"];
const levels = ["Course", "Section", "Chapter", "Topic"];
const titles = [
  "Choose your course",
  "Choose a section",
  "Choose a chapter",
  "Choose a topic",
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

export function openStudy(db, account, logout) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>${css}</style><header><nav><button data-act="home" class="brand">${icon(Sprout)}Study Nook</button><button data-act="history">${icon(History)}History</button><button data-act="logout" title="Log out" aria-label="Log out">${icon(LogOut)}</button></nav></header>
 <main><div role="alert"></div><div id="active"></div><div id="view">Loading your courses…</div></main>
 <dialog aria-labelledby="label"><form><h2 id="label"></h2><p></p><input maxlength="120" aria-label="Name" required autocomplete="off"><footer><button type="button" data-act="cancel">Cancel</button><button class="solid" type="submit"></button></footer></form></dialog>`;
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
      ? `<article><div><small>${running ? "Studying" : "Paused"} · ${esc(active.path[0])}</small><h3>${esc(active.path[3])}</h3><p>${esc(active.path.slice(1, 3).join(" / "))}</p></div><time></time><div class="controls">${running ? btn("pause", icon(Pause) + "Pause") : btn("resume", icon(Play) + "Resume")}${btn("finish", icon(Square) + "Finish & save", "solid")}</div></article>`
      : "";
    tick();
    return session;
  }
  async function draw() {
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
        btn("home", "← Courses", "back") +
        "<h1>Study history</h1>" +
        (list.length
          ? list
              .slice(0, pageSize)
              .map(
                (s) =>
                  `<div class="row"><div class="grow"><small>${esc(new Date(s.ended_at).toLocaleString())}</small><h3>${esc(s.path[3])}</h3><p>${esc(s.path.slice(0, 3).join(" / "))}</p></div><strong>${duration(s.elapsed_ms)}</strong></div>`,
              )
              .join("")
          : "<p>Your finished sessions will appear here.</p>") +
        `<footer>${offset ? btn("newer", "Newer") : ""}${list.length > pageSize ? btn("older", "Older") : ""}</footer>`;
      return;
    }
    if (!depth) {
      const name = account.user_metadata?.full_name?.trim?.().split(/\s+/)[0];
      view.innerHTML = `<small>${icon(Leaf)} Namaste${name ? ", " + esc(name) : ""}</small><h1>What will you study today?</h1><p>Choose a course to explore your syllabus.</p>
   <div class="courses">${courses.map((c, i) => btn("course", `${sprig(i)}<span class="badge">${icon(i ? Stethoscope : Flower2)}</span><b>${c}</b><span>${i ? "Medicine & Surgery" : "Ayurvedic Medicine & Surgery"}</span><strong>View sections ${icon(ArrowRight)}</strong>`, "card", i)).join("")}</div>`;
      return;
    }
    if (depth === 4) {
      view.innerHTML =
        crumb() +
        `<div class="ready"><small>${icon(Timer)} Focus timer</small><h1>${esc(current().name)}</h1>${active ? "<p>Finish the current session before starting another.</p>" : btn("start", icon(Play) + "Start timer", "solid")}</div>`;
      return;
    }
    let query = db
      .from("nook_items")
      .select("id,name")
      .eq("course", path[0].name)
      .eq("depth", depth)
      .order("created_at")
      .order("id");
    items = await request(
      depth === 1
        ? query.is("parent_id", null)
        : query.eq("parent_id", current().id),
    );
    const noun = levels[depth].toLowerCase();
    view.innerHTML =
      crumb() +
      `<div class="heading"><h1>${titles[depth]}</h1>${admin ? btn("add", icon(Plus) + "Add " + noun, "solid") : ""}</div>` +
      (items.length
        ? items
            .map(
              (item, i) =>
                `<div class="row">${btn("select", icon([null, BookMarked, BookOpen, Leaf][depth]) + "<span>" + esc(item.name) + "</span>" + icon(ChevronRight), "grow", i)}${admin ? control("edit", Pencil, "Edit " + item.name, i) + control("delete", Trash2, "Delete " + item.name, i) : ""}</div>`,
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
        (level() < 3 ? " and everything inside it" : "") +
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
    await draw();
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
    if (!button || busy) return;
    const act = button.dataset.act,
      i = Number(button.dataset.i);
    perform(async () => {
      switch (act) {
        case "cancel":
          return dialog.close();
        case "logout":
          return logout();
        case "refresh":
          path = [];
          mode = "browse";
          return refresh();
        case "home":
          mode = "browse";
          path = [];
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
          await timer("start", current().id);
          path.pop();
          break;
        case "pause":
        case "resume":
          await timer(act, active.id);
          break;
        case "finish":
          await timer(act, active.id);
          mode = "history";
          offset = 0;
          break;
      }
      await draw();
    });
  });
  const sync = () => {
    if (!document.hidden && !dialog.open) perform(refresh);
  };
  document.addEventListener("visibilitychange", sync);
  const interval = setInterval(tick, 300);
  const start = setTimeout(() => perform(refresh), 0);
  return {
    id: account.id,
    dispose() {
      disposed = true;
      clearInterval(interval);
      clearTimeout(start);
      document.removeEventListener("visibilitychange", sync);
      host.remove();
    },
  };
}
