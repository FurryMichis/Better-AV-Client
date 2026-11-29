"use strict";
// Cliente de la API de servicios web de Moodle (la misma que usa la app oficial
// "Moodle"). Sin dependencias de Electron para poder probarlo con Node.

const SERVICE = "moodle_mobile_app";
const CUT_MARKERS = [
  "/login/", "/my/", "/course/", "/mod/", "/user/", "/pluginfile.php",
  "/webservice/", "/index.php", "/calendar/", "/message/", "/grade/", "/enrol/"
];

function normalizeUrl(input, allowHttp = false) {
  let u;
  try { u = new URL(String(input).trim()); } catch { throw new Error("Introduce una dirección web válida."); }
  if (u.protocol !== "https:" && !(allowHttp && u.protocol === "http:")) {
    throw new Error("Por seguridad, utiliza una dirección HTTPS.");
  }
  let p = u.pathname;
  for (const m of CUT_MARKERS) {
    const i = p.indexOf(m);
    if (i >= 0) p = p.slice(0, i);
  }
  p = p.replace(/\/+$/, "");
  return u.origin + p;
}

function flatten(obj, prefix, out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) {
      v.forEach((x, i) => {
        if (x !== null && typeof x === "object") flatten(x, `${key}[${i}]`, out);
        else out.append(`${key}[${i}]`, String(x));
      });
    } else if (v !== null && typeof v === "object") flatten(v, key, out);
    else if (v !== undefined && v !== null) out.append(key, String(v));
  }
  return out;
}

