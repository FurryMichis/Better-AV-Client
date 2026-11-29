"use strict";
// 0.8.6 · Cuenta y navegación (interfaz): editar perfil, foto y preferencias · insignias,
// competencias, planes de aprendizaje y bloques · buscar cursos y matricularse · categorías y cursos ocultos · informes del profesor.
// Se carga después de social.js y usa sus utilidades (h, clear, api, notify, chip, avatar, empty, pageTitle, actDialog, actBusy, smallBtn…).
// Todo lo que viene del aula se pone con textContent (h) o pasa por mqSanitize; nunca con innerHTML.

const siteUrl = () => state.data.site.url;
const accId = () => state.accountId;
const openInBrowser = path => api("openExternal", `${siteUrl()}${path}`).catch(e => notify(e.message));

const tabsBar = (items, current, onPick) => h("div", { class: "course-tabs", role: "tablist" },
  items.map(([key, text]) => h("button", { class: current === key ? "on" : "", type: "button", role: "tab", text, onclick: () => onPick(key) })));
const loadingBox = () => h("div", { class: "muted pad", text: "Cargando…" });
const errorBox = (e, browserPath, label) => h("div", { class: "empty-panel" }, h("div", { class: "empty-icon", text: "!" }), h("h2", { text: "No disponible" }),
  h("p", { text: (e && e.message) || String(e) }),
  browserPath ? h("button", { class: "secondary", type: "button", text: label || "Abrir en el navegador", onclick: () => openInBrowser(browserPath) }) : null);

// Rellena `box` con lo que devuelva `load()` (nodo o lista de nodos); si el usuario cambia de pantalla mientras carga, no pisa nada.
async function fillBox(box, load, browserPath) {
  const tok = box._tok = (box._tok || 0) + 1;
  clear(box).append(loadingBox());
  try {
    const out = await load();
    if (box._tok !== tok || !box.isConnected) return;
    clear(box).append(...[].concat(out).filter(Boolean));
    return true;
  } catch (e) {
    if (box._tok !== tok || !box.isConnected) return false;
    clear(box).append(errorBox(e, browserPath));
    return false;
  }
}

const courseSelect = (courses, current, onPick, label = "Curso") => {
  const sel = h("select", { "aria-label": label }, courses.map(c => h("option", { value: String(c.id), text: wf(c.fullname), selected: c.id === current ? "" : null })));
  sel.addEventListener("change", () => onPick(Number(sel.value)));
  return sel;
};
const agoText2 = ts => {
  if (!ts) return "Nunca";
  const d = Math.floor((Date.now() / 1000 - ts) / 86400);
  return d <= 0 ? "Hoy" : d === 1 ? "Ayer" : d < 60 ? `Hace ${d} días` : d < 700 ? `Hace ${Math.round(d / 30)} meses` : `Hace ${Math.round(d / 365)} años`;
};

// ====================================================================== PERFIL: editar, foto y preferencias

let COUNTRY_LIST = null;
function countryList() {
  if (COUNTRY_LIST) return COUNTRY_LIST;
  try {
    const dn = new Intl.DisplayNames(["es"], { type: "region" }), out = [];
    for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) {
      const code = String.fromCharCode(a, b), n = dn.of(code);
      if (n && n !== code && !/desconocid/i.test(n)) out.push([code, n]);
    }
    COUNTRY_LIST = out.sort((x, y) => x[1].localeCompare(y[1], "es"));
  } catch { COUNTRY_LIST = [["ES", "España"]]; }
  return COUNTRY_LIST;
}
const LANGS = [["", "Sin cambios"], ["es", "Español"], ["gl", "Galego"], ["ca", "Català"], ["eu", "Euskara"], ["en", "English"], ["fr", "Français"], ["pt", "Português"], ["de", "Deutsch"], ["it", "Italiano"]];

function refreshMyAvatar() {
  const u = state.data.user, av = $("#inst-avatar");
  av.style.backgroundImage = ""; av.textContent = initials(u.fullname);
  loadImage(av, u.pic, (e, img) => { e.style.backgroundImage = `url("${img}")`; e.style.backgroundSize = "cover"; e.textContent = ""; });
}

