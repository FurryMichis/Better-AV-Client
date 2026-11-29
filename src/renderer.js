"use strict";
// Interfaz. Todo el contenido que viene del aula se inserta con textContent
// (helper h), nunca con innerHTML, para que un curso no pueda inyectar código.

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const aula = window.betteravClient;
const IS_MAC = aula.platform === "darwin" || /Mac/i.test(navigator.platform);
const MOD = IS_MAC ? "⌘" : "Ctrl";   // tecla modificadora que se muestra en los textos

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
const clear = el => { el.textContent = ""; return el; };

// 0.8.5 · Filtro de palabras (se activa/desactiva en Ajustes). Solo tapa al mostrar; lo escrito no se modifica.
const WF = { on: true };
const wf = t => (WF.on && typeof filterText === "function" ? filterText(t) : t);

async function api(fn, ...args) {
  const r = await aula[fn](...args);
  if (!r.ok) throw new Error(r.error);
  return r.data;
}

// ------------------------------------------------------------------ utilidades UI
const toastEl = $("#toast");
let toastTimer;
function notify(message) {
  toastEl.textContent = message;
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), 3200);
}

function showLoading(text) { $("#loading-text").textContent = text; $("#loading").hidden = false; }
function hideLoading() { $("#loading").hidden = true; }
aula.onProgress(msg => { $("#loading-text").textContent = msg; });

const fmtDate = ts => ts
  ? new Date(ts * 1000).toLocaleString("es-ES", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
  : "";
const fmtDay = ts => new Date(ts * 1000).toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" });
const fmtSize = n => !n ? "" : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`;
// Icono de instancia: emoji/símbolo (texto) o imagen (data URL).
function paintIcon(el, icon, fallback = "M") {
  el.textContent = ""; el.style.backgroundImage = ""; el.classList.remove("has-img");
  if (typeof icon === "string" && icon.startsWith("data:image/")) { el.style.backgroundImage = `url("${icon}")`; el.classList.add("has-img"); }
  else el.textContent = icon || fallback;
  return el;
}
// Icono del gorrito de graduación (sin cara y sin emoji). Toma el color del texto (currentColor).
function capIcon(cls = "cap-ico") {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 64 64"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("class", cls);
  for (const d of ["M32 8 63 24 32 40 1 24Z", "M13 33.5 32 43l19-9.5V47c0 6-8.5 9-19 9s-19-3-19-9Z", "M57 27h3v18h-3Z", "M58.5 43l3.5 11h-7Z"]) {
    const p = document.createElementNS(NS, "path"); p.setAttribute("d", d); svg.append(p);
  }
  return svg;
}
const initials = name => String(name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join("").toUpperCase();

// Carga una imagen del aula (con token, desde el proceso principal) y la pone como fondo.
function loadImage(el, url, setter) {
  if (!url || !state.accountId) return;
  api("image", state.accountId, url).then(data => setter(el, data)).catch(() => {});
}
function avatar(url, name, cls = "") {
  const el = h("div", { class: `pic ${cls}`, text: initials(name) });
  loadImage(el, url, (e, data) => { e.style.backgroundImage = `url("${data}")`; e.textContent = ""; e.classList.add("has-img"); });
  return el;
}

function chip(text, kind) { return h("span", { class: `chip ${kind || ""}`, text }); }
function empty(icon, title, text) {
  return h("div", { class: "empty-panel" }, h("div", { class: "empty-icon", text: icon }), h("h2", { text: title }), text && h("p", { text }));
}
function pageTitle(eyebrow, title, sub) {
  return h("div", { class: "page-title" }, h("div", { class: "eyebrow", text: eyebrow }), h("h1", { text: title }), sub && h("p", { text: sub }));
}
const plainText = html => new DOMParser().parseFromString(String(html || ""), "text/html").body.textContent.trim();

// ------------------------------------------------------------------ estado
const state = {
  account: null, accountId: null, data: null, unseen: new Set(),
  view: "courses", courseId: null, sectionId: null, convId: null
};
const courseById = id => state.data.courses.find(c => c.id === id);

// Contador de mensajes sin leer junto a «Mensajes» en la barra lateral.
function setUnread(n) {
  state.unreadMsgs = Math.max(0, Number(n) || 0);
  const b = $("#badge-messages");
  b.textContent = state.unreadMsgs > 99 ? "99+" : String(state.unreadMsgs);
  b.hidden = state.unreadMsgs === 0;
}

// ------------------------------------------------------------------ lanzador
const accountDialog = $("#account-dialog");
const accountForm = $("#account-form");
const crumb = $("#crumb");

function showAccountError(msg) {
  const el = $("#account-error");
  el.textContent = msg || "";
  el.hidden = !msg;
}
function openAccountDialog() { accountForm.reset(); showAccountError(""); accountDialog.showModal(); }
function closeAccountDialog() { accountForm.reset(); accountDialog.close(); }

// 0.8.5 · Buscador de aulas: encuentra el aula por el nombre del centro y rellena el enlace (sin abrir el navegador).
(function avSearchSetup() {
  const input = $("#av-search"), btn = $("#av-search-btn"), box = $("#av-results");
  if (!input || !btn || !box) return;
  const run = async () => {
    const q = input.value.trim();
    if (q.length < 3) { notify("Escribe al menos 3 letras del nombre de tu centro."); return; }
    btn.disabled = true; btn.textContent = "Buscando…";
    clear(box).append(h("div", { class: "muted pad", text: "Buscando aulas y comprobando que se pueden conectar…" })); box.hidden = false;
    try {
      const r = await api("avSearch", q);
      clear(box);
      if (!r.results.length) box.append(h("div", { class: "muted pad", text: r.webFailed ? "No se encontró nada y no se pudo usar el buscador (¿sin conexión?). Pega el enlace de tu aula a mano." : "No se encontró ningún aula con ese nombre. Prueba con otro nombre (añade tu comunidad o provincia) o pega el enlace a mano." }));
      for (const t of r.hints || []) box.append(h("div", { class: "muted pad", text: `${t.platform}: ${t.text}` }));
      for (const a of r.results) box.append(h("button", { class: "av-result", type: "button", onclick: () => {
        $("#instance-url").value = a.url;
        if (!$("#instance-name").value.trim()) $("#instance-name").value = (a.name || q).slice(0, 60);
        box.hidden = true; $("#instance-user").focus();
      } },
        h("span", { class: "item-main" }, h("b", { text: a.name || a.url }), h("span", { class: "muted", text: a.platform ? `${a.platform} · ${a.url}` : a.url })),
        a.compatible ? chip("Compatible", "ok") : chip("Sin acceso para apps", "warn")));
    } catch (e) { clear(box).append(h("div", { class: "form-error", text: e.message })); }
    finally { btn.disabled = false; btn.textContent = "Buscar"; }
  };
  btn.addEventListener("click", run);
  input.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); run(); } });
})();

$("#cancel-account").addEventListener("click", closeAccountDialog);
$("#account-dialog .close").addEventListener("click", closeAccountDialog);
accountDialog.addEventListener("click", e => { if (e.target === accountDialog) closeAccountDialog(); });
$("#add-account").addEventListener("click", openAccountDialog);

accountForm.addEventListener("submit", async e => {
  e.preventDefault();
  const btn = $("#save-account");
  btn.disabled = true; btn.textContent = "Conectando…"; showAccountError("");
  try {
    await api("addAccount", {
      name: $("#instance-name").value,
      url: $("#instance-url").value,
      username: $("#instance-user").value,
      password: $("#instance-password").value
    });
    closeAccountDialog();
    notify("Cuenta guardada.");
    await renderAccounts();
  } catch (err) {
    showAccountError(err.message);
  } finally {
    btn.disabled = false; btn.textContent = "Conectar y guardar";
  }
});

$$(".nav[data-view]").forEach(btn => btn.addEventListener("click", () => {
  $$(".nav[data-view]").forEach(n => n.classList.remove("active"));
  $$("#launcher-shell .view").forEach(v => v.classList.remove("active"));
  btn.classList.add("active");
  $(`#${btn.dataset.view}-view`).classList.add("active");
  const label = btn.cloneNode(true); label.querySelector(".nav-badge")?.remove();
  crumb.textContent = label.textContent.trim().replace(/^\S+\s+/, "").toUpperCase();
  if (btn.dataset.view === "cloud") renderCloud($("#cloud-view")).catch(e => notify(e.message));
  if (btn.dataset.view === "nxmessages") renderBetterAVMessages($("#nxmessages-view")).catch(e => notify(e.message));
  if (btn.dataset.view === "nxfiles") renderNxFiles($("#nxfiles-view")).catch(e => notify(e.message));
  if (btn.dataset.view === "news") renderNews($("#news-view")).catch(e => notify(e.message));
  if (btn.dataset.view === "appearance") renderAppearance($("#appearance-view"));
  if (btn.dataset.view === "settings") renderSettings($("#settings-view")).catch(e => notify(e.message));
}));

async function removeAccount(acc) {
  if (!confirm(`¿Eliminar "${acc.name}"? Se borrarán la contraseña guardada y los datos locales.`)) return;
  try { await api("removeAccount", acc.id); await renderAccounts(); notify("Cuenta eliminada."); }
  catch (e) { notify(e.message); }
}

async function renderAccounts() {
  let list = [];
  try { list = await api("listAccounts"); } catch (e) { notify(e.message); }
  const grid = clear($("#account-grid"));
  for (const acc of list) {
    let host = acc.url;
    try { host = new URL(acc.url).host; } catch { /* se muestra tal cual */ }
    grid.append(h("article", { class: "account-card" },
      h("div", { class: "card-top" }, paintIcon(h("button", { class: "moodle-icon editable", title: "Cambiar icono", "aria-label": "Cambiar icono", onclick: () => openIconDialog(acc) }), acc.icon), h("span", { class: "tag", text: "MOODLE" })),
      h("h3", { text: acc.name }),
      h("p", { class: "muted", text: `Usuario: ${acc.username}` }),
      h("div", { class: "account-meta" }, h("span", { text: "◉" }), host),
      h("button", { class: acc.needsPassword ? "primary" : "secondary", onclick: () => openInstance(acc) },
        acc.needsPassword ? "Introducir contraseña " : "Abrir instancia ", h("span", { text: acc.needsPassword ? "🔑" : "↗" }))
    ));
  }
  grid.append(h("button", { class: "add-card", onclick: openAccountDialog },
    h("span", { text: "＋" }), h("b", { text: "Añadir cuenta" }), h("small", { text: "Conecta un aula Moodle" })));

  const il = clear($("#instance-list"));
  if (!list.length) {
    il.append(h("div", { class: "empty-panel" }, h("div", { class: "empty-icon", text: "◈" }),
      h("h2", { text: "Aún no hay instancias conectadas" }), h("p", { text: "Añade una cuenta para crear tu primera instancia Moodle." }),
      h("button", { class: "primary", onclick: openAccountDialog, text: "＋ Añadir instancia" })));
  } else {
    for (const acc of list) {
      il.append(h("div", { class: "list-row" },
        h("div", { class: "row-main" }, paintIcon(h("span", { class: "moodle-icon sm" }), acc.icon),
          h("div", {}, h("b", { text: acc.name }), h("div", { class: "muted", text: `${acc.url} · ${acc.username}` }))),
        h("div", { class: "row-actions" },
          h("button", { class: "secondary small", onclick: () => openIconDialog(acc), text: "Icono" }),
          h("button", { class: "secondary small", onclick: () => openInstance(acc), text: acc.needsPassword ? "Contraseña" : "Abrir" }),
          h("button", { class: "secondary small danger", onclick: () => removeAccount(acc), text: "Eliminar" }))));
    }
  }
}

// ------------------------------------------------------------------ apariencia (fondos)
const BACKGROUNDS = [
  ["none", "Sólido"], ["nebula", "Nebulosa"], ["sunset", "Atardecer"],
  ["aurora", "Aurora ✦ animado"], ["vivid", "Degradado vivo ✦ animado"], ["galaxy", "Galaxia ✦ animado"],
  ["image", "Imagen propia"], ["video", "Vídeo propio"]
];
const ACCENTS = ["#9b72f2", "#579bfa", "#4ccfc3", "#ed78b8", "#f0985a", "#6fd67c"];
const DEFAULTS = { bg: "none", dim: 30, image: "", video: "", accent: "#9b72f2", zoom: 100, sound: true, volume: 60 };
const STORE_KEY = "nx-appearance";
let look = { ...DEFAULTS };
try { look = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(STORE_KEY) || "{}") }; } catch { /* sin almacenamiento */ }

function saveLookLocal() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(look)); return true; }
  catch { notify("No se pudo guardar (la imagen es demasiado grande)."); return false; }
}
// Guarda y avisa al proceso principal para que suba el aspecto a la cuenta Better AV (si hay sesión iniciada).
function saveLook() {
  const ok = saveLookLocal();
  if (ok) aula.syncLook(look, true).catch(() => {});
  return ok;
}
aula.syncLook(look, false).catch(() => {}); // aspecto actual (sin cambios): lo usa la sincronización al arrancar

let starRaf = 0, starResize = null;
function stopStars() {
  cancelAnimationFrame(starRaf); starRaf = 0;
  if (starResize) { removeEventListener("resize", starResize); starResize = null; }
}
function startStars() {
  if (starRaf || starResize) return;
  const cv = $("#bg-canvas"), ctx = cv.getContext("2d");
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let stars = [], shoot = null, nextShoot = performance.now() + 3000;
  const resize = () => {
    cv.width = innerWidth; cv.height = innerHeight;
    stars = Array.from({ length: Math.round(cv.width * cv.height / 5500) }, () => ({
      x: Math.random() * cv.width, y: Math.random() * cv.height, r: Math.random() * 1.4 + 0.3,
      p: Math.random() * 6.28, s: Math.random() * 0.03 + 0.005, v: Math.random() * 0.18 + 0.02,
      c: Math.random() < 0.2 ? "190,170,255" : Math.random() < 0.15 ? "150,200,255" : "255,255,255"
    }));
  };
  starResize = resize; addEventListener("resize", resize); resize();
  const frame = t => {
    ctx.clearRect(0, 0, cv.width, cv.height);
    for (const st of stars) {
      st.p += st.s; if (!still) st.x -= st.v; if (st.x < -2) st.x = cv.width + 2;
      ctx.fillStyle = `rgba(${st.c},${0.55 + 0.45 * Math.sin(st.p)})`;
      ctx.beginPath(); ctx.arc(st.x, st.y, st.r, 0, 6.283); ctx.fill();
    }
    if (!still) {
      if (!shoot && t > nextShoot) {
        shoot = { x: Math.random() * cv.width * 0.8 + cv.width * 0.2, y: Math.random() * cv.height * 0.4, life: 0 };
        nextShoot = t + 4000 + Math.random() * 7000;
      }
      if (shoot) {
        const len = 140, k = shoot.life / 40;
        const x = shoot.x - shoot.life * 9, y = shoot.y + shoot.life * 4.5;
        const g = ctx.createLinearGradient(x, y, x + len, y - len / 2);
        g.addColorStop(0, `rgba(255,255,255,${1 - k})`); g.addColorStop(1, "rgba(255,255,255,0)");
        ctx.strokeStyle = g; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + len, y - len / 2); ctx.stroke();
        if (++shoot.life > 40) shoot = null;
      }
      starRaf = requestAnimationFrame(frame);
    }
  };
  starRaf = requestAnimationFrame(frame);
}

// Vídeo de fondo: en bucle, con sonido (se puede silenciar) y en pausa si la ventana no se ve.
// Ya no se respeta "reducir movimiento" de Windows para el vídeo: con las animaciones del sistema
// desactivadas (habitual en PCs modestos o de centros) el vídeo no arrancaba nunca.
const vid = $("#bg-video");
let videoName = "", videoFailed = "", needGesture = false;
const VIDEO_HINTS = {
  codec: "No se puede reproducir este vídeo en este PC (códec no admitido, p. ej. H.265/HEVC, o el archivo ya no existe). Usa MP4 H.264 o WebM, o vuelve a elegirlo.",
  decode: "Fallo al decodificar el vídeo en este PC. Activa el «modo compatible» en Apariencia o Ajustes y reinicia.",
  other: "No se pudo reproducir el vídeo de fondo. Vuelve a elegirlo o activa el «modo compatible» en Ajustes."
};

function applySound() {
  vid.muted = !look.sound || needGesture;
  vid.volume = Math.min(1, Math.max(0, look.volume / 100));
}
async function playVideo() {
  if (document.hidden || !vid.getAttribute("src")) return;
  applySound();
  try { await vid.play(); }
  catch (e) {
    if (e && e.name === "NotAllowedError" && !vid.muted) { // el sistema exige un clic antes de dejar sonar
      needGesture = true; applySound();
      try { await vid.play(); } catch { /* lo avisa el evento "error" */ }
    }
  }
}
async function syncVideo() {
  if (look.bg !== "video" || !look.video) {
    if (videoName) { vid.pause(); vid.removeAttribute("src"); vid.load(); videoName = ""; videoFailed = ""; }
    updateSoundUi();
    return;
  }
  if (videoName === look.video) { playVideo(); updateSoundUi(); return; }
  videoName = look.video; videoFailed = "";
  try {
    const url = await api("videoUrl", look.video);
    if (!url) throw new Error("vídeo no encontrado");
    vid.src = url;
    await playVideo();
  } catch { /* el evento "error" avisa */ }
  updateSoundUi();
}
vid.addEventListener("error", () => {
  if (!vid.getAttribute("src")) return;
  const code = vid.error ? vid.error.code : 0;
  videoFailed = code === 4 ? "codec" : code === 3 ? "decode" : "other";
  notify(VIDEO_HINTS[videoFailed]);
  refreshAppearance();
});
vid.addEventListener("loadeddata", () => { if (videoFailed) { videoFailed = ""; refreshAppearance(); } });
document.addEventListener("visibilitychange", () => {
  if (look.bg !== "video" || !vid.getAttribute("src")) return;
  if (document.hidden) vid.pause(); else playVideo();
});
// Si el sistema pidió un clic para dejar sonar, el primer gesto activa el sonido.
const unlockSound = () => { if (needGesture) { needGesture = false; applySound(); } };
addEventListener("pointerdown", unlockSound, true);
addEventListener("keydown", unlockSound, true);

function toggleSound() {
  look.sound = !look.sound;
  if (look.sound) needGesture = false;
  saveLook(); applySound(); playVideo(); updateSoundUi(); refreshAppearance();
}
function updateSoundUi() {
  const show = look.bg === "video" && !!look.video;
  $$(".sound-ctl").forEach(ctl => {
    ctl.hidden = !show;
    const b = ctl.firstElementChild;
    if (!b) return;
    b.textContent = look.sound ? "🔊" : "🔇";
    b.title = look.sound ? "Silenciar el vídeo de fondo" : "Activar el sonido del vídeo de fondo";
    b.setAttribute("aria-label", b.title);
  });
}
function refreshAppearance() { // vuelve a pintar la pantalla de Apariencia si está a la vista
  for (const el of $$("#appearance-view.active, #iv-appearance.active")) renderAppearance(el);
}

