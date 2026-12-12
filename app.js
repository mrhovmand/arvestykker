(function(){
"use strict";
/* Arvestykker – GitHub Pages + Supabase.
 * Data: tabellen "arvestykker" og den private billedmappe "arvestykker" (se supabase.sql).
 * Kun logins, der står i tabellen "arvestykker_adgang", kan se og rette noget. */
const CFG = {
  url: "https://zaktjknwboubewatrhlj.supabase.co",
  key: "sb_publishable_0cosreRI4xExKF1ZPzbhMg_tSB4Uozw",
  email: "arvestykker@sp2-daasekontrol.dk",   // fælles login – koden er adgangskoden, navnet gemmes kun på enheden
  table: "arvestykker",
  bucket: "arvestykker"
};
const $ = s => document.querySelector(s);
function el(tag, props, ...kids){
  const n = document.createElement(tag);
  if (props) for (const k in props){
    if (k === "class") n.className = props[k];
    else if (k === "text") n.textContent = props[k];
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), props[k]);
    else n.setAttribute(k, props[k]);
  }
  for (const c of kids) if (c != null) n.append(c);
  return n;
}
let toastT;
function toast(msg, ms){
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, ms || 3500);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ls = {
  get(k){ try { return JSON.parse(localStorage.getItem("arv." + k)); } catch (e) { return null; } },
  set(k, v){ try { localStorage.setItem("arv." + k, JSON.stringify(v)); } catch (e) {} }
};
const state = { items: [], ready: false, q: "" };
let SESSION = ls.get("session");

/* ---------- Supabase ---------- */
async function authCall(grant, body){
  const r = await fetch(CFG.url + "/auth/v1/token?grant_type=" + grant, { method: "POST", headers: { apikey: CFG.key, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok){ const e = new Error(j.error_description || j.msg || j.message || "Fejl " + r.status); e.status = r.status; throw e; }
  return { access_token: j.access_token, refresh_token: j.refresh_token, email: (j.user && j.user.email) || body.email || (SESSION && SESSION.email) || "",
    expires_at: j.expires_at || Math.floor(Date.now() / 1000) + (j.expires_in || 3600) };
}
let refreshing = null;
async function ensureToken(){
  if (!SESSION){ const e = new Error("Ikke logget ind"); e.status = 401; throw e; }
  if (SESSION.expires_at - 60 > Date.now() / 1000) return;
  if (!refreshing) refreshing = authCall("refresh_token", { refresh_token: SESSION.refresh_token })
    .then(s => { SESSION = s; ls.set("session", s); })
    .catch(e => { if (e.status === 400 || e.status === 401){ SESSION = null; ls.set("session", null); showLogin(); } throw e; })
    .finally(() => { refreshing = null; });
  await refreshing;
}
async function api(path, opts, retry){
  opts = opts || {};
  await ensureToken();
  const r = await fetch(CFG.url + path, Object.assign({}, opts, { headers: Object.assign({ apikey: CFG.key, Authorization: "Bearer " + SESSION.access_token }, opts.headers || {}) }));
  if (r.status === 401 && retry !== false){ SESSION.expires_at = 0; return api(path, opts, false); }
  if (!r.ok){ const t = await r.text().catch(() => ""); const e = new Error("Server " + r.status + ": " + t.slice(0, 160)); e.status = r.status; e.body = t; throw e; }
  return r;
}
const objPath = p => "/storage/v1/object/" + CFG.bucket + "/" + p.split("/").map(encodeURIComponent).join("/");
const urlCache = new Map();      // sti -> Promise<objectURL>
function photoUrl(path){
  if (!urlCache.has(path)){
    const p = api("/storage/v1/object/authenticated/" + CFG.bucket + "/" + path.split("/").map(encodeURIComponent).join("/"))
      .then(r => r.blob()).then(b => URL.createObjectURL(b));
    p.catch(() => urlCache.delete(path));
    urlCache.set(path, p);
  }
  return urlCache.get(path);
}
const okRef = p => typeof p === "string" && /^[A-Za-z0-9-]{8,64}\/[A-Za-z0-9]{4,32}$/.test(p);
async function loadItems(){
  const r = await api("/rest/v1/" + CFG.table + "?select=id,nr,navn,beskrivelse,stammer_fra,billeder,oprettet&order=nr.asc,oprettet.asc&limit=5000");
  const rows = await r.json();
  state.items = rows.map(x => ({ id: String(x.id), nr: Number(x.nr) || 0, name: String(x.navn || ""), desc: String(x.beskrivelse || ""), from: String(x.stammer_fra || ""),
    photos: (Array.isArray(x.billeder) ? x.billeder : []).filter(okRef).map(p => ({ ref: p })) }));
  state.ready = true;
}
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : "xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx".replace(/x/g, () => (Math.random() * 16 | 0).toString(16)));
const rnd = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
async function saveItem(d, onStep){
  const id = d.id || uuid(); d.id = id;
  const refs = []; let n = 0; const todo = d.photos.filter(p => p.blob).length;
  for (const p of d.photos){
    if (p.blob){
      onStep("Gemmer billede " + (++n) + " af " + todo + "…");
      const base = id + "/" + rnd();
      const up = (path, blob) => api(objPath(path), { method: "POST", headers: { "Content-Type": "image/jpeg", "x-upsert": "true" }, body: blob });
      await up(base + ".jpg", p.blob); await up(base + "_t.jpg", p.thumb);
      urlCache.set(base + "_t.jpg", Promise.resolve(p.src));
      p.ref = base; p.blob = p.thumb = null;
    }
    refs.push(p.ref);
  }
  onStep("Gemmer…");
  await api("/rest/v1/" + CFG.table, { method: "POST", headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ id, nr: d.nr, navn: d.name, beskrivelse: d.desc, stammer_fra: d.from, billeder: refs, opdateret: new Date().toISOString() }) });
}
async function dropPhotos(refs){
  if (!refs.length) return;
  const prefixes = []; for (const r of refs) prefixes.push(r + ".jpg", r + "_t.jpg");
  try { await api("/storage/v1/object/" + CFG.bucket, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefixes }) }); } catch (e) {}
}
async function removeItem(it){
  await api("/rest/v1/" + CFG.table + "?id=eq." + encodeURIComponent(it.id), { method: "DELETE" });
  await dropPhotos(it.photos.map(p => p.ref));
}