function openProfileEditor() {
  const u = state.data.user, p = u.profile || {};
  const ctl = actDialog("PERFIL", "Editar perfil");
  const text = (v, max, ph) => { const i = h("input", { maxlength: String(max), placeholder: ph || "" }); i.value = v || ""; return i; };
  const desc = h("textarea", { rows: "5", maxlength: "6000", placeholder: "Cuéntanos algo sobre ti…", "aria-label": "Descripción" }); desc.value = p.description || "";
  const city = text(p.city, 120, "Ciudad"), inst = text(p.institution, 120, "Centro o institución"), dept = text(p.department, 120, "Departamento"), interests = text((p.interests || []).join(", "), 600, "música, ajedrez, programación…");
  const country = h("select", { "aria-label": "País" }, [h("option", { value: "", text: "—" }), ...countryList().map(([c, n]) => h("option", { value: c, text: n, selected: c === p.country ? "" : null }))]);
  const lang = h("select", { "aria-label": "Idioma" }, LANGS.map(([v, l]) => h("option", { value: v, text: l, selected: v === "" ? "" : null })));
  const err = h("div", { class: "form-error", hidden: "" });
  const web = h("button", { class: "secondary", type: "button", text: "Abrir el editor del aula", hidden: "", onclick: () => openInBrowser("/user/edit.php") });
  const save = h("button", { class: "primary", type: "button", text: "Guardar", onclick: () => actBusy(save, async () => {
    err.hidden = true; web.hidden = true;
    const changes = {};
    if (desc.value.trim() !== (p.description || "").trim()) changes.description = desc.value;
    if (city.value.trim() !== (p.city || "")) changes.city = city.value;
    if (inst.value.trim() !== (p.institution || "")) changes.institution = inst.value;
    if (dept.value.trim() !== (p.department || "")) changes.department = dept.value;
    if (country.value !== (p.country || "")) changes.country = country.value;
    if (interests.value.trim() !== (p.interests || []).join(", ")) changes.interests = interests.value;
    if (lang.value) changes.lang = lang.value;
    if (!Object.keys(changes).length) { notify("No hay cambios que guardar."); return; }
    try {
      await api("profileSave", accId(), changes);
      const np = { ...(u.profile || {}) };
      if ("description" in changes) np.description = changes.description.trim();
      if ("city" in changes) np.city = changes.city.trim();
      if ("institution" in changes) np.institution = changes.institution.trim();
      if ("department" in changes) np.department = changes.department.trim();
      if ("country" in changes) np.country = changes.country;
      if ("interests" in changes) np.interests = changes.interests.split(",").map(x => x.trim()).filter(Boolean);
      u.profile = np;
      ctl.dlg.close(); notify("Perfil guardado en tu aula."); if (state.view === "profile") setIView("profile");
    } catch (e) {
      err.textContent = `${e.message} Muchas aulas solo dejan editar el perfil desde la web.`; err.hidden = false; web.hidden = false;
    }
  }) });
  ctl.body.append(
    h("div", { class: "form-hint", text: "Los cambios se guardan en tu aula virtual original. Si tu aula no permite editar el perfil desde aplicaciones, podrás abrir su editor en el navegador." }),
    h("label", { class: "act-field" }, "Sobre mí", desc),
    h("div", { class: "act-row2" }, h("label", { class: "act-field" }, "Ciudad", city), h("label", { class: "act-field" }, "País", country)),
    h("div", { class: "act-row2" }, h("label", { class: "act-field" }, "Centro / institución", inst), h("label", { class: "act-field" }, "Departamento", dept)),
    h("label", { class: "act-field" }, "Intereses (separados por comas)", interests),
    h("label", { class: "act-field" }, "Idioma del aula", lang),
    err,
    h("div", { class: "dialog-actions" }, web, h("button", { class: "secondary", type: "button", text: "Cancelar", onclick: () => ctl.dlg.close() }), save));
}

async function changePicture() {
  const r = await api("pickPicture", accId());
  if (!r) return;   // cancelado
  if (r.pic) state.data.user.pic = r.pic;
  refreshMyAvatar(); notify("Foto de perfil actualizada."); if (state.view === "profile") setIView("profile");
}
async function removePicture() {
  if (!confirm("¿Quitar tu foto de perfil del aula?")) return;
  await api("removePicture", accId());
  state.data.user.pic = ""; refreshMyAvatar(); notify("Foto quitada."); if (state.view === "profile") setIView("profile");
}