function applyLook() {
  const noMedia = (look.bg === "image" && !look.image) || (look.bg === "video" && !look.video);
  $("#bg-layer").dataset.bg = noMedia ? "none" : look.bg;
  syncVideo();
  applySound();
  // Última barrera: aunque algo raro llegara hasta aquí, solo se pinta una imagen «data:» válida y un color #rrggbb.
  const okImg = typeof look.image === "string" && /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(look.image);
  $("#bg-art").style.backgroundImage = look.bg === "image" && okImg ? `url("${look.image}")` : "";
  $("#bg-dim").style.opacity = String(Math.min(100, Math.max(0, Number(look.dim) || 0)) / 100);
  document.documentElement.style.setProperty("--accent", /^#[0-9a-fA-F]{6}$/.test(look.accent) ? look.accent : DEFAULTS.accent);
  if (look.bg === "galaxy") startStars(); else stopStars();
}

function readBackground(file) {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/")) return reject(new Error("Elige un archivo de imagen."));
    if (file.type === "image/gif" && file.size > 3.5e6) return reject(new Error("El GIF es demasiado grande (máximo 3,5 MB)."));
    const fr = new FileReader();
    fr.onerror = () => reject(new Error("No se pudo leer el archivo."));
    fr.onload = () => {
      if (file.type === "image/gif") return resolve(fr.result); // se conserva la animación
      const img = new Image();
      img.onerror = () => reject(new Error("No se pudo abrir la imagen."));
      img.onload = () => {
        const k = Math.min(1, 1920 / img.width), cv = document.createElement("canvas");
        cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
        cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
        resolve(cv.toDataURL("image/jpeg", 0.85));
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}

function soundPanel() {
  const cb = h("input", { type: "checkbox" }); cb.checked = look.sound;
  cb.addEventListener("change", () => { look.sound = cb.checked; if (look.sound) needGesture = false; saveLook(); applySound(); playVideo(); updateSoundUi(); });
  const volLabel = h("b", { text: `${look.volume}%` });
  const vol = h("input", { type: "range", min: "0", max: "100", step: "5", value: String(look.volume) });
  vol.addEventListener("input", () => { look.volume = Number(vol.value); volLabel.textContent = `${look.volume}%`; applySound(); });
  vol.addEventListener("change", saveLook);
  return h("div", { class: "settings-panel" }, h("h2", {}, "Sonido del vídeo ", volLabel),
    h("label", { class: "switch-row" }, h("span", {}, h("b", { text: "Reproducir con sonido" }),
      h("small", { text: "También con el botón 🔊 de la barra superior. Si no pulsas nada y el sistema bloquea el sonido, se activa en tu primer clic." })), cb),
    vol);
}

// Si el vídeo no se ve en un PC: modo compatible (sin decodificación por hardware), que se aplica al reiniciar.
function compatPanel() {
  const box = h("div", { class: "settings-panel wide" }, h("h2", { text: "¿El vídeo no se ve en este PC?" }),
    h("p", { text: "Algunos PCs no pueden decodificar ciertos vídeos por hardware (o el vídeo está en H.265/HEVC). Prueba el modo compatible o convierte el vídeo a MP4 H.264." }));
  if (videoFailed) box.append(h("div", { class: "video-warn", text: VIDEO_HINTS[videoFailed] }));
  api("getSettings").then(({ settings: st }) => {
    box.append(h("div", { class: "zoom-row" },
      h("button", { class: "secondary small", text: st.videoCompat ? "Desactivar el modo compatible y reiniciar" : "Activar el modo compatible y reiniciar", onclick: async () => {
        try { await api("setSettings", { videoCompat: !st.videoCompat }); await api("relaunch"); } catch (e) { notify(e.message); }
      } })));
  }).catch(() => {});
  return box;
}

function renderAppearance(root) {
  clear(root);
  root.append(pageTitle("PERSONALIZACIÓN", "Apariencia", "Elige un fondo (imagen, GIF o vídeo), el tamaño de la interfaz y el color principal de Better AV Client."));

  const fileInput = h("input", { type: "file", accept: "image/*", hidden: "" });
  fileInput.addEventListener("change", async () => {
    const f = fileInput.files[0]; fileInput.value = "";
    if (!f) return;
    try {
      look.image = await readBackground(f); look.bg = "image";
      if (saveLook()) { applyLook(); renderAppearance(root); notify("Fondo cambiado."); }
    } catch (e) { notify(e.message); }
  });

  const tiles = h("div", { class: "bg-grid" });
  for (const [id, label] of BACKGROUNDS) {
    const prev = h("div", { class: `bg-prev prev-${id}` });
    if (id === "image" && look.image) prev.style.backgroundImage = `url("${look.image}")`;
    tiles.append(h("button", { class: `bg-tile ${look.bg === id ? "selected" : ""}`, onclick: async () => {
      if (id === "image") { fileInput.click(); return; }
      if (id === "video") {
        if (look.video && look.bg !== "video") { look.bg = "video"; saveLook(); applyLook(); renderAppearance(root); return; }
        showLoading("Copiando el vídeo…");
        try {
          const r = await api("pickVideo");
          if (r) { look.video = r.file; look.bg = "video"; if (saveLook()) { applyLook(); renderAppearance(root); notify("Vídeo de fondo cambiado."); } }
        } catch (e) { notify(e.message); }
        finally { hideLoading(); }
        return;
      }
      look.bg = id; saveLook(); applyLook(); renderAppearance(root);
    } }, prev, h("span", { text: id === "image" && look.image ? "Imagen propia ✓ (cambiar)" : id === "video" && look.video && look.bg === "video" ? "Vídeo propio ✓ (cambiar)" : label })));
  }

  const dim = h("input", { type: "range", min: "0", max: "85", value: String(look.dim) });
  const dimLabel = h("b", { text: `${look.dim}%` });
  dim.addEventListener("input", () => { look.dim = Number(dim.value); dimLabel.textContent = `${look.dim}%`; applyLook(); });
  dim.addEventListener("change", saveLook);

  const swatches = h("div", { class: "swatches" });
  for (const c of ACCENTS) {
    const b = h("button", { class: `swatch ${look.accent === c ? "selected" : ""}`, "aria-label": c, onclick: () => {
      look.accent = c; saveLook(); applyLook(); renderAppearance(root);
    } });
    b.style.background = c; swatches.append(b);
  }
  const custom = h("input", { type: "color", value: look.accent, title: "Color personalizado" });
  custom.addEventListener("input", () => { look.accent = custom.value; applyLook(); });
  custom.addEventListener("change", () => { saveLook(); renderAppearance(root); });
  swatches.append(custom);

  root.append(...[ // los paneles condicionales dan false: se filtran (append(false) escribiría «false» en pantalla)
    h("div", { class: "settings-panel wide" }, h("h2", { text: "Fondo" }),
      h("p", { text: "Los fondos animados se pausan solos si tu sistema tiene activada la reducción de movimiento. Con «Imagen propia» puedes usar una foto o un GIF animado y con «Vídeo propio» un MP4 o WebM (en bucle y con sonido, que puedes silenciar)." }),
      tiles, fileInput),
    look.bg === "video" && look.video && soundPanel(),
    look.bg === "video" && look.video && compatPanel(),
    h("div", { class: "settings-panel" }, h("h2", {}, "Tamaño de la interfaz ", h("b", { class: "zoom-val-page" })),
      h("p", { text: `También con ${MOD} + «+» / «−» / «0» o ${MOD} + rueda del ratón.` }),
      h("div", { class: "zoom-row" },
        h("button", { class: "secondary small", text: "−", onclick: () => zoomBy(-ZOOM_STEP) }),
        zoomSlider(),
        h("button", { class: "secondary small", text: "+", onclick: () => zoomBy(ZOOM_STEP) }),
        h("button", { class: "secondary small", text: "100 %", onclick: () => setZoom(100) }))),
    h("div", { class: "settings-panel" }, h("h2", {}, "Oscurecer fondo ", dimLabel),
      h("p", { text: "Más oscuro = más fácil de leer." }), dim),
    h("div", { class: "settings-panel" }, h("h2", { text: "Color de acento" }),
      h("p", { text: "Color principal de botones y detalles." }), swatches),
    h("button", { class: "secondary", text: "Restablecer apariencia", onclick: () => {
      look = { ...DEFAULTS }; api("clearVideo").catch(() => {}); saveLook(); applyLook(); setZoom(100); renderAppearance(root); notify("Apariencia restablecida.");
    } })
  
  ].filter(Boolean));
  updateZoomUi();
}
applyLook();

// ------------------------------------------------------------------ tamaño de la interfaz
const ZOOM_MIN = 50, ZOOM_MAX = 200, ZOOM_STEP = 10;
function updateZoomUi() {
  $$(".zoom-val, .zoom-val-page").forEach(e => { e.textContent = `${look.zoom} %`; });
  $$(".zoom-slider").forEach(e => { e.value = String(look.zoom); });
}
function setZoom(pct, save = true) {
  pct = Math.round(Number(pct) / 5) * 5;
  look.zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Number.isFinite(pct) ? pct : 100));
  aula.setZoom(look.zoom / 100);
  document.documentElement.style.setProperty("--z", String(look.zoom / 100)); // la barra de ventana compensa el zoom para no cambiar de tamaño
  if (save) saveLook();
  updateZoomUi();
}
const zoomBy = d => setZoom(look.zoom + d);
function zoomSlider() {
  const sl = h("input", { type: "range", class: "zoom-slider", min: String(ZOOM_MIN), max: String(ZOOM_MAX), step: "5", value: String(look.zoom) });
  sl.addEventListener("input", () => setZoom(sl.value, false));
  sl.addEventListener("change", saveLook);
  return sl;
}
$$(".sound-ctl").forEach(ctl => ctl.append(h("button", { type: "button", text: "🔊", onclick: toggleSound })));
updateSoundUi();
$$(".zoom-ctl").forEach(ctl => ctl.append(
  h("button", { title: `Reducir la interfaz (${MOD} −)`, "aria-label": "Reducir la interfaz", text: "−", onclick: () => zoomBy(-ZOOM_STEP) }),
  h("button", { class: "zoom-val", title: `Restablecer al 100 % (${MOD} 0)`, onclick: () => setZoom(100) }),
  h("button", { title: `Ampliar la interfaz (${MOD} +)`, "aria-label": "Ampliar la interfaz", text: "+", onclick: () => zoomBy(ZOOM_STEP) })));
addEventListener("keydown", e => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  if (e.key === "+" || e.key === "=") { e.preventDefault(); zoomBy(ZOOM_STEP); }
  else if (e.key === "-" || e.key === "_") { e.preventDefault(); zoomBy(-ZOOM_STEP); }
  else if (e.key === "0") { e.preventDefault(); setZoom(100); }
});
addEventListener("wheel", e => {
  if (!e.ctrlKey) return;
  e.preventDefault(); zoomBy(e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP);
}, { passive: false });
setZoom(look.zoom, false);

// ------------------------------------------------------------------ barra de ventana propia
(function initTitlebar() {
  const bar = $("#titlebar"), max = $("#win-max");
  if (!bar) return;
  const setState = m => { bar.classList.toggle("maximized", !!m); max.title = m ? "Restaurar" : "Maximizar"; max.setAttribute("aria-label", max.title); };
  $("#win-min").addEventListener("click", () => api("winMinimize").catch(() => {}));
  max.addEventListener("click", () => api("winToggleMaximize").then(setState).catch(() => {}));
  $("#win-close").addEventListener("click", () => api("winClose").catch(() => {}));
  bar.addEventListener("dblclick", e => { if (!e.target.closest(".tb-controls")) api("winToggleMaximize").then(setState).catch(() => {}); });
  api("winIsMaximized").then(setState).catch(() => {});
  aula.onWinState(setState);
})();

// ------------------------------------------------------------------ entrar / salir de una instancia
// Aula importada de la cuenta Better AV: falta la contraseña en este ordenador (las contraseñas nunca se sincronizan).
const pwDialog = $("#pw-dialog");
let pwAcc = null;
function askPassword(acc) {
  pwAcc = acc;
  let host = acc.url;
  try { host = new URL(acc.url).host; } catch { /* se muestra tal cual */ }
  $("#pw-title").textContent = acc.name;
  $("#pw-text").textContent = `Esta aula viene de tu cuenta Better AV. Para usarla en este ordenador escribe la contraseña de «${acc.username}» en ${host}. Se enviará solo a ese sitio.`;
  $("#pw-input").value = ""; $("#pw-error").hidden = true;
  pwDialog.showModal(); $("#pw-input").focus();
}
const closePw = () => { $("#pw-input").value = ""; pwDialog.close(); };
$("#pw-close").addEventListener("click", closePw);
$("#pw-cancel").addEventListener("click", closePw);
$("#pw-form").addEventListener("submit", async e => {
  e.preventDefault();
  const btn = $("#pw-save"), err = $("#pw-error");
  btn.disabled = true; btn.textContent = "Conectando…"; err.hidden = true;
  try {
    const updated = await api("setAccountPassword", pwAcc.id, $("#pw-input").value);
    closePw(); notify("Contraseña guardada.");
    await renderAccounts();
    openInstance(updated);
  } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  finally { btn.disabled = false; btn.textContent = "Conectar y guardar"; }
});

async function openInstance(acc) {
  if (acc.needsPassword) { askPassword(acc); return; }
  showLoading(`Conectando con ${acc.name}…`);
  try {
    const data = await api("openInstance", acc.id);
    state.account = acc; state.accountId = acc.id;
    enterInstance(data);
  } catch (e) {
    notify(e.message);
  } finally { hideLoading(); }
}

function enterInstance(data) {
  state.data = data;
  state.unseen = new Set(data.unseen || []);
  state.courseId = null; state.sectionId = null; state.convId = null;
  state.hiddenLoaded = false; state.hiddenOk = undefined; state.hidden = new Set(); state.catStack = null; state.reportsAll = false;   // 0.8.6
  setUnread(data.unreadMessages || 0);
  $("#launcher-shell").hidden = true;
  $("#instance-shell").hidden = false;
  $("#inst-name").textContent = state.account.name.toUpperCase();
  $("#inst-crumb-name").textContent = state.account.name.toUpperCase();
  paintIcon($("#inst-icon"), state.account.icon);
  const av = $("#inst-avatar");
  av.textContent = initials(data.user.fullname);
  av.style.backgroundImage = "";
  loadImage(av, data.user.pic, (e, img) => { e.style.backgroundImage = `url("${img}")`; e.style.backgroundSize = "cover"; e.textContent = ""; });
  const banner = $("#offline-banner");
  const warns = !data.offline && Array.isArray(data.warnings) ? data.warnings : [];
  banner.hidden = !data.offline && !warns.length;
  if (data.offline) banner.textContent = `Sin conexión con el aula: se muestran los últimos datos guardados. (${data.error})`;
  else if (warns.length) banner.textContent = `Esta aula no ha dejado leer todo: ${warns[0]}${warns.length > 1 ? ` (y ${warns.length - 1} más)` : ""}`;   // 0.8.5: cada Moodle es distinto
  $("#sync-status").textContent = `Sincronizado ${new Date(data.syncedAt).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })}`;
  setIView("courses");
  if (data.newCount > 0) notify(`${data.newCount} ${data.newCount === 1 ? "novedad" : "novedades"} desde la última vez.`);
  setTimeout(() => { if (typeof maybeTour === "function") maybeTour("instance"); }, 900);   // visita guiada de la primera vez dentro de un aula
}

$("#back-launcher").addEventListener("click", async () => {
  if (state.accountId) api("closeInstance", state.accountId).catch(() => {});
  state.accountId = null; state.data = null;
  $("#instance-shell").hidden = true;
  $("#launcher-shell").hidden = false;
  await renderAccounts();
});

$("#sync-btn").addEventListener("click", async () => {
  showLoading("Buscando contenido nuevo…");
  try {
    const data = await api("sync", state.accountId);
    const keepCourse = state.courseId, keepSection = state.sectionId;
    enterInstance(data);
    if (keepCourse && courseById(keepCourse)) { state.courseId = keepCourse; state.sectionId = keepSection; setIView("courses"); }
    if (!data.newCount && !data.offline) notify("Todo al día. No hay contenido nuevo.");
  } catch (e) { notify(e.message); }
  finally { hideLoading(); }
});

const IVIEWS = {
  courses: ["MIS CURSOS", renderCourses],
  calendar: ["CALENDARIO", root => renderCalendar(root)],
  catalog: ["BUSCAR CURSOS", root => renderCatalog(root)],
  tasks: ["TAREAS", renderTasks],
  grades: ["CALIFICACIONES", renderGrades],
  achievements: ["LOGROS", root => renderAchievements(root)],
  panel: ["PANEL", root => renderPanel(root)],
  reports: ["INFORMES", root => renderReports(root)],
  messages: ["MENSAJES", root => renderMessages(root)],
  notifications: ["NOTIFICACIONES", root => renderNotifications(root)],
  files: ["ARCHIVOS", renderNxFiles],
  friends: ["AMIGOS", renderCloud],
  profile: ["PERFIL", renderProfile],
  appearance: ["APARIENCIA", renderAppearance],
  settings: ["AJUSTES", renderSettings]
};

function setIView(name) {
  state.view = name;
  $$(".nav[data-iview]").forEach(n => n.classList.toggle("active", n.dataset.iview === name));
  $$("#instance-shell .view").forEach(v => v.classList.toggle("active", v.id === `iv-${name}`));
  $("#inst-crumb").textContent = IVIEWS[name][0];
  const target = $(`#iv-${name}`);
  clear(target);
  const p = IVIEWS[name][1](target);
  if (p && p.catch) p.catch(e => { clear(target); target.append(empty("!", "No se pudo cargar", e.message)); });
}
$$(".nav[data-iview]").forEach(btn => btn.addEventListener("click", () => {
  state.courseId = null; state.sectionId = null;
  setIView(btn.dataset.iview);
}));

// ------------------------------------------------------------------ marcas de contenido nuevo
const unseenIn = mods => mods.filter(m => state.unseen.has(m.key)).length;
const courseUnseen = c => c.sections.reduce((n, s) => n + unseenIn(s.modules), 0);
function markSeen(keys) {
  const fresh = keys.filter(k => state.unseen.has(k));
  if (!fresh.length) return;
  fresh.forEach(k => state.unseen.delete(k));
  api("markSeen", state.accountId, fresh).catch(() => {});
}

// ------------------------------------------------------------------ cursos
function topicMeta(s) {
  const n = ks => s.modules.filter(m => ks.includes(m.kind)).length;
  const parts = [[n(["doc"]), "docs", "docs"], [n(["page", "book"]), "página/libro", "páginas/libros"], [n(["link"]), "enlace", "enlaces"], [n(["task"]), "tarea", "tareas"],
    [n(["quiz"]), "cuestionario", "cuestionarios"], [n(["forum"]), "foro", "foros"],
    [n(["glossary", "wiki", "data", "workshop", "lesson", "scorm", "h5p", "survey", "feedback", "meeting", "other"]), "otra actividad", "otras actividades"]];
  return parts.filter(([k]) => k).map(([k, one, many]) => `${k} ${k === 1 ? one : many}`).join(" · ") || "Sin contenido";
}