/* ---------- login ---------- */
function showLogin(){
  $("#loginOverlay").hidden = false; $("#fab").hidden = true;
  $("#inName").value = ls.get("name") || ""; $("#loginMsg").textContent = "";
}
async function doLogin(ev){
  ev.preventDefault();
  const name = $("#inName").value.trim(), pw = $("#inPw").value;
  if (!name || !pw) return;
  $("#loginGo").disabled = true; $("#loginMsg").textContent = "Logger ind…";
  try {
    SESSION = await authCall("password", { email: CFG.email, password: pw });
    ls.set("session", SESSION); ls.set("name", name);
    $("#inPw").value = ""; $("#loginOverlay").hidden = true;
    await refresh(true);
  } catch (e) {
    $("#loginMsg").textContent = e.status === 400 || e.status === 401 ? "Koden er ikke rigtig." : "Kunne ikke logge ind. Tjek forbindelsen og prøv igen.";
  } finally { $("#loginGo").disabled = false; }
}
function logout(){
  const s = SESSION; SESSION = null; ls.set("session", null);
  if (s) fetch(CFG.url + "/auth/v1/logout", { method: "POST", headers: { apikey: CFG.key, Authorization: "Bearer " + s.access_token } }).catch(() => {});
  for (const p of urlCache.values()) p.then(u => URL.revokeObjectURL(u)).catch(() => {});
  urlCache.clear(); state.items = []; state.ready = false; renderList(); showLogin();
}