function openPreferences() {
  const ctl = actDialog("CUENTA", "Preferencias del aula");
  const box = h("div"); ctl.body.append(box);
  fillBox(box, async () => {
    const list = await api("prefsGet", accId());
    const sels = list.map(p => [p, h("select", { "aria-label": p.label }, p.values.map(([v, l]) => h("option", { value: v, text: l, selected: v === p.value ? "" : null })))]);
    const save = h("button", { class: "primary", type: "button", text: "Guardar preferencias", onclick: () => actBusy(save, async () => {
      const changes = sels.filter(([p, s]) => s.value !== p.value).map(([p, s]) => ({ key: p.key, value: s.value }));
      if (!changes.length) { notify("No hay cambios que guardar."); return; }
      const n = await api("prefsSave", accId(), changes);
      for (const [p, s] of sels) p.value = s.value;
      notify(`${n} ${n === 1 ? "preferencia guardada" : "preferencias guardadas"}.`);
    }) });
    return [
      h("div", { class: "form-hint", text: "Estas preferencias se guardan en tu aula virtual original (igual que en «Preferencias» de la web)." }),
      ...sels.map(([p, s]) => h("label", { class: "act-field" }, p.label, s)),
      h("div", { class: "dialog-actions" },
        h("button", { class: "secondary", type: "button", text: "Avisos…", onclick: () => { ctl.dlg.close(); openNotifPrefs(); } }),
        h("button", { class: "secondary", type: "button", text: "Más en el navegador", onclick: () => openInBrowser("/user/preferences.php") }),
        save)
    ];
  }, "/user/preferences.php");
}

// Botones que se añaden al final de la pantalla «Perfil».
function profileAccountActions() {
  return h("div", { class: "profile-section" }, h("h3", { text: "EDITAR" }),
    h("div", { class: "row-actions wrap" },
      h("button", { class: "primary", type: "button", text: "✎ Editar perfil", onclick: openProfileEditor }),
      smallBtn("Cambiar foto", changePicture, "secondary"),
      smallBtn("Quitar foto", removePicture, "secondary"),
      h("button", { class: "secondary small", type: "button", text: "⚙ Preferencias del aula", onclick: openPreferences })));
}

// ====================================================================== LOGROS: insignias, competencias y planes de aprendizaje

async function renderAchievements(root) {
  if (!state.achTab) state.achTab = "badges";
  root.append(pageTitle("TUS LOGROS", "Logros", "Insignias, competencias y planes de aprendizaje de tu aula."),
    tabsBar([["badges", "Insignias"], ["competencies", "Competencias"], ["plans", "Plan de aprendizaje"]], state.achTab, k => { state.achTab = k; setIView("achievements"); }));
  const box = h("div"); root.append(box);
  if (state.achTab === "badges") return fillBox(box, badgesPanel, "/badges/mybadges.php");
  if (state.achTab === "competencies") return competenciesPanel(box);
  return fillBox(box, plansPanel, "/admin/tool/lp/plans.php");
}

async function badgesPanel() {
  const list = await api("badges", accId());
  if (!list.length) return empty("✪", "Sin insignias todavía", "Cuando consigas insignias en tus cursos aparecerán aquí.");
  const grid = h("div", { class: "badge-grid" });
  for (const b of list) {
    const img = h("div", { class: "badge-img", role: "img", "aria-label": b.name });
    loadImage(img, b.image, (e, d) => { e.style.backgroundImage = `url("${d}")`; });
    grid.append(h("button", { class: "badge-card", type: "button", onclick: () => openBadge(b) }, img, h("b", { text: wf(b.name) }),
      h("span", { class: "muted", text: b.issued ? `Conseguida el ${fmtWhen(b.issued)}` : "" })));
  }
  return [h("div", { class: "muted pad", text: `${list.length} ${list.length === 1 ? "insignia" : "insignias"}` }), grid];
}
function openBadge(b) {
  const ctl = actDialog("INSIGNIA", wf(b.name));
  const img = h("div", { class: "badge-img big" }); loadImage(img, b.image, (e, d) => { e.style.backgroundImage = `url("${d}")`; });
  ctl.body.append(h("div", { class: "badge-detail" }, img, h("div", {},
    b.desc ? actText(wf(b.desc)) : h("div", { class: "muted", text: "Sin descripción." }),
    h("div", { class: "act-chips" }, b.issued ? chip(`Conseguida: ${fmtWhen(b.issued)}`) : null, b.expires ? chip(`Caduca: ${fmtWhen(b.expires)}`, "warn") : null))));
  ctl.body.append(h("div", { class: "dialog-actions" },
    b.hash ? h("button", { class: "secondary", type: "button", text: "Ver en el aula", onclick: () => openInBrowser(`/badges/badge.php?hash=${b.hash}`) }) : null,
    h("button", { class: "primary", type: "button", text: "Cerrar", onclick: () => ctl.dlg.close() })));
}