function renderCourses(root) {
  if (state.courseId) return renderCourse(root);
  root.append(pageTitle("TUS ASIGNATURAS", "Mis cursos", `${state.data.courses.length} asignaturas en ${state.account.name}`));
  if (!state.data.courses.length) { root.append(empty("▦", "Sin cursos", "No estás matriculado en ningún curso.")); return; }
  // 0.8.6 · cursos ocultos: se puede ocultar un curso de esta lista (igual que en la web del aula) y volver a verlo con «Mostrar ocultos».
  const bar = h("div", { class: "msg-toolbar" }), grid = h("div", { class: "course-grid" });
  root.append(bar, grid);
  const paint = () => {
    const hidden = state.hidden || new Set(), showHidden = !!state.showHidden;
    const list = state.data.courses.filter(c => showHidden || !hidden.has(c.id));
    const nHidden = state.data.courses.filter(c => hidden.has(c.id)).length;
    clear(bar);
    if (nHidden || showHidden) bar.append(h("button", { class: "secondary small", type: "button", text: showHidden ? "Ocultar de nuevo los ocultos" : `Mostrar ocultos (${nHidden})`, onclick: () => { state.showHidden = !state.showHidden; paint(); } }));
    clear(grid);
    if (!list.length) grid.append(empty("▦", "Todos tus cursos están ocultos", "Pulsa «Mostrar ocultos» para verlos."));
    for (const c of list) {
      const banner = h("div", { class: "course-card-banner" });
      loadImage(banner, c.banner, (e, d) => { e.style.backgroundImage = `url("${d}")`; });
      const n = courseUnseen(c), isHidden = hidden.has(c.id);
      const hideBtn = h("button", { class: "course-hide", type: "button", title: isHidden ? "Volver a mostrar este curso" : "Ocultar este curso de «Mis cursos»", "aria-label": isHidden ? "Mostrar curso" : "Ocultar curso", text: isHidden ? "👁" : "🚫",
        onclick: async e => { e.stopPropagation(); hideBtn.disabled = true; try { await toggleHidden(c); paint(); } catch (err) { notify(err.message); hideBtn.disabled = false; } } });
      grid.append(h("div", { class: "course-card-wrap" + (isHidden ? " is-hidden" : "") },
        h("button", { class: "course-card", onclick: () => { state.courseId = c.id; state.sectionId = null; setIView("courses"); } },
          banner,
          h("div", { class: "course-card-body" },
            h("h3", { text: c.fullname }),
            h("div", { class: "muted", text: (c.teachers[0] && wf(c.teachers[0].fullname)) || c.shortname }),
            (() => { const p = typeof courseProgress === "function" ? courseProgress(c) : null; return p && p.pct != null ? h("div", { class: "course-card-progress" }, progressBar(p.pct), h("small", { class: "muted", text: `${p.pct} % completado` })) : null; })(),
            isHidden && chip("Oculto", "warn"),
            n > 0 && chip(`${n} nuevo${n === 1 ? "" : "s"}`, "new"))),
        state.hiddenOk === false ? null : hideBtn));
    }
  };
  paint();
  if (typeof loadHiddenCourses === "function" && !state.hiddenLoaded) loadHiddenCourses().then(() => { if (state.view === "courses" && !state.courseId && grid.isConnected) paint(); });
}

function openCompose(teacher, course) {
  const dlg = $("#msg-dialog"), form = $("#msg-form"), err = $("#msg-error");
  form.reset(); err.hidden = true;
  $("#msg-title").textContent = `${teacher.fullname} · ${course.shortname || course.fullname}`;
  dlg.showModal();
  form.onsubmit = async e => {
    e.preventDefault();
    const btn = $("#msg-send");
    btn.disabled = true; err.hidden = true;
    try {
      await api("send", state.accountId, { toUserId: teacher.id, text: $("#msg-text").value });
      dlg.close(); notify("Mensaje enviado.");
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    finally { btn.disabled = false; }
  };
}
const closeMsg = () => $("#msg-dialog").close();
$("#msg-cancel").addEventListener("click", closeMsg);
$("#msg-close").addEventListener("click", closeMsg);

function renderCourse(root) {
  const c = courseById(state.courseId);
  if (!c) { state.courseId = null; return renderCourses(root); }

  // Cabecera: banner de fondo (translúcido), nombre, profesor y "Enviar mensaje"
  const bg = h("div", { class: "course-banner" });
  loadImage(bg, c.banner, (e, d) => { e.style.backgroundImage = `url("${d}")`; });
  const teachers = h("div", { class: "teacher-list" });
  for (const t of c.teachers) {
    teachers.append(h("div", { class: "teacher-row" },
      h("button", { class: "teacher-btn", title: "Ver perfil en el aula",
        onclick: () => api("openExternal", `${state.data.site.url}/user/view.php?id=${t.id}&course=${c.id}`).catch(e => notify(e.message)) },
        avatar(t.pic, t.fullname, "sm"), h("span", { text: wf(t.fullname) })),
      h("button", { class: "primary", onclick: () => openCompose(t, c), text: "✉ Enviar mensaje" })));
  }
  if (!c.teachers.length) teachers.append(h("div", { class: "muted", text: "El aula no indica el profesorado de este curso." }));

  root.append(h("div", { class: "course-hero" }, bg, h("div", { class: "course-hero-inner" },
    h("button", { class: "back-link", onclick: () => { state.courseId = null; state.sectionId = null; setIView("courses"); }, text: "← Mis cursos" }),
    h("h1", { text: c.fullname }), teachers)));

  // Pestañas del curso: Temas | Participantes
  if (state.courseTabFor !== c.id) { state.courseTab = "topics"; state.courseTabFor = c.id; }
  if (!state.sectionId) {
    const tabBtn = (key, text) => h("button", { class: state.courseTab === key ? "on" : "", text, onclick: () => { state.courseTab = key; setIView("courses"); } });
    root.append(h("div", { class: "course-tabs", role: "tablist" }, tabBtn("topics", "Temas"), tabBtn("people", "Participantes")));
    if (state.courseTab === "people") return renderParticipants(root, c);
  }

  const sections = c.sections.filter(s => s.modules.length);
  const section = sections.find(s => s.id === state.sectionId);
  if (!section) {
    const prog = progressCard(c); if (prog) root.append(prog);
    root.append(h("div", { class: "section-heading" }, h("div", {}, h("h2", { text: "Temas" }), h("p", { text: "Elige un tema para ver sus documentos, enlaces y actividades." }))));
    if (!sections.length) { root.append(empty("▤", "Sin contenido", "Este curso todavía no tiene contenido visible.")); return; }
    const grid = h("div", { class: "topic-grid" });
    for (const s of sections) {
      const n = unseenIn(s.modules);
      const count = k => s.modules.filter(m => m.kind === k).length;
      grid.append(h("button", { class: "topic-btn", onclick: () => { state.sectionId = s.id; setIView("courses"); } },
        h("div", { class: "topic-name", text: s.name }),
        h("div", { class: "topic-meta", text: topicMeta(s) }),
        sectionProgressChip(s),
        n > 0 && chip(`${n} nuevo${n === 1 ? "" : "s"}`, "new")));
    }
    root.append(grid);
    return;
  }

  // Tema abierto: documentos / enlaces / actividades a entregar
  root.append(h("div", { class: "topic-head" },
    h("button", { class: "back-link", onclick: () => { state.sectionId = null; setIView("courses"); }, text: "← Temas" }),
    h("h2", { text: section.name })));
  const groups = [
    ["doc", "Documentos", "▤"],
    ["page,book", "Páginas y libros", "❏"],
    ["link", "Enlaces", "↗"],
    ["task", "Actividades a entregar", "✎"],
    ["quiz", "Cuestionarios", "☑"],
    ["forum", "Foros", "❝"],
    ["glossary,wiki,data", "Glosarios, wikis y bases de datos", "✦"],
    ["lesson,scorm,h5p,workshop", "Lecciones, paquetes interactivos y talleres", "▶"],
    ["survey,feedback", "Encuestas y feedback", "☰"],
    ["meeting", "Videoconferencias", "◉"],
    ["other", "Otros recursos", "◇"]
  ];
  const ALWAYS = new Set(["doc", "link", "task"]);
  const wrap = h("div", { class: "topic-groups" });
  for (const [kinds, title, icon] of groups) {
    const ks = kinds.split(",");
    const mods = section.modules.filter(m => ks.includes(m.kind));
    if (!mods.length && !ALWAYS.has(kinds)) continue;
    const list = h("div", { class: "item-list" });
    if (!mods.length) list.append(h("div", { class: "muted pad", text: "Nada en este apartado." }));
    for (const m of mods) list.append(...moduleRows(m, icon));
    wrap.append(h("details", { class: "group", open: "" },
      h("summary", {}, h("span", { class: "g-icon", text: icon }), h("b", { text: title }), h("span", { class: "g-count", text: String(mods.length) })),
      list));
  }
  root.append(wrap);
  markSeen(section.modules.map(m => m.key)); // las marcas se ven ahora y desaparecen al salir
  const pre = section.modules.filter(m => m.kind === "doc").flatMap(m => m.files)
    .map(f => ({ url: f.fileurl, filename: f.filename, version: f.timemodified }));
  if (pre.length) api("prefetchFiles", state.accountId, pre).catch(() => {}); // los apuntes del tema se descargan ya, en segundo plano
}

// ------------------------------------------------------------------ cuenta Better AV y amigos
function setFriendBadge(n) {
  $$('[data-badge="friends"]').forEach(b => { b.textContent = n > 99 ? "99+" : String(n); b.hidden = !n; });
}
aula.onCloudBadge(p => setFriendBadge((p && p.pending) || 0));

function openNxMessages() {
  const go = () => $('.nav[data-view="nxmessages"]').click();
  if (!$("#instance-shell").hidden) { $("#back-launcher").click(); setTimeout(go, 150); } else go();
}
const nxViewOpen = () => $("#instance-shell").hidden && $("#nxmessages-view").classList.contains("active");

function openFriends() {
  if (!$("#instance-shell").hidden) { state.courseId = null; state.sectionId = null; setIView("friends"); }
  else $('.nav[data-view="cloud"]').click();
}

// ------------------------------------------------------------------ panel de conversación (0.8.3)
// Lo usan los chats privados y los grupos de Better AV. Se pinta una sola vez y después se actualiza mensaje a mensaje
// (sin repintar todo), así que no pierdes el texto que estás escribiendo ni el foco, y el refresco puede ser rápido.
// Cada mensaje lleva la foto de quien lo escribió; el último tuyo dice «Enviado» o «Visto»; y se avisa de quién está escribiendo.
const chatClock = iso => {
  const d = new Date(iso); if (isNaN(d)) return "";
  const t = d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? t : `${d.toLocaleDateString("es-ES", { day: "numeric", month: "short" })} · ${t}`;
};
const joinNames = names => names.length <= 1 ? (names[0] || "") : `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}`;

function chatPane({ me, people, isGroup, placeholder, head, send, typing, markRead, fetch, onChange }) {
  const msgs = new Map();            // id → mensaje
  const reads = new Map();           // grupos: id de persona → hasta cuándo ha leído (ms)
  const avVars = new Map();          // id de persona → variable CSS con su foto (la foto se guarda una sola vez, no por mensaje)
  const rendered = new Set();
  let loaded = false, sending = 0, busy = false, dead = false, typingOk = true, lastTypingSent = 0, markingRead = false, lastTime = 0, tmpN = 0;

  const el = h("div", { class: "nx-dm-pane" });
  const history = h("div", { class: "nx-dm-history" }, h("div", { class: "muted pad", text: "Cargando mensajes…" }));
  const typingEl = h("div", { class: "nx-dm-typing", hidden: "", "aria-live": "polite" });
  const input = h("textarea", { rows: "2", maxlength: "2000", placeholder });
  const sendBtn = h("button", { class: "primary", text: "Enviar", type: "button" });
  const statusEl = h("small", { class: "nx-dm-status" });
  el.append(head, history, typingEl, h("div", { class: "nx-dm-compose" }, input, sendBtn));

  const person = id => people.get(id) || { display_name: "Ex-miembro", username: "?" };
  const nameOf = id => { const p = person(id); return wf(p.display_name || p.username || "Alguien"); };
  const pic = id => {
    const p = person(id);
    const box = h("div", { class: "pic sm", title: nameOf(id), text: initials(wf(p.display_name || p.username)) });
    if (typeof p.avatar === "string" && AVATAR_RE.test(p.avatar)) {
      let v = avVars.get(id);
      if (!v) { v = `--av-${avVars.size}`; avVars.set(id, v); el.style.setProperty(v, `url("${p.avatar}")`); }
      box.style.backgroundImage = `var(${v})`; box.textContent = ""; box.classList.add("has-img");
    }
    return box;
  };
  const when = m => Date.parse(m.created_at) || 0;
  const nearBottom = () => history.scrollHeight - history.scrollTop - history.clientHeight < 90;

  function rowFor(m) {
    const mine = m.sender_id === me;
    const bubble = h("article", { class: `nx-dm-bubble ${mine ? "mine" : ""}` },
      isGroup && !mine ? h("b", { class: "nx-g-from", text: nameOf(m.sender_id) }) : null,
      h("p", { text: wf(m.body) }), h("small", { text: m.pending ? "Enviando…" : chatClock(m.created_at) }));
    return h("div", { class: `nx-dm-row ${mine ? "mine" : ""} ${m.pending ? "pending" : ""}`, "data-id": m.id }, pic(m.sender_id), bubble);
  }

  // «Enviado» / «Visto» bajo tu último mensaje
  function paintStatus() {
    statusEl.remove();
    const mineRows = [...history.querySelectorAll(".nx-dm-row.mine:not(.pending)")];
    const last = mineRows.at(-1); if (!last) return;
    const m = msgs.get(last.dataset.id); if (!m) return;
    let text, seen = false;
    if (!isGroup) { seen = !!m.read_at; text = seen ? `✓✓ Visto · ${chatClock(m.read_at)}` : "✓ Enviado"; }
    else if (reads.size) {
      const t = when(m);
      const who = [...reads].filter(([id, at]) => id !== me && at >= t && people.has(id)).map(([id]) => nameOf(id));
      seen = who.length > 0;
      text = seen ? (who.length <= 3 ? `✓✓ Visto por ${joinNames(who)}` : `✓✓ Visto por ${who.length} personas`) : "✓ Enviado";
    } else text = "✓ Enviado";
    statusEl.textContent = text; statusEl.classList.toggle("seen", seen);
    last.querySelector(".nx-dm-bubble").append(statusEl);
  }

  function paintAll() {
    const stick = nearBottom(), top = history.scrollTop;
    clear(history); rendered.clear();
    const list = [...msgs.values()].sort((a, b) => when(a) - when(b));
    if (!list.length) history.append(h("div", { class: "muted pad", text: isGroup ? "Todavía no hay mensajes en este grupo. ¡Saluda!" : "Todavía no hay mensajes. ¡Saluda!" }));
    for (const m of list) { history.append(rowFor(m)); rendered.add(m.id); }
    lastTime = list.length ? when(list.at(-1)) : 0;
    paintStatus();
    history.scrollTop = stick ? history.scrollHeight : top;
  }

  function paintTyping(list) {
    const names = (list || []).filter(t => t.id !== me).map(t => t.name);
    typingEl.hidden = !names.length;
    if (!names.length) { typingEl.textContent = ""; return; }
    const who = names.length > 2 ? "Varias personas" : joinNames(names);
    clear(typingEl).append(h("span", { class: "nx-dots", "aria-hidden": "true" }, h("i"), h("i"), h("i")),
      h("span", { text: ` ${who} ${names.length === 1 ? "está" : "están"} escribiendo…` }));
    if (nearBottom()) history.scrollTop = history.scrollHeight;
  }

  function needsRead() {
    if (isGroup) return false;
    for (const m of msgs.values()) if (m.sender_id !== me && !m.read_at && !m.pending) return true;
    return false;
  }
  async function maybeMarkRead(force) {
    if (dead || markingRead || !document.hasFocus() || document.hidden || !el.isConnected) return;
    if (!force && !needsRead()) return;
    markingRead = true;
    try {
      await markRead();
      for (const m of msgs.values()) if (m.sender_id !== me && !m.read_at) m.read_at = new Date().toISOString();
    } catch { /* se reintenta en la próxima actualización */ }
    finally { markingRead = false; }
  }

  // Une mensajes nuevos o cambiados (p. ej. «visto») con lo que ya se ve.
  function merge(list) {
    let added = [], changed = false;
    for (const m of list || []) {
      const old = msgs.get(m.id);
      if (!old) { msgs.set(m.id, m); added.push(m); }
      else if (old.read_at !== m.read_at) { old.read_at = m.read_at; changed = true; }
    }
    return { added, changed };
  }

  function update({ msgs: list, typing: tl, reads: rd, typingOk: tok } = {}) {
    if (dead || sending) return;                         // mientras se envía no se mezcla nada: evita ver el mensaje repetido
    if (tok === false) typingOk = false;
    if (Array.isArray(rd)) for (const r of rd) { const t = Date.parse(r.last_read_at); if (t) reads.set(String(r.user_id), t); }
    const wasLoaded = loaded; loaded = true;
    const { added, changed } = merge(list);
    const stick = nearBottom() || added.some(m => m.sender_id === me);
    if (!wasLoaded || added.some(m => when(m) < lastTime)) paintAll();
    else if (added.length) {
      for (const m of added.sort((a, b) => when(a) - when(b))) { history.append(rowFor(m)); rendered.add(m.id); lastTime = Math.max(lastTime, when(m)); }
      history.querySelector(":scope > .muted.pad")?.remove();
      paintStatus();
      if (stick) history.scrollTop = history.scrollHeight;
    } else if (changed || Array.isArray(rd)) paintStatus();
    if (tl !== undefined) paintTyping(tl);
    if (added.length || changed || !wasLoaded) {
      const last = [...msgs.values()].sort((a, b) => when(a) - when(b)).at(-1);
      if (onChange) onChange(last || null);
    }
    maybeMarkRead(!isGroup ? false : added.some(m => m.sender_id !== me) || !wasLoaded);
  }

  async function refresh() {
    if (dead || busy || sending) return;
    busy = true;
    try { update(await fetch()); } finally { busy = false; }
  }

  async function doSend() {
    const body = input.value.trim(); if (!body || dead) return;
    input.value = "";
    const tmp = { id: `tmp-${++tmpN}`, sender_id: me, body, created_at: new Date().toISOString(), read_at: null, pending: true };
    history.querySelector(":scope > .muted.pad")?.remove();
    const row = rowFor(tmp); history.append(row); statusEl.remove(); history.scrollTop = history.scrollHeight;
    sending++;
    try {
      const saved = await send(body);
      row.remove();
      sending--;
      if (saved && saved.id) update({ msgs: [saved] }); else await refresh();
    } catch (e) {
      sending = Math.max(0, sending - 1);
      row.remove(); paintStatus();
      if (!input.value) input.value = body;
      notify(e.message);
    }
    input.focus();
    refresh().catch(() => {});
  }
  sendBtn.addEventListener("click", doSend);
  input.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); doSend(); } });
  input.addEventListener("input", () => {
    if (!typingOk || !input.value.trim() || Date.now() - lastTypingSent < 3000) return;
    lastTypingSent = Date.now();
    Promise.resolve(typing()).then(ok => { if (ok === false) typingOk = false; }).catch(() => {});
  });

  // Escribir sin pulsar antes el cuadro: si no hay otro campo con el foco, la tecla va al cuadro de mensaje.
  const onKey = e => {
    if (dead || !el.isConnected || el.offsetParent === null) return;
    if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
    const t = e.target, tag = t && t.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON" || (t && t.isContentEditable)) return;
    if (document.querySelector("dialog[open]")) return;
    input.focus();
  };
  const onFocus = () => { maybeMarkRead(false); };
  document.addEventListener("keydown", onKey);
  window.addEventListener("focus", onFocus);

  return {
    el, input, update, refresh,
    focus: () => { if (!document.querySelector("dialog[open]")) input.focus(); },
    setPeople: () => { avVars.forEach((_v, k) => { /* las fotos nuevas se registran al pintar */ }); avVars.clear(); if (loaded) paintAll(); },
    destroy: () => { dead = true; document.removeEventListener("keydown", onKey); window.removeEventListener("focus", onFocus); }
  };
}