/* ---------- liste ---------- */
function banner(msg){ const b = $("#banner"); b.textContent = msg || ""; b.hidden = !msg; }
let refreshing2 = false;
async function refresh(loud){
  if (!SESSION || refreshing2) return;
  refreshing2 = true;
  try { await loadItems(); banner(""); renderList(); $("#fab").hidden = false; }
  catch (e) {
    if (!SESSION) return;
    if (!state.ready || loud) banner(navigator.onLine === false ? "Ingen forbindelse – listen kan ikke hentes lige nu." : "Listen kunne ikke hentes. Prøv igen om lidt.");
    renderList();
  } finally { refreshing2 = false; }
}
function setImg(img, path){ photoUrl(path).then(u => { img.src = u; }).catch(() => { img.alt = "Billedet kunne ikke hentes"; }); }
function renderList(){
  const q = state.q.trim().toLowerCase();
  const items = state.items.filter(it => !q || (it.nr + " " + it.name + " " + it.desc + " " + it.from).toLowerCase().includes(q));
  const list = $("#list"); list.textContent = "";
  for (const it of items){
    let thumb;
    if (it.photos[0]){ thumb = el("img", { class: "thumb", alt: "" }); setImg(thumb, it.photos[0].ref + "_t.jpg"); }
    else thumb = el("div", { class: "thumb none", text: "Intet billede" });
    const more = it.photos.length > 1 ? " · " + it.photos.length + " billeder" : "";
    list.append(el("button", { class: "card", type: "button", onclick: () => openEditor(it) },
      thumb,
      el("div", { class: "txt" },
        el("div", { class: "nr", text: "Nr. " + it.nr + more }),
        el("div", { class: "name", text: it.name || "(uden navn)" }),
        el("div", { class: "sub", text: it.from ? "Fra " + it.from : it.desc }))));
  }
  const e = $("#empty");
  if (!SESSION){ e.hidden = true; }
  else if (!state.ready){ e.hidden = false; e.textContent = "Indlæser…"; }
  else if (!state.items.length){ e.hidden = false; e.textContent = "Ingen arvestykker endnu. Tryk på “+ Nyt arvestykke” for at tilføje det første."; }
  else if (!items.length){ e.hidden = false; e.textContent = "Ingen emner matcher søgningen."; }
  else e.hidden = true;
  $("#count").textContent = state.ready && state.items.length ? state.items.length + " emner" : "";
  $("#acct").hidden = !SESSION; $("#acctMail").textContent = SESSION ? "Logget ind som " + (ls.get("name") || "") : "";
}
function nextNr(){ return state.items.reduce((m, it) => Math.max(m, it.nr), 0) + 1; }

/* ---------- billeder ---------- */
function loadImg(src){
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("img")); i.src = src; });
}
function scaled(img, max, q){
  const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(img.naturalWidth * s)); c.height = Math.max(1, Math.round(img.naturalHeight * s));
  const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error("blob")), "image/jpeg", q));
}
async function compress(file){
  const url = URL.createObjectURL(file);
  try { const img = await loadImg(url); return { blob: await scaled(img, 1600, 0.85), thumb: await scaled(img, 400, 0.8) }; }
  finally { URL.revokeObjectURL(url); }
}