const profChip = c => c.proficient === true ? chip("Competente", "ok") : c.proficient === false ? chip("Aún no competente", "warn") : c.rated ? chip("Valorada") : chip("Sin valorar");
function competencyRows(list) {
  if (!list.length) return empty("◎", "Sin competencias", "No hay competencias para mostrar.");
  const box = h("div", { class: "item-list" });
  for (const c of list) {
    box.append(h("details", { class: "comp-row" }, h("summary", {},
      h("span", { class: "item-main" }, h("b", { text: wf(c.name) }), h("span", { class: "muted", text: [c.grade && `Nivel: ${c.grade}`, c.idnumber].filter(Boolean).join(" · ") })), profChip(c)),
      c.desc ? h("div", { class: "comp-desc", text: wf(c.desc) }) : h("div", { class: "comp-desc muted", text: "Sin descripción." })));
  }
  return box;
}
function competenciesPanel(box) {
  const courses = state.data.courses;
  if (!courses.length) { clear(box).append(empty("◎", "Sin cursos", "No hay cursos en los que mirar competencias.")); return; }
  if (!courses.some(c => c.id === state.achCourse)) state.achCourse = courses[0].id;
  const out = h("div");
  const pick = courseSelect(courses, state.achCourse, id => { state.achCourse = id; load(); });
  clear(box).append(h("div", { class: "msg-toolbar" }, pick), out);
  const load = () => fillBox(out, async () => competencyRows(await api("courseCompetencies", accId(), state.achCourse)), "/admin/tool/lp/plans.php");
  load();
}

async function plansPanel() {
  const list = await api("plans", accId());
  if (!list.length) return empty("☰", "Sin planes de aprendizaje", "Tu centro no te ha asignado ningún plan de aprendizaje.");
  const box = h("div");
  for (const p of list) {
    const body = h("div", { class: "plan-body" });
    let loaded = false;
    const det = h("details", { class: "group" }, h("summary", {}, h("span", { class: "g-icon", text: "☰" }), h("b", { text: wf(p.name) }),
      chip(p.statusName || "Plan", p.status === 2 ? "ok" : p.status === 1 ? "new" : ""), p.due ? h("span", { class: "g-count", text: `Hasta ${fmtWhen(p.due)}` }) : null), body);
    det.addEventListener("toggle", () => {
      if (!det.open || loaded) return;
      loaded = true;
      fillBox(body, async () => {
        const d = await api("planDetail", accId(), p.id);
        return [p.desc ? h("p", { class: "comp-desc", text: wf(p.desc) }) : null, competencyRows(d.competencies)];
      }, "/admin/tool/lp/plans.php").then(ok => { if (!ok) loaded = false; });   // si falla, se puede volver a intentar al reabrir
    });
    box.append(det);
  }
  return box;
}

// ====================================================================== PANEL: bloques del aula

async function renderPanel(root) {
  if (!state.panelTab) state.panelTab = "dash";
  root.append(pageTitle("TU PANEL", "Panel", "Los bloques de tu página de inicio del aula y de tus cursos."),
    tabsBar([["dash", "Mi panel"], ["course", "Bloques de un curso"]], state.panelTab, k => { state.panelTab = k; setIView("panel"); }));
  const box = h("div"); root.append(box);
  if (state.panelTab === "dash") return fillBox(box, async () => blocksList(await api("dashBlocks", accId())), "/my/");
  const courses = state.data.courses;
  if (!courses.length) { box.append(empty("▦", "Sin cursos", "No hay cursos.")); return; }
  if (!courses.some(c => c.id === state.panelCourse)) state.panelCourse = courses[0].id;
  const out = h("div");
  const load = () => fillBox(out, async () => blocksList(await api("courseBlocks", accId(), state.panelCourse)), `/course/view.php?id=${state.panelCourse}`);
  box.append(h("div", { class: "msg-toolbar" }, courseSelect(courses, state.panelCourse, id => { state.panelCourse = id; load(); })), out);
  load();
}
function blocksList(blocks) {
  if (!blocks.length) return empty("▦", "Sin bloques", "El aula no muestra bloques con contenido aquí.");
  const grid = h("div", { class: "block-grid" });
  for (const b of blocks) {
    grid.append(h("div", { class: "profile-section block-card" }, h("h3", { text: wf(b.title).toUpperCase() }),
      b.html.trim() ? modRich(b.html) : null, b.footer ? h("div", { class: "muted", text: b.footer }) : null));
  }
  return grid;
}