// Mensajería propia de Better AV: separada de los mensajes de cada aula Moodle.
let nxPendingSelect = null, nxRefreshTimer = null, nxPane = null; // al volver a pintar la vista, qué conversación dejar abierta ({ kind: "group", id })
async function renderBetterAVMessages(root) {
  clearTimeout(nxRefreshTimer); // al repintar, se para el refresco de la vista anterior
  if (nxPane) { nxPane.destroy(); nxPane = null; }
  clear(root);
  root.append(pageTitle("COMUNIDAD BETTER AV", "Mensajes Better AV", "Chats privados y grupos entre usuarios de Better AV Client. Los mensajes de Moodle siguen en cada aula."));
  let status;
  try { status = await api("cloudStatus"); }
  catch (e) { root.append(empty("✉", "No se pudo conectar", e.message)); return; }
  if (!status.configured) {
    root.append(empty("☁", "Mensajería no configurada", "El servidor de cuentas Better AV todavía no está configurado."));
    return;
  }
  if (!status.signedIn || !status.profile) {
    const panel = empty("✉", "Inicia sesión en Better AV", "Para enviar y recibir mensajes necesitas una cuenta Better AV. No es la misma cuenta que la del aula.");
    panel.append(h("button", { class: "primary", text: "Ir a Cuenta y amigos", onclick: () => $('.nav[data-view="cloud"]').click() }));
    root.append(panel);
    return;
  }

  const layout = h("div", { class: "nx-dm-layout" });
  const list = h("div", { class: "nx-dm-list" });
  const thread = h("div", { class: "nx-dm-thread" }, h("div", { class: "muted pad", text: "Selecciona un contacto para abrir la conversación." }));
  layout.append(list, thread); root.append(layout);
  let selected = null, selectedGroup = null;
  const me = status.profile.id;
  const contacts = (await api("friendsList")).filter(f => f.status === "accepted");
  let groups = [], groupsHint = "";
  try { groups = (await api("groupsList")) || []; }
  catch (e) { groupsHint = /migration-0\.8\.0/.test(e.message) ? "Los grupos aún no están activados en el servidor (falta ejecutar migration-0.8.0.sql)." : ""; }
  if (!contacts.length && !groups.length) {
    clear(list).append(h("div", { class: "muted pad", text: "Todavía no tienes amigos. Añade contactos desde «Cuenta y amigos»." }));
    if (groupsHint) list.append(h("div", { class: "muted pad", text: groupsHint }));
    return;
  }

  const contactButtons = new Map(), groupButtons = new Map();
  const markActive = btn => { contactButtons.forEach(b => b.classList.toggle("active", b === btn)); groupButtons.forEach(b => b.classList.toggle("active", b === btn)); };
  const closePane = () => { if (nxPane) { nxPane.destroy(); nxPane = null; } };
  const preview = (btn, text) => { const t = btn && btn.querySelector(".item-main .muted"); if (t) t.textContent = String(text).slice(0, 58); };

  async function loadThread(friend, btn) {
    selected = friend; selectedGroup = null;
    markActive(btn); closePane();
    const people = new Map([[me, status.profile], [friend.other_id, friend]]);
    const head = h("div", { class: "nx-dm-head" }, h("div", { class: "nx-dm-who" }, cloudPic(friend, "md"),
      h("div", { class: "nx-dm-who-txt" }, h("b", { text: wf(friend.display_name || friend.username) }), h("span", { class: "muted", text: `@${friend.username}` }))));
    const pane = nxPane = chatPane({
      me, people, isGroup: false, head, placeholder: "Escribe un mensaje… (Enter para enviar)",
      send: body => api("chatSend", friend.other_id, body),
      typing: () => api("chatTyping", friend.other_id),
      fetch: () => api("chatSync", friend.other_id),
      markRead: async () => { await api("chatRead", friend.other_id); btn.querySelector(".chip")?.remove(); },
      onChange: last => { if (last) preview(btn, wf(`${last.sender_id === me ? "Tú: " : ""}${last.body}`)); }
    });
    clear(thread).append(pane.el);
    pane.focus();
    const msgs = await api("chatList", friend.other_id);
    if (nxPane !== pane) return;                       // mientras tanto se abrió otra conversación
    pane.update({ msgs });
    pane.focus();
  }

  const summaries = await Promise.all(contacts.map(async friend => {
    try {
      const msgs = await api("chatList", friend.other_id);
      const unread = msgs.filter(m => m.sender_id === friend.other_id && !m.read_at).length;
      return { friend, msgs, unread };
    } catch { return { friend, msgs: [], unread: 0 }; }
  }));
  summaries.sort((a, b) => new Date(b.msgs.at(-1)?.created_at || 0) - new Date(a.msgs.at(-1)?.created_at || 0));
  const unreadTotal = summaries.reduce((n, item) => n + item.unread, 0) + groups.reduce((n, g) => n + (Number(g.unread) || 0), 0);
  const unreadBadge = $('[data-badge="nxmessages"]');
  if (unreadBadge) { unreadBadge.textContent = unreadTotal > 99 ? "99+" : String(unreadTotal); unreadBadge.hidden = unreadTotal === 0; }

  // ---- grupos
  const groupDialog = (title, eyebrow, build) => {
    const dlg = h("dialog", { class: "nx-group-dialog" });
    const form = h("form", { method: "dialog" });
    form.append(h("div", { class: "dialog-head" }, h("div", {}, h("div", { class: "eyebrow", text: eyebrow }), h("h2", { text: title })),
      h("button", { class: "close", type: "button", "aria-label": "Cerrar", text: "×", onclick: () => dlg.close() })));
    build(form, dlg);
    dlg.append(form); document.body.append(dlg);
    dlg.addEventListener("close", () => dlg.remove());
    dlg.showModal();
    return dlg;
  };
  const pickList = (people, preselect) => people.map(f => {
    const cb = h("input", { type: "checkbox", value: f.other_id || f.user_id });
    return { id: f.other_id || f.user_id, cb, row: h("label", { class: "nx-pick" }, cb, cloudPic(f, "sm"), h("span", { text: f.display_name || f.username }), h("small", { class: "muted", text: `@${f.username}` })) };
  });
  const refreshView = async (select, msg) => { nxPendingSelect = select || null; if (msg) notify(msg); await renderBetterAVMessages(root).catch(e => notify(e.message)); };

  function openNewGroup() {
    groupDialog("Nuevo grupo", "MENSAJES BETTER AV", (form, dlg) => {
      const name = h("input", { maxlength: "40", placeholder: "Ej. Trabajo de Historia", required: "" });
      const picks = pickList(contacts);
      const err = h("div", { class: "form-error", hidden: "" });
      const create = h("button", { class: "primary", type: "button", text: "Crear grupo", onclick: async () => {
        const n = name.value.trim();
        err.hidden = true;
        if (!n) { err.textContent = "Escribe un nombre para el grupo."; err.hidden = false; return; }
        create.disabled = true;
        try {
          const id = await api("groupCreate", n, picks.filter(x => x.cb.checked).map(x => x.id));
          dlg.close();
          await refreshView({ kind: "group", id });
        } catch (e) { err.textContent = e.message; err.hidden = false; create.disabled = false; }
      } });
      form.append(h("label", {}, "Nombre del grupo", name),
        h("div", { class: "form-hint", text: "Elige a quién añadir (solo tus amigos). Podrás añadir más después. Máximo 25 personas." }),
        h("div", { class: "nx-pick-list" }, picks.map(x => x.row)), err,
        h("div", { class: "dialog-actions" }, h("button", { class: "secondary", type: "button", text: "Cancelar", onclick: () => dlg.close() }), create));
      setTimeout(() => name.focus(), 50);
    });
  }

  async function openGroupManager(g) {
    let members;
    try { members = await api("groupMembers", g.group_id); } catch (e) { notify(e.message); return; }
    const owner = g.owner_id === me;
    groupDialog(g.name, "GRUPO · " + members.length + (members.length === 1 ? " PERSONA" : " PERSONAS"), (form, dlg) => {
      const act = async (fn, okMsg, keep = true) => {
        try { await fn(); dlg.close(); await refreshView(keep ? { kind: "group", id: g.group_id } : null, okMsg); }
        catch (e) { notify(e.message); }
      };
      if (owner) {
        const nameIn = h("input", { value: g.name, maxlength: "40" });
        form.append(h("label", {}, "Nombre del grupo", nameIn),
          h("div", { class: "dialog-actions" }, h("button", { class: "secondary small", type: "button", text: "Guardar nombre", onclick: () => {
            const n = nameIn.value.trim(); if (!n) return notify("Escribe un nombre.");
            act(() => api("groupRename", g.group_id, n), "Nombre cambiado.");
          } })));
      }
      form.append(h("h3", { class: "nx-group-sub", text: "Miembros" }));
      form.append(h("div", { class: "nx-pick-list" }, members.map(m => h("div", { class: "nx-pick" },
        cloudPic(m, "sm"), h("span", { text: (m.display_name || m.username) + (m.user_id === me ? " (tú)" : "") }), h("small", { class: "muted", text: `@${m.username}` }),
        m.is_owner ? chip("Creador", "ok") : null,
        owner && m.user_id !== me ? h("button", { class: "secondary small", type: "button", text: "Quitar", onclick: () => {
          if (!confirm(`¿Quitar a @${m.username} del grupo?`)) return;
          act(() => api("groupRemoveMember", g.group_id, m.user_id), "Persona quitada.");
        } }) : null))));
      if (owner) {
        const inGroup = new Set(members.map(m => m.user_id));
        const candidates = pickList(contacts.filter(f => !inGroup.has(f.other_id)));
        form.append(h("h3", { class: "nx-group-sub", text: "Añadir amigos" }));
        if (!candidates.length) form.append(h("div", { class: "form-hint", text: "Todos tus amigos ya están en el grupo." }));
        else form.append(h("div", { class: "nx-pick-list" }, candidates.map(x => x.row)),
          h("div", { class: "dialog-actions" }, h("button", { class: "primary small", type: "button", text: "Añadir seleccionados", onclick: () => {
            const ids = candidates.filter(x => x.cb.checked).map(x => x.id);
            if (!ids.length) return notify("Elige al menos un amigo.");
            act(async () => { await api("groupAddMembers", g.group_id, ids); }, "Personas añadidas.");
          } })));
      }
      const foot = h("div", { class: "dialog-actions" }, h("button", { class: "secondary", type: "button", text: "Salir del grupo", onclick: () => {
        if (!confirm(`¿Salir de «${g.name}»? Dejarás de ver sus mensajes.`)) return;
        act(() => api("groupRemoveMember", g.group_id, me), "Has salido del grupo.", false);
      } }));
      if (owner) foot.append(h("button", { class: "secondary danger", type: "button", text: "Borrar grupo", onclick: () => {
        if (!confirm(`¿Borrar «${g.name}» para todos? Se perderán todos sus mensajes. No se puede deshacer.`)) return;
        act(() => api("groupDelete", g.group_id), "Grupo borrado.", false);
      } }));
      form.append(foot);
    });
  }

  async function loadGroup(group, btn) {
    selectedGroup = group; selected = null;
    markActive(btn); closePane();
    const people = new Map([[me, status.profile]]);
    const sub = h("span", { class: "muted", text: "…" });
    const setCount = n => { sub.textContent = `${n} ${n === 1 ? "persona" : "personas"}`; };
    const head = h("div", { class: "nx-dm-head nx-dm-head-row" },
      h("div", { class: "nx-dm-who" }, h("div", { class: "pic md nx-group-ico", text: initials(group.name) }),
        h("div", { class: "nx-dm-who-txt" }, h("b", { text: wf(group.name) }), sub)),
      h("button", { class: "secondary small", text: "Opciones del grupo", onclick: () => openGroupManager(group) }));
    let lastMembersLoad = 0;
    const applyMembers = list => {
      for (const m of list) people.set(m.user_id, m);
      setCount(list.length); pane.setPeople();
    };
    const pane = nxPane = chatPane({
      me, people, isGroup: true, head, placeholder: "Escribe al grupo… (Enter para enviar)",
      send: body => api("groupSend", group.group_id, body),
      typing: () => api("groupTyping", group.group_id),
      fetch: async () => {
        const r = await api("groupSync", group.group_id);
        if (r.msgs.some(m => !people.has(m.sender_id)) && Date.now() - lastMembersLoad > 8000) {   // alguien nuevo en el grupo: se vuelven a pedir los miembros (con sus fotos)
          lastMembersLoad = Date.now();
          try { applyMembers(await api("groupMembers", group.group_id)); } catch { /* se queda con los que había */ }
        }
        return r;
      },
      markRead: async () => { await api("groupRead", group.group_id); group.unread = 0; btn.querySelector(".chip")?.remove(); },
      onChange: last => { if (last) preview(btn, wf(`${last.sender_id === me ? "Tú" : (people.get(last.sender_id)?.display_name || "Alguien")}: ${last.body}`)); }
    });
    clear(thread).append(pane.el);
    pane.focus();
    const [msgs, members, sync] = await Promise.all([api("groupMessages", group.group_id), api("groupMembers", group.group_id), api("groupSync", group.group_id).catch(() => ({}))]);
    if (nxPane !== pane) return;
    lastMembersLoad = Date.now();
    applyMembers(members);
    pane.update({ msgs, reads: sync.reads || undefined, typing: sync.typing, typingOk: sync.typingOk });
    pane.focus();
  }

  // ---- lista: grupos y amigos
  clear(list);
  list.append(h("div", { class: "nx-dm-section" }, h("span", { text: "GRUPOS" }),
    h("button", { class: "secondary small", type: "button", text: "＋ Nuevo grupo", disabled: contacts.length ? null : "", title: contacts.length ? "" : "Necesitas amigos para crear un grupo", onclick: () => openNewGroup() })));
  if (groupsHint) list.append(h("div", { class: "muted nx-dm-empty", text: groupsHint }));
  else if (!groups.length) list.append(h("div", { class: "muted nx-dm-empty", text: "Todavía no estás en ningún grupo." }));
  for (const g of groups) {
    const who = g.last_sender === me ? "Tú" : (g.last_sender_name || "Alguien");
    const gbtn = h("button", { class: "nx-dm-contact" },
      h("div", { class: "pic md nx-group-ico", text: initials(g.name) }),
      h("span", { class: "item-main" }, h("b", { text: wf(g.name) }), h("span", { class: "muted", text: g.last_body ? wf(`${who}: ${g.last_body}`.slice(0, 58)) : `${g.member_count} ${Number(g.member_count) === 1 ? "persona" : "personas"}` })),
      Number(g.unread) ? chip(String(g.unread), "new") : null);
    gbtn.addEventListener("click", () => loadGroup(g, gbtn).catch(e => notify(e.message)));
    groupButtons.set(g.group_id, gbtn); list.append(gbtn);
  }
  list.append(h("div", { class: "nx-dm-section" }, h("span", { text: "AMIGOS" })));
  if (!contacts.length) list.append(h("div", { class: "muted nx-dm-empty", text: "Todavía no tienes amigos. Añade contactos desde «Cuenta y amigos»." }));
  for (const item of summaries) {
    const f = item.friend, last = item.msgs.at(-1);
    const btn = h("button", { class: "nx-dm-contact" },
      cloudPic(f, "md"),
      h("span", { class: "item-main" }, h("b", { text: wf(f.display_name || f.username) }), h("span", { class: "muted", text: last ? wf(`${last.sender_id === me ? "Tú: " : ""}${last.body}`.slice(0, 58)) : "Sin mensajes todavía" })),
      item.unread ? chip(String(item.unread), "new") : null);
    btn.addEventListener("click", () => loadThread(f, btn).catch(e => notify(e.message)));
    contactButtons.set(f.other_id, btn); list.append(btn);
  }

  // ---- qué conversación se abre al entrar: la que se acaba de tocar, o la más reciente
  const pending = nxPendingSelect; nxPendingSelect = null;
  const first = summaries[0], firstGroup = groups[0];
  const dmTime = first ? (Date.parse(first.msgs.at(-1)?.created_at || "") || 0) : -1;
  const gTime = firstGroup ? (Date.parse(firstGroup.last_at || "") || 0) : -1;
  const startGroup = (pending && pending.kind === "group" && groups.find(g => g.group_id === pending.id)) || (firstGroup && gTime > dmTime ? firstGroup : null);
  if (startGroup) await loadGroup(startGroup, groupButtons.get(startGroup.group_id));
  else if (first) await loadThread(first.friend, contactButtons.get(first.friend.other_id));
  // Refresco rápido de la conversación abierta: cada ~2 s con la ventana delante, más despacio si no.
  const nextDelay = () => (document.hidden ? 15000 : document.hasFocus() ? 2000 : 6000);
  const tick = async () => {
    if (!root.isConnected || !root.classList.contains("active")) { closePane(); return; }
    try { if (nxPane) await nxPane.refresh(); } catch { /* mantiene el último contenido si se pierde la conexión */ }
    nxRefreshTimer = setTimeout(tick, nextDelay());
  };
  nxRefreshTimer = setTimeout(tick, 1500);
}

const ROLE_NAMES = { student: "Alumno", editingteacher: "Profesor", teacher: "Profesor", manager: "Gestor", coursecreator: "Creador de cursos" };

