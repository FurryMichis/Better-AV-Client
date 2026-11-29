"use strict";
const { app, BrowserWindow, ipcMain, safeStorage, shell, Notification, Tray, Menu, nativeImage, dialog, protocol, session, powerMonitor } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const crypto = require("node:crypto");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { MoodleClient, normalizeUrl, syncAll } = require("./moodle");
const settings = require("./lib/settings");
const { AI_LIST } = require("./lib/ai");
const overlay = require("./lib/overlay");
const toasts = require("./lib/toasts");
const sound = require("./lib/sound");
const legal = require("./lib/legal");
const updater = require("./lib/updater");
const cloud = require("./lib/cloud");
const sync = require("./lib/sync");
const nxfiles = require("./lib/nxfiles");
const act = require("./lib/activities");
const soc = require("./lib/social");
const acct = require("./lib/account");
const splash = require("./lib/splash");
const secure = require("./lib/secure");
const safefile = require("./lib/safefile");
const updateGuard = require("./lib/updateguard");
const { filterText } = require("./wordfilter");
const avsearch = require("./lib/avsearch");
const wf = t => (settings.get().wordFilter ? filterText(t) : t);
const CHANGELOG = require("./lib/changelog");
const RELEASES_URL = "https://github.com/FurryMichis/Better-AV-Client/releases/latest";

app.setAppUserModelId("com.notxunta.client");   // se mantiene el identificador interno: así Windows lo trata como la misma app y las actualizaciones siguen funcionando

// Cambio de nombre (NotXunta Client → Better AV Client): si ya existe la carpeta de datos anterior se sigue usando,
// para no perder cuentas del aula, ajustes ni la sesión de tu cuenta Better AV. Instalaciones nuevas usan la carpeta nueva.
try {
  const legacyData = path.join(app.getPath("appData"), "NotXunta Client");
  if (fs.existsSync(legacyData)) app.setPath("userData", legacyData);
} catch { /* se usa la carpeta por defecto */ }
// Modo compatible del vídeo de fondo: sin decodificación por hardware (arregla vídeos que no se ven en algunos PCs/GPU).
if (settings.get().videoCompat) app.commandLine.appendSwitch("disable-accelerated-video-decode");
// Esquema propio para servir el vídeo de fondo desde la carpeta de datos (con soporte de "seek").
protocol.registerSchemesAsPrivileged([
  { scheme: "nx-media", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
]);

// ---------------------------------------------------------------- almacenamiento
const userDir = () => app.getPath("userData");
const accountsFile = () => path.join(userDir(), "accounts.json");
const cacheFile = id => path.join(userDir(), `cache-${id.replace(/[^\w-]/g, "")}.json`);

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

const loadAccounts = () => readJson(accountsFile(), []);
const saveAccounts = list => writeJson(accountsFile(), list);
const publicAccount = a => ({ id: a.id, name: a.name, url: a.url, username: a.username, icon: a.icon || "", needsPassword: !!a.needsPassword });

// Inicio automático multiplataforma: Login Items en Windows/macOS y .desktop en XDG/Linux.
function applyLaunchAtStartup(enabled) {
  enabled = !!enabled;
  try {
    if (process.platform === "win32") { // quita la entrada con el nombre antiguo para que no queden dos
      try { app.setLoginItemSettings({ openAtLogin: false, name: "NotXunta Client", path: process.execPath }); } catch { /* no existía */ }
    }
    if (process.platform === "win32" || process.platform === "darwin") {
      app.setLoginItemSettings({ openAtLogin: enabled, openAsHidden: false, path: process.execPath, args: app.isPackaged ? [] : [app.getAppPath()] });
      return true;
    }
    if (process.platform === "linux") {
      const dir = path.join(app.getPath("home"), ".config", "autostart");
      const file = path.join(dir, "better-av-client.desktop");
      fs.rmSync(path.join(dir, "notxunta-client.desktop"), { force: true }); // entrada con el nombre antiguo
      if (!enabled) { fs.rmSync(file, { force: true }); return true; }
      fs.mkdirSync(dir, { recursive: true });
      const quote = v => String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      const executable = process.env.APPIMAGE || process.execPath;
      fs.writeFileSync(file, `[Desktop Entry]\nType=Application\nName=Better AV Client\nComment=Cliente del Aula Virtual\nExec="${quote(executable)}"\nTerminal=false\nX-GNOME-Autostart-enabled=true\n`, { mode: 0o644 });
      return true;
    }
  } catch (e) { console.warn("No se pudo configurar el inicio automático:", e.message); return false; }
  return false;
}


// Icono de instancia: un emoji/símbolo corto o una imagen pequeña (data URL).
function cleanIcon(icon) {
  if (icon == null || icon === "") return "";
  icon = String(icon);
  if (icon.startsWith("data:image/")) {
    if (icon.length > 200000 || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(icon)) throw new Error("La imagen del icono no es válida o es demasiado grande.");
    return icon;
  }
  if ([...icon].length > 8) throw new Error("Icono no válido.");
  return icon;
}

function findAccount(id) {
  const acc = loadAccounts().find(a => a.id === id);
  if (!acc) throw new Error("La cuenta ya no existe.");
  return acc;
}

// La contraseña se cifra con el almacén de credenciales del sistema (DPAPI en Windows, Llavero en macOS, GNOME Keyring/KWallet en Linux).
function encryptPassword(pw) {
  if (!secure.available()) throw new Error(secure.MISSING);
  return safeStorage.encryptString(pw).toString("base64");
}
const decryptPassword = acc => safeStorage.decryptString(Buffer.from(acc.pw, "base64"));

// ---------------------------------------------------------------- sesiones Moodle
const sessions = new Map(); // accountId -> MoodleClient (el token nunca llega a la interfaz)

async function connect(acc) {
  if (acc.needsPassword || !acc.pw) { // aula importada de la cuenta Better AV: la contraseña no se sincroniza
    throw Object.assign(new Error("Falta la contraseña de esta aula en este ordenador."), { errorcode: "nopassword" });
  }
  const client = new MoodleClient(acc.url);
  await client.login(acc.username, decryptPassword(acc));
  sessions.set(acc.id, client);
  return client;
}
async function clientFor(id) {
  return sessions.get(id) || connect(findAccount(id));
}
async function withClient(id, fn) {
  const client = await clientFor(id);
  try { return await fn(client); }
  catch (e) {
    if (e.errorcode === "invalidtoken") return fn(await connect(findAccount(id)));
    throw e;
  }
}

// ---------------------------------------------------------------- mensajes: estado local, contador y avisos
// Moodle no marca como leído un chat solo por pedir sus mensajes: se marca explícitamente y, además,
// se recuerda en local hasta qué mensaje se ha visto para que el contador nunca se quede "pegado".
const msgFile = id => path.join(userDir(), `msgstate-${id.replace(/[^\w-]/g, "")}.json`);
const msgStates = new Map();
function msgState(id) {
  if (!msgStates.has(id)) {
    const s = readJson(msgFile(id), {});
    msgStates.set(id, { baselined: !!s.baselined, notified: s.notified || {}, seen: s.seen || {} });
  }
  return msgStates.get(id);
}
const saveMsgState = id => { try { writeJson(msgFile(id), msgStates.get(id)); } catch { /* en memoria */ } };
const userIds = new Map();
async function userIdOf(id, c) {
  if (!userIds.has(id)) userIds.set(id, (await c.siteInfo()).userid);
  return userIds.get(id);
}

function mapConversations(r, userId, st) {
  return (r.conversations || []).map(cv => {
    // Los chats individuales no traen nombre: se usa el del otro participante.
    const members = cv.members || [];
    const others = members.filter(m => m.id !== userId);
    const who = others.length ? others : members;
    const lastMsg = cv.messages && cv.messages[0];
    const time = (lastMsg && lastMsg.timecreated) || 0;
    const seen = st.seen[cv.id] || 0;
    const type = Number(cv.type) || 1;   // 1 = individual · 2 = grupo del aula · 3 = notas personales
    const other = type === 1 ? who[0] : null;
    return {
      id: cv.id, type,
      name: type === 3 ? "Notas personales" : cv.name || who.map(m => m.fullname).filter(Boolean).join(", ") || "Chat",
      unread: time && time <= seen ? 0 : (cv.unreadcount || 0),
      last: plain(lastMsg && lastMsg.text),
      time,
      from: (lastMsg && lastMsg.useridfrom) || 0,
      pic: cv.imageurl || (who[0] && (who[0].profileimageurl || who[0].profileimageurlsmall)) || "",
      muted: !!cv.ismuted, members: Number(cv.membercount) || members.length,
      otherId: other ? Number(other.id) || 0 : 0,
      contact: !!(other && other.iscontact), blocked: !!(other && other.isblocked), canMessage: !other || other.canmessage !== false
    };
  });
}

let msgTimer = null, msgBusy = false;
async function pollMessages() {
  if (msgBusy || !settings.get().msgNotify) return;
  msgBusy = true;
  try {
    const accounts = loadAccounts();
    for (const acc of accounts) {
      if (bgBlocked.has(acc.id) || acc.needsPassword) continue;
      try {
        const list = await withClient(acc.id, async c => {
          const uid = await userIdOf(acc.id, c);
          return mapConversations(await c.conversations(uid, 30), uid, msgState(acc.id));
        });
        const uid = userIds.get(acc.id), st = msgState(acc.id);
        const total = list.reduce((n, cv) => n + (cv.muted ? 0 : cv.unread), 0);
        const fresh = list.filter(cv => cv.unread > 0 && !cv.muted && cv.from !== uid && cv.time > (st.notified[cv.id] || 0));
        for (const cv of fresh) st.notified[cv.id] = cv.time;
        const firstRun = !st.baselined; // la primera comprobación solo fija la referencia
        st.baselined = true;
        saveMsgState(acc.id);
        const shown = firstRun ? [] : fresh;
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("msg:update", {
            accountId: acc.id, total,
            fresh: shown.map(cv => ({ name: wf(cv.name), text: wf(cv.last.slice(0, 120)) }))
          });
        }
        if (shown.length) announceMessages(acc, accounts.length > 1, shown);
      } catch (e) {
        if (e && e.errorcode === "invalidlogin") bgBlocked.add(acc.id);
      }
    }
  } finally { msgBusy = false; }
}
function announceMessages(acc, multi, fresh) {
  const focused = mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && mainWindow.isFocused();
  if (focused) return; // con la app delante se avisa dentro de la propia interfaz
  const action = `messages:${acc.id}`;
  const suffix = multi ? ` · ${acc.name}` : "";
  if (fresh.length > 3) {
    announce(`${fresh.length} chats con mensajes nuevos${suffix}`, fresh.map(cv => cv.name).slice(0, 4).join(", "), acc.icon, action);
    return;
  }
  for (const cv of fresh) {
    const count = cv.unread > 1 ? `${cv.unread} mensajes nuevos · ` : "";
    announce(`Mensaje de ${wf(cv.name)}${suffix}`, `${count}${wf(cv.last)}`, acc.icon, action);
  }
}
function scheduleMessages(firstDelayMs) {
  clearTimeout(msgTimer);
  msgTimer = setTimeout(async () => { await pollMessages(); scheduleMessages(); }, firstDelayMs || 30000);
}