async function pmap(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

function friendlyLoginError(code, message) {
  switch (code) {
    case "invalidlogin": return "Usuario o contraseña incorrectos.";
    case "usernotallowed":
    case "servicenotavailable":
    case "enablewsdescription":
      return "Esta aula no permite el acceso desde aplicaciones externas (servicio móvil desactivado).";
    case "sitemaintenance": return "El aula está en mantenimiento. Prueba más tarde.";
    case "passwordisexpired":
    case "forcepasswordchangenotice":
      return "El aula te pide cambiar la contraseña. Hazlo desde la web del aula y vuelve a intentarlo.";
    case "usersuspended": return "Esta cuenta está suspendida en el aula.";
    case "loginhttpsrequired": return "El aula exige conexión segura (https). Usa el enlace con https://.";
    default: return message || "No se pudo iniciar sesión.";
  }
}

class MoodleClient {
  constructor(baseUrl, { allowHttp = false, fetchImpl } = {}) {
    this.base = normalizeUrl(baseUrl, allowHttp);
    this.token = null;
    this.skew = 0;
    this._fetch = fetchImpl || ((...a) => fetch(...a));
  }

  isSameHost(url) {
    try { return new URL(url).host === new URL(this.base).host; } catch { return false; }
  }

  // Añade el token a URLs de archivos del propio sitio (nunca a otros dominios).
  withToken(url) {
    if (!this.isSameHost(url)) throw new Error("La dirección no pertenece al aula.");
    const u = new URL(url);
    if (!u.pathname.includes("/webservice/pluginfile.php/")) {
      u.pathname = u.pathname.replace("/pluginfile.php/", "/webservice/pluginfile.php/");
    }
    u.searchParams.set("token", this.token);
    return u.toString();
  }

  async _post(path, body) {
    const res = await this._fetch(this.base + path, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      redirect: "error",   // el aula no debe redirigir estas peticiones: si lo hiciera, la contraseña/token podrían acabar en otro sitio
      signal: AbortSignal.timeout(40000)
    }).catch(e => {
      if (e && e.name !== "TimeoutError" && e.cause && /redirect/i.test(String(e.cause.message || e.cause))) throw new Error("El aula redirige a otra dirección. Usa el enlace final y completo (con https://).");
      throw e;
    });
    if (!res.ok) throw new Error(`El aula respondió con el error HTTP ${res.status}.`);
    const sd = Date.parse(res.headers && res.headers.get && res.headers.get("date"));
    if (Number.isFinite(sd)) this.skew = sd - Date.now();   // diferencia de reloj con el aula (para el cronómetro de los cuestionarios)
    const text = await res.text();
    try { return JSON.parse(text); }
    catch { throw new Error("Respuesta inesperada del aula. Comprueba que el enlace es el de Moodle."); }
  }

  async login(username, password) {
    const r = await this._post("/login/token.php", new URLSearchParams({ username, password, service: SERVICE }));
    if (r && r.token) { this.token = r.token; return; }
    const e = new Error(friendlyLoginError(r && r.errorcode, r && r.error));
    e.errorcode = r && r.errorcode;
    throw e;
  }

  async call(fn, params = {}) {
    const body = flatten(params);
    body.set("wstoken", this.token);
    body.set("wsfunction", fn);
    body.set("moodlewsrestformat", "json");
    const r = await this._post("/webservice/rest/server.php", body);
    if (r && r.exception) {
      const e = new Error(r.message || r.exception);
      e.errorcode = r.errorcode;
      throw e;
    }
    return r;
  }

  siteInfo() { return this.call("core_webservice_get_site_info"); }

  // Perfil del usuario en el aula original (descripción, ciudad, país, intereses, campos personalizados…).
  // Depende de lo que el aula deje ver: cualquier campo puede faltar.
  async userProfile(userid) {
    const r = await this.call("core_user_get_users_by_field", { field: "id", values: [userid] });
    const u = Array.isArray(r) ? r[0] : null;
    if (!u) return null;
    const clip = (v, n) => String(v == null ? "" : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, n);
    const interests = String(u.interests || "").split(",").map(x => clip(x, 40)).filter(Boolean).slice(0, 30);
    const custom = (Array.isArray(u.customfields) ? u.customfields : [])
      .map(f => ({ name: clip(f.name, 60), value: htmlToText(f.value).slice(0, 300) }))
      .filter(f => f.name && f.value).slice(0, 20);
    return {
      description: htmlToText(u.description).slice(0, 3000),
      email: clip(u.email, 120), city: clip(u.city, 80), country: clip(u.country, 4).toUpperCase(),
      institution: clip(u.institution, 120), department: clip(u.department, 120),
      lang: clip(u.lang, 10), interests, custom,
      firstaccess: Number(u.firstaccess) || 0, lastaccess: Number(u.lastaccess) || 0
    };
  }
  // Asignaturas del usuario. Otras aulas (0.8.5): algunas no ofrecen core_enrol_get_users_courses al servicio móvil, así que
  // se prueba la lista «Mis cursos» de Moodle 3.6+ (core_course_get_enrolled_courses_by_timeline_classification) con la misma forma de datos.
  async courses(userid) {
    let first;
    try {
      const r = await this.call("core_enrol_get_users_courses", { userid });
      if (Array.isArray(r)) return r;
      first = new Error("Respuesta inesperada del aula al pedir las asignaturas.");
    } catch (e) { first = e; }
    try {
      const r = await this.call("core_course_get_enrolled_courses_by_timeline_classification", { classification: "all", limit: 0 });
      return (r && Array.isArray(r.courses) ? r.courses : []).map(c => ({
        id: c.id, fullname: c.fullname, shortname: c.shortname,
        overviewfiles: typeof c.courseimage === "string" && /^https:\/\//i.test(c.courseimage) ? [{ fileurl: c.courseimage }] : [],
        progress: c.hasprogress && typeof c.progress === "number" ? c.progress : null
      }));
    } catch { throw first; }   // si tampoco así, se cuenta el error original
  }
  courseContents(courseid) { return this.call("core_course_get_contents", { courseid }); }
  assignments(courseids) { return this.call("mod_assign_get_assignments", { courseids }); }

  async submissionStatus(assignid) {
    const r = await this.call("mod_assign_get_submission_status", { assignid });
    const s = r && r.lastattempt && r.lastattempt.submission && r.lastattempt.submission.status;
    return s === "submitted" ? "submitted" : s === "draft" ? "draft" : "pending";
  }

  async teachers(courseId) {
    try {
      const users = await this.call("core_enrol_get_enrolled_users", { courseid: courseId });
      const t = users.filter(u => (u.roles || []).some(r => ["editingteacher", "teacher"].includes(r.shortname)));
      if (t.length) {
        return t.map(u => ({ id: u.id, fullname: u.fullname, pic: u.profileimageurl || u.profileimageurlsmall || "" }));
      }
    } catch { /* sin permiso para ver participantes: probamos con los contactos del curso */ }
    try {
      const r = await this.call("core_course_get_courses_by_field", { field: "id", value: courseId });
      const contacts = (r.courses && r.courses[0] && r.courses[0].contacts) || [];
      if (!contacts.length) return [];
      const users = await this.call("core_user_get_users_by_field", { field: "id", values: contacts.map(c => c.id) });
      return users.map(u => ({ id: u.id, fullname: u.fullname, pic: u.profileimageurl || "" }));
    } catch { return []; }
  }

  // Participantes del curso (si el aula no deja verlos, lanza error).
  async participants(courseId) {
    const users = await this.call("core_enrol_get_enrolled_users", { courseid: courseId });
    return (Array.isArray(users) ? users : []).map(u => ({
      id: u.id, fullname: u.fullname || "", pic: u.profileimageurl || u.profileimageurlsmall || "",
      roles: (u.roles || []).map(r => r.shortname)
    })).sort((a, b) => a.fullname.localeCompare(b.fullname, "es"));
  }

  async sendMessage(toUserId, text) {
    const r = await this.call("core_message_send_instant_messages", {
      messages: [{ touserid: toUserId, text, textformat: 0 }]
    });
    if (r && r[0] && r[0].errormessage) throw new Error(r[0].errormessage);
    return true;
  }
  sendToConversation(conversationid, text) {
    return this.call("core_message_send_messages_to_conversation", {
      conversationid, messages: [{ text, textformat: 0 }]
    });
  }
  conversations(userid, limitnum = 50) { return this.call("core_message_get_conversations", { userid, limitnum }); }
  markConversationRead(userid, conversationid) {
    return this.call("core_message_mark_all_conversation_messages_as_read", { userid, conversationid });
  }
  thread(currentuserid, convid) {
    return this.call("core_message_get_conversation_messages", { currentuserid, convid, limitnum: 60, newest: 1 });
  }
  notifications(useridto) { return this.call("message_popup_get_popup_notifications", { useridto, limit: 40 }); }

  calendar() {
    const now = Math.floor(Date.now() / 1000);
    return this.call("core_calendar_get_action_events_by_timesort", {
      timesortfrom: now - 7 * 86400, timesortto: now + 90 * 86400, limitnum: 100
    });
  }

  grades(courseid, userid) { return this.call("gradereport_user_get_grade_items", { courseid, userid }); }
}