async function renderParticipants(root, c) {
  const holder = h("div", { class: "people" });
  root.append(holder);
  holder.append(h("div", { class: "muted pad", text: "Cargando participantes…" }));
  let people;
  try { people = await api("participants", state.accountId, c.id); }
  catch { clear(holder); holder.append(empty("☺", "No se pueden ver los participantes", "El aula no permite consultar quién está matriculado en este curso.")); return; }

  let st = { configured: false, signedIn: false, profile: null }, lookup = {}, friends = [], offline = false;
  try { st = await api("cloudStatus"); } catch { offline = true; }
  const ready = st.configured && st.signedIn && !!st.profile && !offline;
  if (ready) {
    try { [lookup, friends] = await Promise.all([api("cloudLookup", state.accountId, people.map(p => p.id)), api("friendsList")]); }
    catch { offline = true; }
  }
  const canAct = ready && !offline;

  clear(holder);
  holder.append(h("div", { class: "section-heading" }, h("div", {}, h("h2", { text: "Participantes" }), h("p", { text: `${people.length} personas en este curso.` }))));
  if (st.configured && !offline && !canAct) {
    holder.append(h("div", { class: "people-banner" }, h("span", { text: "Crea tu cuenta Better AV (o inicia sesión) para añadir amigos de tu curso." }),
      h("button", { class: "primary small", text: "Abrir cuenta", onclick: openFriends })));
  } else if (offline && st.configured) {
    holder.append(h("div", { class: "people-banner" }, h("span", { text: "No se pudo conectar con el servidor de Better AV: los botones de amistad no están disponibles ahora." })));
  }

  const q = h("input", { type: "search", placeholder: "Buscar participante…" });
  const list = h("div", { class: "item-list" });
  let limit = 60;
  const more = h("button", { class: "secondary small", onclick: () => { limit += 60; draw(); } });
  holder.append(h("div", { class: "people-tools" }, q), list, h("div", { class: "pad" }, more));

  function personRow(p) {
    const info = lookup[p.id];
    const roles = [...new Set((p.roles || []).map(r => ROLE_NAMES[r]).filter(Boolean))];
    const sub = [roles.join(", "), canAct && info ? `Better AV: @${info.username}` : ""].filter(Boolean).join(" · ");
    const act = h("div", { class: "acts" });
    const paint = () => {
      clear(act);
      if (p.id === state.data.user.id) { act.append(chip("TÚ")); return; }
      if (!canAct) return;
      if (!info) { act.append(h("span", { class: "muted", text: "Sin Better AV Client" })); return; }
      if (info.user_id === st.profile.id) { act.append(chip("TÚ")); return; }
      const rel = friends.find(f => f.other_id === info.user_id);
      const reload = async () => { try { friends = await api("friendsList"); } catch { /* se queda como estaba */ } paint(); };
      if (!rel) {
        act.append(h("button", { class: "primary small", text: "＋ Añadir amigo", onclick: async e => {
          e.currentTarget.disabled = true;
          try { const r = await api("friendRequest", info.user_id); notify(r === "accepted" ? `Ya sois amigos: @${info.username}` : `Solicitud enviada a @${info.username}`); }
          catch (err) { notify(err.message); }
          await reload();
        } }));
      } else if (rel.status === "accepted") act.append(presenceBit(rel), chip("✓ AMIGOS", "ok"));
      else if (rel.i_requested) act.append(chip("SOLICITUD ENVIADA", "warn"));
      else act.append(h("button", { class: "primary small", text: "Aceptar solicitud", onclick: async e => {
        e.currentTarget.disabled = true;
        try { await api("friendRespond", rel.friendship_id, true); notify(`Ahora eres amigo de @${info.username}`); } catch (err) { notify(err.message); }
        await reload();
      } }));
    };
    paint();
    return h("div", { class: "friend-row" }, avatar(p.pic, p.fullname, "sm"),
      h("span", { class: "item-main" }, h("b", { text: wf(p.fullname) }), sub && h("span", { class: "muted", text: sub })), act);
  }
  function draw() {
    clear(list);
    const term = q.value.trim().toLowerCase();
    const rows = people.filter(p => !term || p.fullname.toLowerCase().includes(term));
    for (const p of rows.slice(0, limit)) list.append(personRow(p));
    if (!rows.length) list.append(h("div", { class: "muted pad", text: "Nadie coincide con la búsqueda." }));
    more.style.display = rows.length > limit ? "" : "none";
    more.textContent = `Mostrar más (${rows.length - limit} restantes)`;
  }
  q.addEventListener("input", () => { limit = 60; draw(); });
  draw();
}

// Pantalla de cuenta Better AV: entrar / crear cuenta / perfil / amigos (sirve para el lanzador y para el aula).
// Cada llamada limpia el contenedor y, si mientras esperaba al servidor se ha lanzado otra, la antigua no pinta nada
// (antes, pulsar dos veces «Cuenta y amigos» o refrescar a la vez apilaba los apartados duplicados).
const cloudRenders = new WeakMap();
async function renderCloud(root) {
  const mine = (cloudRenders.get(root) || 0) + 1;
  cloudRenders.set(root, mine);
  const stale = () => cloudRenders.get(root) !== mine;
  const redo = () => { renderCloud(root).catch(e => { clear(root); root.append(empty("!", "No se pudo cargar", e.message)); }); };
  clear(root);
  root.append(pageTitle("COMUNIDAD", "Cuenta Better AV y amigos", "Una cuenta propia de Better AV Client, independiente de tus aulas virtuales."));
  let st;
  try { st = await api("cloudStatus"); }
  catch (e) { if (!stale()) root.append(empty("☁", "Sin conexión con el servidor", e.message)); return; }
  if (stale()) return;
  paintLauncherAvatar(st);
  if (!st.configured) {
    root.append(empty("☁", "Servidor de cuentas sin configurar", "Esta versión de la app no tiene todavía el servidor de cuentas Better AV. Sigue la guía del README (Supabase) y vuelve a compilar."));
    return;
  }
  if (!st.signedIn) { root.append(authCard(redo)); return; }
  if (!st.profile) { root.append(profileSetupCard(redo, st)); return; }
  let card, custom, panel;
  try { card = accountCard(redo, st); } catch (e) { card = empty("!", "No se pudo mostrar tu cuenta", e.message); }
  try { custom = customizeCard(redo, st); } catch (e) { custom = empty("!", "No se pudo mostrar la personalización", e.message); }
  try { panel = await friendsPanel(redo); } catch (e) { panel = empty("!", "No se pudieron cargar tus amigos", e.message); }
  if (stale()) return;
  root.append(card, custom);
  if (st.schemaOutdated || st.presenceOutdated) root.append(h("div", { class: "cloud-card" }, h("h2", { text: "Falta actualizar el servidor" }),
    h("p", { text: `Tu cuenta funciona, pero ${st.schemaOutdated ? "la foto de perfil, la sincronización de ajustes, " : ""}el estado «en línea» y los Archivos Better AV necesitan una actualización de la base de datos de Supabase: abre el SQL Editor, pega el contenido de supabase/migration-0.6.1.sql${st.schemaOutdated ? " (y antes el de migration-0.5.6.sql)" : ""} y pulsa Run. No hace falta reinstalar la app.` })));
  root.append(panel);
}

// Foto de perfil de la cuenta Better AV (una imagen pequeña que sube la propia app).
const AVATAR_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
function cloudPic(p, cls = "") {
  const el = h("div", { class: `pic ${cls}`, text: initials(p.display_name || p.username) });
  if (typeof p.avatar === "string" && AVATAR_RE.test(p.avatar)) { el.style.backgroundImage = `url("${p.avatar}")`; el.textContent = ""; el.classList.add("has-img"); }
  return el;
}
function readAvatar(file) { // recorta al centro y reduce a 128×128 (unos pocos KB)
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith("image/")) return reject(new Error("Elige un archivo de imagen."));
    if (file.size > 15e6) return reject(new Error("La imagen es demasiado grande."));
    const fr = new FileReader();
    fr.onerror = () => reject(new Error("No se pudo leer el archivo."));
    fr.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("No se pudo abrir la imagen."));
      img.onload = () => {
        const S = 128, k = Math.max(S / img.width, S / img.height), w = img.width * k, ht = img.height * k;
        const cv = document.createElement("canvas"); cv.width = cv.height = S;
        const cx = cv.getContext("2d"); cx.fillStyle = "#2a2238"; cx.fillRect(0, 0, S, S);
        cx.drawImage(img, (S - w) / 2, (S - ht) / 2, w, ht);
        resolve(cv.toDataURL("image/jpeg", 0.85));
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}
// Avatar de la barra superior del lanzador: tu foto de Better AV si has iniciado sesión.
function paintLauncherAvatar(st) {
  const el = $("#launcher-avatar");
  if (!el) return;
  const p = st && st.signedIn && st.profile;
  el.style.backgroundImage = ""; el.textContent = p ? initials(p.display_name || p.username) : "AC";
  if (p && typeof p.avatar === "string" && AVATAR_RE.test(p.avatar)) { el.style.backgroundImage = `url("${p.avatar}")`; el.textContent = ""; }
}
api("cloudStatus").then(paintLauncherAvatar).catch(() => {});

// ---- Personalización de la cuenta Better AV (0.7.2): descripción, estado, pronombres, color y banner
const BANNER_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const HEX_RE = /^#[0-9a-fA-F]{6}$/;
function readBanner(file) { // recorta al centro y reduce a 480×160 (la base de datos admite hasta ~100 KB)
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith("image/")) return reject(new Error("Elige un archivo de imagen."));
    if (file.size > 20e6) return reject(new Error("La imagen es demasiado grande."));
    const fr = new FileReader();
    fr.onerror = () => reject(new Error("No se pudo leer el archivo."));
    fr.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("No se pudo abrir la imagen."));
      img.onload = () => {
        const W = 480, H = 160, k = Math.max(W / img.width, H / img.height), w = img.width * k, ht = img.height * k;
        const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
        const cx = cv.getContext("2d"); cx.fillStyle = "#2a2238"; cx.fillRect(0, 0, W, H);
        cx.drawImage(img, (W - w) / 2, (H - ht) / 2, w, ht);
        for (const q of [0.85, 0.7, 0.55, 0.4]) { const out = cv.toDataURL("image/jpeg", q); if (out.length <= 90000) return resolve(out); }
        reject(new Error("La imagen sigue siendo demasiado pesada. Prueba con otra."));
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}

// Tarjeta de perfil Better AV: la que ven tus amigos (y la vista previa al editar la tuya).
function profileCardEl(p) {
  const card = h("div", { class: "pcard" });
  if (typeof p.accent === "string" && HEX_RE.test(p.accent)) card.style.setProperty("--pc", p.accent);
  const banner = h("div", { class: "pcard-banner" });
  if (typeof p.banner === "string" && BANNER_RE.test(p.banner)) banner.style.backgroundImage = `url("${p.banner}")`;
  const name = wf(p.display_name || p.username);
  card.append(banner, h("div", { class: "pcard-body" },
    cloudPic(p, "lg"),
    h("div", { class: "pcard-name" }, h("b", { text: name }), p.pronouns && h("span", { class: "chip", text: p.pronouns })),
    h("div", { class: "muted", text: `@${p.username}` }),
    p.status_text && h("div", { class: "pcard-status", text: wf(p.status_text) }),
    p.bio ? h("p", { class: "pcard-bio", text: wf(p.bio) }) : h("p", { class: "muted", text: "Sin descripción todavía." })));
  return card;
}
function openProfileCard(userId) {
  api("friendCard", userId).then(card => {
    if (!card) { notify("No se pudo cargar ese perfil."); return; }
    const dlg = h("dialog", { class: "pcard-dialog" }, profileCardEl(card),
      h("div", { class: "dialog-actions pad" }, h("button", { class: "secondary", text: "Cerrar", onclick: () => dlg.close() })));
    dlg.addEventListener("close", () => dlg.remove());
    dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); });
    document.body.append(dlg); dlg.showModal();
  }).catch(e => notify(e.message));
}

function customizeCard(redo, st) {
  const p = st.profile;
  const box = h("div", { class: "cloud-card" }, h("h2", { text: "Personaliza tu perfil" }),
    h("p", { class: "muted", text: "Así te ven tus amigos. Tu estado, descripción, pronombres, color y banner son visibles para tus amigos y para quien te encuentre (si lo permites)." }));
  if (st.extrasOutdated) {
    box.append(h("p", { text: "Para personalizar tu perfil falta actualizar la base de datos: abre el SQL Editor de Supabase, pega el contenido de supabase/migration-0.7.2.sql y pulsa Run. No hace falta reinstalar la app." }));
    return box;
  }
  const draft = { ...p };
  const preview = h("div", { class: "pcard-preview" });
  const paint = () => { clear(preview).append(profileCardEl(draft)); };

  const nameIn = h("input", { maxlength: "40", value: p.display_name || "", placeholder: "Cómo quieres que te vean" });
  const statusIn = h("input", { maxlength: "60", value: p.status_text || "", placeholder: "Ej.: estudiando mates 📚" });
  const pronIn = h("input", { maxlength: "20", value: p.pronouns || "", placeholder: "Ej.: ella / él / elle" });
  const bioIn = h("textarea", { maxlength: "200", rows: "4", placeholder: "Cuéntales algo sobre ti…" }); bioIn.value = p.bio || "";
  const count = h("small", { class: "muted", text: `${bioIn.value.length}/200` });
  const colorIn = h("input", { type: "color", value: HEX_RE.test(p.accent || "") ? p.accent : "#9b72f2" });
  let colorOn = HEX_RE.test(p.accent || "");
  const colorNote = h("small", { class: "muted", text: colorOn ? "" : "Sin color propio (se usa el de la app)." });
  const sync = () => {
    draft.display_name = nameIn.value; draft.status_text = statusIn.value.trim(); draft.pronouns = pronIn.value.trim();
    draft.bio = bioIn.value.trim(); draft.accent = colorOn ? colorIn.value : null; count.textContent = `${bioIn.value.length}/200`; paint();
  };
  for (const el of [nameIn, statusIn, pronIn, bioIn]) el.addEventListener("input", sync);
  colorIn.addEventListener("input", () => { colorOn = true; colorNote.textContent = ""; sync(); });

  const bannerFile = h("input", { type: "file", accept: "image/*", hidden: "" });
  bannerFile.addEventListener("change", async () => {
    const f = bannerFile.files[0]; bannerFile.value = "";
    if (!f) return;
    try { await api("cloudUpdateProfile", { banner: await readBanner(f) }); notify("Banner actualizado."); redo(); }
    catch (e) { notify(e.message); }
  });
  const err = h("div", { class: "form-error", hidden: "" });
  const save = h("button", { class: "primary", type: "button", text: "Guardar cambios", onclick: async () => {
    err.hidden = true; save.disabled = true;
    try {
      await api("cloudUpdateProfile", { display_name: nameIn.value, status_text: statusIn.value, pronouns: pronIn.value, bio: bioIn.value, accent: colorOn ? colorIn.value : null });
      notify("Perfil guardado."); redo();
    } catch (e) { err.textContent = e.message; err.hidden = false; save.disabled = false; }
  } });

  paint();
  box.append(preview,
    h("div", { class: "avatar-actions" },
      h("button", { class: "secondary small", type: "button", text: p.banner ? "Cambiar banner" : "Poner banner", onclick: () => bannerFile.click() }),
      p.banner && h("button", { class: "secondary small", type: "button", text: "Quitar banner", onclick: async () => {
        try { await api("cloudUpdateProfile", { banner: null }); notify("Banner quitado."); redo(); } catch (e) { notify(e.message); }
      } }), bannerFile),
    h("label", {}, "Nombre para mostrar", nameIn),
    h("label", {}, "Estado (una frase corta)", statusIn),
    h("label", {}, "Pronombres (opcional)", pronIn),
    h("label", {}, "Descripción", bioIn, count),
    h("label", {}, "Color del perfil", h("div", { class: "color-row" }, colorIn,
      h("button", { class: "secondary small", type: "button", text: "Quitar color", onclick: () => { colorOn = false; colorNote.textContent = "Sin color propio (se usa el de la app)."; sync(); } }), colorNote)),
    err, h("div", { class: "cloud-actions" }, save));
  return box;
}

let authStartMode = null; // «up» / «in»: lo fija el popup de inicio para abrir la pestaña correcta
function authCard(redo) {
  let mode = authStartMode || "in", info = ""; authStartMode = null;
  const card = h("div", { class: "cloud-card" });
  const draw = () => {
    clear(card);
    const email = h("input", { type: "email", autocomplete: "email", placeholder: "tucorreo@ejemplo.com", required: "" });
    const pw = h("input", { type: "password", autocomplete: mode === "in" ? "current-password" : "new-password", placeholder: mode === "in" ? "Tu contraseña" : "Mínimo 8 caracteres", required: "" });
    const err = h("div", { class: "form-error", hidden: "" });
    const btn = h("button", { class: "primary", type: "submit", text: mode === "in" ? "Entrar" : "Crear cuenta" });
    const form = h("form", {}, h("label", {}, "Correo electrónico", email), h("label", {}, "Contraseña", pw), err,
      h("div", { class: "cloud-actions" }, btn));
    form.addEventListener("submit", async e => {
      e.preventDefault(); err.hidden = true;
      if (!(await legalOk())) { err.textContent = "Para usar una cuenta Better AV debes aceptar la política de privacidad y los términos."; err.hidden = false; return; }
      btn.disabled = true;
      try {
        if (mode === "in") { await api("cloudSignIn", email.value, pw.value); redo(); return; }
        const r = await api("cloudSignUp", email.value, pw.value);
        if (r.needsConfirmation) { info = "Cuenta creada. Te hemos enviado un correo: pulsa el enlace para confirmarla y luego entra aquí."; mode = "in"; draw(); }
        else redo();
      } catch (er) { err.textContent = er.message; err.hidden = false; btn.disabled = false; }
    });
    const oauth = h("div", { class: "oauth-row" });
    const wait = h("p", { class: "muted", hidden: "" }, "Completa el inicio de sesión en tu navegador… ",
      h("button", { type: "button", class: "secondary", text: "Cancelar", onclick: () => { api("cloudOAuthCancel").catch(() => {}); } }));
    for (const [prov, label] of [["google", "Google"], ["discord", "Discord"], ["github", "GitHub"]]) {
      oauth.append(h("button", { type: "button", class: "secondary", text: label, onclick: async () => {
        if (!(await legalOk())) { err.textContent = "Para usar una cuenta Better AV debes aceptar la política de privacidad y los términos."; err.hidden = false; return; }
        $$("button", oauth).forEach(b => { b.disabled = true; }); wait.hidden = false; err.hidden = true;
        try { await api("cloudOAuth", prov); redo(); }
        catch (er) { err.textContent = er.message; err.hidden = false; $$("button", oauth).forEach(b => { b.disabled = false; }); wait.hidden = true; }
      } }));
    }
    card.append(
      h("div", { class: "cloud-tabs" },
        h("button", { type: "button", class: mode === "in" ? "on" : "", text: "Entrar", onclick: () => { mode = "in"; info = ""; draw(); } }),
        h("button", { type: "button", class: mode === "up" ? "on" : "", text: "Crear cuenta", onclick: () => { mode = "up"; info = ""; draw(); } })),
      info && h("div", { class: "form-ok", text: info }),
      form, h("div", { class: "oauth-sep", text: "o continúa con" }), oauth, wait);
  };
  draw();
  return h("div", {}, h("div", { class: "cloud-card" }, h("h2", { text: "Tu cuenta Better AV" }),
    h("p", { text: "Sirve para añadir amigos de tus cursos. No es la de tu aula virtual: tus contraseñas del aula nunca se envían a Better AV." })), card);
}

function profileSetupCard(redo, st) {
  const guess = String(st.email || "").split("@")[0].toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 20);
  const user = h("input", { value: guess, placeholder: "tu_usuario", autocomplete: "off", required: "", maxlength: "20" });
  const name = h("input", { placeholder: "Cómo quieres que te vean", maxlength: "40" });
  const cb = h("input", { type: "checkbox" }); cb.checked = true;
  const err = h("div", { class: "form-error", hidden: "" });
  const btn = h("button", { class: "primary", type: "submit", text: "Crear perfil" });
  const form = h("form", {},
    h("label", {}, "Nombre de usuario (único: letras minúsculas, números y _)", user),
    h("label", {}, "Nombre para mostrar", name),
    h("label", { class: "switch-row" }, h("span", {}, h("b", { text: "Que mis compañeros de aula me encuentren" }),
      h("small", { text: "Si lo dejas marcado, en la pestaña «Participantes» de tus cursos podrán ver que usas Better AV Client (con tu usuario y nombre para mostrar) y enviarte solicitudes de amistad. Puedes cambiarlo cuando quieras." })), cb),
    err, h("div", { class: "cloud-actions" }, btn));
  form.addEventListener("submit", async e => {
    e.preventDefault(); err.hidden = true; btn.disabled = true;
    try { await api("cloudCreateProfile", { username: user.value, display_name: name.value, discoverable: cb.checked }); redo(); }
    catch (er) { err.textContent = er.message; err.hidden = false; btn.disabled = false; }
  });
  return h("div", { class: "cloud-card" }, h("h2", { text: "Crea tu perfil" }), h("p", { text: `Has entrado como ${st.email || "tu cuenta"}. Elige cómo te verán tus amigos.` }), form);
}