/* ---------- redigering ---------- */
let draft = null, busy = false;
function openEditor(it){
  draft = it
    ? { id: it.id, nr: it.nr, name: it.name, desc: it.desc, from: it.from, photos: it.photos.map(p => ({ ref: p.ref })), removed: [] }
    : { id: null, nr: nextNr(), name: "", desc: "", from: "", photos: [], removed: [] };
  $("#edTitle").textContent = it ? "Nr. " + it.nr : "Nyt arvestykke";
  $("#fNr").value = draft.nr; $("#fName").value = draft.name; $("#fDesc").value = draft.desc; $("#fFrom").value = draft.from;
  $("#edDelete").hidden = !it; $("#edPdf").hidden = !it;
  $("#edStatus").textContent = ""; $("#nrHint").hidden = true;
  renderPhotos(); $("#edOverlay").hidden = false;
}
function closeEditor(){
  if (busy) return;
  if (draft) for (const p of draft.photos) if (p.blob && p.src) URL.revokeObjectURL(p.src);
  draft = null; $("#edOverlay").hidden = true;
}
function renderPhotos(){
  const box = $("#edPhotos"); box.textContent = "";
  draft.photos.forEach((p, i) => {
    const img = el("img", { alt: "Billede " + (i + 1) });
    if (p.src) img.src = p.src; else setImg(img, p.ref + "_t.jpg");
    box.append(el("div", { class: "ph" }, img,
      el("button", { type: "button", "aria-label": "Fjern billede", text: "×", onclick: () => {
        if (busy) return;
        const x = draft.photos.splice(i, 1)[0];
        if (x.blob) URL.revokeObjectURL(x.src); else draft.removed.push(x.ref);
        renderPhotos();
      } })));
  });
}
async function addFiles(input){
  const files = Array.from(input.files || []); input.value = "";
  if (!draft || !files.length) return;
  let bad = 0;
  for (const f of files){
    $("#edStatus").textContent = "Behandler billede…";
    try { const c = await compress(f); if (!draft) return; draft.photos.push({ blob: c.blob, thumb: c.thumb, src: URL.createObjectURL(c.thumb) }); renderPhotos(); }
    catch (e) { bad++; }
  }
  $("#edStatus").textContent = "";
  if (bad) toast(bad === 1 ? "Et billede kunne ikke læses." : bad + " billeder kunne ikke læses.");
}
function checkNr(){
  const nr = Number($("#fNr").value);
  $("#nrHint").hidden = !(draft && state.items.some(it => it.nr === nr && it.id !== draft.id));
}
function errText(e){
  if (e && (e.status === 403 || /row-level security|Unauthorized/i.test(e.body || ""))) return "Dette login har ikke adgang til at gemme.";
  if (e && e.status === 413) return "Billedet er for stort.";
  if (navigator.onLine === false) return "Ingen forbindelse. Prøv igen, når der er net.";
  return "Det kunne ikke gemmes. Prøv igen.";
}
async function saveDraft(ev){
  ev.preventDefault();
  if (busy || !draft) return;
  const nr = Math.round(Number($("#fNr").value));
  if ($("#fNr").value === "" || !Number.isFinite(nr) || nr < 0){ toast("Skriv et nummer."); return; }
  draft.nr = nr; draft.name = $("#fName").value.trim(); draft.desc = $("#fDesc").value.trim(); draft.from = $("#fFrom").value.trim();
  busy = true; $("#edSave").disabled = true;
  try {
    await saveItem(draft, s => $("#edStatus").textContent = s);
    await dropPhotos(draft.removed);
    busy = false; closeEditor(); toast("Gemt"); refresh(true);
  } catch (e) { $("#edStatus").textContent = errText(e); }
  finally { busy = false; $("#edSave").disabled = false; }
}
function confirmBox(text){
  return new Promise(res => {
    $("#cfText").textContent = text; $("#cfOverlay").hidden = false;
    const done = v => { $("#cfOverlay").hidden = true; $("#cfYes").onclick = $("#cfNo").onclick = null; res(v); };
    $("#cfYes").onclick = () => done(true); $("#cfNo").onclick = () => done(false);
  });
}
async function deleteDraft(){
  if (busy || !draft || !draft.id) return;
  const it = state.items.find(x => x.id === draft.id); if (!it) return;
  if (!await confirmBox("Slet nr. " + it.nr + (it.name ? " – " + it.name : "") + " og dets billeder? Det kan ikke fortrydes.")) return;
  busy = true;
  try { await removeItem(it); busy = false; closeEditor(); toast("Slettet"); refresh(true); }
  catch (e) { $("#edStatus").textContent = "Det kunne ikke slettes. Prøv igen."; }
  finally { busy = false; }
}