// ---------------------------------------------------------------------------
// Sincronización completa de una cuenta.

// HTML del aula → texto plano (la interfaz solo usa textContent, esto es para que se lea bien).
const ENTITIES = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'" };
function htmlToText(html) {
  return String(html == null ? "" : html)
    .replace(/<\s*br\s*\/?>/gi, "\n").replace(/<\/(p|div|h[1-6]|tr|li)>/gi, "\n").replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      e = e.toLowerCase();
      if (ENTITIES[e] !== undefined) return ENTITIES[e];
      const code = e.startsWith("#x") ? parseInt(e.slice(2), 16) : e.startsWith("#") ? parseInt(e.slice(1), 10) : NaN;
      return Number.isFinite(code) && code > 31 && code < 0x110000 ? String.fromCodePoint(code) : m;
    })
    .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

const DOC_MODS = new Set(["resource", "folder", "imscp"]);
const TASK_MODS = new Set(["assign"]);
// Módulos con vista propia en la app (0.8.3): modname de Moodle → tipo de la interfaz.
const KIND_BY_MOD = {
  page: "page", book: "book", url: "link", glossary: "glossary", wiki: "wiki", data: "data", workshop: "workshop", lesson: "lesson",
  scorm: "scorm", h5pactivity: "h5p", survey: "survey", feedback: "feedback", bigbluebuttonbn: "meeting", zoom: "meeting"
};

function classify(modname) {
  if (DOC_MODS.has(modname)) return "doc";
  if (TASK_MODS.has(modname)) return "task";
  if (modname === "quiz") return "quiz";
  if (modname === "forum") return "forum";
  return KIND_BY_MOD[modname] || "other";
}

// Completado de una actividad (lo da core_course_get_contents). mode: 0 sin seguimiento · 1 manual · 2 automático.
function completionOf(m) {
  const d = m && m.completiondata;
  const mode = Number(m && m.completion) || 0;
  if (mode !== 1 && mode !== 2) return { mode: 0, done: false, fail: false, details: [] };
  const state = Number(d && d.state) || 0;
  const clip = (v, n) => String(v == null ? "" : v).slice(0, n);
  return {
    mode, done: state === 1 || state === 2, fail: state === 3,
    details: (Array.isArray(d && d.details) ? d.details : []).map(x => ({
      text: clip(htmlToText(x && x.rulevalue && x.rulevalue.description) || (x && x.rulename) || "", 120),
      done: Number(x && x.rulevalue && x.rulevalue.status) === 1
    })).filter(x => x.text).slice(0, 6)
  };
}