// ====================================================================== BUSCAR CURSOS, MATRICULARSE Y CATEGORÍAS

const isEnrolled = id => state.data.courses.some(c => c.id === id);

function courseResultCard(c) {
  const banner = h("div", { class: "course-card-banner" });
  loadImage(banner, c.banner, (e, d) => { e.style.backgroundImage = `url("${d}")`; });
  const enrolled = isEnrolled(c.id);
  return h("button", { class: "course-card", type: "button", onclick: () => openCourseInfo(c) }, banner,
    h("div", { class: "course-card-body" },
      h("h3", { text: wf(c.fullname) }),
      h("div", { class: "muted", text: [c.category, c.teachers.slice(0, 2).map(wf).join(", ")].filter(Boolean).join(" · ") || c.shortname }),
      c.summary ? h("div", { class: "muted course-sum", text: wf(c.summary.slice(0, 160)) }) : null,
      h("div", { class: "act-chips" }, enrolled ? chip("Matriculado", "ok") : null, c.visible === false ? chip("Oculto", "warn") : null)));
}

async function renderCatalog(root) {
  if (!state.catTab) state.catTab = "search";
  root.append(pageTitle("DESCUBRIR", "Buscar cursos", "Busca cursos de tu aula, explóralos por categorías y matricúlate."),
    tabsBar([["search", "Buscar"], ["categories", "Categorías"]], state.catTab, k => { state.catTab = k; setIView("catalog"); }));
  const box = h("div"); root.append(box);
  if (state.catTab === "categories") return categoriesPanel(box);
  const q = h("input", { type: "search", placeholder: "Nombre del curso, tema, profesor…", maxlength: "100", "aria-label": "Buscar cursos" });
  q.value = state.catQuery || "";
  const results = h("div");
  const go = async (page = 0) => {
    const term = q.value.trim();
    if (term.length < 2) { notify("Escribe al menos dos letras."); return; }
    state.catQuery = term;
    await fillBox(results, async () => {
      const r = await api("searchCourses", accId(), term, page);
      if (!r.courses.length) return empty("⌕", "Sin resultados", "Prueba con otra palabra. Algunas aulas solo muestran los cursos abiertos a la matrícula.");
      const grid = h("div", { class: "course-grid" }, r.courses.map(courseResultCard));
      const pages = Math.ceil(r.total / 20);
      return [h("div", { class: "muted pad", text: `${r.total} ${r.total === 1 ? "curso" : "cursos"} encontrados` }), grid,
        pages > 1 ? h("div", { class: "row-actions pad" },
          h("button", { class: "secondary small", type: "button", text: "← Anterior", disabled: page === 0 ? "" : null, onclick: () => go(page - 1) }),
          h("span", { class: "muted", text: `Página ${page + 1} de ${pages}` }),
          h("button", { class: "secondary small", type: "button", text: "Siguiente →", disabled: page + 1 >= pages ? "" : null, onclick: () => go(page + 1) })) : null];
    }, "/course/index.php");
  };
  q.addEventListener("keydown", e => { if (e.key === "Enter") go(0); });
  box.append(h("div", { class: "msg-toolbar" }, q, h("button", { class: "primary small", type: "button", text: "Buscar", onclick: () => go(0) })), results);
  if (state.catQuery) go(0);
}

function categoriesPanel(box) {
  if (!state.catStack) state.catStack = [{ id: 0, name: "Todas las categorías" }];
  const out = h("div"); box.append(out);
  const show = () => fillBox(out, async () => {
    const here = state.catStack[state.catStack.length - 1];
    const crumbs = h("div", { class: "priv-crumbs" });
    state.catStack.forEach((c, i) => {
      if (i) crumbs.append(h("span", { class: "muted", text: " / " }));
      crumbs.append(h("button", { class: "back-link", type: "button", text: wf(c.name), onclick: () => { state.catStack = state.catStack.slice(0, i + 1); show(); } }));
    });
    const [cats, courses] = await Promise.all([
      api("categories", accId(), here.id).catch(e => { if (here.id === 0) throw e; return []; }),
      here.id ? api("categoryCourses", accId(), here.id).catch(() => []) : Promise.resolve([])
    ]);
    const parts = [crumbs];
    if (cats.length) {
      const list = h("div", { class: "item-list" });
      for (const c of cats) list.append(h("button", { class: "item", type: "button", onclick: () => { state.catStack.push({ id: c.id, name: c.name }); show(); } },
        h("span", { class: "item-icon", text: "▣" }),
        h("span", { class: "item-main" }, h("b", { text: wf(c.name) }), c.desc ? h("span", { class: "muted", text: wf(c.desc.slice(0, 120)) }) : null),
        c.visible === false ? chip("Oculta", "warn") : null, chip(`${c.courses} ${c.courses === 1 ? "curso" : "cursos"}`)));
      parts.push(list);
    }
    if (courses.length) parts.push(h("h3", { class: "day-head", text: `Cursos de esta categoría (${courses.length})` }), h("div", { class: "course-grid" }, courses.map(courseResultCard)));
    if (!cats.length && !courses.length) parts.push(empty("▣", "Nada que mostrar", "Esta categoría no tiene subcategorías ni cursos visibles para ti."));
    return parts;
  }, "/course/index.php");
  show();
}