function accountCard(redo, st) {
  const p = st.profile;
  const cb = h("input", { type: "checkbox" }); cb.checked = !!p.discoverable;
  cb.addEventListener("change", async () => {
    cb.disabled = true;
    try { await api("cloudUpdateProfile", { discoverable: cb.checked }); notify(cb.checked ? "Tus compañeros ya pueden encontrarte." : "Ya no apareces ante tus compañeros."); }
    catch (e) { cb.checked = !cb.checked; notify(e.message); }
    cb.disabled = false;
  });
  const onlineCb = h("input", { type: "checkbox" }); onlineCb.checked = p.show_online !== false;
  onlineCb.addEventListener("change", async () => {
    onlineCb.disabled = true;
    try { await api("cloudUpdateProfile", { show_online: onlineCb.checked }); notify(onlineCb.checked ? "Tus amigos ya ven cuándo estás en línea." : "Tu estado en línea ya no es visible."); }
    catch (e) { onlineCb.checked = !onlineCb.checked; notify(e.message); }
    onlineCb.disabled = false;
  });
  const fileInput = h("input", { type: "file", accept: "image/*", hidden: "" });
  fileInput.addEventListener("change", async () => {
    const f = fileInput.files[0]; fileInput.value = "";
    if (!f) return;
    try { await api("cloudUpdateProfile", { avatar: await readAvatar(f) }); notify("Foto de perfil actualizada."); redo(); }
    catch (e) { notify(e.message); }
  });
  const pic = cloudPic(p, "xl");
  pic.classList.add("editable"); pic.title = "Cambiar foto"; pic.setAttribute("role", "button");
  pic.addEventListener("click", () => fileInput.click());

  // Sincronización de ajustes (fondo, ajustes de la app y aulas sin contraseñas)
  const syncMsg = h("small", { class: "muted", text: "" });
  const paintSync = i => {
    syncMsg.textContent = i && i.error ? `No se pudo sincronizar: ${i.error}`
      : i && i.lastRun ? `Última sincronización: ${new Date(i.lastRun).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })}` : "Aún no se ha sincronizado en esta sesión.";
  };
  api("syncInfo").then(paintSync).catch(() => {});
  const syncBtn = h("button", { class: "secondary small", text: "Sincronizar ahora", onclick: async () => {
    syncBtn.disabled = true;
    try { paintSync(await api("syncNow")); } catch (e) { notify(e.message); }
    syncBtn.disabled = false;
  } });

  return h("div", { class: "cloud-card" },
    h("div", { class: "cloud-who" }, pic,
      h("div", {}, h("b", { text: p.display_name || p.username }), h("span", { class: "muted", text: `@${p.username}${st.email ? " · " + st.email : ""}` }),
        h("div", { class: "avatar-actions" },
          h("button", { class: "secondary small", text: p.avatar ? "Cambiar foto" : "Poner foto", onclick: () => fileInput.click() }),
          p.avatar && h("button", { class: "secondary small", text: "Quitar foto", onclick: async () => {
            try { await api("cloudUpdateProfile", { avatar: null }); notify("Foto quitada."); redo(); } catch (e) { notify(e.message); }
          } }))), fileInput),
    h("div", { class: "switch-row" }, h("span", {}, h("b", { text: "Sincronización de ajustes" }),
      h("small", { text: "Tu fondo (imagen), color, ajustes de la app y tus aulas (nombre, enlace y usuario; nunca contraseñas) se guardan en tu cuenta y se importan al iniciar sesión en otro ordenador." }), syncMsg), syncBtn),
    h("label", { class: "switch-row" }, h("span", {}, h("b", { text: "Que mis compañeros de aula me encuentren" }),
      h("small", { text: "Si lo desactivas, no apareces en «Participantes» y se borran tus vínculos con las aulas." })), cb),
    !st.presenceOutdated && h("label", { class: "switch-row" }, h("span", {}, h("b", { text: "Mostrar cuando estoy en línea" }),
      h("small", { text: "Tus amigos (solo ellos) ven un punto verde mientras Better AV Client está abierto en tu ordenador, o cuándo te conectaste por última vez. Si lo desactivas, nadie ve tu estado." })), onlineCb),
    h("div", { class: "cloud-actions" },
      h("button", { class: "secondary", text: "Cerrar sesión", onclick: async () => { try { await api("cloudSignOut"); redo(); } catch (e) { notify(e.message); } } }),
      h("button", { class: "secondary danger", text: "Eliminar mi cuenta", onclick: async () => {
        if (!confirm("¿Eliminar tu cuenta Better AV? Se borrarán tu perfil, tus vínculos con aulas y tus amistades. No se puede deshacer.")) return;
        try { await api("cloudDeleteAccount"); notify("Cuenta eliminada."); redo(); } catch (e) { notify(e.message); }
      } })));
}

async function friendsPanel(redo) {
  const wrap = h("div", {});
  let rows;
  try { rows = await api("friendsList"); } catch (e) { wrap.append(empty("!", "No se pudieron cargar tus amigos", e.message)); return wrap; }
  const incoming = rows.filter(r => r.status === "pending" && !r.i_requested);
  const sent = rows.filter(r => r.status === "pending" && r.i_requested);
  const friends = rows.filter(r => r.status === "accepted").sort((a, b) => Number(!!b.online) - Number(!!a.online));
  const onlineN = friends.filter(r => r.online).length;
  setFriendBadge(incoming.length);
  const chatHost = h("div", { class: "cloud-section", hidden: true });
  const openChat = async friend => {
    chatHost.hidden = false; clear(chatHost);
    chatHost.append(h("h3", { text: `MENSAJES CON @${friend.username}` }));
    const history = h("div", { class: "item-list", style: "max-height:320px;overflow:auto;gap:8px" }, h("p", { class: "muted", text: "Cargando mensajes…" }));
    const input = h("textarea", { placeholder: "Escribe un mensaje…", maxlength: "2000", rows: "3" });
    const sendBtn = h("button", { class: "primary", text: "Enviar" });
    const refresh = async () => {
      try {
        const msgs = await api("chatList", friend.other_id);
        clear(history);
        if (!msgs.length) history.append(h("p", { class: "muted", text: "Todavía no hay mensajes. ¡Di hola!" }));
        for (const m of msgs) history.append(h("div", { class: "cloud-card", style: "padding:10px;margin:0" },
          h("b", { text: m.sender_id === st.profile.id ? "Tú" : (friend.display_name || friend.username) }),
          h("p", { text: m.body, style: "white-space:pre-wrap;overflow-wrap:anywhere;margin:6px 0" }),
          h("small", { class: "muted", text: new Date(m.created_at).toLocaleString() })));
        await api("chatRead", friend.other_id);
        history.scrollTop = history.scrollHeight;
      } catch (e) { clear(history); history.append(h("p", { class: "muted", text: e.message })); }
    };
    sendBtn.addEventListener("click", async () => {
      const body = input.value.trim(); if (!body) return;
      sendBtn.disabled = true;
      try { await api("chatSend", friend.other_id, body); input.value = ""; await refresh(); }
      catch (e) { notify(e.message); }
      finally { sendBtn.disabled = false; }
    });
    input.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendBtn.click(); } });
    let chatTimer = null;
    chatHost.append(history, input, h("div", { class: "cloud-actions" }, sendBtn,
      h("button", { class: "secondary", text: "Actualizar", onclick: refresh }),
      h("button", { class: "secondary", text: "Cerrar", onclick: () => { clearInterval(chatTimer); chatHost.hidden = true; clear(chatHost); } })));
    await refresh(); chatTimer = setInterval(() => { if (chatHost.isConnected && !chatHost.hidden) refresh(); }, 10000); input.focus();
  };

  const person = (r, ...acts) => {
    const open = () => openProfileCard(r.other_id || r.id);
    const pic = cloudPic(r, "sm"); pic.classList.add("clickable"); pic.title = "Ver perfil"; pic.addEventListener("click", open);
    const name = h("b", { class: "clickable", title: "Ver perfil", text: wf(r.display_name || r.username), onclick: open });
    return h("div", { class: "friend-row" }, pic,
      h("span", { class: "item-main" }, name,
        h("span", { class: "muted" }, `@${r.username}`, r.status === "accepted" && presenceBit(r)),
        r.status_text && h("span", { class: "muted friend-status", text: wf(r.status_text) })), h("div", { class: "acts" }, ...acts));
  };
  const act = (text, cls, fn) => h("button", { class: `${cls} small`, text, onclick: async e => {
    e.currentTarget.disabled = true;
    try { await fn(); redo(); } catch (er) { notify(er.message); e.currentTarget.disabled = false; }
  } });
  const section = (title, list, build, extra) => list.length > 0 && h("div", { class: "cloud-section" }, h("h3", { text: `${title} (${list.length})${extra ? " · " + extra : ""}` }),
    h("div", { class: "item-list" }, list.map(build)));

  // Añadir por nombre de usuario
  const input = h("input", { placeholder: "nombre_de_usuario", maxlength: "21", autocomplete: "off" });
  const result = h("div", { class: "item-list", hidden: "" });
  const find = async () => {
    result.hidden = true; clear(result);
    try {
      const u = await api("friendFind", input.value);
      result.hidden = false;
      if (!u) { result.append(h("div", { class: "muted pad", text: "No hay nadie con ese usuario (o no acepta solicitudes)." })); return; }
      result.append(person(u, h("button", { class: "primary small", text: "＋ Añadir amigo", onclick: async e => {
        e.currentTarget.disabled = true;
        try { const r = await api("friendRequest", u.id); notify(r === "accepted" ? "Ya sois amigos." : "Solicitud enviada."); redo(); }
        catch (er) { notify(er.message); e.currentTarget.disabled = false; }
      } })));
    } catch (e) { notify(e.message); }
  };
  input.addEventListener("keydown", e => { if (e.key === "Enter") find(); });
  wrap.append(h("div", { class: "cloud-section" }, h("h3", { text: "AÑADIR AMIGO POR USUARIO" }),
    h("div", { class: "friend-add" }, input, h("button", { class: "primary", text: "Buscar", onclick: find })), result,
    h("p", { class: "muted", text: "Para encontrar a tus compañeros de curso, entra en un curso y abre la pestaña «Participantes»." })));

  // section() devuelve false cuando una lista está vacía y append(false) escribe el texto «false» en pantalla: se filtran.
  wrap.append(...[
    section("SOLICITUDES RECIBIDAS", incoming, r => person(r,
      act("Aceptar", "primary", () => api("friendRespond", r.friendship_id, true)),
      act("Rechazar", "secondary", () => api("friendRespond", r.friendship_id, false)))),
    section("TUS AMIGOS", friends, r => person(r,
      h("button", { class: "primary small", text: "Mensaje", onclick: () => openChat(r) }),
      act("Eliminar", "secondary", async () => {
      if (!confirm(`¿Dejar de ser amigo de @${r.username}?`)) throw new Error("Cancelado.");
      await api("friendRemove", r.friendship_id);
    })), onlineN ? `${onlineN} en línea` : ""),
    section("SOLICITUDES ENVIADAS", sent, r => person(r, act("Cancelar", "secondary", () => api("friendRemove", r.friendship_id))))
  ].filter(Boolean));
  if (friends.length) wrap.append(chatHost);
  // El estado «en línea» se refresca solo mientras esta pantalla siga abierta (sin volver a pintarla entera).
  const presenceTimer = setInterval(async () => {
    if (!wrap.isConnected) { clearInterval(presenceTimer); return; }
    try { for (const r of (await api("friendsList")).filter(x => x.status === "accepted")) $$(`[data-uid="${r.other_id}"]`, wrap).forEach(el => paintPresence(el, r)); }
    catch { /* sin conexión: se queda como estaba */ }
  }, 30000);
  if (!rows.length) wrap.append(empty("♥", "Todavía no tienes amigos", "Añade a alguien por su usuario o desde la pestaña «Participantes» de tus cursos."));
  return wrap;
}

// Ajustes traídos de la cuenta Better AV desde otro ordenador (los aplica el proceso principal y avisa aquí).
aula.onSyncApplied(p => {
  if (!p) return;
  if (p.look) { look = { ...DEFAULTS, ...p.look }; saveLookLocal(); applyLook(); refreshAppearance(); }
  if (p.accounts) renderAccounts().catch(() => {});
  if (p.prefs) for (const el of $$("#settings-view.active, #iv-settings.active")) renderSettings(el).catch(() => {});
  notify("Ajustes importados de tu cuenta Better AV.");
});

// Abrir apuntes: círculo de carga mientras se descarga/abre (si ya estaban en caché es casi instantáneo).
async function openDoc(f) {
  showLoading("Abriendo los apuntes…");
  const t0 = Date.now();
  try {
    const r = await api("openFile", state.accountId, f.fileurl, f.filename, f.timemodified);
    if (r.note) notify(r.note);
    const rest = 500 - (Date.now() - t0); // el aviso aguanta hasta que aparece el programa
    if (rest > 0) await new Promise(res => setTimeout(res, rest));
  } catch (e) { notify(e.message); }
  finally { hideLoading(); }
}

function openModuleUrl(m) {
  const url = m.linkUrl || m.url;
  if (url) api("openExternal", url).catch(e => notify(e.message));
}

function moduleRows(m, icon) {
  const rows = moduleRowsRaw(m, icon);
  if (!m.comp || typeof compButton !== "function") return rows;
  // con seguimiento de completado: la casilla va al lado de la fila (no dentro del botón)
  return rows.map((r, i) => i === 0 ? h("div", { class: "item-wrap" }, r, compButton(m)) : r);
}

function moduleRowsRaw(m, icon) {
  const fresh = state.unseen.has(m.key) && chip("NUEVO", "new");
  if (typeof MOD_KINDS !== "undefined" && MOD_KINDS.has(m.kind)) {
    let sub = MOD_SUB[m.kind] || "";
    if (m.kind === "link") { try { sub = new URL(m.linkUrl).host; } catch { sub = "Enlace"; } }
    if (m.kind === "meeting") sub = m.modname === "zoom" ? "Reunión de Zoom" : "Videoconferencia";
    return [h("button", { class: "item", onclick: () => openActivity(m, courseById(state.courseId)) },
      h("span", { class: "item-icon", text: MOD_ICON[m.kind] || icon }),
      h("span", { class: "item-main" }, h("b", { text: m.name }), h("span", { class: "muted", text: sub })),
      fresh)];
  }
  if (m.kind === "doc" && m.files.length) {
    return m.files.map((f, i) => h("button", { class: "item", onclick: () => openDoc(f) },
      h("span", { class: "item-icon", text: icon }),
      h("span", { class: "item-main" }, h("b", { text: m.files.length > 1 ? f.filename : m.name }),
        h("span", { class: "muted", text: [m.files.length > 1 ? m.name : f.filename, fmtSize(f.filesize)].filter(Boolean).join(" · ") })),
      i === 0 && fresh));
  }
  if (m.kind === "task") {
    const overdue = m.due && m.due * 1000 < Date.now();
    const st = m.status === "submitted" ? chip("Entregada", "ok") : overdue ? chip("Vencida", "bad") : chip(m.status === "draft" ? "Borrador" : "Pendiente", "warn");
    return [h("button", { class: "item", onclick: () => openActivity(m, courseById(state.courseId)) },
      h("span", { class: "item-icon", text: icon }),
      h("span", { class: "item-main" }, h("b", { text: m.name }), h("span", { class: "muted", text: m.due ? `Entrega: ${fmtDate(m.due)}` : "Sin fecha límite" })),
      fresh, st)];
  }
  if (m.kind === "quiz" || m.kind === "forum") {
    return [h("button", { class: "item", onclick: () => openActivity(m, courseById(state.courseId)) },
      h("span", { class: "item-icon", text: icon }),
      h("span", { class: "item-main" }, h("b", { text: m.name }), h("span", { class: "muted", text: m.kind === "quiz" ? "Cuestionario" : "Foro" })),
      fresh)];
  }
  return [h("button", { class: "item", onclick: () => openModuleUrl(m), title: "Se abre en el navegador" },
    h("span", { class: "item-icon", text: icon }),
    h("span", { class: "item-main" }, h("b", { text: m.name }), h("span", { class: "muted", text: m.kind === "link" ? (m.linkUrl || "").slice(0, 70) : m.modname })),
    fresh)];
}

// ------------------------------------------------------------------ tareas
function renderTasks(root) {
  const tasks = state.data.courses.flatMap(c => c.sections.flatMap(s => s.modules)
    .filter(m => m.kind === "task").map(m => ({ ...m, course: c.fullname, courseId: c.id })));
  root.append(pageTitle("ACTIVIDADES A ENTREGAR", "Tareas", "Todas las tareas de tus asignaturas."));
  if (!tasks.length) { root.append(empty("✎", "Sin tareas", "No hay tareas en tus cursos.")); return; }
  const pending = tasks.filter(t => t.status !== "submitted").sort((a, b) => (a.due || 9e12) - (b.due || 9e12));
  const done = tasks.filter(t => t.status === "submitted").sort((a, b) => b.due - a.due);
  for (const [title, list] of [["Pendientes", pending], ["Entregadas", done]]) {
    if (!list.length) continue;
    root.append(h("h3", { class: "day-head", text: `${title} (${list.length})` }));
    const box = h("div", { class: "item-list" });
    for (const t of list) {
      const overdue = t.due && t.due * 1000 < Date.now() && t.status !== "submitted";
      box.append(h("button", { class: "item", onclick: () => openActivity(t, courseById(t.courseId)) },
        h("span", { class: "item-icon", text: "✎" }),
        h("span", { class: "item-main" }, h("b", { text: t.name }), h("span", { class: "muted", text: `${t.course} · ${t.due ? fmtDate(t.due) : "Sin fecha límite"}` })),
        t.status === "submitted" ? chip("Entregada", "ok") : overdue ? chip("Vencida", "bad") : chip("Pendiente", "warn")));
    }
    root.append(box);
  }
}

// ------------------------------------------------------------------ calificaciones
function renderGrades(root) {
  root.append(pageTitle("RENDIMIENTO", "Calificaciones", "Pulsa una asignatura para ver sus notas."));
  if (!state.data.courses.length) { root.append(empty("★", "Sin cursos", "No hay cursos.")); return; }
  for (const c of state.data.courses) {
    const body = h("div", { class: "item-list" });
    const det = h("details", { class: "group" }, h("summary", {}, h("span", { class: "g-icon", text: "★" }), h("b", { text: c.fullname })), body);
    let loaded = false;
    det.addEventListener("toggle", async () => {
      if (!det.open || loaded) return;
      loaded = true;
      body.append(h("div", { class: "muted pad", text: "Cargando…" }));
      try {
        const items = await api("grades", state.accountId, c.id, state.data.user.id);
        clear(body);
        if (!items.length) body.append(h("div", { class: "muted pad", text: "Sin calificaciones todavía." }));
        for (const i of items) body.append(h("div", { class: "item static" },
          h("span", { class: "item-main" }, h("b", { text: i.name }), i.feedback && h("span", { class: "muted", text: i.feedback })),
          h("span", { class: "grade", text: i.grade }), h("span", { class: "muted", text: i.range })));
      } catch (e) { loaded = false; clear(body).append(h("div", { class: "muted pad", text: e.message })); }
    });
    root.append(det);
  }
}

