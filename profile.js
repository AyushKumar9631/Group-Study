import styles from "./profile.css?inline";
import {
  createElement,
  ArrowLeft,
  Camera,
  KeyRound,
  Mail,
  ChevronDown,
  Leaf,
  Eye,
  EyeOff,
} from "lucide";
const icon = (shape) =>
  createElement(shape, { "aria-hidden": "true" }).outerHTML;
const colors = [
  "#246650",
  "#945537",
  "#426184",
  "#784972",
  "#735a27",
  "#386668",
];
const fullname = (u) =>
  typeof u.user_metadata?.full_name === "string"
    ? u.user_metadata.full_name.trim()
    : "";
export function avatar(node, name, photo) {
  const initial = Array.from(name.trim() || "?")[0].toUpperCase();
  node.style.backgroundColor = colors[initial.codePointAt(0) % colors.length];
  node.textContent = initial;
  if (photo?.startsWith("data:image/jpeg;base64,/9j/")) {
    const img = new Image();
    img.alt = "";
    img.onerror = () => {
      if (node.contains(img)) node.textContent = initial;
    };
    img.src = photo;
    node.replaceChildren(img);
  }
}
// Encode a small centered square. Original files and their metadata stay on the device.
async function thumbnail(file) {
  if (
    !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
    file.size > 5242880
  )
    throw Error("Choose a JPG, PNG or WebP file up to 5 MB.");
  const src = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    const size = Math.min(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#faf9f3";
    ctx.fillRect(0, 0, 256, 256);
    ctx.drawImage(
      img,
      (img.naturalWidth - size) / 2,
      (img.naturalHeight - size) / 2,
      size,
      size,
      0,
      0,
      256,
      256,
    );
    return canvas.toDataURL("image/jpeg", 0.84);
  } finally {
    URL.revokeObjectURL(src);
  }
}
function password(label, name, auto = "current-password") {
  return `<label>${label}<span class="password"><input name="${name}" type="password" required autocomplete="${auto}" ${auto === "new-password" ? 'minlength="8"' : ""}><button type="button" aria-label="Show password" class="reveal">${icon(Eye)}</button></span></label>`;
}
export function createProfile(db, initial, host, nav, redirect, onUser, back) {
  let user = initial,
    values = {},
    draft = null,
    saving = false,
    disposed = false,
    loaded = false,
    revision = 0;
  const root = host.attachShadow({ mode: "open" });
  const $ = (s) => root.querySelector(s);
  const display = (u) => fullname(u) || u.email || "Student";
  function updateUser(u) {
    if (disposed || u?.id !== initial.id) return;
    user = u;
    onUser(u);
    avatar(nav, display(u), values.photo);
    if (!$("#address")) return;
    $("#address").textContent = u.email;
    $("#pending").textContent = u.new_email
      ? "Pending change to " +
        u.new_email +
        ". Check both inboxes for confirmation links."
      : "";
  }
  updateUser(user);
  const {
    data: { subscription },
  } = db.auth.onAuthStateChange((event, s) => {
    if (s?.user) updateUser(s.user);
  });
  async function checkEmail() {
    try {
      const { data, error } = await db.auth.getUser();
      if (!error) updateUser(data.user);
    } catch {}
  }
  async function load() {
    const ticket = ++revision;
    try {
      const { data, error } = await db
        .from("nook_profiles")
        .select("dob,course,study_year,college,photo")
        .eq("user_id", initial.id)
        .maybeSingle();
      if (disposed || ticket !== revision) return;
      if (error) throw error;
      loaded = true;
      values = data || {};
      updateUser(user);
      if (!host.hidden) render();
    } catch {
      if (!disposed && ticket === revision && !host.hidden) {
        root.innerHTML = `<style>${styles}</style><p>Could not load profile. Check your connection and make sure sql/05_profile.sql has been applied.</p><button id="retry">Retry</button>`;
        $("#retry").onclick = load;
      }
    }
  }
  // Defer database work until the auth callback has released its lock.
  const start = setTimeout(load, 0);
  function render() {
    const now = new Date();
    const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 10);
    root.innerHTML = `<style>${styles}</style>
   <button id="back" type="button">${icon(ArrowLeft)} Back</button>
   <div class="hero"><div id="avatar"></div><div class="identity"><small>${icon(Leaf)} My profile</small><h1></h1><p id="address"></p></div></div>
   <div class="layout">
   <form id="details">
    <h2>Personal details</h2>
    <div class="tools"><input id="file" hidden type="file" accept="image/jpeg,image/png,image/webp">
    <button type="button" id="pick">${icon(Camera)} Upload photo</button><button type="button" id="remove">Remove photo</button></div>
    <p>JPG, PNG or WebP up to 5 MB. Photos are cropped to a square.</p>
    <label>Full name<input name="fullname" required maxlength="80" autocomplete="name"></label>
    <label>Date of birth<input name="dob" type="date" autocomplete="bday" min="1900-01-01" max="${today}"></label>
    <div class="pair">
      <label>Course<select name="course"><option value="">Select course</option><option>BAMS</option><option>MBBS</option></select></label>
      <label>Study year<select name="study_year"><option value="">Select year</option>${[1, 2, 3, 4, 5].map((n) => `<option value="${n}">Year ${n}</option>`).join("")}<option>Internship</option><option>Graduated</option></select></label>
    </div>
    <label>College<input name="college" placeholder="Your college or university" maxlength="120" autocomplete="organization"></label>
    <p class="note">Signed-in students can open your leaderboard profile to see your name, photo, course, study year, college, study totals and progress. Your birth date and email stay private.</p>
    <button class="save">Save changes</button><p role="status"></p>
   </form>
   <aside><h2>Account security</h2>
   <p id="pending"></p>
   <details><summary>${icon(Mail)} Change email ${icon(ChevronDown)}</summary>
    <form id="email" method="post">
     <p>Verify your password, then confirm the change from both inboxes.</p>
     <label>New email<input name="newEmail" type="email" autocomplete="email" required></label>
     ${password("Current password", "current")}
     <button class="save">Send confirmation links</button><p role="status"></p>
    </form></details>
   <details><summary>${icon(KeyRound)} Change password ${icon(ChevronDown)}</summary>
    <form id="password" method="post">
     ${password("Current password", "current")}
     ${password("New password", "next", "new-password")}
     ${password("Confirm new password", "repeat", "new-password")}
     <p>Use at least 8 characters.</p>
     <button class="save">Update password</button><p role="status"></p>
    </form></details></aside></div>`;
    draft = values.photo || null;
    const form = $("#details"),
      fields = form.elements;
    fields.fullname.value = fullname(user);
    for (const key of ["dob", "course", "study_year", "college"])
      fields[key].value = values[key] || "";
    function preview() {
      const name = fields.fullname.value.trim() || display(user);
      $("h1").textContent = name;
      avatar($("#avatar"), name, draft);
      $("#remove").hidden = !draft;
    }
    preview();
    updateUser(user);
    $("#back").onclick = () => {
      if (!saving) back();
    };
    fields.fullname.oninput = preview;
    $("#pick").onclick = () => $("#file").click();
    $("#remove").onclick = () => {
      draft = null;
      preview();
      message(form, "Save changes to restore your initial.");
    };
    $("#file").onchange = async (e) => {
      const file = e.target.files[0];
      e.target.value = "";
      if (!file) return;
      await execute(form, async () => {
        draft = await thumbnail(file);
        preview();
        return "Photo ready. Save changes to keep it.";
      });
    };
    for (const btn of root.querySelectorAll(".reveal")) {
      btn.onclick = () => {
        const input = btn.previousElementSibling;
        const show = input.type === "password";
        input.type = show ? "text" : "password";
        btn.innerHTML = icon(show ? EyeOff : Eye);
        btn.setAttribute(
          "aria-label",
          show ? "Hide password" : "Show password",
        );
      };
    }
    for (const section of root.querySelectorAll("details"))
      section.ontoggle = () => {
        if (!section.open) clearSecret(section.querySelector("form"));
      };
    for (const f of root.querySelectorAll("form"))
      f.onsubmit = (e) => {
        e.preventDefault();
        execute(f, async () => {
          if (f === form) {
            const name = fields.fullname.value.trim();
            if (!name) throw Error("Enter your full name.");
            const entry = { user_id: initial.id, photo: draft };
            for (const key of ["dob", "course", "study_year", "college"])
              entry[key] = fields[key].value.trim() || null;
            const { error } = await db
              .from("nook_profiles")
              .upsert(entry, { onConflict: "user_id" });
            if (error) throw error;
            values = entry;
            updateUser(user);
            if (name !== fullname(user)) {
              const result = await db.auth.updateUser({
                data: { full_name: name },
              });
              if (result.error)
                throw Error(
                  "Other details saved. Name update failed. " +
                    result.error.message,
                );
              updateUser(result.data.user);
            }
            fields.fullname.value = name;
            preview();
            return "Profile saved.";
          }
          const old = f.elements.current.value;
          const email = f.elements.newEmail?.value.trim();
          const next = f.elements.next?.value;
          if (f.id === "email") {
            if (!redirect)
              throw Error(
                "Set VITE_SITE_URL to the live HTTPS address before changing email.",
              );
            if (email.toLowerCase() === user.email.toLowerCase())
              throw Error("Enter a different email address.");
          } else {
            if (next !== f.elements.repeat.value)
              throw Error("The new passwords do not match.");
            if (next === old)
              throw Error("Choose a password different from the current one.");
          }
          // Authenticate against the signed-in address, never an address entered in the form.
          const current = await db.auth.getUser();
          if (current.error || current.data.user?.id !== initial.id)
            throw Error("Please sign in again.");
          const auth = await db.auth.signInWithPassword({
            email: current.data.user.email,
            password: old,
          });
          if (auth.error)
            throw Error(
              auth.error.code === "invalid_credentials"
                ? "The current password is incorrect."
                : auth.error.message,
            );
          if (disposed || auth.data.user?.id !== initial.id)
            throw Error("Account changed. Please sign in again.");
          const result =
            f.id === "email"
              ? await db.auth.updateUser(
                  { email },
                  { emailRedirectTo: redirect },
                )
              : await db.auth.updateUser({
                  current_password: old,
                  password: next,
                });
          if (result.error) throw result.error;
          updateUser(result.data.user);
          f.reset();
          if (f.id === "password") return "Password updated.";
          return user.email.toLowerCase() === email.toLowerCase()
            ? "Email updated."
            : "Confirmation requested. Follow the links in your current and new inboxes.";
        });
      };
  }
  function message(form, text, error = false) {
    const status = form.querySelector("[role=status]");
    status.textContent = text;
    status.className = error ? "error" : "ok";
  }
  function clearSecret(form) {
    for (const button of form.querySelectorAll(".reveal")) {
      const field = button.previousElementSibling;
      field.value = "";
      field.type = "password";
      button.innerHTML = icon(Eye);
      button.setAttribute("aria-label", "Show password");
    }
  }
  async function execute(form, fn) {
    if (saving) return;
    saving = true;
    const controls = root.querySelectorAll("button,select,input");
    controls.forEach((x) => (x.disabled = true));
    message(form, "Saving…");
    try {
      message(form, await fn());
    } catch (e) {
      message(form, e.message || "Unable to save. Try again.", true);
    } finally {
      clearSecret(form);
      saving = false;
      controls.forEach((x) => (x.disabled = false));
    }
  }
  return {
    open() {
      if (!host.hidden) return;
      host.hidden = false;
      nav.setAttribute("aria-current", "page");
      if (loaded) render();
      else {
        root.innerHTML = "<p>Loading profile…</p>";
        load();
      }
      checkEmail();
      host.scrollIntoView({ block: "start" });
    },
    hide() {
      if (!host.hidden) {
        host.hidden = true;
        root.replaceChildren();
        nav.removeAttribute("aria-current");
      }
    },
    checkEmail,
    saving: () => saving,
    dispose() {
      disposed = true;
      clearTimeout(start);
      subscription.unsubscribe();
      root.replaceChildren();
    },
  };
}