function openCourseInfo(c) {
  const ctl = actDialog("CURSO", wf(c.fullname));
  const enrolled = isEnrolled(c.id);
  ctl.body.append(h("div", { class: "act-chips" }, c.category ? chip(c.category) : null, c.shortname ? chip(c.shortname) : null, enrolled ? chip("Ya estás matriculado", "ok") : null, c.visible === false ? chip("Oculto", "warn") : null));
  if (c.teachers.length) ctl.body.append(h("div", { class: "muted", text: `Profesorado: ${c.teachers.map(wf).join(", ")}` }));
  ctl.body.append(c.summary ? actText(wf(c.summary)) : h("div", { class: "muted", text: "Este curso no tiene descripción." }));
  const area = h("div", { class: "act-sec" }); ctl.body.append(area);
  const closeBtn = () => h("button", { class: "secondary", type: "button", text: "Cerrar", onclick: () => ctl.dlg.close() });
  if (enrolled) {
    area.append(h("div", { class: "dialog-actions" }, closeBtn(),
      h("button", { class: "primary", type: "button", text: "Ir al curso", onclick: () => { ctl.dlg.close(); state.courseId = c.id; state.sectionId = null; setIView("courses"); } })));
    return;
  }
  fillBox(area, async () => {
    const methods = await api("enrolMethods", accId(), c.id);
    const self = methods.filter(m => m.self);
    const others = methods.filter(m => m.enabled && !m.self && m.type !== "guest").map(m => m.name || m.type);
    const parts = [];
    if (self.length) {
      for (const m of self) {
        const key = h("input", { type: "password", autocomplete: "off", maxlength: "100", placeholder: m.needsKey ? "Clave de matrícula (obligatoria)" : "Clave de matrícula (si te la han dado)", "aria-label": "Clave de matrícula" });
        const err = h("div", { class: "form-error", hidden: "" });
        const go = h("button", { class: "primary", type: "button", text: "Matricularme", onclick: () => actBusy(go, async () => {
          err.hidden = true;
          if (m.needsKey && !key.value) { err.textContent = "Este curso pide una clave de matrícula."; err.hidden = false; return; }
          try { await api("enrolSelf", accId(), c.id, m.id, key.value); }
          catch (e) { err.textContent = e.message; err.hidden = false; return; }
          ctl.dlg.close(); notify("¡Matriculado! Actualizando tus cursos…"); $("#sync-btn").click();
        }) });
        parts.push(h("div", { class: "enrol-box" }, h("b", { text: m.name || "Matrícula automática" }), key, err, h("div", { class: "dialog-actions" }, closeBtn(), go)));
      }
    } else {
      parts.push(h("div", { class: "form-hint", text: others.length
        ? `Este curso no admite la matrícula automática (${others.join(", ")}). Pide al profesorado que te matricule.`
        : "Este curso no admite la matrícula automática. Pide al profesorado que te matricule." }),
      h("div", { class: "dialog-actions" }, closeBtn(), h("button", { class: "secondary", type: "button", text: "Abrir en el aula", onclick: () => openInBrowser(`/course/view.php?id=${c.id}`) })));
    }
    return parts;
  }, `/course/view.php?id=${c.id}`);
}

// ====================================================================== CURSOS OCULTOS (Mis cursos)

async function loadHiddenCourses() {
  if (state.hiddenLoaded) return state.hidden;
  try { state.hidden = new Set(await api("hiddenCourses", accId())); state.hiddenOk = true; }
  catch { state.hidden = new Set(); state.hiddenOk = false; }
  state.hiddenLoaded = true;
  return state.hidden;
}
async function toggleHidden(c) {
  const hide = !state.hidden.has(c.id);
  await api("setHidden", accId(), c.id, hide);
  if (hide) state.hidden.add(c.id); else state.hidden.delete(c.id);
}