// ------------------------------------------------------------------ perfil
// Perfil de tu aula virtual original (descripción, datos y resumen) y el acceso a tu cuenta Better AV.
// Los datos del perfil se leen del aula al sincronizar; si el aula oculta un campo, simplemente no sale.
const fmtWhen = ts => ts ? new Date(ts * 1000).toLocaleString("es-ES", { dateStyle: "medium", timeStyle: "short" }) : "";
function countryName(code) {
  if (!/^[A-Z]{2}$/.test(code || "")) return code || "";
  try { return new Intl.DisplayNames(["es"], { type: "region" }).of(code) || code; } catch { return code; }
}
function renderProfile(root) {
  const d = state.data, u = d.user, p = u.profile || null, site = d.site || {};
  root.append(pageTitle("CUENTA", "Perfil", "Tu perfil y la información de tu aula virtual original."));

  // Cabecera
  const where = [p && p.city, p && countryName(p.country)].filter(Boolean).join(", ");
  root.append(h("div", { class: "profile-card" }, avatar(u.pic, u.fullname, "lg"),
    h("div", { class: "profile-main" },
      h("h2", { text: u.fullname }),
      h("div", { class: "muted", text: `Usuario: ${u.username}` }),
      h("div", { class: "muted", text: site.name || site.url }),
      where && h("div", { class: "muted", text: `📍 ${where}` }))));

  // Sobre mí (descripción del perfil del aula)
  const about = h("div", { class: "profile-section" }, h("h3", { text: "SOBRE MÍ" }));
  if (p && p.description) about.append(h("p", { class: "profile-about", text: p.description }));
  else about.append(h("p", { class: "muted", text: p ? "No tienes descripción en tu perfil del aula. Puedes escribirla con «Editar perfil», más abajo." : "Aún no se ha leído tu perfil del aula. Pulsa «Actualizar perfil» o «Sincronizar»." }));
  if (p && p.interests && p.interests.length) about.append(h("div", { class: "profile-tags" }, p.interests.map(t => chip(t))));
  root.append(about);

  // Información
  const rows = [
    ["Nombre completo", u.fullname], ["Usuario", u.username], ["Correo", p && p.email],
    ["Ciudad", p && p.city], ["País", p && countryName(p.country)],
    ["Centro / institución", p && p.institution], ["Departamento", p && p.department],
    ["Primer acceso", p && fmtWhen(p.firstaccess)], ["Último acceso", p && fmtWhen(p.lastaccess)],
    ...((p && p.custom) || []).map(f => [f.name, f.value])
  ].filter(([, v]) => v);
  if (rows.length) root.append(h("div", { class: "profile-section" }, h("h3", { text: "INFORMACIÓN" }),
    h("div", { class: "info-grid" }, rows.map(([k, v]) => h("div", { class: "info-row" }, h("span", { class: "muted", text: k }), h("b", { text: v }))))));

  // Resumen de tus cursos y tareas
  const mods = d.courses.flatMap(c => c.sections.flatMap(s => s.modules));
  const pending = mods.filter(m => m.kind === "task" && m.status !== "submitted").length;
  const stats = [[d.courses.length, "cursos"], [mods.filter(m => m.kind === "doc").length, "documentos"], [pending, "tareas pendientes"], [state.unseen.size, "novedades sin ver"]];
  root.append(h("div", { class: "profile-section" }, h("h3", { text: "RESUMEN" }),
    h("div", { class: "stat-grid" }, stats.map(([n, l]) => h("div", { class: "stat" }, h("b", { text: String(n) }), h("span", { class: "muted", text: l }))))));

  if (typeof profileAccountActions === "function") root.append(profileAccountActions());   // 0.8.6: editar perfil, foto y preferencias

  // Tu aula
  const aulaRows = [["Aula", site.name], ["Dirección", site.url], ["Versión de Moodle", site.release], ["Última sincronización", d.syncedAt ? new Date(d.syncedAt).toLocaleString("es-ES", { dateStyle: "medium", timeStyle: "short" }) : ""]].filter(([, v]) => v);
  root.append(h("div", { class: "profile-section" }, h("h3", { text: "TU AULA" }),
    h("div", { class: "info-grid" }, aulaRows.map(([k, v]) => h("div", { class: "info-row" }, h("span", { class: "muted", text: k }), h("b", { text: v }))))));

  root.append(h("div", { class: "row-actions pad" },
    h("button", { class: "primary", text: "Actualizar perfil", onclick: () => $("#sync-btn").click() }),
    h("button", { class: "secondary", text: "Abrir el aula en el navegador", onclick: () => api("openExternal", site.url).catch(e => notify(e.message)) }),
    h("button", { class: "secondary", text: "Mi cuenta Better AV", onclick: () => setIView("friends") }),
    h("button", { class: "secondary", text: "Cambiar de cuenta", onclick: () => $("#back-launcher").click() })));
}

// ------------------------------------------------------------------ iconos de instancia
const EMOJIS = ["🎓", "📚", "📖", "✏️", "🧪", "🧮", "🌍", "🎨", "🎵", "💻", "🔬", "📐", "🧬", "⚽", "🏫", "🦉",
  "🐱", "🚀", "⭐", "🔥", "🌙", "🍀", "🎮", "🏆"];
const iconDialog = $("#icon-dialog");
let iconAcc = null, iconDraft = "";

function paintIconPreview() {
  paintIcon($("#icon-preview"), iconDraft);
  $$(".emoji-btn", iconDialog).forEach(b => b.classList.toggle("selected", b.textContent === iconDraft));
}
function openIconDialog(acc) {
  iconAcc = acc; iconDraft = acc.icon || "";
  $("#icon-title").textContent = `Icono de «${acc.name}»`;
  const grid = clear($("#emoji-grid"));
  for (const em of EMOJIS) grid.append(h("button", { type: "button", class: "emoji-btn", text: em, onclick: () => { iconDraft = em; paintIconPreview(); } }));
  paintIconPreview();
  iconDialog.showModal();
}
const closeIconDialog = () => iconDialog.close();
$("#icon-close").addEventListener("click", closeIconDialog);
iconDialog.addEventListener("click", e => { if (e.target === iconDialog) closeIconDialog(); });
$("#icon-remove").addEventListener("click", () => { iconDraft = ""; paintIconPreview(); });
$("#icon-upload").addEventListener("click", () => $("#icon-file").click());
$("#icon-file").addEventListener("change", () => {
  const f = $("#icon-file").files[0]; $("#icon-file").value = "";
  if (!f) return;
  if (!f.type.startsWith("image/")) return notify("Elige un archivo de imagen.");
  const fr = new FileReader();
  fr.onerror = () => notify("No se pudo leer la imagen.");
  fr.onload = () => {
    const img = new Image();
    img.onerror = () => notify("No se pudo abrir la imagen.");
    img.onload = () => { // recorte cuadrado de 128×128 (los GIF se guardan como imagen fija)
      const side = Math.min(img.width, img.height), cv = document.createElement("canvas");
      cv.width = cv.height = 128;
      cv.getContext("2d").drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 128, 128);
      let out = cv.toDataURL("image/png");
      if (out.length > 150000) out = cv.toDataURL("image/jpeg", 0.85);
      iconDraft = out; paintIconPreview();
    };
    img.src = fr.result;
  };
  fr.readAsDataURL(f);
});
$("#icon-save").addEventListener("click", async () => {
  try {
    const acc = await api("setAccountIcon", iconAcc.id, iconDraft);
    if (state.account && state.account.id === acc.id) { state.account = acc; paintIcon($("#inst-icon"), acc.icon); }
    closeIconDialog(); notify("Icono guardado.");
    await renderAccounts();
  } catch (e) { notify(e.message); }
});

// ------------------------------------------------------------------ ajustes (IA, overlay, segundo plano)
const OVERLAY_KEY_OPTIONS = [
  ["focus", "Solo con Better AV Client en primer plano (Shift+Tab)"],
  ["global-safe", `Desde cualquier programa: ${MOD}+Mayús+Espacio (y Shift+Tab en la app)`],
  ["global-shift-tab", "Desde cualquier programa con Shift+Tab (bloquea Shift+Tab en el resto de programas)"]
];
const SYNC_OPTIONS = [[2, "cada 2 minutos"], [5, "cada 5 minutos"], [10, "cada 10 minutos"], [15, "cada 15 minutos"], [30, "cada 30 minutos"], [60, "cada hora"]];

async function renderSettings(root) {
  clear(root).append(pageTitle("PREFERENCIAS", "Ajustes", "IA del overlay, atajo de teclado y segundo plano."));
  const { settings: st, ai } = await api("getSettings");
  let cur = st;
  const patch = async p => {
    try { const r = await api("setSettings", p); cur = r.settings; WF.on = cur.wordFilter !== false; if (r.warn) notify(r.warn); return true; }
    catch (e) { notify(e.message); return false; }
  };
  const again = () => renderSettings(root);

  // IA elegida
  const grid = h("div", { class: "ai-grid" });
  for (const a of ai) {
    grid.append(h("button", { class: `ai-btn ${cur.ai === a.id ? "selected" : ""}`, onclick: async () => {
      if (await patch({ ai: a.id, aiAsked: true })) { notify(`IA elegida: ${a.name}.`); again(); }
    } }, h("b", { text: a.name }), h("small", { text: a.host })));
  }
  root.append(h("div", { class: "settings-panel wide" }, h("h2", { text: "IA del overlay" }),
    h("p", { text: cur.ai ? "Esta es la IA que se abre con el botón de IA del overlay. Pulsa otra para cambiarla." : "Todavía no has elegido ninguna. Se abrirá con el botón de IA del overlay." }), grid));

  // Overlay
  const keySel = h("select", {}, OVERLAY_KEY_OPTIONS.map(([v, l]) => h("option", { value: v, text: l, selected: cur.overlayKey === v ? "" : null })));
  keySel.addEventListener("change", async () => { await patch({ overlayKey: keySel.value }); again(); });
  root.append(h("div", { class: "settings-panel wide" }, h("h2", { text: "Overlay (Shift+Tab)" }),
    h("p", { text: "Una capa sobre cualquier ventana con Google, Gmail, tu IA y el aula virtual original. Se abre y se cierra con Shift+Tab." }),
    h("div", { class: "zoom-row" }, keySel,
      h("button", { class: "secondary small", text: "Abrir ahora", onclick: () => api("openOverlay").catch(e => notify(e.message)) })),
    h("p", { class: "settings-note", text: "Si Shift+Tab es global, deja de funcionar como «tabulador inverso» en los demás programas mientras Better AV Client esté abierto." })));

  // Segundo plano y avisos
  const row = (title, desc, key, after) => {
    const cb = h("input", { type: "checkbox" }); cb.checked = !!cur[key];
    cb.addEventListener("change", async () => { await patch({ [key]: cb.checked }); if (after) again(); });
    return h("label", { class: "switch-row" }, h("span", {}, h("b", { text: title }), h("small", { text: desc })), cb);
  };
  const intSel = h("select", {}, SYNC_OPTIONS.map(([v, l]) => h("option", { value: String(v), text: l, selected: cur.syncMinutes === v ? "" : null })));
  intSel.disabled = !cur.bgSync;
  intSel.addEventListener("change", () => patch({ syncMinutes: Number(intSel.value) }));
  root.append(h("div", { class: "settings-panel wide" }, h("h2", { text: "Segundo plano y avisos" }),
    row("Iniciar Better AV al encender el ordenador", "Abre Better AV automáticamente al iniciar sesión en Windows, macOS o Linux.", "launchAtStartup"),
    row("Seguir en segundo plano al cerrar la ventana", "Better AV Client se queda en la bandeja del sistema (junto al reloj, o en la barra de menú en Mac). Para salir del todo, usa «Salir» en su menú.", "keepBackground"),
    row("Buscar novedades en segundo plano", "Comprueba tus aulas sin tener la ventana abierta y te avisa si hay contenido nuevo.", "bgSync", true),
    h("div", { class: "switch-row" }, h("span", {}, h("b", { text: "Frecuencia de comprobación" }), h("small", { text: "Por defecto cada 5 minutos. Además, al volver a la ventana se comprueba todo al momento. Con menos comprobaciones se gasta menos batería y datos." })), intSel),
    row("Filtro de palabras", "Tapa con asteriscos insultos y tacos fuertes (en español, gallego e inglés) en los mensajes, nombres y perfiles de Better AV. Es un filtro suave: no toca palabras normales. Solo cambia lo que ves tú.", "wordFilter", true),
    row("Avisar de mensajes nuevos", "Comprueba tus chats cada 30 segundos mientras Better AV Client esté abierto (también en la bandeja) y te avisa cuando llega un mensaje (de tus aulas y de Better AV).", "msgNotify"),
    row("Avisos emergentes estilo Steam", "Una notificación en la esquina de la pantalla. Si la desactivas se usan las notificaciones normales del sistema.", "toasts"),
    row("Sonido de notificación", "Suena un aviso en todas las notificaciones: emergentes, del sistema y los avisos dentro de la app.", "notifySound"),
    volumeRow(cur.notifyVolume, v => patch({ notifyVolume: v })),
    h("div", { class: "zoom-row" },
      h("button", { class: "secondary small", text: "▶ Probar sonido", onclick: () => api("playSound", true).catch(e => notify(e.message)) }),
      h("button", { class: "secondary small", text: "Ver el tutorial otra vez", onclick: () => { openTutorial(); } }),
      h("button", { class: "secondary small", text: "Ver la visita guiada", onclick: () => { if (typeof startContextTour === "function") startContextTour(); } }))));
  root.append(videoSettingsPanel(row));
  root.append(updatesPanel(row));
}

// Control del volumen del sonido de notificación (0–100 %). Se guarda al soltar el deslizador.
function volumeRow(value, save) {
  const label = h("b", { text: `${value}%` });
  const slider = h("input", { type: "range", min: "0", max: "100", step: "5", value: String(value), "aria-label": "Volumen de notificación" });
  slider.addEventListener("input", () => { label.textContent = `${slider.value}%`; });
  slider.addEventListener("change", () => save(Number(slider.value)));
  return h("div", { class: "switch-row" },
    h("span", {}, h("b", { text: "Volumen de notificación" }), h("small", { text: "Qué tan fuerte suena el aviso. Pulsa «Probar sonido» para oírlo." })),
    h("span", { class: "zoom-row" }, slider, label));
}

// (se añade al final de Ajustes) vídeo de fondo
function videoSettingsPanel(row) {
  return h("div", { class: "settings-panel wide" }, h("h2", { text: "Vídeo de fondo" }),
    row("Modo compatible", "Desactiva la decodificación por hardware del vídeo. Actívalo si el vídeo de fondo no se ve o va a tirones en este PC. Se aplica al reiniciar.", "videoCompat"),
    h("div", { class: "zoom-row" }, h("button", { class: "secondary small", text: "Reiniciar ahora", onclick: () => api("relaunch").catch(e => notify(e.message)) })));
}

// Actualizaciones automáticas
function updatesPanel(row) {
  const msg = h("small", { class: "muted", text: "…" });
  const btns = h("div", { class: "zoom-row" });
  const paint = st => {
    msg.textContent = st.message || `Versión instalada: ${aula.version}`;
    clear(btns);
    if (st.state === "ready") btns.append(h("button", { class: "primary small", text: "Reiniciar y actualizar ahora", onclick: () => api("updateInstall").catch(e => notify(e.message)) }));
    else if (st.state === "available" && aula.platform !== "linux") btns.append(h("button", { class: "primary small", text: "Abrir página de descarga", onclick: () => api("updateOpenReleases").catch(e => notify(e.message)) }));
    else if (st.state !== "unsupported") btns.append(h("button", { class: "secondary small", text: "Buscar actualizaciones", disabled: st.state === "checking" || st.state === "downloading" ? "" : null,
      onclick: () => api("updateCheck").then(paint).catch(e => notify(e.message)) }));
  };
  api("updateStatus").then(paint).catch(() => {});
  const off = aula.onUpdate(st => { if (msg.isConnected) paint(st); else off(); });
  return h("div", { class: "settings-panel wide" }, h("h2", { text: `Actualizaciones · v${aula.version}` }),
    row("Buscar e instalar actualizaciones automáticamente", aula.platform === "linux" ? "Windows y Linux AppImage se descargan e instalan automáticamente. Linux .deb se actualiza desde el gestor de paquetes." : IS_MAC ? "Se descarga en segundo plano y se instala al cerrar. macOS requiere una versión firmada y notarizada por Apple." : "Se comprueba al abrir y cada 6 horas; se descarga en segundo plano y se instala al cerrar la app.", "autoUpdate"),
    h("div", { class: "pad" }, msg), btns);
}

// Primer inicio: elegir IA
const aiDialog = $("#ai-dialog");
async function maybeAskAi() {
  try {
    const { settings: st, ai } = await api("getSettings");
    if (st.aiAsked) return;
    const grid = clear($("#ai-grid"));
    for (const a of ai) {
      grid.append(h("button", { type: "button", class: "ai-btn", onclick: async () => {
        try { await api("setSettings", { ai: a.id, aiAsked: true }); notify(`IA elegida: ${a.name}. Ábrela desde el overlay (Shift+Tab).`); } catch (e) { notify(e.message); }
        aiDialog.close();
      } }, h("b", { text: a.name }), h("small", { text: a.host })));
    }
    aiDialog.showModal();
    return new Promise(res => aiDialog.addEventListener("close", res, { once: true })); // el siguiente popup espera a que este se cierre
  } catch { /* se preguntará la próxima vez */ }
}
const skipAi = () => aiDialog.close();
$("#ai-close").addEventListener("click", skipAi);
$("#ai-skip").addEventListener("click", skipAi);
aiDialog.addEventListener("close", () => { api("setSettings", { aiAsked: true }).catch(() => {}); }); // no se vuelve a preguntar