// ---------------------------------------------------------------- cuenta Better AV (nube): vínculos y solicitudes de amistad
// Clave estable de un aula (host + ruta), igual para todos los usuarios de la misma aula.
function siteKey(url) {
  try { const u = new URL(url); return (u.host + u.pathname.replace(/\/+$/, "")).toLowerCase(); } catch { return String(url || "").toLowerCase(); }
}
async function linkAccountToCloud(accountId, user) {
  try {
    if (!cloud.isSignedIn() || !user || !user.id) return;
    const st = await cloud.status();
    if (!st.profile || !st.profile.discoverable) return;
    const acc = loadAccounts().find(a => a.id === accountId);
    if (acc) await cloud.linkMoodle(siteKey(acc.url), user.id, user.fullname || user.name || "");
  } catch { /* el vínculo se reintenta en la próxima sincronización */ }
}
async function linkAllAccounts() {
  for (const acc of loadAccounts()) {
    const c = readJson(cacheFile(acc.id), null);
    if (c && c.data && c.data.user) await linkAccountToCloud(acc.id, c.data.user);
  }
}
function afterCloudLogin() { cloud.invalidateProfile(); setTimeout(() => { linkAllAccounts(); pollFriends(); pollNxMessages(); beat(); }, 1500); sync.schedule(1500); }

let knownIncoming = null, friendsTimer = null;
function sendFriendBadge(n) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("cloud:badge", { pending: n });
}
async function pollFriends() {
  try {
    if (!cloud.configured() || !cloud.isSignedIn()) { knownIncoming = null; sendFriendBadge(0); return; }
    const st = await cloud.status();
    if (!st.profile) { sendFriendBadge(0); return; }
    const incoming = (await cloud.rpc("list_friends")).filter(r => r.status === "pending" && !r.i_requested);
    sendFriendBadge(incoming.length);
    const focused = mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && mainWindow.isFocused();
    if (knownIncoming && !focused) {
      for (const r of incoming.filter(r => !knownIncoming.has(r.friendship_id)).slice(0, 3)) {
        announce(`${r.display_name || r.username} quiere ser tu amigo`, "Abre «Amigos» para aceptar o rechazar la solicitud.", "", "friends");
      }
    }
    knownIncoming = new Set(incoming.map(r => r.friendship_id));
  } catch { /* sin conexión: se reintenta */ }
}
// Estado «en línea»: mientras la app esté abierta (también en la bandeja) se avisa cada 45 s a tus amigos.
let presenceTimer = null;
async function beat() {
  try {
    if (!cloud.configured() || !cloud.isSignedIn()) return;
    await cloud.status();          // asegura que el perfil está cargado
    await cloud.heartbeat();
  } catch { /* sin conexión: se reintenta en 45 s */ }
}
function schedulePresence() {
  clearInterval(presenceTimer);
  setTimeout(beat, 6000);
  presenceTimer = setInterval(beat, 45000);
}
function scheduleFriends() {
  clearInterval(friendsTimer);
  setTimeout(() => { pollFriends(); linkAllAccounts(); }, 25000);
  friendsTimer = setInterval(pollFriends, 90 * 1000);
}

// Mensajes directos de Better AV: se comprueban cada 30 s (también con la app en la bandeja) y avisan al llegar uno nuevo.
// La primera comprobación solo fija la referencia: no avisa de lo que ya estaba sin leer.
let nxSeen = null, nxTimer = null, nxBusy = false, groupSeen = null;
function sendNx(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("nx:update", payload);
}
async function nxNames() {
  const names = new Map();
  try { for (const f of (await cloud.rpc("list_friends")) || []) names.set(f.other_id, f.display_name || f.username); } catch { /* sin nombres: se usa «Un amigo» */ }
  return names;
}
async function pollNxMessages() {
  if (nxBusy) return;
  nxBusy = true;
  try {
    if (!cloud.configured() || !cloud.isSignedIn()) { nxSeen = null; groupSeen = null; sendNx({ unread: 0, fresh: [] }); return; }
    const me = cloud.userId();
    if (!me) return;
    const rows = (await cloud.rest("GET", `/rest/v1/direct_messages?recipient_id=eq.${me}&read_at=is.null&select=id,sender_id,body,created_at&order=created_at.asc&limit=100`)) || [];
    const fresh = nxSeen ? rows.filter(r => !nxSeen.has(r.id)) : [];
    nxSeen = new Set(rows.map(r => r.id));
    let groups = [];
    if (fresh.length) {
      const names = await nxNames();
      const bySender = new Map();
      for (const r of fresh) {
        const g = bySender.get(r.sender_id) || { name: names.get(r.sender_id) || "Un amigo", count: 0, text: "" };
        g.count++; g.text = wf(String(r.body || "").slice(0, 120));
        bySender.set(r.sender_id, g);
      }
      groups = [...bySender.values()];
    }
    // Grupos de chat: mensajes sin leer y mensajes nuevos de otras personas desde la última comprobación.
    let groupUnread = 0;
    try {
      const gl = (await cloud.rpc("list_groups")) || [];
      groupUnread = gl.reduce((n, g) => n + (Number(g.unread) || 0), 0);
      const next = new Map(gl.map(g => [g.group_id, g.last_at ? Date.parse(g.last_at) || 0 : 0]));
      if (groupSeen) {
        for (const g of gl) {
          const at = next.get(g.group_id);
          if (Number(g.unread) > 0 && g.last_sender !== me && at > (groupSeen.get(g.group_id) || 0)) {
            groups.push({ name: `${String(g.name).slice(0, 40)} · ${g.last_sender_name || "Alguien"}`, count: 1, text: wf(String(g.last_body || "").slice(0, 120)) });
          }
        }
      }
      groupSeen = next;
    } catch { /* grupos aún no activados en el servidor, o sin conexión */ }
    const focused = mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && mainWindow.isFocused();
    // Con la app delante el aviso lo muestra la propia interfaz; si no, sale una notificación del sistema.
    sendNx({ unread: rows.length + groupUnread, fresh: focused ? groups : [] });
    if (!focused && groups.length && settings.get().msgNotify) {
      if (groups.length > 3) announce(`${groups.length} mensajes Better AV nuevos`, groups.map(g => g.name).slice(0, 4).join(", "), "", "nxmessages");
      else for (const g of groups) announce(`Mensaje de ${g.name}`, `${g.count > 1 ? `${g.count} mensajes nuevos · ` : ""}${g.text}`, "", "nxmessages");
    }
  } catch { /* sin conexión: se reintenta */ } finally { nxBusy = false; }
}
function scheduleNxMessages() {
  clearInterval(nxTimer);
  setTimeout(pollNxMessages, 15000);
  nxTimer = setInterval(pollNxMessages, 20 * 1000);
}

// ---------------------------------------------------------------- ajustes sincronizados con la cuenta Better AV
function dropAccountFiles(id) {
  sessions.delete(id); msgStates.delete(id); userIds.delete(id);
  try { fs.unlinkSync(cacheFile(id)); } catch { /* sin caché */ }
  try { fs.unlinkSync(msgFile(id)); } catch { /* sin estado de mensajes */ }
}
// Mezcla la lista de aulas de la nube con la local. Las aulas nuevas llegan SIN contraseña (needsPassword) y las que
// se borraron en otro equipo (estaban en la última sincronización y ya no están) se quitan también aquí.
function applyRemoteAccounts(remote, known) {
  const knownSet = new Set(known || []);
  const remoteIds = new Set(remote.map(r => r && r.id));
  const list = loadAccounts();
  const out = list.filter(a => remoteIds.has(a.id) || !knownSet.has(a.id));
  for (const a of list) if (!out.includes(a)) dropAccountFiles(a.id);
  for (const r of remote) {
    try {
      if (!r || typeof r.id !== "string" || !/^[\w-]{8,64}$/.test(r.id)) continue;
      const url = normalizeUrl(r.url);
      const name = String(r.name || "").trim().slice(0, 60);
      const username = String(r.username || "").trim().slice(0, 100);
      if (!name || !username) continue;
      let icon = ""; try { icon = cleanIcon(r.icon); } catch { /* icono no válido: se ignora */ }
      let a = out.find(x => x.id === r.id)
        || out.find(x => siteKey(x.url) === siteKey(url) && String(x.username).toLowerCase() === username.toLowerCase());
      if (a) {
        if (a.id !== r.id) { sessions.delete(a.id); a.id = r.id; }
        a.name = name;
        if (icon) a.icon = icon;
        else if (!a.icon || !String(a.icon).startsWith("data:") || a.icon.length <= 30000) delete a.icon;
      } else out.push({ id: r.id, name, url, username, pw: "", needsPassword: true, ...(icon ? { icon } : {}) });
    } catch { /* aula remota no válida: se ignora */ }
  }
  saveAccounts(out);
}
sync.init({
  getPrefs: settings.get,
  applyPrefs: patch => { settings.set(patch); scheduleBackground(); },
  getAccounts: loadAccounts,
  applyAccounts: applyRemoteAccounts,
  notifyApplied: r => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("sync:applied", { look: r.look, prefs: r.prefs, accounts: r.accounts }); }
});