// ====================================================================== INFORMES DEL PROFESOR

const csvDownload = (name, rows) => api("saveCsv", name, rows).then(ok => ok && notify("Informe guardado.")).catch(e => notify(e.message));

async function renderReports(root) {
  root.append(pageTitle("PROFESORADO", "Informes", "Calificaciones de toda la clase, actividad del alumnado y entregas de tareas."));
  const all = state.data.courses;
  const teaching = all.filter(c => c.isTeacher);
  if (!all.length) { root.append(empty("☰", "Sin cursos", "No hay cursos.")); return; }
  const courses = state.reportsAll || !teaching.length ? all : teaching;
  if (!teaching.length && !state.reportsAll) state.reportsAll = true;
  if (!courses.some(c => c.id === state.repCourse)) state.repCourse = courses[0].id;
  if (!state.repTab) state.repTab = "grades";
  const body = h("div");
  const pick = courseSelect(courses, state.repCourse, id => { state.repCourse = id; draw(); });
  const toggle = teaching.length && teaching.length < all.length
    ? h("button", { class: "secondary small", type: "button", text: state.reportsAll ? "Solo mis cursos como profesor" : "Mostrar todos los cursos", onclick: () => { state.reportsAll = !state.reportsAll; setIView("reports"); } }) : null;
  if (!teaching.length) root.append(h("div", { class: "form-hint", text: "No se ha detectado que seas profesor en ningún curso. Puedes probar igualmente: si el aula no te da permiso, te lo dirá." }));
  root.append(h("div", { class: "msg-toolbar" }, pick, toggle),
    tabsBar([["grades", "Calificaciones"], ["activity", "Actividad"], ["assign", "Entregas"]], state.repTab, k => { state.repTab = k; setIView("reports"); }), body);
  function draw() {
    const id = state.repCourse, course = all.find(c => c.id === id);
    const web = `/grade/report/grader/index.php?id=${id}`;
    if (state.repTab === "activity") return fillBox(body, () => activityReport(course), `/report/outline/index.php?id=${id}`);
    if (state.repTab === "assign") return fillBox(body, () => assignReport(course), `/mod/assign/index.php?id=${id}`);
    return fillBox(body, () => gradesReport(course), web);
  }
  draw();
}

function tableOf(head, rows, cls = "") {
  return h("div", { class: "rep-wrap" }, h("table", { class: `rep-table ${cls}` },
    h("thead", {}, h("tr", {}, head.map((t, i) => h("th", { text: t, scope: "col", class: i === 0 ? "sticky" : "" })))),
    h("tbody", {}, rows)));
}

async function gradesReport(course) {
  const r = await api("classGrades", accId(), course.id);
  if (!r.rows.length) return empty("★", "Sin calificaciones", "Este curso todavía no tiene notas para mostrar.");
  const head = ["Alumno/a", ...r.columns.map(c => c.name)];
  const rows = r.rows.map(u => h("tr", {}, h("th", { scope: "row", class: "sticky", text: wf(u.name) }),
    r.columns.map(c => { const cell = u.cells[c.key] || { text: "", pct: "" }; return h("td", { class: c.total ? "tot" : "", title: cell.pct || "", text: cell.text || "–" }); })));
  rows.push(h("tr", { class: "avg" }, h("th", { scope: "row", class: "sticky", text: "Media de la clase" }), r.columns.map(c => h("td", { class: c.total ? "tot" : "", text: r.avg[c.key] == null ? "–" : String(r.avg[c.key]) }))));
  const csv = [["Alumno/a", ...r.columns.map(c => c.name)], ...r.rows.map(u => [u.name, ...r.columns.map(c => (u.cells[c.key] || {}).text || "")]), ["Media de la clase", ...r.columns.map(c => r.avg[c.key] == null ? "" : r.avg[c.key])]];
  return [h("div", { class: "msg-toolbar" }, h("span", { class: "muted", text: `${r.rows.length} alumnos · ${r.columns.length} elementos` }),
    h("button", { class: "secondary small", type: "button", text: "⇩ Exportar CSV", onclick: () => csvDownload(`Calificaciones ${course.shortname || course.fullname}`, csv) })),
    tableOf(head, rows)];
}