/* ---------- PDF ---------- */
let per = 2, picked = new Set(), pdfBusy = false, pdfFile = null;
function openPdf(onlyId){
  if (!state.items.length){ toast("Der er ingen emner endnu."); return; }
  picked = new Set(onlyId ? [onlyId] : state.items.map(it => it.id));
  if (onlyId) per = 1;
  $("#status").textContent = ""; clearPdf();
  renderPdfDialog(); $("#pdfOverlay").hidden = false;
}
function clearPdf(){ pdfFile = null; $("#pdfSave").hidden = true; $("#pdfGo").hidden = false; }
function renderPdfDialog(){
  for (const b of document.querySelectorAll("#perSeg button")) b.setAttribute("aria-pressed", String(Number(b.dataset.per) === per));
  const box = $("#pickList"); box.textContent = "";
  for (const it of state.items){
    const cb = el("input", { type: "checkbox" }); cb.checked = picked.has(it.id);
    cb.addEventListener("change", () => { cb.checked ? picked.add(it.id) : picked.delete(it.id); clearPdf(); pickInfo(); });
    box.append(el("label", null, cb, el("span", { text: "Nr. " + it.nr + (it.name ? " – " + it.name : "") })));
  }
  pickInfo();
}
function pickInfo(){
  const n = state.items.filter(it => picked.has(it.id)).length, pages = Math.ceil(n / per);
  $("#pickCount").textContent = n + " valgt · " + pages + (pages === 1 ? " side" : " sider");
  $("#pdfGo").disabled = !n || pdfBusy;
}
const MM = 0.3528;
function gridLayout(imgs, bw, bh, gap){
  let best = null;
  for (let cols = 1; cols <= imgs.length; cols++){
    const rows = Math.ceil(imgs.length / cols);
    const cw = (bw - gap * (cols - 1)) / cols, ch = (bh - gap * (rows - 1)) / rows;
    if (cw <= 2 || ch <= 2) continue;
    let area = 0;
    const fit = imgs.map(im => { const a = im.naturalWidth / im.naturalHeight; let w = cw, h = cw / a; if (h > ch){ h = ch; w = ch * a; } area += w * h; return { w, h }; });
    if (!best || area > best.area) best = { area, cols, rows, cw, ch, fit };
  }
  return best;
}
function raster(img, wmm){
  const s = Math.min(1, Math.round(wmm * 7) / img.naturalWidth);
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(img.naturalWidth * s)); c.height = Math.max(1, Math.round(img.naturalHeight * s));
  const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.82);
}
function textBlock(doc, parts, x, y, w, maxY, size){
  const lh = size * MM * 1.3;
  for (const [label, value] of parts){
    if (!value) continue;
    if (y + (size - 2.5) * MM + lh > maxY) break;
    doc.setFont("helvetica", "bold"); doc.setFontSize(size - 2.5); doc.setTextColor(125);
    y += (size - 2.5) * MM; doc.text(label.toUpperCase(), x, y); y += 1.2;
    doc.setFont("helvetica", "normal"); doc.setFontSize(size); doc.setTextColor(30);
    const lines = doc.splitTextToSize(value, w);
    for (let i = 0; i < lines.length; i++){
      if (y + lh > maxY) break;
      y += lh;
      const cut = i < lines.length - 1 && y + lh > maxY;
      doc.text(cut ? lines[i].replace(/.{0,3}$/, "") + "…" : lines[i], x, y);
    }
    y += 3.5;
  }
}
async function drawItem(doc, it, x, y, w, h, n){
  const pad = n === 1 ? 2 : 5, bottom = y + h - pad;
  const hs = n === 1 ? 18 : n === 2 ? 14 : 12, bs = n === 1 ? 11 : n === 2 ? 10 : 9;
  let cy = y + pad;
  doc.setFont("helvetica", "bold"); doc.setFontSize(hs); doc.setTextColor(30);
  for (const l of doc.splitTextToSize("Nr. " + it.nr + (it.name ? "   " + it.name : ""), w).slice(0, 2)){ cy += hs * MM * 1.15; doc.text(l, x, cy); }
  cy += n === 1 ? 5 : 3.5;
  const imgs = [];
  for (const p of it.photos.slice(0, n === 1 ? 6 : n === 2 ? 4 : 3)){
    try { const im = await loadImg(await photoUrl(p.ref + ".jpg")); if (im.naturalWidth && im.naturalHeight) imgs.push(im); } catch (e) {}
  }
  let tx = x, tw = w;
  if (imgs.length){
    const bw = n === 1 ? w : w * 0.46, bh = n === 1 ? Math.min(h * 0.6, bottom - cy - 30) : bottom - cy;
    const L = gridLayout(imgs, bw, bh, 2.5);
    if (L){
      let used = 0;
      imgs.forEach((im, i) => {
        const r = Math.floor(i / L.cols), c = i % L.cols, f = L.fit[i];
        const ix = x + c * (L.cw + 2.5) + (n === 1 ? (L.cw - f.w) / 2 : 0), iy = cy + r * (L.ch + 2.5);
        try { doc.addImage(raster(im, f.w), "JPEG", ix, iy, f.w, f.h); } catch (e) {}
        used = Math.max(used, r * (L.ch + 2.5) + f.h);
      });
      if (n === 1) cy += used + 6; else { tx = x + bw + 6; tw = w - bw - 6; }
    }
  }
  textBlock(doc, [["Beskrivelse", it.desc], ["Stammer fra", it.from]], tx, cy, tw, bottom, bs);
}
async function makePdf(items, n, title, onStep){
  const doc = new window.jspdf.jsPDF({ unit: "mm", format: "a4", compress: true });
  const W = 210, H = 297, M = 15, top = M + 9, bottom = H - M - 7, slot = (bottom - top) / n;
  const pages = Math.ceil(items.length / n);
  const date = new Date().toLocaleDateString("da-DK", { day: "numeric", month: "long", year: "numeric" });
  for (let i = 0; i < items.length; i++){
    onStep(i + 1, items.length);
    const k = i % n;
    if (k === 0){
      if (i) doc.addPage();
      doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.setTextColor(90);
      doc.text(title, M, M + 3);
      doc.setFont("helvetica", "normal"); doc.text(date, W - M, M + 3, { align: "right" });
      doc.setDrawColor(190); doc.setLineWidth(0.2); doc.line(M, M + 6, W - M, M + 6);
      doc.setFontSize(9); doc.text("Side " + (i / n + 1) + " af " + pages, W / 2, H - M + 2, { align: "center" });
    }
    const y = top + k * slot;
    if (k > 0){ doc.setDrawColor(210); doc.setLineWidth(0.2); doc.line(M, y, W - M, y); }
    await drawItem(doc, items[i], M, y, W - 2 * M, slot, n);
    await sleep(0);
  }
  return doc.output("blob");
}
async function runPdf(){
  if (pdfBusy) return;
  const items = state.items.filter(it => picked.has(it.id));
  if (!items.length) return;
  const st = $("#status");
  if (!window.jspdf){ st.textContent = "PDF-værktøjet kunne ikke indlæses. Genindlæs siden og prøv igen."; return; }
  pdfBusy = true; pickInfo();
  try {
    const title = $("#pdfTitle").value.trim() || "Arvestykker";
    const blob = await makePdf(items, per, title, (a, b) => st.textContent = "Laver PDF… " + a + " af " + b);
    const name = (items.length === 1 ? "Arvestykke nr " + items[0].nr : title.replace(/[^\p{L}\p{N} _-]/gu, "").trim().slice(0, 60) || "Arvestykker") + ".pdf";
    pdfFile = new File([blob], name, { type: "application/pdf" });
    st.textContent = "PDF er klar (" + Math.ceil(items.length / per) + (Math.ceil(items.length / per) === 1 ? " side" : " sider") + ").";
    $("#pdfGo").hidden = true; $("#pdfSave").hidden = false;
  } catch (e) { st.textContent = "Der opstod en fejl under PDF-dannelsen."; }
  finally { pdfBusy = false; pickInfo(); }
}
async function savePdf(){
  if (!pdfFile) return;
  const touch = navigator.maxTouchPoints > 0;
  if (touch && navigator.canShare && navigator.canShare({ files: [pdfFile] })){
    try { await navigator.share({ files: [pdfFile], title: pdfFile.name }); return; }
    catch (e) { if (e && e.name === "AbortError") return; }
  }
  const u = URL.createObjectURL(pdfFile);
  const a = el("a", { href: u, download: pdfFile.name }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 60000);
}