// ---------------------------------------------------------------- sincronización y novedades
const bgBlocked = new Set(); // cuentas cuya contraseña falló: no se reintenta en segundo plano (evita bloqueos de cuenta)

async function doSync(id, sender, { background = false } = {}) {
  const acc = findAccount(id);
  const progress = msg => { try { if (sender) sender.send("sync-progress", msg); } catch { /* ventana cerrada */ } };
  const prev = readJson(cacheFile(id), null);

  let data;
  try {
    data = await withClient(id, c => syncAll(c, progress));
  } catch (e) {
    if (prev && prev.data) {
      return { ...prev.data, unseen: prev.unseen || [], offline: true, error: e.message, errorcode: e.errorcode };
    }
    throw e;
  }

  bgBlocked.delete(id);
  const current = new Set(data.courses.flatMap(c => c.sections.flatMap(s => s.modules.map(m => m.key))));
  const known = new Set(prev ? prev.keys : []);
  const unseen = new Set(prev ? prev.unseen : []);
  let newCount = 0;
  if (prev) { // la primera sincronización solo fija la referencia
    for (const k of current) if (!known.has(k)) { unseen.add(k); newCount++; }
  }
  for (const k of [...unseen]) if (!current.has(k)) unseen.delete(k);

  try { // contador de mensajes sin leer (opcional: si el aula no lo permite, se deja en 0)
    const uid = data.user.id; userIds.set(id, uid);
    const list = mapConversations(await withClient(id, c => c.conversations(uid, 30)), uid, msgState(id));
    data.unreadMessages = list.reduce((n, cv) => n + (cv.muted ? 0 : cv.unread), 0);
  } catch { data.unreadMessages = 0; }
  linkAccountToCloud(id, data.user);

  writeJson(cacheFile(id), { keys: [...current], unseen: [...unseen], data });
  data.unseen = [...unseen];
  data.newCount = newCount;

  if (newCount > 0 && (background || !(mainWindow && mainWindow.isFocused()))) {
    announce(acc.name, `${newCount} ${newCount === 1 ? "novedad" : "novedades"} en ${acc.name}`, acc.icon);
  }
  return data;
}

// ---------------------------------------------------------------- avisos (estilo Steam) y segundo plano
let mainWindow = null, tray = null, quitting = false, hintedTray = false;

function announce(title, body, icon, action = "app") {
  sound.play(); // el mismo sonido para todos los avisos (si está activado en Ajustes)
  if (settings.get().toasts) toasts.show({ title, body, icon: icon || "🎓", action });
  else if (Notification.isSupported()) {
    const n = new Notification({ title, body, silent: true }); // el sonido lo pone Better AV (sound.play)
    n.on("click", () => handleToastAction(action));
    n.show();
  }
}

function handleToastAction(action) {
  if (action === "overlay") { overlay.show(); return; }
  if (action === "update") { if (!updater.installNow()) showMain(); return; }
  if (action === "releases") { shell.openExternal(RELEASES_URL); return; }
  if (action === "friends") {
    showMain();
    const go = () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("app:navigate", { view: "friends" }); };
    if (mainWindow && mainWindow.webContents.isLoading()) mainWindow.webContents.once("did-finish-load", go); else go();
    return;
  }
  if (action === "nxmessages") {
    showMain();
    const go = () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("app:navigate", { view: "nxmessages" }); };
    if (mainWindow && mainWindow.webContents.isLoading()) mainWindow.webContents.once("did-finish-load", go); else go();
    return;
  }
  showMain();
  if (typeof action === "string" && action.startsWith("messages:") && mainWindow) {
    const go = () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("app:navigate", { view: "messages", accountId: action.slice(9) }); };
    if (mainWindow.webContents.isLoading()) mainWindow.webContents.once("did-finish-load", go); else go();
  }
}

let bgTimer = null, bgBusy = false, lastBgRun = 0, lastQuick = 0;
async function backgroundSync() {
  if (bgBusy) return;
  bgBusy = true; lastBgRun = Date.now();
  try {
    for (const acc of loadAccounts()) {
      if (bgBlocked.has(acc.id) || acc.needsPassword) continue;
      try {
        const r = await doSync(acc.id, null, { background: true });
        if (r && r.offline && r.errorcode === "invalidlogin") bgBlocked.add(acc.id);
      } catch (e) {
        if (e && e.errorcode === "invalidlogin") bgBlocked.add(acc.id);
      }
    }
  } finally { bgBusy = false; }
}
// Al volver a la ventana (o al despertar el equipo) se comprueba todo enseguida, sin esperar al próximo ciclo.
// Máximo una vez cada 45 s, y las novedades de las aulas solo si la última búsqueda tiene más de 2 minutos.
function quickCheck() {
  if (booting || Date.now() - lastQuick < 45000) return;
  lastQuick = Date.now();
  pollMessages().catch(() => {});
  pollNxMessages().catch(() => {});
  pollFriends().catch(() => {});
  if (settings.get().bgSync && Date.now() - lastBgRun > 2 * 60000) backgroundSync().catch(() => {});
}
function scheduleBackground(firstDelayMs) {
  clearTimeout(bgTimer);
  const s = settings.get();
  if (!s.bgSync) return;
  bgTimer = setTimeout(async () => { await backgroundSync(); scheduleBackground(); }, firstDelayMs || s.syncMinutes * 60000);
}

let bootNote = null; // aviso para mostrar al abrir (p. ej. una actualización que no se pudo instalar)
let booting = true; // mientras se ve la pantalla de inicio no se abre la ventana principal por otras vías
function showMain() {
  if (booting) return;
  if (!mainWindow) { createWindow(); return; }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show(); mainWindow.focus();
}

function createTray() {
  const size = process.platform === "linux" ? 24 : 16; // Windows/macOS 16 px; en Linux los paneles suelen pedir algo más grande
  const icon = nativeImage.createFromPath(path.join(__dirname, "..", "build", "icon.png")).resize({ width: size, height: size });
  tray = new Tray(icon);
  tray.setToolTip("Better AV Client");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Abrir Better AV Client", click: showMain },
    { label: "Abrir overlay (Shift+Tab)", click: () => overlay.toggle() },
    { label: "Buscar novedades ahora", click: () => backgroundSync() },
    { label: "Buscar actualizaciones", click: () => updater.check({ manual: true }) },
    { type: "separator" },
    { label: "Salir", click: () => { quitting = true; app.quit(); } }
  ]));
  tray.on("click", showMain);
}

// ---------------------------------------------------------------- vídeo de fondo
const VIDEO_TYPES = { ".mp4": "video/mp4", ".m4v": "video/mp4", ".webm": "video/webm", ".ogv": "video/ogg" };
const wallpaperDir = () => path.join(userDir(), "wallpaper");
const mediaUrl = name => `nx-media://wallpaper/${encodeURIComponent(name)}`;

function registerMediaProtocol() {
  protocol.handle("nx-media", async req => {
    const notFound = () => new Response("No encontrado", { status: 404 });
    try {
      const u = new URL(req.url);
      if (u.hostname !== "wallpaper") return notFound();
      const name = path.basename(decodeURIComponent(u.pathname));
      const m = /^wallpaper-\d+(\.\w+)$/.exec(name);
      const type = m && VIDEO_TYPES[m[1].toLowerCase()];
      if (!type) return notFound();
      const file = path.join(wallpaperDir(), name);
      const size = (await fs.promises.stat(file)).size;
      let start = 0, end = size - 1, status = 200;
      const headers = { "Content-Type": type, "Accept-Ranges": "bytes" };
      const rm = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") || "");
      if (rm) {
        if (rm[1] === "" && rm[2] !== "") start = Math.max(0, size - Number(rm[2]));
        else { start = Number(rm[1] || 0); if (rm[2] !== "") end = Math.min(end, Number(rm[2])); }
        if (start > end || start >= size) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
        status = 206; headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
      }
      headers["Content-Length"] = String(end - start + 1);
      return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), { status, headers });
    } catch { return notFound(); }
  });
}

// ---------------------------------------------------------------- IPC

function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!mainWindow || event.sender !== mainWindow.webContents) return { ok: false, error: "Origen no permitido." };
    try { return { ok: true, data: await fn(event, ...args) }; }
    catch (e) { return { ok: false, error: e.message || String(e) }; }
  });
}

// Controles de la barra de ventana propia.
handle("win:minimize", () => { if (mainWindow) mainWindow.minimize(); });
handle("win:toggleMaximize", () => {
  if (!mainWindow) return false;
  if (mainWindow.isFullScreen()) mainWindow.setFullScreen(false);
  else if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
  return mainWindow.isMaximized();
});
handle("win:close", () => { if (mainWindow) mainWindow.close(); }); // respeta «mantener en segundo plano»
handle("win:isMaximized", () => !!mainWindow && (mainWindow.isMaximized() || mainWindow.isFullScreen()));

handle("sound:play", (_e, force) => { sound.play(!!force); });

handle("accounts:list", () => loadAccounts().map(publicAccount));

handle("accounts:add", async (_e, { name, url, username, password }) => {
  name = String(name || "").trim();
  username = String(username || "").trim();
  if (!name || !username || !password) throw new Error("Rellena todos los campos.");
  const base = normalizeUrl(url);
  const client = new MoodleClient(base);
  await client.login(username, password); // valida las credenciales antes de guardar
  const list = loadAccounts();
  const dup = list.find(a => siteKey(a.url) === siteKey(base) && String(a.username).toLowerCase() === username.toLowerCase());
  if (dup) { // la misma aula ya está (p. ej. importada de tu cuenta Better AV sin contraseña): se completa en lugar de duplicarla
    if (!dup.needsPassword) throw new Error("Esa cuenta ya está añadida.");
    dup.pw = encryptPassword(password); delete dup.needsPassword;
    saveAccounts(list); sessions.set(dup.id, client); bgBlocked.delete(dup.id);
    return publicAccount(dup);
  }
  const acc = { id: crypto.randomUUID(), name, url: base, username, pw: encryptPassword(password) };
  saveAccounts([...list, acc]);
  sessions.set(acc.id, client);
  sync.touch("accounts");
  return publicAccount(acc);
});

