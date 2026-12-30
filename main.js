import "@fontsource-variable/dm-sans";
import { createClient } from "@supabase/supabase-js";
import { createIcons, User, Mail, Lock, Eye, EyeOff, ArrowRight } from "lucide";

const $ = (selector) => document.querySelector(selector);
const form = $("form");
const { fullname, email, password } = form.elements;
const status = $("#status");
const submit = $("form .primary");
const url = import.meta.env.VITE_SUPABASE_URL?.trim();
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();
// Use the production origin even when signup starts on localhost or a preview.
function confirmationUrl(value) {
  try {
    const site = new URL(value?.trim());
    if (
      site.protocol !== "https:" ||
      site.username ||
      site.password ||
      site.pathname !== "/" ||
      site.search ||
      site.hash ||
      /(^|\.)localhost\.?$|^127\.|^0\.0\.0\.0$|^\[::1\]$/i.test(site.hostname)
    )
      return null;
    return site.origin + "/";
  } catch {
    return null;
  }
}
const emailRedirectTo = confirmationUrl(import.meta.env.VITE_SITE_URL);
const badLink = /(?:#|&|\?)error=/.test(location.href);
let client,
  user,
  signup,
  busy = false;
try {
  if (url && key && !key.startsWith("sb_secret_"))
    client = createClient(url, key);
} catch {
  console.warn("Check your Supabase environment variables.");
}

function setVisible(visible) {
  password.type = visible ? "text" : "password";
  $("#reveal").setAttribute(
    "aria-label",
    visible ? "Hide password" : "Show password",
  );
  $("#reveal").innerHTML = visible
    ? '<i data-lucide="eye-off"></i>'
    : '<i data-lucide="eye"></i>';
  createIcons({ icons: { User, Mail, Lock, Eye, EyeOff, ArrowRight } });
}

const signupBack = document.createElement("button");
signupBack.type = "button";
signupBack.textContent = "← Back";
signupBack.style.cssText =
  "font-size:15px;font-weight:650;margin-bottom:18px;padding:5px 0";
signupBack.onclick = () => {
  location.hash = "login";
};
$("h1").before(signupBack);
function render() {
  signup = location.hash === "#signup";
  signupBack.hidden = !signup || !!user;
  form.reset();
  setVisible(false);
  status.textContent = "";
  form.hidden = $(".switch").hidden = !!user;
  $("#logout").hidden = !user;
  $("h1").textContent = user
    ? "You’re logged in!"
    : signup
      ? "Create an account"
      : "Welcome back!";
  document.title = $("h1").textContent + " · Study Nook";
  $("#intro").textContent = user
    ? "Signed in as " + user.email
    : signup
      ? "Join your friends on Study Nook."
      : "Log in to your study space.";
  $("#nameRow").hidden = fullname.disabled = !signup;
  fullname.required = signup;
  password.minLength = signup ? 8 : 1;
  password.autocomplete = signup ? "new-password" : "current-password";
  password.placeholder = signup
    ? "At least 8 characters"
    : "Enter your password";
  $("b").textContent = signup ? "Create account" : "Log in";
  $(".switch span").textContent = signup
    ? "Already have an account?"
    : "Don’t have an account?";
  $("a").textContent = signup ? "Log in" : "Sign up";
  $("a").href = signup ? "#login" : "#signup";
}

$("#reveal").onclick = () => setVisible(password.type === "password");
window.onhashchange = () => {
  render();
  $("h1").focus();
};
render();
if (badLink)
  status.textContent = "This confirmation link is invalid or has expired.";
client?.auth.onAuthStateChange((event, session) => {
  if (session?.user.id === user?.id) return;
  user = session?.user;
  if (user && signup) history.replaceState(null, "", "/");
  render();
});

async function run(action) {
  if (busy) return;
  status.className = "";
  if (!client) {
    status.textContent =
      "Connect Supabase first. Check the URL and publishable key in your environment settings.";
    return;
  }
  busy = submit.disabled = $("#logout").disabled = true;
  status.textContent = "";
  try {
    const { data, error } = await action();
    if (error) {
      status.textContent = error.message;
    } else if (data?.user && !data.session) {
      form.reset();
      setVisible(false);
      status.className = "success";
      status.textContent =
        "Check your inbox for a confirmation link. If you already have an account, log in.";
    }
  } catch {
    status.textContent =
      "Unable to connect. Check your connection and try again.";
  } finally {
    busy = submit.disabled = $("#logout").disabled = false;
  }
}

form.onsubmit = (event) => {
  event.preventDefault();
  if (signup && !fullname.value.trim()) {
    status.className = "";
    status.textContent = "Please enter your name.";
    fullname.focus();
    return;
  }
  if (signup && !emailRedirectTo) {
    status.className = "";
    status.textContent =
      "Signup is unavailable. Set VITE_SITE_URL to the live HTTPS site address.";
    return;
  }
  const credentials = { email: email.value.trim(), password: password.value };
  run(() =>
    signup
      ? client.auth.signUp({
          ...credentials,
          options: {
            data: { full_name: fullname.value.trim() },
            emailRedirectTo,
          },
        })
      : client.auth.signInWithPassword(credentials),
  );
};
$("#logout").onclick = () => run(() => client.auth.signOut({ scope: "local" }));
submit.disabled = false;

import { openStudy } from "./study.js";
let closeStudy;
client?.auth.onAuthStateChange((_event, session) => {
  const account = session?.user;
  if (closeStudy?.id === account?.id) return;
  closeStudy?.dispose();
  closeStudy = undefined;
  $("main").hidden = !!account;
  if (account) {
    closeStudy = openStudy(
      client,
      account,
      async () => {
        const { error } = await client.auth.signOut({ scope: "local" });
        if (error) throw error;
      },
      emailRedirectTo,
    );
  }
});