// ------------------------------------------------------------------ tutorial de la primera vez (por dispositivo)
const tutDialog = $("#tutorial-dialog");
const TUT_STEPS = [
  { tab: "Bienvenida", icon: "👋", title: "Bienvenido a Better AV Client",
    lead: "Tu Aula Virtual, tus amigos y tus herramientas de estudio en una sola app. Este recorrido dura un minuto; puedes saltarlo cuando quieras y volver a verlo desde Ajustes.",
    points: [["Cuentas y aulas", "conecta tu Aula Virtual y mira cursos, tareas y notas."], ["Overlay", "un navegador sobre cualquier ventana con Shift+Tab."], ["Amigos y archivos", "tu cuenta Better AV con mensajes y nube."], ["Apariencia y avisos", "personaliza la app y entérate de todo."]] },
  { tab: "Cuentas y aulas", icon: "cap", title: "Conecta tu Aula Virtual",
    lead: "En «Gestor de cuentas» pulsa «Añadir cuenta» y rellena el nombre, el enlace de tu aula, tu usuario y tu contraseña.",
    points: [["Contraseña segura", "se guarda cifrada con el almacén seguro de tu sistema y solo se envía a tu aula."], ["Tu aula", "al abrirla tienes Mis cursos, Calendario, Tareas, Calificaciones, Mensajes, Notificaciones y Perfil (con tu descripción y datos del aula original)."], ["Novedades", "lo que es nuevo desde tu última visita aparece marcado como NUEVO; «Sincronizar» vuelve a comprobarlo."], ["Buscador de aulas", "en «Añadir cuenta» escribe el nombre de tu centro y la app encuentra el aula, sin abrir el navegador."], ["Iconos", "pulsa el icono de una cuenta para ponerle un emoji o una imagen."]] },
  { tab: "Overlay", icon: "❖", title: "El overlay: Shift+Tab",
    lead: "Una capa sobre cualquier ventana con Google, Gmail, tu aula original y tu IA favorita. Se abre y se cierra con Shift+Tab.",
    points: [["Pestañas", "«+» o Ctrl+T abre una nueva, Ctrl+W la cierra y Ctrl+Tab cambia de una a otra."], ["IA", "elige la tuya y ábrela con el botón de IA del overlay (se cambia en Ajustes)."], ["Desde cualquier programa", "en Ajustes → Overlay puedes hacer que la tecla funcione en todo el sistema."]] },
  { tab: "Amigos y archivos", icon: "☁", title: "Cuenta Better AV, amigos y archivos",
    lead: "Crea una cuenta Better AV (gratis) en «Cuenta y amigos» para ir más allá del aula.",
    points: [["Amigos", "busca a otras personas por su nombre de usuario y envía solicitudes."], ["Mensajes Better AV", "chatea con tus amigos; el contador te dice cuántos tienes sin leer."], ["Archivos Better AV", "tu espacio en la nube para subir y abrir apuntes desde cualquier ordenador."], ["Sincronización", "tu aspecto y tus ajustes te siguen a cada ordenador donde inicies sesión."], ["Filtro de palabras", "tapa insultos y tacos fuertes en los mensajes y perfiles (se puede quitar en Ajustes)."]] },
  { tab: "Apariencia", icon: "✦", title: "Hazla tuya",
    lead: "En «Apariencia» eliges cómo se ve la app.",
    points: [["Fondos", "nebulosa, atardecer, aurora, galaxia, tu propia imagen, un GIF o un vídeo con sonido."], ["Color de acento", "cambia el color de botones, scrollbars y detalles."], ["Tamaño de la interfaz", `${MOD} + y ${MOD} − para ampliar o reducir, ${MOD} 0 para volver al 100 %.`]] },
  { tab: "Avisos", icon: "🔔", title: "Avisos y segundo plano",
    lead: "Al cerrar la ventana, Better AV se queda en la bandeja del sistema y sigue pendiente de lo tuyo.",
    points: [["Notificaciones", "avisos emergentes con sonido cuando hay novedades en tus aulas o te escribe alguien."], ["Ajustes", "activa o quita el sonido, los avisos, el inicio con el ordenador y la frecuencia de comprobación."], ["Salir del todo", "clic derecho en el icono de la bandeja → «Salir»."], ["Listo", "puedes volver a ver este tutorial y la visita guiada en Ajustes."]] }
];
let tutIdx = 0;
function renderTutorial() {
  const last = TUT_STEPS.length - 1, st = TUT_STEPS[tutIdx];
  $("#tut-eyebrow").textContent = `TUTORIAL · ${tutIdx + 1} DE ${TUT_STEPS.length}`;
  const tabs = clear($("#tut-tabs"));
  TUT_STEPS.forEach((s, i) => tabs.append(h("button", { type: "button", role: "tab", class: `tut-tab${i === tutIdx ? " on" : ""}`, "aria-selected": String(i === tutIdx), text: s.tab, onclick: () => { tutIdx = i; renderTutorial(); } })));
  clear($("#tut-body")).append(
    h("div", { class: "tut-icon" }, st.icon === "cap" ? capIcon("cap-ico big") : st.icon),
    h("div", { class: "tut-text" },
      h("h2", { text: st.title }),
      h("p", { class: "tut-lead", text: st.lead }),
      h("ul", { class: "tut-points" }, st.points.map(([b, t]) => h("li", {}, h("b", { text: b }), " — ", t)))));
  const dots = clear($("#tut-dots"));
  TUT_STEPS.forEach((_s, i) => dots.append(h("i", { class: i === tutIdx ? "on" : "" })));
  $("#tut-prev").disabled = tutIdx === 0;
  $("#tut-next").textContent = tutIdx === last ? "Empezar la visita guiada" : "Siguiente →";
}
function openTutorial() {
  tutIdx = 0; tutSkipped = false; renderTutorial();
  if (!tutDialog.open) tutDialog.showModal();
  return new Promise(res => tutDialog.addEventListener("close", res, { once: true }));
}
$("#tut-prev").addEventListener("click", () => { if (tutIdx > 0) { tutIdx--; renderTutorial(); } });
$("#tut-next").addEventListener("click", () => { if (tutIdx < TUT_STEPS.length - 1) { tutIdx++; renderTutorial(); } else tutDialog.close(); });
let tutSkipped = false;
$("#tut-skip").addEventListener("click", () => { tutSkipped = true; tutDialog.close(); });
tutDialog.addEventListener("close", () => { api("setSettings", { tutorialDone: true }).catch(() => {}); }); // terminar o saltar = no vuelve a salir solo
async function maybeTutorial() {
  try {
    const { settings: st } = await api("getSettings");
    if (st.tutorialDone) return;
    await openTutorial();
    if (tutSkipped) await api("setSettings", { tourDone: true }).catch(() => {});   // quien salta el tutorial no ve la visita
    else await maybeTour("launcher");
  } catch { /* se mostrará la próxima vez */ }
}

// Botones para abrir el overlay
for (const id of ["#open-overlay", "#open-overlay-2"]) $(id).addEventListener("click", () => api("openOverlay").catch(e => notify(e.message)));

// ------------------------------------------------------------------ avisos que llegan del proceso principal
// Mensajes nuevos (comprobados cada minuto): actualiza el contador y, con la app delante, avisa dentro de ella.
aula.onMessages(p => {
  if (state.accountId && p.accountId === state.accountId) {
    setUnread(p.total);
    if (p.fresh.length && state.view === "messages" && !state.convId && !$("#msg-dialog").open) setIView("messages"); // lista al día
  }
  if (p.fresh.length && document.hasFocus()) {
    const f = p.fresh[0];
    aula.playSound(false).catch(() => {});
    notify(p.fresh.length > 1 ? `✉ ${p.fresh.length} mensajes nuevos` : `✉ ${f.name}: ${f.text}`.slice(0, 140));
  }
});
// Mensajes directos de Better AV: actualiza el contador de la barra lateral y, con la app delante, avisa dentro de ella.
aula.onNxMessages(p => {
  const n = Math.max(0, Number(p && p.unread) || 0);
  const b = $('[data-badge="nxmessages"]');
  if (b) { b.textContent = n > 99 ? "99+" : String(n); b.hidden = n === 0; }
  const fresh = (p && p.fresh) || [];
  if (!fresh.length || nxViewOpen()) return;
  aula.playSound(false).catch(() => {});
  notify(fresh.length > 1 ? `✉ ${fresh.reduce((t, g) => t + (g.count || 1), 0)} mensajes Better AV nuevos` : `✉ ${fresh[0].name}: ${fresh[0].text}`.slice(0, 140));
});

// Clic en un aviso de mensaje: abre esa aula en «Mensajes».
aula.onNavigate(async p => {
  try {
    if (p && p.view === "friends") { openFriends(); return; }
    if (p && p.view === "nxmessages") { openNxMessages(); return; }
    if (!p || !IVIEWS[p.view]) return;
    if (state.accountId === p.accountId && state.data) { state.courseId = null; state.sectionId = null; setIView(p.view); return; }
    const acc = (await api("listAccounts")).find(a => a.id === p.accountId);
    if (!acc) return;
    if (state.accountId) api("closeInstance", state.accountId).catch(() => {});
    await openInstance(acc);
    if (state.accountId === acc.id) setIView(p.view);
  } catch (e) { notify(e.message); }
});

// ------------------------------------------------------------------ popup legal: cuenta Better AV + política de privacidad + términos
const legalDialog = $("#legal-dialog");
// Muestra el popup y devuelve "up" (crear cuenta), "in" (ya tengo cuenta) o "later" (no aceptó). Siempre se resuelve: la única salida es el evento «close» del diálogo.
// «mode»: "account" (aún sin sesión) o "accept" (ya hay sesión, solo falta aceptar).
function openLegal(mode = "account") {
  return new Promise(resolve => {
    let choice = "later";
    const check = $("#legal-check"), up = $("#legal-signup"), inn = $("#legal-signin"), later = $("#legal-later"), err = $("#legal-error"), box = clear($("#legal-scroll"));
    const accept = mode === "accept";
    $("#legal-eyebrow").textContent = accept ? "ANTES DE SEGUIR" : "CUENTA BETTER AV";
    $("#legal-title").textContent = accept ? "Acepta la política y los términos" : "Crea tu cuenta Better AV";
    check.checked = false; up.disabled = inn.disabled = true; err.hidden = true;
    up.textContent = accept ? "Aceptar y continuar" : "Crear cuenta";
    inn.hidden = accept;
    box.append(h("p", { class: "legal-note", text: "Cargando los textos…" }));
    box.scrollTop = 0;
    const sync = () => { up.disabled = inn.disabled = !check.checked; };
    const choose = async c => {
      try { await api("legalAccept"); choice = c; legalDialog.close(); }
      catch (e) { err.textContent = e.message; err.hidden = false; }
    };
    const onUp = () => choose("up"), onIn = () => choose("in"), onLater = () => legalDialog.close();
    check.addEventListener("change", sync); up.addEventListener("click", onUp); inn.addEventListener("click", onIn); later.addEventListener("click", onLater);
    legalDialog.addEventListener("close", () => {
      check.removeEventListener("change", sync); up.removeEventListener("click", onUp); inn.removeEventListener("click", onIn); later.removeEventListener("click", onLater);
      if (choice === "later") api("legalDismiss").catch(() => {});
      resolve(choice);
    }, { once: true });
    try { legalDialog.showModal(); }
    catch { resolve("later"); return; } // si no se puede mostrar, no se queda colgada la promesa
    api("legalGet").then(d => {
      clear(box).append(
        h("p", { class: "legal-note", text: d.source === "github" ? "Textos leídos de GitHub (PRIVACY.md y TERMS.md)." : "Sin conexión con GitHub: se muestra la última copia disponible de los textos." }),
        NXMarkdown.render(d.privacy), h("hr", { class: "legal-sep" }), NXMarkdown.render(d.terms));
      box.scrollTop = 0;
    }).catch(e => { clear(box).append(h("p", { class: "legal-note", text: `No se pudieron cargar los textos: ${e.message}` })); });
  });
}
// ¿Hay aceptación guardada? Si no, abre el popup (para entrar o crear cuenta desde cualquier sitio).
async function legalOk() {
  try {
    const { settings: st } = await api("getSettings");
    if (st.legalAccepted) return true;
    return (await openLegal()) !== "later";
  } catch { return false; }
}
// Popup de inicio: si no tienes sesión (y no lo has descartado) te ofrece crear cuenta; si ya la tienes y falta aceptar, te pide aceptar.
async function maybeOfferAccount() {
  try {
    const [{ settings: st }, cs] = await Promise.all([api("getSettings"), api("cloudStatus")]);
    if (!cs.configured || st.legalAccepted && (cs.signedIn || st.accountPrompted)) return;
    if (cs.signedIn) { await openLegal("accept"); return; }
    if (st.accountPrompted) return;
    const r = await openLegal();
    if (r === "up" || r === "in") { authStartMode = r; $('.nav[data-view="cloud"]').click(); }
  } catch { /* se ofrecerá la próxima vez */ }
}

// ------------------------------------------------------------------ tablón de novedades
const KIND_LABEL = { new: "NUEVO", fix: "ARREGLO", improve: "MEJORA" };
async function renderNews(root) {
  const { versions, current, seen } = await api("changelog");
  clear(root).append(pageTitle("TABLÓN DE ACTUALIZACIONES", "Novedades", "Cada función y arreglo de cada versión de Better AV Client."));
  versions.forEach((v, i) => {
    const isCur = v.version === current;
    root.append(h("div", { class: `news-card${i === 0 ? " latest" : ""}` },
      h("div", { class: "news-head" },
        h("span", { class: "news-ver", text: `v${v.version}` }),
        isCur && h("span", { class: "chip ok", text: "Tu versión" }),
        v.version === versions[0].version && seen !== current && h("span", { class: "chip", text: "Recién actualizada" })),
      h("h2", { text: v.headline }),
      v.summary && h("p", { class: "news-sum", text: v.summary }),
      h("ul", { class: "news-list" }, v.items.map(it => h("li", {},
        h("span", { class: `news-kind ${it.kind}`, text: KIND_LABEL[it.kind] || "" }),
        h("div", {}, h("b", { text: it.title }), h("small", { text: it.text })))))));
  });
  if (seen !== current) { await api("changelogSeen").catch(() => {}); setNewsBadge(false); }
}
function setNewsBadge(on) { $$('[data-badge="news"]').forEach(b => { b.hidden = !on; }); }
api("changelog").then(c => setNewsBadge(c.seen !== c.current)).catch(() => {});

// ------------------------------------------------------------------ arranque
api("getSettings").then(({ settings: st }) => { WF.on = st.wordFilter !== false; }).catch(() => {});
renderAccounts();
// Popups de inicio, uno detrás de otro: tutorial (solo la primera vez en este dispositivo) → elección de IA → crear cuenta Better AV (política y términos)
maybeTutorial().then(maybeAskAi).then(maybeOfferAccount).catch(() => {});


// ------------------------------------------------------------------ estado «en línea»
function agoText(iso) {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (min < 2) return "hace un momento";
  if (min < 60) return `hace ${min} min`;
  if (min < 1440) return `hace ${Math.round(min / 60)} h`;
  return `hace ${Math.round(min / 1440)} d`;
}
function paintPresence(el, r) {
  const on = !!r.online;
  el.classList.toggle("on", on);
  el.title = on ? "En línea" : r.last_seen ? `Visto ${agoText(r.last_seen)}` : "Desconectado";
  el.lastChild.textContent = on ? "En línea" : r.last_seen ? `Visto ${agoText(r.last_seen)}` : "Desconectado";
}
function presenceBit(r) {
  const el = h("span", { class: "presence-bit", "data-uid": r.other_id }, h("i", { class: "presence-dot" }), h("span", {}));
  paintPresence(el, r);
  return el;
}

// ------------------------------------------------------------------ archivos
const fileExt = name => { const m = /\.([A-Za-z0-9]{1,5})$/.exec(name || ""); return m ? m[1].toUpperCase() : "···"; };
const fmtBytes = n => n < 1024 ? `${n} B` : n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB` : `${(n / 1073741824).toFixed(1)} GB`;

// Barra de espacio usado. quota = 0 → el servidor no indica límite.
function quotaBar(used, quota, label) {
  const pct = quota ? Math.min(100, Math.round(used / quota * 100)) : 0;
  const bar = h("div", { class: `quota-bar${pct >= 90 ? " full" : ""}` }, h("i", { style: `width:${pct}%` }));
  return h("div", { class: "quota" },
    h("div", { class: "quota-text" }, h("b", { text: quota ? `${fmtBytes(used)} de ${fmtBytes(quota)}` : `${fmtBytes(used)} usados` }),
      h("span", { class: "muted", text: quota ? `${label} · ${pct} % ocupado · quedan ${fmtBytes(Math.max(0, quota - used))}` : `${label} · el servidor no indica un límite` })),
    quota ? bar : null);
}

function fileRow(name, sub, ...acts) {
  return h("div", { class: "friend-row file-row" }, h("div", { class: "file-ico", text: fileExt(name) }),
    h("span", { class: "item-main" }, h("b", { text: name }), h("span", { class: "muted", text: sub })), h("div", { class: "acts" }, ...acts));
}
const fileBtn = (text, cls, fn) => h("button", { class: `${cls} small`, text, onclick: async e => {
  const b = e.currentTarget; b.disabled = true;
  try { await fn(); } catch (er) { if (er.message !== "Cancelado.") notify(er.message); }
  b.disabled = false;
} });

function uploadSummary(r, where) {
  if (r.canceled) return;
  if (r.uploaded) notify(`${r.uploaded} ${r.uploaded === 1 ? "archivo subido" : "archivos subidos"} a ${where}.`);
  if (r.errors && r.errors.length) setTimeout(() => notify(r.errors.slice(0, 2).join(" · ") + (r.errors.length > 2 ? ` (y ${r.errors.length - 2} más)` : "")), r.uploaded ? 3400 : 0);
}

// Pantalla «Archivos Better AV» (la misma en el lanzador y dentro de cada aula; no depende de ningún aula).
async function renderNxFiles(root) {
  clear(root);
  root.append(pageTitle("TU CUENTA", "Archivos Better AV", "Archivos privados guardados en tu cuenta Better AV: los ves desde cualquier ordenador."));
  const body = h("div", {});
  root.append(body);
  await nxFilesPanel(body);
}

async function nxFilesPanel(root) {
  clear(root);
  let st;
  try { st = await api("cloudStatus"); } catch (e) { root.append(empty("☁", "Sin conexión con el servidor", e.message)); return; }
  if (!st.configured) { root.append(empty("☁", "Servidor de cuentas sin configurar", "Esta versión de la app no tiene el servidor de cuentas Better AV.")); return; }
  if (!st.signedIn || !st.profile) {
    root.append(h("div", { class: "empty-panel" }, h("div", { class: "empty-icon", text: "☁" }), h("h2", { text: "Entra en tu cuenta Better AV" }),
      h("p", { text: "Los Archivos Better AV se guardan en tu cuenta para que los tengas en cualquier ordenador." }),
      h("button", { class: "primary", text: "Abrir cuenta", onclick: openFriends })));
    return;
  }
  if (st.presenceOutdated) { root.append(empty("!", "Falta actualizar el servidor", "Abre el SQL Editor de Supabase, pega supabase/migration-0.6.1.sql y pulsa Run. No hace falta reinstalar la app.")); return; }
  root.append(h("div", { class: "muted pad", text: "Cargando tus archivos…" }));
  let r;
  try { r = await api("nxList"); } catch (e) { clear(root); root.append(empty("!", "No se pudieron cargar tus archivos", e.message)); return; }
  clear(root);
  const reload = () => nxFilesPanel(root).catch(e => notify(e.message));
  root.append(quotaBar(r.usage.used, r.usage.quota, "de tu cuenta Better AV"));
  root.append(h("p", { class: "muted files-note", text: `Solo tú puedes verlos. ${r.usage.maxFile ? `Máximo ${fmtBytes(r.usage.maxFile)} por archivo. ` : ""}Se sincronizan con tu cuenta: aparecen en cualquier ordenador donde inicies sesión.` }));
  root.append(h("div", { class: "files-toolbar" }, h("span", {}), h("div", { class: "acts" },
    fileBtn("＋ Subir archivos", "primary", async () => {
      showLoading("Subiendo archivos…");
      try { const res = await api("nxUpload"); uploadSummary(res, "Archivos Better AV"); if (!res.canceled) await reload(); }
      finally { hideLoading(); }
    }),
    h("button", { class: "secondary small", text: "⟳ Actualizar", onclick: reload }))));
  if (!r.files.length) { root.append(empty("❐", "Todavía no tienes archivos", "Sube apuntes, documentos o lo que quieras tener siempre a mano en tu cuenta.")); return; }
  const list = h("div", { class: "item-list" });
  for (const f of r.files) {
    list.append(fileRow(f.name, [fmtBytes(f.size), new Date(f.createdAt).toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" })].join(" · "),
      fileBtn("Abrir", "primary", async () => {
        showLoading("Abriendo el archivo…");
        try { const res = await api("nxOpen", f.id, f.name); if (res.note) notify(res.note); }
        finally { hideLoading(); }
      }),
      fileBtn("Guardar como…", "secondary", async () => {
        showLoading("Descargando…");
        try { if (await api("nxSave", f.id, f.name)) notify("Archivo guardado."); }
        finally { hideLoading(); }
      }),
      fileBtn("Eliminar", "secondary", async () => {
        if (!confirm(`¿Eliminar «${f.name}» de tus Archivos Better AV? No se puede deshacer.`)) throw new Error("Cancelado.");
        await api("nxDelete", f.id); notify("Archivo eliminado."); await reload();
      })));
  }
  root.append(list);
}