// Aula importada de la cuenta Better AV: solo falta la contraseña de este ordenador.
handle("accounts:setPassword", async (_e, id, password) => {
  password = String(password || "");
  if (!password) throw new Error("Escribe la contraseña.");
  const list = loadAccounts();
  const acc = list.find(a => a.id === id);
  if (!acc) throw new Error("La cuenta ya no existe.");
  const client = new MoodleClient(acc.url);
  await client.login(acc.username, password); // se valida contra el aula antes de guardar
  acc.pw = encryptPassword(password); delete acc.needsPassword;
  saveAccounts(list); sessions.set(acc.id, client); bgBlocked.delete(id);
  return publicAccount(acc);
});

handle("accounts:remove", (_e, id) => {
  saveAccounts(loadAccounts().filter(a => a.id !== id));
  sessions.delete(id);
  try { fs.unlinkSync(cacheFile(id)); } catch { /* sin caché */ }
  try { fs.unlinkSync(msgFile(id)); } catch { /* sin estado de mensajes */ }
  msgStates.delete(id); userIds.delete(id);
  sync.touch("accounts");
  return true;
});

handle("accounts:setIcon", (_e, id, icon) => {
  const icon2 = cleanIcon(icon);
  const list = loadAccounts();
  const acc = list.find(a => a.id === id);
  if (!acc) throw new Error("La cuenta ya no existe.");
  if (icon2) acc.icon = icon2; else delete acc.icon;
  saveAccounts(list);
  sync.touch("accounts");
  return publicAccount(acc);
});

// ---- ajustes, overlay y vídeo de fondo
handle("settings:get", () => ({ settings: settings.get(), ai: AI_LIST.map(({ id, name, url }) => ({ id, name, host: new URL(url).host })) }));
handle("settings:set", (_e, patch) => {
  settings.set(patch);
  let warn = "";
  if (patch && "overlayKey" in patch) {
    const r = overlay.applyHotkey(settings.get().overlayKey);
    if (!r.ok) { warn = r.error; settings.set({ overlayKey: "focus" }); overlay.applyHotkey("focus"); }
  }
  if (patch && ("bgSync" in patch || "syncMinutes" in patch)) scheduleBackground();
  if (patch && "launchAtStartup" in patch) applyLaunchAtStartup(settings.get().launchAtStartup);
  if (patch && sync.PREF_KEYS.some(k => k in patch)) sync.touch("prefs");
  return { settings: settings.get(), warn };
});
handle("app:overlay", () => { overlay.show(); return true; });
// Sincronización de ajustes: la interfaz comunica su aspecto; el resto lo gestiona el proceso principal.
handle("sync:look", (_e, look, changed) => { sync.reportLook(look, !!changed); return true; });
handle("sync:now", async () => { await sync.run(); return sync.getInfo(); });
handle("sync:info", () => sync.getInfo());
handle("cloud:status", () => cloud.status());
// Puerta legal: sin aceptar la política de privacidad y los términos no se puede crear la cuenta Better AV ni entrar en ella.
const requireLegal = () => { if (!settings.get().legalAccepted) throw new Error("Debes aceptar la política de privacidad y los términos para usar una cuenta Better AV."); };
handle("legal:get", () => legal.get());
handle("legal:accept", () => { settings.set({ legalAccepted: new Date().toISOString(), accountPrompted: true }); return true; });
handle("legal:dismiss", () => { settings.set({ accountPrompted: true }); return true; });
handle("cloud:signUp", async (_e, email, pw) => { requireLegal(); const r = await cloud.signUp(email, pw); if (!r.needsConfirmation) afterCloudLogin(); return r; });
handle("cloud:signIn", async (_e, email, pw) => { requireLegal(); await cloud.signIn(email, pw); afterCloudLogin(); return true; });
handle("cloud:oauth", async (_e, provider) => { requireLegal(); await cloud.signInOAuth(provider); afterCloudLogin(); return true; });
handle("cloud:oauthCancel", () => { cloud.cancelOAuth(); return true; });
handle("cloud:signOut", async () => { try { await cloud.goOffline(); } catch { /* da igual */ } await cloud.signOut(); sync.forget(); knownIncoming = null; sendFriendBadge(0); return true; });
handle("cloud:createProfile", async (_e, p) => { await cloud.createProfile(p || {}); setTimeout(linkAllAccounts, 500); sync.schedule(800); return cloud.status(); });
handle("cloud:updateProfile", async (_e, patch) => {
  await cloud.updateProfile(patch || {});
  if (patch && patch.discoverable === true) setTimeout(linkAllAccounts, 300);
  if (patch && patch.show_online === true) setTimeout(beat, 300);
  return cloud.status();
});
handle("cloud:deleteAccount", async () => { try { await nxfiles.purgeAll(); } catch { /* si falla, el servidor conserva los archivos huérfanos */ } await cloud.deleteAccount(); sync.forget(); knownIncoming = null; sendFriendBadge(0); return true; });

// ¿Quién de los participantes de este curso usa Better AV Client?
handle("cloud:lookup", async (_e, accountId, ids) => {
  const acc = loadAccounts().find(a => a.id === accountId);
  if (!acc) throw new Error("Cuenta no encontrada.");
  const list = (Array.isArray(ids) ? ids : []).map(Number).filter(Number.isSafeInteger);
  const out = {};
  for (let i = 0; i < list.length; i += 500) {
    const rows = await cloud.rpc("find_moodle_users", { p_site: siteKey(acc.url), p_ids: list.slice(i, i + 500) });
    for (const r of rows || []) out[r.moodle_user_id] = { user_id: r.user_id, username: r.username, display_name: r.display_name };
  }
  return out;
});
handle("participants", (_e, accountId, courseId) => withClient(accountId, c => c.participants(Number(courseId))));

handle("friends:list", async () => (await cloud.rpc("list_friends")) || []);
handle("friends:find", async (_e, username) => {
  const name = String(username || "").trim().toLowerCase().replace(/^@/, "");
  if (!/^[a-z0-9_]{3,20}$/.test(name)) throw new Error("Escribe un nombre de usuario válido (letras, números y _).");
  const rows = await cloud.rpc("find_user", { p_username: name });
  return (rows && rows[0]) || null;
});
handle("friends:card", async (_e, userId) => {
  if (!cloud.UUID.test(String(userId))) throw new Error("Usuario no válido.");
  let rows;
  try { rows = await cloud.rpc("get_profile_card", { p_user: userId }); }
  catch (e) {
    if (/get_profile_card|PGRST202|Could not find/i.test(String(e && e.message))) throw new Error("Para ver tarjetas de perfil falta ejecutar supabase/migration-0.7.2.sql en Supabase.");
    throw e;
  }
  return (rows && rows[0]) || null;
});
handle("friends:request", async (_e, userId) => {
  if (!cloud.UUID.test(String(userId))) throw new Error("Usuario no válido.");
  const r = await cloud.rpc("send_friend_request", { p_user: userId });
  setTimeout(pollFriends, 500);
  return r;
});
handle("friends:respond", async (_e, id, accept) => { await cloud.rpc("respond_friend_request", { p_id: Number(id), p_accept: !!accept }); setTimeout(pollFriends, 300); return true; });
handle("friends:remove", async (_e, id) => { await cloud.removeFriendship(id); setTimeout(pollFriends, 300); return true; });
handle("chat:list", async (_e, userId) => {
  if (!cloud.UUID.test(String(userId))) throw new Error("Usuario no válido.");
  const me = cloud.userId();
  if (!me) throw new Error("Inicia sesión en Better AV.");
  const rows = await cloud.rest("GET", `/rest/v1/direct_messages?or=(and(sender_id.eq.${me},recipient_id.eq.${userId}),and(sender_id.eq.${userId},recipient_id.eq.${me}))&select=id,sender_id,recipient_id,body,created_at,read_at&order=created_at.asc&limit=200`);
  return rows || [];
});
handle("chat:send", async (_e, userId, body) => {
  if (!cloud.UUID.test(String(userId))) throw new Error("Usuario no válido.");
  body = String(body || "").trim();
  if (!body || body.length > 2000) throw new Error("El mensaje debe tener entre 1 y 2000 caracteres.");
  const me = cloud.userId(); if (!me) throw new Error("Inicia sesión en Better AV.");
  const rows = await cloud.rest("POST", "/rest/v1/direct_messages", { body: { sender_id: me, recipient_id: userId, body }, headers: { Prefer: "return=representation" } });
  return rows && rows[0];
});
handle("chat:read", async (_e, userId) => {
  if (!cloud.UUID.test(String(userId))) throw new Error("Usuario no válido.");
  const me = cloud.userId(); if (!me) throw new Error("Inicia sesión en Better AV.");
  await cloud.rest("PATCH", `/rest/v1/direct_messages?sender_id=eq.${userId}&recipient_id=eq.${me}&read_at=is.null`, { body: { read_at: new Date().toISOString() }, headers: { Prefer: "return=minimal" } });
  setTimeout(pollNxMessages, 300);
  return true;
});