async function activityReport(course) {
  const rows = await api("classActivity", accId(), course.id);
  if (!rows.length) return empty("☰", "Sin alumnado", "El aula no muestra participantes con rol de alumno en este curso.");
  const week = Date.now() / 1000 - 7 * 86400, inactive = rows.filter(u => !u.lastCourse || u.lastCourse < week).length;
  const csv = [["Alumno/a", "Último acceso al curso", "Último acceso al aula"], ...rows.map(u => [u.name, u.lastCourse ? fmtWhen(u.lastCourse) : "Nunca", u.lastSite ? fmtWhen(u.lastSite) : "Nunca"])];
  const list = h("div", { class: "item-list" });
  for (const u of rows) {
    const stale = !u.lastCourse || u.lastCourse < week;
    list.append(h("div", { class: "friend-row" }, avatar(u.pic, u.name, "sm"),
      h("span", { class: "item-main" }, h("b", { text: wf(u.name) }), h("span", { class: "muted", text: `Aula: ${agoText2(u.lastSite)}` })),
      chip(`Curso: ${agoText2(u.lastCourse)}`, !u.lastCourse ? "bad" : stale ? "warn" : "ok")));
  }
  return [h("div", { class: "stat-grid" },
    h("div", { class: "stat" }, h("b", { text: String(rows.length) }), h("span", { class: "muted", text: "alumnos" })),
    h("div", { class: "stat" }, h("b", { text: String(inactive) }), h("span", { class: "muted", text: "sin entrar en 7 días" }))),
  h("div", { class: "msg-toolbar mt-14" }, h("span", { class: "muted", text: "Los que llevan más tiempo sin entrar salen primero." }),
    h("button", { class: "secondary small", type: "button", text: "⇩ Exportar CSV", onclick: () => csvDownload(`Actividad ${course.shortname || course.fullname}`, csv) })), list];
}

async function assignReport(course) {
  const tasks = await api("courseAssignments", accId(), course.id);
  if (!tasks.length) return empty("✎", "Sin tareas", "Este curso no tiene tareas.");
  if (!tasks.some(t => t.id === state.repAssign)) state.repAssign = tasks[0].id;
  const out = h("div");
  const sel = h("select", { "aria-label": "Tarea" }, tasks.map(t => h("option", { value: String(t.id), text: `${wf(t.name)}${t.due ? ` · ${fmtDate(t.due)}` : ""}`, selected: t.id === state.repAssign ? "" : null })));
  const load = () => fillBox(out, async () => {
    const t = tasks.find(x => x.id === state.repAssign), r = await api("assignStatus", accId(), t.id);
    if (!r.rows.length) return empty("✎", "Sin participantes", "El aula no devolvió alumnado para esta tarea.");
    const csv = [["Alumno/a", "Entregada", "Pendiente de corregir", "Prórroga", "Nota"], ...r.rows.map(u => [u.name, u.submitted ? "Sí" : "No", u.needsGrading ? "Sí" : "No", u.extension ? "Sí" : "No", u.grade])];
    const rows = r.rows.map(u => h("tr", {}, h("th", { scope: "row", class: "sticky", text: wf(u.name) }),
      h("td", {}, u.submitted ? chip(u.needsGrading ? "Por corregir" : "Entregada", u.needsGrading ? "warn" : "ok") : chip("Sin entregar", "bad")),
      h("td", { text: u.extension ? "Sí" : "" }), h("td", { text: u.grade || "–" })));
    return [h("div", { class: "stat-grid" },
      h("div", { class: "stat" }, h("b", { text: `${r.submitted}/${r.total}` }), h("span", { class: "muted", text: "entregas" })),
      h("div", { class: "stat" }, h("b", { text: String(r.needsGrading) }), h("span", { class: "muted", text: "por corregir" })),
      h("div", { class: "stat" }, h("b", { text: String(r.total - r.submitted) }), h("span", { class: "muted", text: "sin entregar" }))),
    h("div", { class: "msg-toolbar mt-14" }, h("button", { class: "secondary small", type: "button", text: "⇩ Exportar CSV", onclick: () => csvDownload(`Entregas ${t.name}`, csv) })),
    tableOf(["Alumno/a", "Estado", "Prórroga", "Nota"], rows)];
  }, `/mod/assign/view.php?id=${(tasks.find(x => x.id === state.repAssign) || {}).cmid || ""}&action=grading`);
  sel.addEventListener("change", () => { state.repAssign = Number(sel.value); load(); });
  load();
  return [h("div", { class: "msg-toolbar" }, sel), out];
}