/* ---------- start ---------- */
$("#fab").addEventListener("click", () => openEditor(null));
$("#q").addEventListener("input", e => { state.q = e.target.value; renderList(); });
$("#edClose").addEventListener("click", closeEditor);
$("#edForm").addEventListener("submit", saveDraft);
$("#edDelete").addEventListener("click", deleteDraft);
$("#edPdf").addEventListener("click", () => { const id = draft && draft.id; closeEditor(); if (id) openPdf(id); });
$("#fNr").addEventListener("input", checkNr);
$("#inCam").addEventListener("change", e => addFiles(e.target));
$("#inLib").addEventListener("change", e => addFiles(e.target));
$("#btnPdf").addEventListener("click", () => openPdf(null));
$("#pdfGo").addEventListener("click", runPdf);
$("#pdfSave").addEventListener("click", savePdf);
$("#pdfTitle").addEventListener("input", clearPdf);
$("#pdfClose").addEventListener("click", () => { if (!pdfBusy) $("#pdfOverlay").hidden = true; });
$("#perSeg").addEventListener("click", e => { const b = e.target.closest("button"); if (b){ per = Number(b.dataset.per); clearPdf(); renderPdfDialog(); } });
$("#pickAll").addEventListener("click", () => { picked = new Set(state.items.map(it => it.id)); clearPdf(); renderPdfDialog(); });
$("#pickNone").addEventListener("click", () => { picked = new Set(); clearPdf(); renderPdfDialog(); });
$("#loginForm").addEventListener("submit", doLogin);
$("#logout").addEventListener("click", logout);
document.addEventListener("visibilitychange", () => { if (!document.hidden && SESSION && !draft && $("#pdfOverlay").hidden) refresh(false); });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
renderList();
if (SESSION) refresh(true); else showLogin();
})();