// ---- Refresco rápido de la conversación abierta (0.8.3): últimos mensajes + quién escribe (+ quién ha leído el grupo).
// «Escribiendo» y «visto en grupos» dependen de supabase/migration-0.8.3.sql; si falta, el chat sigue funcionando sin ellos.
const typingList = rows => (Array.isArray(rows) ? rows : []).slice(0, 5).map(r => ({ id: String(r.user_id), name: String(r.display_name || r.username || "Alguien").slice(0, 40) }));
handle("chat:sync", async (_e, userId) => {
  if (!cloud.UUID.test(String(userId))) throw new Error("Usuario no válido.");
  const me = cloud.userId(); if (!me) throw new Error("Inicia sesión en Better AV.");
  const [rows, typing] = await Promise.all([
    cloud.rest("GET", `/rest/v1/direct_messages?or=(and(sender_id.eq.${me},recipient_id.eq.${userId}),and(sender_id.eq.${userId},recipient_id.eq.${me}))&select=id,sender_id,recipient_id,body,created_at,read_at&order=created_at.desc&limit=60`),
    cloud.rpc("who_is_typing", { p_peer: String(userId) }).then(r => ({ ok: true, list: typingList(r) })).catch(() => ({ ok: false, list: [] }))
  ]);
  return { msgs: (rows || []).reverse(), typing: typing.list, typingOk: typing.ok };
});
handle("chat:typing", async (_e, userId) => {
  if (!cloud.UUID.test(String(userId))) return false;
  try { await cloud.rpc("set_typing", { p_peer: String(userId) }); return true; } catch { return false; }
});
handle("groups:sync", async (_e, id) => {
  const g = gid(id);
  const [rows, typing, reads] = await Promise.all([
    cloud.rest("GET", `/rest/v1/group_messages?group_id=eq.${g}&select=id,sender_id,body,created_at&order=created_at.desc&limit=60`),
    cloud.rpc("who_is_typing", { p_group: g }).then(r => ({ ok: true, list: typingList(r) })).catch(() => ({ ok: false, list: [] })),
    cloud.rpc("group_reads", { p_group: g }).then(r => (Array.isArray(r) ? r.map(x => ({ user_id: String(x.user_id), last_read_at: String(x.last_read_at || "") })) : null)).catch(() => null)
  ]);
  return { msgs: (rows || []).reverse(), typing: typing.list, typingOk: typing.ok, reads };
});
handle("groups:typing", async (_e, id) => {
  try { await cloud.rpc("set_typing", { p_group: gid(id) }); return true; } catch { return false; }
});

// ---- Grupos de chat de Better AV (supabase/migration-0.8.0.sql)
const gid = v => { if (!cloud.UUID.test(String(v))) throw new Error("Grupo no válido."); return String(v); };
const uuidList = list => [...new Set((Array.isArray(list) ? list : []).map(String).filter(x => cloud.UUID.test(x)))].slice(0, 24);
handle("groups:list", async () => (await cloud.rpc("list_groups")) || []);
handle("groups:create", async (_e, name, members) => {
  name = String(name || "").trim();
  if (!name || name.length > 40) throw new Error("El nombre del grupo debe tener entre 1 y 40 caracteres.");
  const id = await cloud.rpc("create_group", { p_name: name, p_members: uuidList(members) });
  setTimeout(pollNxMessages, 300);
  return id;
});
handle("groups:members", async (_e, id) => (await cloud.rpc("group_members", { p_group: gid(id) })) || []);
handle("groups:messages", async (_e, id) => {
  const rows = await cloud.rest("GET", `/rest/v1/group_messages?group_id=eq.${gid(id)}&select=id,sender_id,body,created_at&order=created_at.desc&limit=200`);
  return (rows || []).reverse();
});
handle("groups:send", async (_e, id, body) => {
  body = String(body || "").trim();
  if (!body || body.length > 2000) throw new Error("El mensaje debe tener entre 1 y 2000 caracteres.");
  const me = cloud.userId(); if (!me) throw new Error("Inicia sesión en Better AV.");
  const rows = await cloud.rest("POST", "/rest/v1/group_messages", { body: { group_id: gid(id), sender_id: me, body }, headers: { Prefer: "return=representation" } });
  return rows && rows[0];
});
handle("groups:read", async (_e, id) => { await cloud.rpc("mark_group_read", { p_group: gid(id) }); setTimeout(pollNxMessages, 300); return true; });
handle("groups:rename", async (_e, id, name) => {
  name = String(name || "").trim();
  if (!name || name.length > 40) throw new Error("El nombre del grupo debe tener entre 1 y 40 caracteres.");
  await cloud.rpc("rename_group", { p_group: gid(id), p_name: name }); return true;
});
handle("groups:addMembers", async (_e, id, users) => Number(await cloud.rpc("add_group_members", { p_group: gid(id), p_users: uuidList(users) })) || 0);
handle("groups:removeMember", async (_e, id, userId) => {
  if (!cloud.UUID.test(String(userId))) throw new Error("Usuario no válido.");
  await cloud.rpc("remove_group_member", { p_group: gid(id), p_user: String(userId) }); setTimeout(pollNxMessages, 300); return true;
});
handle("groups:delete", async (_e, id) => { await cloud.rpc("delete_group", { p_group: gid(id) }); setTimeout(pollNxMessages, 300); return true; });

handle("update:status", () => updater.getStatus());
handle("update:check", () => updater.check({ manual: true }));
handle("update:install", () => updater.installNow());
handle("update:openReleases", () => { shell.openExternal(RELEASES_URL); return true; });
handle("app:changelog", () => ({ versions: CHANGELOG, current: app.getVersion(), seen: settings.get().lastSeenVersion }));
handle("app:changelogSeen", () => { settings.set({ lastSeenVersion: app.getVersion() }); return true; });
handle("app:platform", () => ({ platform: process.platform, secure: secure.available() }));
handle("app:relaunch", () => { quitting = true; setTimeout(() => { app.relaunch(); app.quit(); }, 150); return true; });

handle("media:pickVideo", async () => {
  const r = await dialog.showOpenDialog(mainWindow, {
    title: "Elige un vídeo para el fondo", properties: ["openFile"],
    filters: [{ name: "Vídeo (MP4, WebM)", extensions: ["mp4", "m4v", "webm", "ogv"] }]
  });
  if (r.canceled || !r.filePaths[0]) return null;
  const src = r.filePaths[0], ext = path.extname(src).toLowerCase();
  if (!VIDEO_TYPES[ext]) throw new Error("Formato no admitido. Usa MP4 (H.264) o WebM.");
  const size = (await fs.promises.stat(src)).size;
  if (size > 1e9) throw new Error("El vídeo pesa demasiado (máximo 1 GB).");
  await fs.promises.mkdir(wallpaperDir(), { recursive: true });
  const name = `wallpaper-${Date.now()}${ext}`;
  await fs.promises.copyFile(src, path.join(wallpaperDir(), name)); // copia propia: sigue funcionando si mueves el original
  for (const f of await fs.promises.readdir(wallpaperDir())) {
    if (f !== name && /^wallpaper-\d+\./.test(f)) await fs.promises.unlink(path.join(wallpaperDir(), f)).catch(() => {});
  }
  return { file: name, url: mediaUrl(name) };
});
handle("media:url", (_e, name) => (/^wallpaper-\d+\.\w+$/.test(String(name)) ? mediaUrl(name) : ""));
handle("media:clearVideo", async () => {
  try { for (const f of await fs.promises.readdir(wallpaperDir())) await fs.promises.unlink(path.join(wallpaperDir(), f)).catch(() => {}); } catch { /* sin carpeta */ }
  return true;
});

handle("instance:open", async (e, id) => doSync(id, e.sender));
handle("instance:sync", async (e, id) => doSync(id, e.sender));
handle("instance:close", (_e, id) => { sessions.delete(id); return true; });

handle("instance:markSeen", (_e, id, keys) => {
  const cache = readJson(cacheFile(id), null);
  if (!cache) return true;
  const drop = new Set(keys);
  cache.unseen = cache.unseen.filter(k => !drop.has(k));
  writeJson(cacheFile(id), cache);
  return true;
});

const imageCache = new Map();
handle("instance:image", async (_e, id, url) => {
  const cacheKey = `${id}|${url}`;
  if (imageCache.has(cacheKey)) return imageCache.get(cacheKey);
  const data = await withClient(id, async c => {
    const res = await fetch(c.withToken(url), { signal: AbortSignal.timeout(30000) });
    const type = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    // Solo formatos de imagen «normales» (el SVG puede traer scripts y no se necesita para fotos de perfil ni banners)
    if (!res.ok || !/^image\/(png|jpeg|jpg|gif|webp|bmp|avif)$/.test(type)) throw new Error("Imagen no disponible.");
    const MAX_IMG = 8 * 1024 * 1024;
    if (Number(res.headers.get("content-length")) > MAX_IMG) { res.body && res.body.cancel().catch(() => {}); throw new Error("Imagen demasiado grande."); }
    const chunks = []; let total = 0;                      // se lee por trozos y se corta al pasar el límite (no se carga una respuesta enorme entera)
    for await (const ch of Readable.fromWeb(res.body)) {
      total += ch.length;
      if (total > MAX_IMG) throw new Error("Imagen demasiado grande.");
      chunks.push(ch);
    }
    const buf = Buffer.concat(chunks);
    return `data:${type};base64,${buf.toString("base64")}`;
  });
  if (imageCache.size >= 300) imageCache.delete(imageCache.keys().next().value);   // caché acotada: no crece sin límite
  imageCache.set(cacheKey, data);
  return data;
});

const { DANGEROUS, safeName } = safefile;

// Los apuntes se guardan en una caché temporal: abrir de nuevo el mismo archivo es instantáneo y,
// al entrar en un tema, los documentos se descargan en segundo plano para que abran sin esperar.
const docsDir = safefile.docsDir;   // dentro de la carpeta de datos del usuario (no en /tmp, que en Linux es compartida)
const docInflight = new Map();

function docTarget(accountId, url, filename, version) {
  const hash = crypto.createHash("sha1").update(`${accountId}|${url}|${Number(version) || 0}`).digest("hex").slice(0, 16);
  return path.join(docsDir(), hash, safeName(filename));
}

async function ensureDoc(accountId, url, filename, version, maxBytes) {
  const target = docTarget(accountId, url, filename, version);
  try { if ((await fs.promises.stat(target)).size > 0) return target; } catch { /* aún no está en caché */ }
  if (docInflight.has(target)) return docInflight.get(target);
  const job = withClient(accountId, async c => {
    const res = await fetch(c.withToken(url), { signal: AbortSignal.timeout(180000) });
    if (!res.ok) throw new Error(`No se pudo descargar el archivo (HTTP ${res.status}).`);
    const type = res.headers.get("content-type") || "";
    const len = Number(res.headers.get("content-length")) || 0;
    if (maxBytes && len > maxBytes) { res.body && res.body.cancel().catch(() => {}); return null; }
    await safefile.ensurePrivateDir(docsDir());
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    const tmp = target + ".part";
    if (type.includes("json") && len < 4096) { // posible error del aula en lugar del archivo
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.toString().includes('"exception"')) throw new Error("El aula rechazó la descarga del archivo.");
      await fs.promises.writeFile(tmp, buf);
    } else {
      await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmp)); // en disco según llega, sin cargarlo entero en memoria
    }
    await fs.promises.rename(tmp, target);
    await safefile.markWeb(target, url);   // Windows: Office abrirá el archivo en Vista protegida
    return target;
  }).finally(() => docInflight.delete(target));
  docInflight.set(target, job);
  return job;
}