async function syncAll(client, onProgress = () => {}) {
  onProgress("Leyendo tu perfil…");
  const info = await client.siteInfo();
  onProgress("Buscando tus asignaturas…");
  const courses = await client.courses(info.userid);
  const profile = await client.userProfile(info.userid).catch(() => null); // opcional: si el aula no lo permite, se omite

  const assignByCm = {};
  if (courses.length) {
    try {
      const r = await client.assignments(courses.map(c => c.id));
      for (const c of r.courses || []) for (const a of c.assignments || []) assignByCm[a.cmid] = a;
    } catch { /* la lista de tareas es opcional */ }
  }

  let done = 0;
  const warnings = [];   // 0.8.5: avisos de lo que este aula no ha dejado leer (cada Moodle es distinto)
  const outCourses = await pmap(courses, 4, async c => {
    const [contents, teachers] = await Promise.all([
      client.courseContents(c.id).then(r => Array.isArray(r) ? r : [], e => {
        warnings.push(`No se pudo leer el contenido de «${String(c.shortname || c.fullname || c.id).slice(0, 60)}»: ${String((e && e.message) || "error").slice(0, 120)}`);
        return [];
      }),
      client.teachers(c.id)
    ]);
    const sections = [];
    for (const [idx, s] of contents.entries()) {
      const modules = [];
      for (const m of s.modules || []) {
        if (m.modname === "label" || m.uservisible === false) continue;
        const files = (m.contents || [])
          .filter(f => f.type === "file")
          .map(f => ({ filename: f.filename, fileurl: f.fileurl, filesize: f.filesize || 0, timemodified: f.timemodified || 0 }));
        const maxT = Math.max(0, ...(m.contents || []).map(f => f.timemodified || 0));
        const kind = classify(m.modname);
        const comp = completionOf(m);
        const a = assignByCm[m.id];
        modules.push({
          id: m.id,
          key: `${m.id}@${maxT}`,
          name: m.name,
          modname: m.modname,
          instance: Number(m.instance) || 0,
          kind,
          comp: comp.mode, done: comp.done, fail: comp.fail, compDetails: comp.details,
          url: m.url || "",
          files,
          linkUrl: kind === "link" ? ((m.contents && m.contents[0] && m.contents[0].fileurl) || m.url || "") : "",
          due: a ? a.duedate || 0 : 0,
          assignId: a ? a.id : 0,
          status: "pending"
        });
      }
      sections.push({
        id: s.id,
        name: (s.name && s.name.trim()) || (idx === 0 ? "General" : `Tema ${idx}`),
        modules
      });
    }
    done++;
    onProgress(`Leyendo asignaturas (${done}/${courses.length})…`);
    return {
      id: c.id,
      fullname: c.fullname,
      shortname: c.shortname,
      banner: (c.overviewfiles && c.overviewfiles[0] && c.overviewfiles[0].fileurl) || "",
      progress: typeof c.progress === "number" ? c.progress : null,
      teachers: teachers.slice(0, 3),
      isTeacher: teachers.some(t => t.id === info.userid),   // 0.8.6: habilita los informes del profesor
      sections
    };
  });

  // Estado de entrega de cada tarea (con límite de peticiones simultáneas).
  const tasks = outCourses.flatMap(c => c.sections.flatMap(s => s.modules)).filter(m => m.kind === "task" && m.assignId);
  onProgress("Comprobando entregas…");
  await pmap(tasks, 6, async t => {
    try { t.status = await client.submissionStatus(t.assignId); } catch { /* se deja como pendiente */ }
  });

  return {
    site: { name: info.sitename, url: client.base, release: String(info.release || "").slice(0, 40), moodleVersion: String(info.version || "").slice(0, 20) },
    user: { id: info.userid, fullname: info.fullname, username: info.username, pic: info.userpictureurl || "", profile },
    courses: outCourses,
    warnings: warnings.slice(0, 10),
    syncedAt: Date.now()
  };
}

module.exports = { MoodleClient, normalizeUrl, flatten, syncAll, pmap, htmlToText, completionOf, classify, KIND_BY_MOD };
