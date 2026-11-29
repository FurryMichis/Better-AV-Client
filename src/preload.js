const { contextBridge, ipcRenderer, webFrame } = require("electron");

// API mínima: solo canales concretos. La interfaz nunca ve contraseñas ni tokens.
const call = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld("betteravClient", {
  version: "0.8.6",
  platform: process.platform,
  listAccounts: () => call("accounts:list"),
  addAccount: acc => call("accounts:add", acc),
  removeAccount: id => call("accounts:remove", id),
  setAccountIcon: (id, icon) => call("accounts:setIcon", id, icon),
  setAccountPassword: (id, pw) => call("accounts:setPassword", id, pw),
  getSettings: () => call("settings:get"),
  setSettings: patch => call("settings:set", patch),
  openOverlay: () => call("app:overlay"),
  playSound: force => call("sound:play", !!force),
  // Barra de ventana propia (la ventana no tiene marco nativo)
  winMinimize: () => call("win:minimize"),
  winToggleMaximize: () => call("win:toggleMaximize"),
  winClose: () => call("win:close"),
  winIsMaximized: () => call("win:isMaximized"),
  onWinState: cb => {
    const fn = (_e, maximized) => cb(!!maximized);
    ipcRenderer.on("win:state", fn);
    return () => ipcRenderer.removeListener("win:state", fn);
  },
  pickVideo: () => call("media:pickVideo"),
  videoUrl: name => call("media:url", name),
  clearVideo: () => call("media:clearVideo"),
  // Tamaño de la interfaz (1 = 100 %). Se limita a 50 %–200 %.
  setZoom: f => { webFrame.setZoomFactor(Math.min(2, Math.max(0.5, Number(f) || 1))); },
  openInstance: id => call("instance:open", id),
  sync: id => call("instance:sync", id),
  closeInstance: id => call("instance:close", id),
  markSeen: (id, keys) => call("instance:markSeen", id, keys),
  image: (id, url) => call("instance:image", id, url),
  openFile: (id, url, filename, version) => call("instance:openFile", id, url, filename, version),
  prefetchFiles: (id, files) => call("instance:prefetch", id, files),
  relaunch: () => call("app:relaunch"),
  legalGet: () => call("legal:get"),
  legalAccept: () => call("legal:accept"),
  legalDismiss: () => call("legal:dismiss"),
  cloudStatus: () => call("cloud:status"),
  cloudSignUp: (email, pw) => call("cloud:signUp", email, pw),
  cloudSignIn: (email, pw) => call("cloud:signIn", email, pw),
  cloudOAuth: provider => call("cloud:oauth", provider),
  cloudOAuthCancel: () => call("cloud:oauthCancel"),
  cloudSignOut: () => call("cloud:signOut"),
  cloudCreateProfile: p => call("cloud:createProfile", p),
  cloudUpdateProfile: p => call("cloud:updateProfile", p),
  cloudDeleteAccount: () => call("cloud:deleteAccount"),
  cloudLookup: (accountId, ids) => call("cloud:lookup", accountId, ids),
  participants: (accountId, courseId) => call("participants", accountId, courseId),
  friendsList: () => call("friends:list"),
  friendFind: username => call("friends:find", username),
  friendRequest: userId => call("friends:request", userId),
  friendRespond: (id, accept) => call("friends:respond", id, accept),
  friendRemove: id => call("friends:remove", id),
  friendCard: userId => call("friends:card", userId),
  chatList: userId => call("chat:list", userId),
  chatSend: (userId, body) => call("chat:send", userId, body),
  chatRead: userId => call("chat:read", userId),
  chatSync: userId => call("chat:sync", userId),
  chatTyping: userId => call("chat:typing", userId),
  // Grupos de chat de Better AV
  groupsList: () => call("groups:list"),
  groupCreate: (name, members) => call("groups:create", name, members),
  groupMembers: id => call("groups:members", id),
  groupMessages: id => call("groups:messages", id),
  groupSend: (id, body) => call("groups:send", id, body),
  groupRead: id => call("groups:read", id),
  groupSync: id => call("groups:sync", id),
  groupTyping: id => call("groups:typing", id),
  groupRename: (id, name) => call("groups:rename", id, name),
  groupAddMembers: (id, users) => call("groups:addMembers", id, users),
  groupRemoveMember: (id, userId) => call("groups:removeMember", id, userId),
  groupDelete: id => call("groups:delete", id),
  // Sincronización de ajustes con la cuenta Better AV
  syncLook: (look, changed) => call("sync:look", look, !!changed),
  syncNow: () => call("sync:now"),
  syncInfo: () => call("sync:info"),
  onSyncApplied: cb => {
    const fn = (_e, p) => cb(p);
    ipcRenderer.on("sync:applied", fn);
    return () => ipcRenderer.removeListener("sync:applied", fn);
  },
  onCloudBadge: cb => {
    const fn = (_e, p) => cb(p);
    ipcRenderer.on("cloud:badge", fn);
    return () => ipcRenderer.removeListener("cloud:badge", fn);
  },
  // Archivos Better AV (en tu cuenta)
  nxList: () => call("nx:list"),
  nxUpload: () => call("nx:upload"),
  nxOpen: (id, name) => call("nx:open", id, name),
  nxSave: (id, name) => call("nx:save", id, name),
  nxDelete: id => call("nx:delete", id),
  updateStatus: () => call("update:status"),
  updateCheck: () => call("update:check"),
  updateInstall: () => call("update:install"),
  updateOpenReleases: () => call("update:openReleases"),
  changelog: () => call("app:changelog"),
  changelogSeen: () => call("app:changelogSeen"),
  platformInfo: () => call("app:platform"),
  onUpdate: cb => {
    const fn = (_e, p) => cb(p);
    ipcRenderer.on("update:status", fn);
    return () => ipcRenderer.removeListener("update:status", fn);
  },
  // Mensajes, contactos, calendario y avisos del aula
  msgSearch: (id, term) => call("soc:search", id, term),
  msgConvWith: (id, other) => call("soc:convWith", id, other),
  msgMemberInfo: (id, other) => call("soc:memberInfo", id, other),
  msgThread: (id, convId) => call("soc:thread", id, convId),
  msgMembers: (id, convId) => call("soc:members", id, convId),
  msgDelete: (id, msgId) => call("soc:delMsg", id, msgId),
  msgDeleteConv: (id, convId) => call("soc:delConv", id, convId),
  msgMute: (id, convId, muted) => call("soc:mute", id, convId, muted),
  contactsList: id => call("soc:contacts", id),
  contactRequests: id => call("soc:requests", id),
  blockedList: id => call("soc:blocked", id),
  contactAdd: (id, other) => call("soc:contactAdd", id, other),
  contactConfirm: (id, other) => call("soc:contactConfirm", id, other),
  contactDecline: (id, other) => call("soc:contactDecline", id, other),
  contactRemove: (id, other) => call("soc:contactRemove", id, other),
  userBlock: (id, other) => call("soc:block", id, other),
  userUnblock: (id, other) => call("soc:unblock", id, other),
  eventSave: (id, ev) => call("soc:eventSave", id, ev),
  eventDelete: (id, evId) => call("soc:eventDelete", id, evId),
  notifRead: (id, nid) => call("soc:notifRead", id, nid),
  notifReadAll: id => call("soc:notifReadAll", id),
  notifPrefs: id => call("soc:notifPrefs", id),
  notifPrefsSave: (id, payload) => call("soc:notifPrefsSave", id, payload),
  // Tareas, cuestionarios y foros del aula
  assignInfo: (id, courseId, cmid) => call("act:assignInfo", id, courseId, cmid),
  pickFiles: () => call("act:pickFiles"),
  assignSave: (id, assignId, payload) => call("act:assignSave", id, assignId, payload),
  assignSubmit: (id, assignId, accept) => call("act:assignSubmit", id, assignId, accept),
  assignRemove: (id, assignId) => call("act:assignRemove", id, assignId),
  assignComments: (id, cmid, subId) => call("act:assignComments", id, cmid, subId),
  assignComment: (id, cmid, subId, text) => call("act:assignComment", id, cmid, subId, text),
  quizInfo: (id, courseId, cmid) => call("act:quizInfo", id, courseId, cmid),
  quizStart: (id, quizId, password) => call("act:quizStart", id, quizId, password),
  quizPage: (id, attemptId, page, password) => call("act:quizPage", id, attemptId, page, password),
  quizSave: (id, attemptId, data, password) => call("act:quizSave", id, attemptId, data, password),
  quizProcess: (id, attemptId, data, opts) => call("act:quizProcess", id, attemptId, data, opts),
  quizSummary: (id, attemptId, password) => call("act:quizSummary", id, attemptId, password),
  quizReview: (id, attemptId) => call("act:quizReview", id, attemptId),
  forumInfo: (id, courseId, cmid) => call("act:forumInfo", id, courseId, cmid),
  forumDiscussions: (id, forumId, page) => call("act:forumDiscussions", id, forumId, page),
  forumPosts: (id, discussionId) => call("act:forumPosts", id, discussionId),
  forumReply: (id, postId, subject, text, subscribe) => call("act:forumReply", id, postId, subject, text, subscribe),
  forumNew: (id, forumId, subject, text, subscribe) => call("act:forumNew", id, forumId, subject, text, subscribe),
  forumSubscribe: (id, forumId, discussionId, state) => call("act:forumSubscribe", id, forumId, discussionId, state),
  // Otros módulos del aula (0.8.3)
  modInfo: (id, modname, courseId, cmid, instance, urlHint) => call("mod:info", id, modname, courseId, cmid, instance, urlHint),
  modBookChapter: (id, courseId, cmid, chapterId, bookId) => call("mod:bookChapter", id, courseId, cmid, chapterId, bookId),
  modGlossaryEntries: (id, glossaryId, opts) => call("mod:glossaryEntries", id, glossaryId, opts),
  modWikiPages: (id, wikiId, sub) => call("mod:wikiPages", id, wikiId, sub),
  modWikiPage: (id, pageId) => call("mod:wikiPage", id, pageId),
  modDataEntries: (id, dataId, page) => call("mod:dataEntries", id, dataId, page),
  modMeetingJoin: (id, modname, courseId, cmid, instance) => call("mod:meetingJoin", id, modname, courseId, cmid, instance),
  modComplete: (id, cmid, done) => call("mod:complete", id, cmid, done),
  modCompletion: (id, courseId) => call("mod:completion", id, courseId),
  // Cuenta y navegación (0.8.6)
  profileSave: (id, fields) => call("acc:profileSave", id, fields),
  pickPicture: id => call("acc:pickPicture", id),
  removePicture: id => call("acc:removePicture", id),
  prefsGet: id => call("acc:prefsGet", id),
  prefsSave: (id, changes) => call("acc:prefsSave", id, changes),
  badges: id => call("acc:badges", id),
  plans: id => call("acc:plans", id),
  planDetail: (id, planId) => call("acc:planDetail", id, planId),
  courseCompetencies: (id, courseId) => call("acc:courseCompetencies", id, courseId),
  dashBlocks: id => call("acc:dashBlocks", id),
  courseBlocks: (id, courseId) => call("acc:courseBlocks", id, courseId),
  searchCourses: (id, term, page) => call("acc:searchCourses", id, term, page),
  enrolMethods: (id, courseId) => call("acc:enrolMethods", id, courseId),
  enrolSelf: (id, courseId, instanceId, key) => call("acc:enrolSelf", id, courseId, instanceId, key),
  categories: (id, parent) => call("acc:categories", id, parent),
  categoryCourses: (id, categoryId) => call("acc:categoryCourses", id, categoryId),
  hiddenCourses: id => call("acc:hiddenCourses", id),
  setHidden: (id, courseId, hidden) => call("acc:setHidden", id, courseId, !!hidden),
  classGrades: (id, courseId) => call("acc:classGrades", id, courseId),
  classActivity: (id, courseId) => call("acc:classActivity", id, courseId),
  courseAssignments: (id, courseId) => call("acc:courseAssignments", id, courseId),
  assignStatus: (id, assignId) => call("acc:assignStatus", id, assignId),
  saveCsv: (name, rows) => call("acc:saveCsv", name, rows),
  avSearch: query => call("av:search", query),
  openExternal: url => call("instance:openExternal", url),
  calendar: (id, courseIds) => call("api:calendar", id, courseIds),
  grades: (id, courseId, userId) => call("api:grades", id, courseId, userId),
  conversations: (id, userId) => call("api:conversations", id, userId),
  thread: (id, userId, convId) => call("api:thread", id, userId, convId),
  send: (id, payload) => call("api:send", id, payload),
  markRead: (id, userId, convId, time) => call("api:markRead", id, userId, convId, time),
  notifications: (id, userId) => call("api:notifications", id, userId),
  // Mensajes nuevos detectados en segundo plano: { accountId, total, fresh: [{ name, text }] }
  onMessages: cb => {
    const fn = (_e, p) => cb(p);
    ipcRenderer.on("msg:update", fn);
    return () => ipcRenderer.removeListener("msg:update", fn);
  },
  // Mensajes directos de Better AV: { unread, fresh: [{ name, text, count }] }
  onNxMessages: cb => {
    const fn = (_e, p) => cb(p);
    ipcRenderer.on("nx:update", fn);
    return () => ipcRenderer.removeListener("nx:update", fn);
  },
  // Clic en un aviso: { view, accountId }
  onNavigate: cb => {
    const fn = (_e, p) => cb(p);
    ipcRenderer.on("app:navigate", fn);
    return () => ipcRenderer.removeListener("app:navigate", fn);
  },
  onProgress: cb => {
    const fn = (_e, msg) => cb(msg);
    ipcRenderer.on("sync-progress", fn);
    return () => ipcRenderer.removeListener("sync-progress", fn);
  }
});