handle("instance:openFile", async (_e, id, url, filename, version) => {
  let file = await ensureDoc(id, url, filename, version, 0);
  if (!file) file = await ensureDoc(id, url, filename, version, 0); // una precarga omitida (archivo grande) no cuenta
  if (DANGEROUS.test(file)) { // nunca ejecutar programas descargados
    shell.showItemInFolder(file);
    return { note: "Archivo ejecutable: se ha descargado pero no se abre automáticamente." };
  }
  const err = await shell.openPath(file);
  if (err) throw new Error(err);
  return {};
});

// Precarga en segundo plano (de uno en uno, solo archivos de hasta 25 MB y máximo 10 por tema).
handle("instance:prefetch", (_e, id, files) => {
  const list = (Array.isArray(files) ? files : []).slice(0, 10)
    .filter(f => f && typeof f.url === "string" && typeof f.filename === "string");
  (async () => {
    for (const f of list) {
      try { await ensureDoc(id, f.url, f.filename, f.version, 25e6); } catch { /* se descargará al pulsar */ }
    }
  })();
  return true;
});

// ---- «Archivos Better AV» (archivos privados guardados en tu cuenta)
handle("nx:list", () => nxfiles.overview());
handle("nx:upload", async () => {
  const r = await dialog.showOpenDialog(mainWindow, { title: "Elige archivos para subir a tus Archivos Better AV", properties: ["openFile", "multiSelections"] });
  if (r.canceled || !r.filePaths.length) return { uploaded: 0, errors: [], canceled: true };
  return nxfiles.uploadMany(r.filePaths);
});
handle("nx:open", async (_e, id, name) => {
  const file = await nxfiles.download(id, name);
  if (DANGEROUS.test(file)) { shell.showItemInFolder(file); return { note: "Archivo ejecutable: se ha descargado pero no se abre automáticamente." }; }
  const err = await shell.openPath(file);
  if (err) throw new Error(err);
  return {};
});
handle("nx:save", async (_e, id, name) => {
  const r = await dialog.showSaveDialog(mainWindow, { title: "Guardar archivo", defaultPath: path.join(app.getPath("downloads"), nxfiles.cleanName(name)) });
  if (r.canceled || !r.filePath) return false;
  await nxfiles.downloadTo(id, r.filePath);
  return true;
});
handle("nx:delete", (_e, id) => nxfiles.remove(id));

async function purgeOldDocs() { // al arrancar: se borran los apuntes en caché con más de 3 días
  try {
    for (const d of await fs.promises.readdir(docsDir())) {
      const p = path.join(docsDir(), d);
      const st = await fs.promises.stat(p);
      if (Date.now() - st.mtimeMs > 3 * 86400000) await fs.promises.rm(p, { recursive: true, force: true });
    }
  } catch { /* sin caché */ }
}

let avSearching = false;
handle("av:search", async (_e, query) => {   // 0.8.5 · buscador de aulas virtuales
  if (avSearching) throw new Error("Ya hay una búsqueda en curso.");
  avSearching = true;
  try { return await avsearch.search(String(query || "")); } finally { avSearching = false; }
});
handle("instance:openExternal", async (_e, url) => {
  if (typeof url !== "string" || url.length > 2048) throw new Error("Enlace no permitido.");
  let u;
  try { u = new URL(url); } catch { throw new Error("Enlace no permitido."); }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("Enlace no permitido.");
  if (u.username || u.password) throw new Error("Enlace no permitido (lleva usuario y contraseña incrustados).");
  await shell.openExternal(u.toString());
  return true;
});

