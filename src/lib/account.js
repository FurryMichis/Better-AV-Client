"use strict";
// 0.8.6 · Cuenta y navegación: editar perfil, foto y preferencias · insignias, competencias, planes de
// aprendizaje y bloques · buscar cursos y matricularse · categorías y cursos ocultos · informes del profesor.
// Solo usa la API de servicios web de Moodle (la misma que la app oficial). Sin Electron: se puede probar con Node.
// Cada aula es distinta: lo que no ofrezca (o no permita) se traduce a un error claro y la interfaz propone abrirlo en el navegador.

const { htmlToText, pmap } = require("../moodle");
const { textToHtml, uploadDraft } = require("./activities");

const num = v => Number(v) || 0;
const clip = (v, n) => String(v == null ? "" : v).slice(0, n);
const arr = v => (Array.isArray(v) ? v : []);
const toId = v => { const n = Number(v); if (!Number.isInteger(n) || n < 0) throw new Error("Identificador no válido."); return n; };
const posId = v => { const n = toId(v); if (!n) throw new Error("Identificador no válido."); return n; };
const httpsOnly = u => (/^https:\/\//i.test(String(u || "")) ? String(u) : "");
const truthy = v => v === true || v === 1 || v === "1" || v === "true";

function warn(r) {
  const w = r && Array.isArray(r.warnings) && r.warnings[0];
  if (w) throw new Error(htmlToText(w.message) || "El aula rechazó la operación.");
  return r;
}

// Errores de Moodle → mensajes claros. `needBrowser` indica que la interfaz puede ofrecer abrirlo en el navegador.
function friendly(e) {
  const code = e && e.errorcode;
  const err = new Error(
    code === "accessexception" || code === "nopermissions" || code === "requireloginerror" || code === "cannotviewprofile"
      ? "El aula no permite esto desde la app (o no tienes permiso). Prueba a hacerlo en el navegador."
      : code === "invalidrecord" || code === "invalidparameter" || code === "invalidparameterexception"
        ? "El aula no reconoce esta petición. Sincroniza y vuelve a intentarlo."
        : (e && e.message) || "No se pudo completar la acción.");
  err.needBrowser = code === "accessexception" || code === "nopermissions" || code === "requireloginerror";
  return err;
}
// Llamada que traduce el error a un mensaje comprensible.
async function call(c, fn, params) {
  try { return await c.call(fn, params); } catch (e) { throw friendly(e); }
}
// ===================================================================== PERFIL, FOTO Y PREFERENCIAS

// Campos que se pueden editar desde la app (si el aula lo permite). Se limpian y recortan antes de enviarlos.
async function updateProfile(c, me, f) {
  f = f || {};
  const user = { id: posId(me) };
  const text = (k, n) => { if (f[k] !== undefined) user[k] = clip(String(f[k]).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim(), n); };
  text("city", 120); text("institution", 120); text("department", 120);
  if (f.country !== undefined) {
    const code = String(f.country || "").trim().toUpperCase();
    if (code && !/^[A-Z]{2}$/.test(code)) throw new Error("El país debe ser un código de dos letras (ES, FR…).");
    user.country = code;
  }
  if (f.description !== undefined) { user.description = clip(f.description, 6000).trim() ? textToHtml(clip(f.description, 6000)) : ""; user.descriptionformat = 1; }
  if (f.interests !== undefined) user.interests = String(f.interests || "").split(",").map(x => x.trim().slice(0, 40)).filter(Boolean).slice(0, 30).join(", ");
  if (f.lang !== undefined) { const l = String(f.lang || "").trim().toLowerCase(); if (l && !/^[a-z]{2,3}(_[a-z]{2,4})?$/.test(l)) throw new Error("Idioma no válido."); if (l) user.lang = l; }
  if (f.timezone !== undefined) { const z = String(f.timezone || "").trim(); if (z && !/^[\w/+\-.]{1,60}$/.test(z)) throw new Error("Zona horaria no válida."); if (z) user.timezone = z; }
  if (Object.keys(user).length < 2) throw new Error("No hay nada que guardar.");
  const r = await call(c, "core_user_update_users", { users: [user] });
  warn(r);
  return true;
}

// Cambia o quita la foto de perfil. file = { name, buf } o null para quitarla.
async function setPicture(c, me, file) {
  if (!file) { warn(await call(c, "core_user_update_picture", { draftitemid: 0, delete: 1, userid: posId(me) })); return { pic: "" }; }
  const draft = await uploadDraft(c, [file]);
  const r = await call(c, "core_user_update_picture", { draftitemid: draft, delete: 0, userid: posId(me) });
  if (r && r.success === false) throw new Error(htmlToText(r.warnings && r.warnings[0] && r.warnings[0].message) || "El aula no aceptó la foto.");
  return { pic: httpsOnly(r && r.profileimageurl) };
}

// Preferencias del aula que se pueden cambiar desde la app. Los valores permitidos están fijados aquí (nunca se envía un valor libre).
const PREFS = [
  { key: "calendar_timeformat", label: "Formato de hora del calendario", values: [["0", "Por defecto del aula"], ["12", "12 horas"], ["24", "24 horas"]], def: "0" },
  { key: "calendar_startwday", label: "Primer día de la semana en el calendario", values: [["1", "Lunes"], ["0", "Domingo"], ["6", "Sábado"]], def: "1" },
  { key: "calendar_maxevents", label: "Eventos próximos que se muestran", values: [["5", "5"], ["10", "10"], ["15", "15"], ["20", "20"]], def: "10" },
  { key: "calendar_lookahead", label: "Eventos próximos: mirar hacia delante", values: [["1", "1 día"], ["7", "1 semana"], ["14", "2 semanas"], ["21", "3 semanas"], ["30", "1 mes"], ["90", "3 meses"]], def: "21" },
  { key: "message_blocknoncontacts", label: "Quién puede escribirte mensajes", values: [["0", "Cualquiera de mis cursos"], ["1", "Solo mis contactos"]], def: "0" }
];

async function prefsGet(c, me) {
  let list = [];
  try { const r = await c.call("core_user_get_user_preferences", { name: "", userid: posId(me) }); list = arr(r && r.preferences); }
  catch (e) { throw friendly(e); }
  const by = Object.fromEntries(list.map(p => [String(p.name), String(p.value == null ? "" : p.value)]));
  return PREFS.map(p => ({ key: p.key, label: p.label, values: p.values, value: p.values.some(([v]) => v === by[p.key]) ? by[p.key] : p.def }));
}

// Guarda (o borra, con value = null) una preferencia del usuario. Prueba primero la función que usa la web del aula y luego la otra.
async function setPref(c, me, name, value) {
  const uid = posId(me);
  try {
    warn(await c.call("core_user_update_user_preferences", { userid: uid, preferences: [value == null ? { type: name } : { type: name, value: String(value) }] }));
    return true;
  } catch (e1) {
    if (value == null) throw friendly(e1);
    try { const r = await c.call("core_user_set_user_preferences", { preferences: [{ name, value: String(value), userid: uid }] }); warn(r); return true; }
    catch { throw friendly(e1); }
  }
}

async function prefsSave(c, me, changes) {
  const allowed = new Map(PREFS.map(p => [p.key, p]));
  let n = 0;
  for (const ch of arr(changes).slice(0, 20)) {
    const p = allowed.get(String(ch && ch.key));
    if (!p || !p.values.some(([v]) => v === String(ch.value))) continue;   // solo claves y valores conocidos
    await setPref(c, me, p.key, String(ch.value)); n++;
  }
  return n;
}

// ===================================================================== INSIGNIAS, COMPETENCIAS, PLANES Y BLOQUES

async function badges(c, me) {
  const r = await call(c, "core_badges_get_user_badges", { userid: posId(me), courseid: 0, page: 0, perpage: 100, search: "", onlypublic: 0 });
  return arr(r && r.badges).map(b => ({
    id: num(b.id), name: clip(b.name, 160), desc: htmlToText(b.description).slice(0, 700), image: httpsOnly(b.badgeurl),
    issued: num(b.dateissued), expires: num(b.dateexpire), hash: /^[a-f0-9]{8,64}$/i.test(String(b.uniquehash || "")) ? String(b.uniquehash) : "",
    courseId: num(b.courseid), issuer: clip(b.issuername || b.issuerurl, 120)
  })).filter(b => b.id).sort((a, b) => b.issued - a.issued);
}

const PLAN_STATUS = { 0: "Borrador", 1: "Activo", 2: "Completado", 3: "En espera de revisión", 4: "En revisión" };

function mapPlan(p) {
  return {
    id: num(p.id), name: clip(p.name, 160), desc: htmlToText(p.description).slice(0, 1500),
    status: num(p.status), statusName: clip(p.statusname, 40) || PLAN_STATUS[num(p.status)] || "", due: num(p.duedate)
  };
}

async function plans(c, me) {
  const r = await call(c, "core_competency_list_user_plans", { userid: posId(me) });
  return (Array.isArray(r) ? r : arr(r && r.plans)).map(mapPlan).filter(p => p.id).sort((a, b) => (a.status === 2) - (b.status === 2) || a.name.localeCompare(b.name, "es"));
}

function mapCompetency(item) {
  const comp = item.competency || {};
  const uc = item.usercompetencyplan || item.usercompetency || item.usercompetencycourse || {};
  const prof = uc.proficiency;
  return {
    id: num(comp.id), name: clip(comp.shortname, 160), idnumber: clip(comp.idnumber, 60), desc: htmlToText(comp.description).slice(0, 800),
    rated: uc.grade != null && uc.grade !== "", grade: clip(uc.gradename || (uc.grade != null && uc.grade !== "" ? uc.grade : ""), 60),
    proficient: prof === true || prof === 1 || prof === "1" ? true : prof === false || prof === 0 || prof === "0" ? (uc.grade != null && uc.grade !== "" ? false : null) : null,
    status: clip(uc.statusname, 60)
  };
}

async function planDetail(c, planId) {
  const id = posId(planId);
  let plan = null;
  try { plan = await c.call("core_competency_read_plan", { id }); } catch { /* opcional */ }
  const r = await call(c, "core_competency_list_plan_competencies", { id });
  const comps = arr(r).map(mapCompetency).filter(x => x.id);
  return { plan: plan && plan.id ? mapPlan(plan) : null, competencies: comps };
}

// Competencias de un curso y tu nivel en cada una (si el aula las usa).
async function courseCompetencies(c, me, courseId) {
  const cid = posId(courseId);
  const r = await call(c, "core_competency_list_course_competencies", { id: cid });
  const items = arr(r).slice(0, 60);
  const out = await pmap(items, 4, async it => {
    const base = mapCompetency({ competency: it.competency });
    try {
      const s = await c.call("core_competency_get_user_competency_summary_in_course", { userid: posId(me), courseid: cid, competencyid: base.id });
      const uc = (s && s.usercompetencycourse) || (s && s.usercompetencysummary && s.usercompetencysummary.usercompetency) || null;
      if (uc) return { ...base, ...mapCompetency({ competency: it.competency, usercompetencycourse: uc }) };
    } catch { /* sin nivel: se muestra solo la competencia */ }
    return base;
  });
  return out.filter(x => x.id);
}

const BLOCK_TITLES = {
  calendar_month: "Calendario", calendar_upcoming: "Próximos eventos", timeline: "Cronología", myoverview: "Resumen de cursos", recentlyaccesseditems: "Elementos accedidos recientemente",
  recentlyaccessedcourses: "Cursos accedidos recientemente", starredcourses: "Cursos destacados", badges: "Insignias recientes", completionstatus: "Estado de finalización", news_items: "Novedades",
  online_users: "Usuarios en línea", activity_modules: "Actividades", recent_activity: "Actividad reciente", myprofile: "Mi perfil", private_files: "Archivos privados", html: "Bloque de texto",
  comments: "Comentarios", course_summary: "Resumen del curso", course_list: "Lista de cursos", site_main_menu: "Menú principal", tags: "Etiquetas", lp: "Plan de aprendizaje", navigation: "Navegación", settings: "Ajustes"
};

function mapBlocks(r) {
  return arr(r && r.blocks).filter(b => b && b.visible !== false).map(b => {
    const ct = b.contents || {};
    const title = htmlToText(ct.title).slice(0, 120) || BLOCK_TITLES[b.name] || clip(b.name, 60);
    return { id: num(b.instanceid), name: clip(b.name, 60), title, region: clip(b.region, 40), html: clip(ct.content, 60000), footer: htmlToText(ct.footer).slice(0, 300), weight: num(b.weight) };
  }).filter(b => b.html.trim() || b.footer);
}

async function dashboardBlocks(c, me) { return mapBlocks(await call(c, "core_block_get_dashboard_blocks", { userid: posId(me), returncontent: 1 })); }
async function courseBlocks(c, courseId) { return mapBlocks(await call(c, "core_block_get_course_blocks", { courseid: posId(courseId), returncontent: 1 })); }

// ===================================================================== BUSCAR CURSOS, MATRICULARSE, CATEGORÍAS Y OCULTOS

function mapCourse(x) {
  return {
    id: num(x.id), fullname: clip(x.fullname, 200), shortname: clip(x.shortname, 100),
    category: clip(x.categoryname, 120), categoryId: num(x.categoryid),
    summary: htmlToText(x.summary).slice(0, 700), banner: httpsOnly(arr(x.overviewfiles)[0] && arr(x.overviewfiles)[0].fileurl),
    teachers: arr(x.contacts).map(t => clip(t.fullname, 80)).filter(Boolean).slice(0, 4),
    methods: arr(x.enrollmentmethods).map(m => clip(m, 30)), visible: x.visible === undefined ? true : !!num(x.visible) || x.visible === true
  };
}

async function searchCourses(c, term, page) {
  term = String(term || "").trim().slice(0, 100);
  if (term.length < 2) throw new Error("Escribe al menos dos letras para buscar.");
  const p = Math.max(0, Math.min(200, Math.floor(num(page))));
  const r = await call(c, "core_course_search_courses", { criterianame: "search", criteriavalue: term, page: p, perpage: 20 });
  return { total: num(r && r.total), page: p, courses: arr(r && r.courses).map(mapCourse).filter(x => x.id) };
}

// Formas de matrícula de un curso. Solo la automática («self») se puede hacer desde la app; las demás las gestiona el profesorado.
async function enrolMethods(c, courseId) {
  const cid = posId(courseId);
  const list = arr(await call(c, "core_enrol_get_course_enrolment_methods", { courseid: cid }));
  const out = [];
  for (const m of list.slice(0, 12)) {
    const enabled = !(m.status === false || m.status === "false" || m.status === 0 || m.status === "0");
    const row = { id: num(m.id), type: clip(m.type, 30), name: clip(m.name, 100), enabled, self: m.type === "self" && enabled, needsKey: false };
    if (row.self) {
      try {
        const r = await c.call("enrol_self_get_instance_info", { instanceid: row.id });
        const info = (r && r.instanceinfo) || r || {};
        const pw = info.enrolpassword;
        row.needsKey = pw === true || pw === 1 || (typeof pw === "string" && pw !== "" && pw !== "0" && pw !== "false");
        if (info.status === false || info.status === "false") row.self = false;
      } catch { /* si no se puede saber, se deja que el aula diga si hace falta clave */ }
    }
    out.push(row);
  }
  return out;
}

async function enrolSelf(c, courseId, instanceId, key) {
  const r = await c.call("enrol_self_enrol_user", { courseid: posId(courseId), password: clip(key, 100), instanceid: posId(instanceId) }).catch(e => { throw friendly(e); });
  if (r && r.status === false) {
    const w = arr(r.warnings)[0];
    throw new Error(htmlToText(w && w.message) || "No se pudo completar la matrícula (¿clave incorrecta?).");
  }
  return true;
}

async function categories(c, parent) {
  const pid = toId(parent || 0);
  const r = await call(c, "core_course_get_categories", { criteria: [{ key: "parent", value: pid }], addsubcategories: 0 });
  return arr(r).map(x => ({
    id: num(x.id), name: clip(x.name, 160), desc: htmlToText(x.description).slice(0, 300), parent: num(x.parent),
    courses: num(x.coursecount), visible: x.visible === undefined ? true : !!num(x.visible) || x.visible === true
  })).filter(x => x.id).sort((a, b) => a.name.localeCompare(b.name, "es"));
}

// Si el aula no lista las categorías en un nivel, se deduce lo básico de una categoría concreta.
async function categoryCourses(c, categoryId) {
  const r = await call(c, "core_course_get_courses_by_field", { field: "category", value: posId(categoryId) });
  return arr(r && r.courses).map(mapCourse).filter(x => x.id).sort((a, b) => a.fullname.localeCompare(b.fullname, "es"));
}

// Cursos que has ocultado de «Mis cursos» (ajuste de tu usuario, igual que en la web del aula).
async function hiddenCourseIds(c) {
  try {
    const r = await c.call("core_course_get_enrolled_courses_by_timeline_classification", { classification: "hidden", limit: 0, offset: 0, sort: "fullname" });
    return arr(r && r.courses).map(x => num(x.id)).filter(Boolean);
  } catch (e) { throw friendly(e); }
}
async function setCourseHidden(c, me, courseId, hidden) {
  await setPref(c, me, `block_myoverview_hidden_course_${posId(courseId)}`, hidden ? "1" : null);
  return !!hidden;
}

// ===================================================================== INFORMES DEL PROFESOR

// Notas de toda la clase: columnas (elementos calificables) + una fila por persona + media por columna.
async function classGrades(c, courseId) {
  const r = await call(c, "gradereport_user_get_grade_items", { courseid: posId(courseId), userid: 0, groupid: 0 });
  const users = arr(r && r.usergrades).slice(0, 400);
  const cols = new Map();
  for (const u of users) {
    for (const it of arr(u.gradeitems).slice(0, 120)) {
      const key = num(it.id) || `${it.itemtype}:${it.itemmodule}:${it.iteminstance}:${it.itemname}`;
      if (!cols.has(key)) cols.set(key, { key: String(key), name: clip(htmlToText(it.itemname) || (it.itemtype === "course" ? "Total del curso" : it.itemtype || "Elemento"), 120), max: it.grademax != null ? num(it.grademax) : null, total: it.itemtype === "course" });
    }
  }
  const columns = [...cols.values()].slice(0, 60);
  const sums = Object.fromEntries(columns.map(k => [k.key, { n: 0, s: 0 }]));
  const rows = users.map(u => {
    const cells = {};
    for (const it of arr(u.gradeitems)) {
      const key = String(num(it.id) || `${it.itemtype}:${it.itemmodule}:${it.iteminstance}:${it.itemname}`);
      if (!sums[key]) continue;
      const text = htmlToText(it.gradeformatted).slice(0, 40);
      const raw = it.graderaw == null || it.graderaw === "" ? null : Number(it.graderaw);
      const pct = clip(htmlToText(it.percentageformatted), 20);
      cells[key] = { text: text && text !== "-" ? text : "", pct: pct && pct !== "-" ? pct : "" };
      if (raw != null && Number.isFinite(raw)) { sums[key].n++; sums[key].s += raw; }
    }
    return { id: num(u.userid), name: clip(u.userfullname, 120), cells };
  }).sort((a, b) => a.name.localeCompare(b.name, "es"));
  const avg = Object.fromEntries(columns.map(k => [k.key, sums[k.key].n ? Math.round((sums[k.key].s / sums[k.key].n) * 100) / 100 : null]));
  return { columns, rows, avg };
}

// Actividad: quién ha entrado al curso y cuándo (los que no entran desde hace tiempo, primero).
async function classActivity(c, courseId) {
  const r = await call(c, "core_enrol_get_enrolled_users", { courseid: posId(courseId) });
  const rows = arr(r).map(u => {
    const roles = arr(u.roles).map(x => String(x.shortname || ""));
    return { id: num(u.id), name: clip(u.fullname, 120), roles, student: roles.includes("student") || !roles.length, lastCourse: num(u.lastcourseaccess), lastSite: num(u.lastaccess), pic: httpsOnly(u.profileimageurlsmall || u.profileimageurl) };
  }).filter(u => u.student).slice(0, 600);
  rows.sort((a, b) => a.lastCourse - b.lastCourse || a.name.localeCompare(b.name, "es"));
  return rows;
}

async function courseAssignments(c, courseId) {
  const r = await call(c, "mod_assign_get_assignments", { courseids: [posId(courseId)] });
  const course = arr(r && r.courses)[0];
  return arr(course && course.assignments).map(a => ({ id: num(a.id), cmid: num(a.cmid), name: clip(a.name, 160), due: num(a.duedate) })).filter(a => a.id).sort((a, b) => (a.due || 9e12) - (b.due || 9e12));
}

// Entregas de una tarea: quién ha entregado, qué falta por corregir y la nota.
async function assignmentStatus(c, assignId) {
  const id = posId(assignId);
  const list = arr(await call(c, "mod_assign_list_participants", { assignid: id, groupid: 0, filter: "", skip: 0, limit: 0, onlyids: 0, includeenrolments: 0, tablesort: 0 }));
  const grades = new Map();
  try {
    const g = await c.call("mod_assign_get_grades", { assignmentids: [id] });
    for (const gr of arr(g && g.assignments && g.assignments[0] && g.assignments[0].grades)) {
      const prev = grades.get(num(gr.userid));
      if (!prev || num(gr.attemptnumber) >= prev.attempt) grades.set(num(gr.userid), { attempt: num(gr.attemptnumber), grade: gr.grade == null || gr.grade === "" || Number(gr.grade) < 0 ? "" : String(gr.grade) });
    }
  } catch { /* las notas son opcionales */ }
  const rows = list.slice(0, 600).map(p => ({
    id: num(p.id), name: clip(p.fullname, 120), submitted: truthy(p.submitted), needsGrading: truthy(p.requiregrading), extension: truthy(p.grantedextension),
    grade: (grades.get(num(p.id)) || {}).grade || ""
  })).sort((a, b) => a.name.localeCompare(b.name, "es"));
  return { total: rows.length, submitted: rows.filter(r => r.submitted).length, needsGrading: rows.filter(r => r.needsGrading).length, rows };
}

// CSV seguro para Excel: BOM, separador «;» y sin fórmulas (los textos que empiezan por = + - @ llevan una comilla delante).
function toCsv(rows) {
  const cell = v => {
    let s = String(v == null ? "" : v).replace(/\r?\n/g, " ");
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[";]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "﻿" + arr(rows).slice(0, 5000).map(r => arr(r).slice(0, 200).map(cell).join(";")).join("\r\n") + "\r\n";
}

module.exports = {
  friendly, PREFS,
  updateProfile, setPicture, prefsGet, prefsSave, setPref,
  badges, plans, planDetail, courseCompetencies, dashboardBlocks, courseBlocks,
  searchCourses, enrolMethods, enrolSelf, categories, categoryCourses, hiddenCourseIds, setCourseHidden,
  classGrades, classActivity, courseAssignments, assignmentStatus, toCsv
};