// ---- funciones del aula
const plain = html => String(html || "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

handle("api:calendar", (_e, id, courseIds) => withClient(id, async c => soc.calendarEvents(c, await userIdOf(id, c), courseIds)));

handle("api:grades", (_e, id, courseId, userId) => withClient(id, async c => {
  const r = await c.grades(courseId, userId);
  const g = (r.usergrades && r.usergrades[0]) || { gradeitems: [] };
  return g.gradeitems.map(i => ({
    name: i.itemname || (i.itemtype === "course" ? "Total del curso" : ""),
    grade: i.gradeformatted || "-", range: i.rangeformatted || "", pct: i.percentageformatted || "",
    feedback: plain(i.feedback)
  }));
}));

handle("api:conversations", (_e, id, userId) => withClient(id, async c => {
  return mapConversations(await c.conversations(userId), userId, msgState(id));
}));

handle("api:markRead", (_e, id, userId, convId, time) => withClient(id, async c => {
  const st = msgState(id), t = Number(time) || 0;
  if (t > (st.seen[convId] || 0)) { st.seen[convId] = t; saveMsgState(id); }
  await c.markConversationRead(userId, convId).catch(() => { /* el aula no lo permite: queda la marca local */ });
  return true;
}));

handle("api:thread", (_e, id, userId, convId) => withClient(id, async c => {
  const r = await c.thread(userId, convId);
  return (r.messages || []).map(m => ({ id: m.id, from: m.useridfrom, text: plain(m.text), time: m.timecreated }))
    .sort((a, b) => a.time - b.time);
}));

handle("api:send", (_e, id, { toUserId, convId, text }) => withClient(id, async c => {
  text = String(text || "").trim();
  if (!text) throw new Error("Escribe un mensaje.");
  if (convId) await c.sendToConversation(convId, text);
  else await c.sendMessage(toUserId, text);
  return true;
}));

handle("api:notifications", (_e, id, userId) => withClient(id, async c => {
  const r = await c.notifications(userId);
  return (r.notifications || []).map(n => ({
    id: n.id, subject: n.subject || "", text: plain(n.smallmessage || n.fullmessage),
    time: n.timecreated, read: !!n.read, url: n.contexturl || ""
  }));
}));

// ---- tareas (entregas), cuestionarios y foros
const actHandle = (channel, fn) => handle(channel, async (e, ...a) => {
  try { return await fn(e, ...a); } catch (err) { throw new Error(act.friendly(err)); }
});
const MAX_UPLOAD = 200 * 1024 * 1024;
const picked = new Map(); // ficha → ruta: solo se pueden subir archivos que la persona eligió en el selector del sistema

actHandle("act:assignInfo", (_e, id, courseId, cmid) => withClient(id, async c => act.assignInfo(c, courseId, cmid, await userIdOf(id, c))));

handle("act:pickFiles", async () => {
  const r = await dialog.showOpenDialog(mainWindow, { title: "Elige los archivos de tu entrega", properties: ["openFile", "multiSelections"] });
  if (r.canceled) return [];
  const out = [];
  for (const file of r.filePaths.slice(0, 20)) {
    const st = await fs.promises.stat(file);
    if (!st.isFile()) continue;
    if (st.size > MAX_UPLOAD) throw new Error(`«${path.basename(file)}» pesa demasiado (máximo 200 MB).`);
    const token = crypto.randomUUID();
    picked.set(token, file);
    out.push({ token, name: path.basename(file), size: st.size });
  }
  if (picked.size > 200) for (const k of [...picked.keys()].slice(0, picked.size - 200)) picked.delete(k);
  return out;
});

// payload: { text: string|null (null = no cambia), keep: [fileurl] | null (null = archivos sin cambios), picks: [ficha] }
actHandle("act:assignSave", (_e, id, assignId, payload) => withClient(id, async c => {
  payload = payload || {};
  const raw = await act.assignRaw(c, assignId, await userIdOf(id, c));
  let textHtml = null, files = null;
  if (typeof payload.text === "string") textHtml = payload.text.trim() ? act.textToHtml(payload.text.slice(0, 50000)) : "";
  if (Array.isArray(payload.keep) || (Array.isArray(payload.picks) && payload.picks.length)) {
    files = []; const names = new Set();
    const unique = n => { let k = n, i = 2; while (names.has(k.toLowerCase())) { const d = n.lastIndexOf("."); k = d > 0 ? `${n.slice(0, d)} (${i})${n.slice(d)}` : `${n} (${i})`; i++; } names.add(k.toLowerCase()); return k; };
    for (const f of raw.files.filter(f => (payload.keep || []).includes(f.fileurl))) {   // solo archivos que de verdad están en tu entrega
      const res = await fetch(c.withToken(f.fileurl), { signal: AbortSignal.timeout(180000) });
      if (!res.ok) throw new Error(`No se pudo leer «${f.filename}» de tu entrega.`);
      files.push({ name: unique(f.filename), buf: Buffer.from(await res.arrayBuffer()) });
    }
    for (const t of (payload.picks || []).slice(0, 20)) {
      const file = picked.get(String(t));
      if (!file) throw new Error("Vuelve a elegir los archivos.");
      files.push({ name: unique(path.basename(file)), buf: await fs.promises.readFile(file) });
    }
  }
  await act.assignSave(c, assignId, { textHtml, files });
  return true;
}));
actHandle("act:assignSubmit", (_e, id, assignId, accept) => withClient(id, c => act.assignSubmit(c, assignId, !!accept)));
actHandle("act:assignRemove", (_e, id, assignId) => withClient(id, async c => act.assignRemove(c, assignId, await userIdOf(id, c))));
actHandle("act:assignComments", (_e, id, cmid, subId) => withClient(id, async c => act.assignComments(c, cmid, subId, await userIdOf(id, c))));
actHandle("act:assignComment", (_e, id, cmid, subId, text) => withClient(id, c => act.assignComment(c, cmid, subId, text)));

actHandle("act:quizInfo", (_e, id, courseId, cmid) => withClient(id, async c => act.quizInfo(c, courseId, cmid, await userIdOf(id, c))));
actHandle("act:quizStart", (_e, id, quizId, password) => withClient(id, c => act.quizStart(c, quizId, password)));
actHandle("act:quizPage", (_e, id, attemptId, page, password) => withClient(id, c => act.quizPage(c, attemptId, page, password)));
actHandle("act:quizSave", (_e, id, attemptId, data, password) => withClient(id, c => act.quizSave(c, attemptId, data, password)));
actHandle("act:quizProcess", (_e, id, attemptId, data, opts) => withClient(id, c => act.quizProcess(c, attemptId, data, { finish: !!(opts && opts.finish), timeup: !!(opts && opts.timeup), password: opts && opts.password })));
actHandle("act:quizSummary", (_e, id, attemptId, password) => withClient(id, c => act.quizSummary(c, attemptId, password)));
actHandle("act:quizReview", (_e, id, attemptId) => withClient(id, c => act.quizReview(c, attemptId)));

actHandle("act:forumInfo", (_e, id, courseId, cmid) => withClient(id, c => act.forumInfo(c, courseId, cmid)));
actHandle("act:forumDiscussions", (_e, id, forumId, page) => withClient(id, c => act.forumDiscussions(c, forumId, page)));
actHandle("act:forumPosts", (_e, id, discussionId) => withClient(id, c => act.forumPosts(c, discussionId)));
actHandle("act:forumReply", (_e, id, postId, subject, text, subscribe) => withClient(id, c => act.forumReply(c, postId, subject, text, !!subscribe)));
actHandle("act:forumNew", (_e, id, forumId, subject, text, subscribe) => withClient(id, c => act.forumNew(c, forumId, subject, text, !!subscribe)));
actHandle("act:forumSubscribe", (_e, id, forumId, discussionId, state) => withClient(id, c => act.forumSubscribe(c, forumId, discussionId, !!state)));

// ---- otros módulos del aula (0.8.3): completado, páginas, libros, URL, glosarios, wikis, bases de datos, talleres, lecciones, SCORM, H5P,
//      encuestas, feedback y videoconferencias (lib/modules.js)
const modsLib = require("./lib/modules");
const { KIND_BY_MOD } = require("./moodle");
actHandle("mod:info", (_e, id, modname, courseId, cmid, instance, urlHint) => {
  if (typeof modname !== "string" || !Object.prototype.hasOwnProperty.call(KIND_BY_MOD, modname)) throw new Error("Este tipo de actividad se abre en el navegador.");
  return withClient(id, async c => modsLib.info(c, await userIdOf(id, c), modname, courseId, cmid, instance, typeof urlHint === "string" ? urlHint : ""));
});
actHandle("mod:bookChapter", (_e, id, courseId, cmid, chapterId, bookId) => withClient(id, c => modsLib.bookChapter(c, courseId, Number(cmid), chapterId, bookId)));
actHandle("mod:glossaryEntries", (_e, id, glossaryId, opts) => withClient(id, c => modsLib.glossaryEntries(c, glossaryId, opts || {})));
actHandle("mod:wikiPages", (_e, id, wikiId, sub) => withClient(id, c => modsLib.wikiPages(c, wikiId, sub || {})));
actHandle("mod:wikiPage", (_e, id, pageId) => withClient(id, c => modsLib.wikiPage(c, pageId)));
actHandle("mod:dataEntries", (_e, id, dataId, page) => withClient(id, c => modsLib.dataEntries(c, dataId, page)));
actHandle("mod:meetingJoin", (_e, id, modname, courseId, cmid, instance) => withClient(id, async c => {
  if (modname !== "bigbluebuttonbn" && modname !== "zoom") throw new Error("Este módulo no tiene sala de videoconferencia.");
  const url = await modsLib.meetingJoinUrl(c, modname, courseId, Number(cmid), instance);
  const u = new URL(url);
  if (u.protocol !== "https:" || u.username || u.password) throw new Error("El aula dio un enlace de entrada no permitido.");
  await shell.openExternal(u.toString());
  return true;
}));
actHandle("mod:complete", (_e, id, cmid, done) => withClient(id, c => modsLib.setComplete(c, cmid, !!done)));
actHandle("mod:completion", (_e, id, courseId) => withClient(id, async c => modsLib.courseCompletion(c, await userIdOf(id, c), courseId)));

// ---- mensajes, contactos, calendario y avisos del aula (0.8.2)
const socHandle = (channel, fn) => actHandle(channel, (_e, id, ...a) => withClient(id, async c => fn(c, await userIdOf(id, c), ...a)));
socHandle("soc:search", (c, me, term) => soc.searchUsers(c, me, term));
socHandle("soc:convWith", (c, me, other) => soc.conversationWith(c, me, other));
socHandle("soc:memberInfo", (c, me, other) => soc.memberInfo(c, me, other));
socHandle("soc:thread", (c, me, convId) => soc.thread(c, me, convId));
socHandle("soc:members", (c, me, convId) => soc.convMembers(c, me, convId));
socHandle("soc:delMsg", (c, me, msgId) => soc.deleteMessage(c, me, msgId));
socHandle("soc:delConv", (c, me, convId) => soc.deleteConversation(c, me, convId));
socHandle("soc:mute", (c, me, convId, muted) => soc.setMuted(c, me, convId, !!muted));
socHandle("soc:contacts", (c, me) => soc.contacts(c, me));
socHandle("soc:requests", (c, me) => soc.contactRequests(c, me));
socHandle("soc:blocked", (c, me) => soc.blockedUsers(c, me));
socHandle("soc:contactAdd", (c, me, other) => soc.requestContact(c, me, other));
socHandle("soc:contactConfirm", (c, me, other) => soc.confirmContact(c, me, other));
socHandle("soc:contactDecline", (c, me, other) => soc.declineContact(c, me, other));
socHandle("soc:contactRemove", (c, me, other) => soc.removeContact(c, me, other));
socHandle("soc:block", (c, me, other) => soc.blockUser(c, me, other));
socHandle("soc:unblock", (c, me, other) => soc.unblockUser(c, me, other));
socHandle("soc:eventSave", (c, me, ev) => soc.eventSave(c, me, ev));
socHandle("soc:eventDelete", (c, _me, evId) => soc.eventDelete(c, evId));
socHandle("soc:notifRead", (c, _me, nid) => soc.notifRead(c, nid));
socHandle("soc:notifReadAll", (c, me) => soc.notifReadAll(c, me));
socHandle("soc:notifPrefs", (c, me) => soc.notifPrefs(c, me));
socHandle("soc:notifPrefsSave", (c, me, payload) => soc.notifPrefsSave(c, me, payload || {}));

// ---- cuenta y navegación (0.8.6): perfil, foto, preferencias, insignias, competencias, planes, bloques,
//      buscar cursos y matricularse, categorías, cursos ocultos e informes del profesor (lib/account.js)
const accHandle = (channel, fn) => socHandle(channel, async (c, me, ...a) => { try { return await fn(c, me, ...a); } catch (e) { throw acct.friendly(e); } });
const IMAGE_MAGIC = [[0x89, 0x50, 0x4e, 0x47], [0xff, 0xd8, 0xff], [0x47, 0x49, 0x46, 0x38]];   // PNG, JPEG, GIF
const MAX_PICTURE = 5 * 1024 * 1024;

accHandle("acc:profileSave", (c, me, fields) => acct.updateProfile(c, me, fields));
const dropImageCache = id => { for (const k of [...imageCache.keys()]) if (k.startsWith(`${id}|`)) imageCache.delete(k); };
handle("acc:pickPicture", async (_e, id) => {   // se elige en el selector del sistema; la interfaz nunca ve la ruta
  const r = await dialog.showOpenDialog(mainWindow, { title: "Elige tu foto de perfil", properties: ["openFile"], filters: [{ name: "Imágenes", extensions: ["png", "jpg", "jpeg", "gif"] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  const file = r.filePaths[0];
  const st = await fs.promises.stat(file);
  if (!st.isFile() || st.size > MAX_PICTURE) throw new Error("La imagen pesa demasiado (máximo 5 MB).");
  const buf = await fs.promises.readFile(file);
  if (!IMAGE_MAGIC.some(m => m.every((b, i) => buf[i] === b))) throw new Error("El archivo no es una imagen PNG, JPG o GIF.");
  const ext = buf[0] === 0x89 ? ".png" : buf[0] === 0xff ? ".jpg" : ".gif";
  try {
    const out = await withClient(id, async c => acct.setPicture(c, await userIdOf(id, c), { name: `foto-perfil${ext}`, buf }));
    dropImageCache(id);
    return out;
  } catch (e) { throw acct.friendly(e); }
});
handle("acc:removePicture", async (_e, id) => {
  try { const r = await withClient(id, async c => acct.setPicture(c, await userIdOf(id, c), null)); dropImageCache(id); return r; } catch (e) { throw acct.friendly(e); }
});
accHandle("acc:prefsGet", (c, me) => acct.prefsGet(c, me));
accHandle("acc:prefsSave", (c, me, changes) => acct.prefsSave(c, me, changes));

accHandle("acc:badges", (c, me) => acct.badges(c, me));
accHandle("acc:plans", (c, me) => acct.plans(c, me));
accHandle("acc:planDetail", (c, _me, planId) => acct.planDetail(c, planId));
accHandle("acc:courseCompetencies", (c, me, courseId) => acct.courseCompetencies(c, me, courseId));
accHandle("acc:dashBlocks", (c, me) => acct.dashboardBlocks(c, me));
accHandle("acc:courseBlocks", (c, _me, courseId) => acct.courseBlocks(c, courseId));

accHandle("acc:searchCourses", (c, _me, term, page) => acct.searchCourses(c, term, page));
accHandle("acc:enrolMethods", (c, _me, courseId) => acct.enrolMethods(c, courseId));
accHandle("acc:enrolSelf", (c, _me, courseId, instanceId, key) => acct.enrolSelf(c, courseId, instanceId, key));
accHandle("acc:categories", (c, _me, parent) => acct.categories(c, parent));
accHandle("acc:categoryCourses", (c, _me, categoryId) => acct.categoryCourses(c, categoryId));
accHandle("acc:hiddenCourses", (c) => acct.hiddenCourseIds(c));
accHandle("acc:setHidden", (c, me, courseId, hidden) => acct.setCourseHidden(c, me, courseId, !!hidden));

accHandle("acc:classGrades", (c, _me, courseId) => acct.classGrades(c, courseId));
accHandle("acc:classActivity", (c, _me, courseId) => acct.classActivity(c, courseId));
accHandle("acc:courseAssignments", (c, _me, courseId) => acct.courseAssignments(c, courseId));
accHandle("acc:assignStatus", (c, _me, assignId) => acct.assignmentStatus(c, assignId));
handle("acc:saveCsv", async (_e, name, rows) => {   // exporta un informe a CSV (Excel): el sistema pide dónde guardarlo
  if (!Array.isArray(rows) || rows.length > 6000) throw new Error("Informe no válido.");
  const r = await dialog.showSaveDialog(mainWindow, { title: "Guardar informe", defaultPath: path.join(app.getPath("downloads"), safeName(`${String(name || "informe").slice(0, 80)}.csv`)), filters: [{ name: "CSV (Excel)", extensions: ["csv"] }] });
  if (r.canceled || !r.filePath) return false;
  await fs.promises.writeFile(r.filePath, acct.toCsv(rows), "utf8");
  return true;
});

// ---------------------------------------------------------------- endurecimiento general
// Ninguna ventana puede incrustar <webview>, y la sesión por defecto (ventanas propias con archivos locales) no concede
// ningún permiso (cámara, micrófono, ubicación, notificaciones, portapapeles…). El navegador del overlay tiene su propia sesión.
app.on("web-contents-created", (_e, contents) => {
  contents.on("will-attach-webview", ev => ev.preventDefault());
});
function hardenDefaultSession() {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  ses.setDevicePermissionHandler(() => false);
}

// ---------------------------------------------------------------- ventana
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: "#100e18",
    show: false, // se muestra cuando está pintada (y entonces se cierra la pantalla de inicio)
    title: "Better AV Client",
    icon: path.join(__dirname, "..", "build", "icon.png"),
    autoHideMenuBar: true,
    frame: false, // barra de ventana propia dentro de la app (ver .titlebar en index.html)
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      autoplayPolicy: "no-user-gesture-required" // el vídeo de fondo puede sonar sin pulsar nada
    }
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", e => e.preventDefault());
  overlay.attachHotkey(mainWindow.webContents); // Shift+Tab abre/cierra el overlay
  mainWindow.loadFile(path.join(__dirname, "index.html"));
  const reveal = () => { if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) mainWindow.show(); splash.close(); };
  mainWindow.once("ready-to-show", reveal);
  mainWindow.on("focus", quickCheck);
  setTimeout(reveal, 8000); // por si acaso: nunca se queda la pantalla de inicio para siempre
  mainWindow.on("close", e => {
    if (quitting || !settings.get().keepBackground) return;
    e.preventDefault(); // se queda en la bandeja del sistema
    mainWindow.hide();
    if (!hintedTray) {
      hintedTray = true;
      announce("Better AV Client", "Sigue en segundo plano. Pulsa Shift+Tab para abrir el overlay.", "", "overlay");
    }
  });
  const sendWinState = () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("win:state", mainWindow.isMaximized() || mainWindow.isFullScreen()); };
  mainWindow.on("maximize", sendWinState);
  mainWindow.on("unmaximize", sendWinState);
  mainWindow.on("enter-full-screen", sendWinState);
  mainWindow.on("leave-full-screen", sendWinState);
  mainWindow.on("closed", () => {
    mainWindow = null;
    if (!settings.get().keepBackground) { quitting = true; app.quit(); }
  });
}

// 0.8.4 · Actualización sin instalador: con la versión nueva ya descargada, si la app está en segundo plano (ventana oculta
// en la bandeja o minimizada) se aplica sola en silencio y la app se reabre; si estás usándola, te lo ofrece y no te interrumpe.
let autoApplyTimer = null;
function watchAutoApply() {
  clearInterval(autoApplyTimer);
  autoApplyTimer = setInterval(() => {
    if (!updater.isReady()) { clearInterval(autoApplyTimer); return; }
    const w = mainWindow;
    const hidden = !w || w.isDestroyed() || !w.isVisible() || w.isMinimized();
    if (hidden) { clearInterval(autoApplyTimer); updater.installNow(); }
  }, 60000);
}

// Muestra la pantalla de inicio y, si la app está instalada, busca actualizaciones. Devuelve el resultado de la comprobación
// (ver updater.startupCheck) o "installing" si hay una versión nueva descargada y la app se va a reiniciar para instalarla.
async function startupScreen() {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const t0 = Date.now();
  try { await Promise.race([splash.open(), wait(4000)]); } catch { return "skip"; }
  splash.setClosedHandler(() => { if (booting && !quitting) { quitting = true; app.quit(); } }); // cerrar la pantalla de inicio (Alt+F4) = salir
  splash.update({ text: "Iniciando…", percent: -1, canSkip: false });
  splash.setSkipHandler(() => updater.skipStartup());

  // Freno anti-bucle: si la última vez se reinició para instalar y seguimos en la versión anterior, no se repite (24 h).
  const guard = updateGuard.evaluate(userDir(), app.getVersion());
  if (guard.installed) bootNote = { title: "Better AV Client actualizado", body: `Ya tienes la versión ${app.getVersion()}.`, action: "" };
  if (guard.blocked) {
    bootNote = { title: "No se pudo instalar la actualización", body: `Se intentó instalar la ${guard.failedVersion} pero sigues en la ${app.getVersion()}. Descarga el instalador desde la página de versiones. Pulsa aquí para abrirla.` };
    splash.update({ text: "Iniciando…", percent: -1, canSkip: false });
    await wait(Math.max(500, 1200 - (Date.now() - t0)));
    return "blocked";
  }

  const r = await updater.startupCheck(st => splash.update(st));
  if (r === "ready") {
    splash.update({ text: "Aplicando la actualización… la app se reiniciará sola", percent: 100, canSkip: false });
    await wait(700);
    quitting = true;
    updateGuard.record(userDir(), updater.getStatus().version);   // si al volver a abrir no es esa versión, no se reintenta en bucle
    if (updater.installSilently()) return "installing";
    updateGuard.clear(userDir());
    quitting = false;
  }
  const finalText = r === "none" ? "Todo al día. Iniciando…"
    : r === "available" ? "Hay una versión nueva. Iniciando…"
    : r === "error" || r === "timeout" ? "No se pudo buscar actualizaciones. Iniciando…"
    : "Iniciando…";
  splash.update({ text: finalText, percent: -1, canSkip: false });
  await wait(Math.max(500, 1600 - (Date.now() - t0))); // que se llegue a leer aunque la comprobación sea instantánea
  return r;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", showMain);
  app.on("before-quit", () => { quitting = true; cloud.goOffline().catch(() => {}); }); // mejor esfuerzo: si no llega, el estado caduca solo en 2 min
  app.on("will-quit", () => { overlay.destroy(); toasts.destroy(); sound.destroy(); });
  app.whenReady().then(async () => {
    // Windows/Linux: sin menú (los atajos de zoom los gestiona la propia app). macOS necesita un menú mínimo (Salir, copiar/pegar).
    if (process.platform === "darwin") Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: app.name, submenu: [{ role: "about" }, { type: "separator" }, { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, { type: "separator" }, { role: "quit" }] },
      { label: "Edición", submenu: [{ role: "undo" }, { role: "redo" }, { type: "separator" }, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }] },
      { label: "Ventana", submenu: [{ role: "minimize" }, { role: "close" }] }
    ]));
    else Menu.setApplicationMenu(null);
    hardenDefaultSession();
    applyLaunchAtStartup(settings.get().launchAtStartup);
    registerMediaProtocol();
    overlay.init({
      getSettings: settings.get,
      setSettings: settings.set,
      getAccounts: () => loadAccounts().map(publicAccount)
    });
    toasts.init(handleToastAction);
    sound.init(() => settings.get().notifySound, () => settings.get().notifyVolume);
    overlay.applyHotkey(settings.get().overlayKey);
    updater.init({
      enabled: () => settings.get().autoUpdate,
      notify: (title, body, action) => announce(title, body, "", action),
      onStatus: st => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("update:status", st); },
      beforeInstall: version => { quitting = true; updateGuard.record(userDir(), version); },   // si al volver no es esa versión, no se reintenta en bucle
      onReady: () => watchAutoApply()
    });

    // Pantalla de inicio con el logo: «Buscando actualizaciones…» antes de abrir la ventana principal.
    const result = await startupScreen();
    if (result === "installing") return; // la app se cierra para instalar la actualización y se vuelve a abrir sola

    booting = false;
    createTray();
    createWindow();
    scheduleBackground(30000); // primera búsqueda de novedades poco después de abrir
    scheduleMessages(20000);   // y la de mensajes nuevos (después, cada 30 s)
    purgeOldDocs();
    updater.schedule(result === "error" || result === "timeout" ? 20000 : null); // si ya se comprobó al arrancar, no se repite enseguida
    scheduleFriends();
    scheduleNxMessages();
    schedulePresence();
    try { powerMonitor.on("resume", () => setTimeout(quickCheck, 6000)); } catch { /* sin gestor de energía */ }
    sync.schedule(8000);       // trae los ajustes de tu cuenta Better AV (si has iniciado sesión)
    if (bootNote) setTimeout(() => announce(bootNote.title, bootNote.body, "", bootNote.action === undefined ? "releases" : bootNote.action), 3500);
    setTimeout(() => {
      const keep = settings.get().keepBackground;
      announce("Better AV Client", `${keep ? "Se mantiene en segundo plano. " : ""}Pulsa Shift+Tab para abrir el overlay.`, "", "overlay");
    }, 1800);
    app.on("activate", showMain);
  });
  // La app sigue viva (bandeja) aunque no haya ventanas visibles.
}
