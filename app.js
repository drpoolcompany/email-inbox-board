// Dr. Pool inbox board - standalone public page (GitHub Pages). No login.
// Reads the board through the Supabase function get_inbox_board() and checks items off
// through inbox_board_toggle(); both only expose / change board fields.
// The hourly scheduled task fills the board from the info@drpool.us inbox.
(function () {
  var SUPABASE_URL = "https://nulgnedluaydgkcqonoh.supabase.co";
  var SUPABASE_KEY = "sb_publishable_hYJ-gUit_qv0jQEZZC7dhw_4Kjl65i6"; // public key; data is protected by RLS
  var TZ = "America/New_York";
  var FRESH_MS = 60 * 60 * 1000;
  // Tab order, left to right. Keys match the chalkboard_items.bucket values (no data migration).
  var BUCKETS = [
    { key: "action", label: "Action", hint: "Someone asks us to do something and no other tab fits", accent: "var(--c-action)" },
    { key: "leads", label: "New requests & leads", hint: "New service requests, quote asks, prospects", accent: "var(--c-lead)" },
    { key: "pending", label: "Estimates pending", hint: "Estimates sent, questions or revisions, no yes yet", accent: "var(--c-ask)" },
    { key: "approved", label: "Approved", hint: "Customer said yes: approved estimates, signed agreements", accent: "var(--c-ok)" },
    { key: "cancel", label: "Cancellations", hint: "Customers ending or pausing service", accent: "var(--c-cancel)" },
    { key: "complaints", label: "Complaints", hint: "Service concerns and unhappy customers", accent: "var(--c-warn)" },
    { key: "suppliers", label: "Suppliers", hint: "Vendor orders, invoices, supplier and internal notes", accent: "var(--c-misc)" },
    { key: "payments", label: "Payments", hint: "All receipts. NMI and AvidXchange are pinned on top", accent: "var(--c-pay)", sum: true },
    { key: "admin", label: "Admin", hint: "Contracts, insurance, taxes, property-management admin", accent: "var(--c-admin)" }
  ];
  var OTHER = { key: "__other", label: "Other", hint: "Anything that does not match a tab", accent: "var(--c-misc)" };
  // Payments that must stand out at the top of the Payments tab: the NMI settlement report and AvidXchange approvals.
  function keyPayment(it) {
    if (it.bucket !== "payments") return "";
    var t = (it.title || "") + " " + (it.id || "");
    if (/avidxchange/i.test(t)) return "AvidXchange approval";
    if (/\bnmi\b/i.test(t) && /settle/i.test(t)) return "NMI settlement";
    return "";
  }
  var activeTab = "__all";   // default: one scrolling list; tabs are optional filters


  var sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  var myName = "", items = [], meta = null, people = ["Office","Daniel","David","Juliana","Malu","Aldo","Geffet"];
  try { myName = localStorage.getItem("drpool-board-name") || ""; } catch (e) {}

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function toast(msg) { var t = $("toast"); t.textContent = msg; t.hidden = false; clearTimeout(toast.h); toast.h = setTimeout(function () { t.hidden = true; }, 2800); }
  function dayKey(d) { return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d); }
  function fmtTime(iso) {
    var d = new Date(iso); if (isNaN(d)) return "";
    var day = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric" }).format(d);
    var tm = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).format(d);
    return (dayKey(d) === dayKey(new Date()) ? "Today" : day) + " " + tm;
  }
  function ageDays(iso) { var d = new Date(iso); if (isNaN(d)) return 0; return Math.round((Date.parse(dayKey(new Date())) - Date.parse(dayKey(d))) / 86400000); }
  function ts(iso) { var t = Date.parse(iso); return isNaN(t) ? 0 : t; }
  function money(n) { return "$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function isFresh(it) { return !it.done && Date.now() - ts(it.created_at || it.at) < FRESH_MS; }
  function safeLink(u) { return typeof u === "string" && u.indexOf("https://") === 0 ? u : null; }
  function plain(it) { return it.title + (it.detail ? " - " + it.detail : "") + (it.amount != null ? " (" + money(it.amount) + ")" : "") + " [" + fmtTime(it.at) + "]"; }
  function copy(text, ok) {
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(function () { toast(ok); }, function () { toast("Could not copy"); });
    else toast("Copy not supported here");
  }

  /* ---------- data ---------- */
  var loading = false;
  function load() {
    if (loading) return; loading = true;
    sb.rpc("get_inbox_board").then(function (r) {
      if (r.error) { $("sweep").textContent = "Could not load the board. Retrying..."; return; }
      var b = r.data || {}; items = Array.isArray(b.items) ? b.items : []; meta = b.meta || null;
      if (Array.isArray(b.people) && b.people.length) people = b.people;
      render();
    }).finally(function () { loading = false; });
  }
  /* ---------- tag filter (top right) ---------- */
  var TAGMAP = { Daniel: ["daniel"], David: ["david"], Malu: ["malu", "ma"], Juliana: ["juliana", "ju"] };
  var tagSel = "";
  function matchTag(it) {
    if (!tagSel) return true;
    var keys = TAGMAP[tagSel] || [tagSel.toLowerCase()];
    var tg = (Array.isArray(it.tags) ? it.tags : []).map(function (t) { return String(t).toLowerCase().trim(); });
    var as = String(it.assigned_to || "").toLowerCase().trim();
    return keys.some(function (k) { return tg.indexOf(k) >= 0 || as === k; });
  }
  function drawTagFilter() {
    var host = $("tagFilter");
    if (!host) {
      host = el("div", "tagfilter"); host.id = "tagFilter"; host.setAttribute("role", "group"); host.setAttribute("aria-label", "Filter by tag");
      var hd = document.querySelector("header > div"); if (hd) hd.insertBefore(host, hd.firstChild);
    }
    host.textContent = "";
    ["", "Daniel", "David", "Malu", "Juliana"].forEach(function (n) {
      var b = el("button", "tfchip" + (tagSel === n ? " on" : ""), n || "Everyone"); b.type = "button"; b.setAttribute("aria-pressed", tagSel === n ? "true" : "false");
      b.addEventListener("click", function () { tagSel = (tagSel === n) ? "" : n; render(); });
      host.appendChild(b);
    });
  }
  /* ---------- check-off: replied = no question; not replied = "are you sure?" ---------- */
  var cdlg = null;
  function confirmDone(it, yes) {
    if (!cdlg) {
      cdlg = document.createElement("dialog"); cdlg.className = "assign";
      cdlg.innerHTML = '<form method="dialog"><h3>Are you sure?</h3><p class="assign-what"></p><p>We don\u2019t see a reply to this email. Mark it done anyway?</p>' +
        '<div class="assign-actions"><button class="btn" value="cancel" type="submit">No, keep it</button><button class="btn person current" id="cdYes" type="button">Yes, it\u2019s done</button></div></form>';
      document.body.appendChild(cdlg);
    }
    cdlg.querySelector(".assign-what").textContent = it.title;
    var y = cdlg.querySelector("#cdYes"), y2 = y.cloneNode(true); y.parentNode.replaceChild(y2, y);
    y2.addEventListener("click", function () { cdlg.close(); yes(); });
    if (cdlg.showModal) cdlg.showModal(); else cdlg.setAttribute("open", "");
  }
  function askName() {
    var n = window.prompt("Your name (shows who checked it off):", myName || "");
    if (n == null) return null; n = n.trim().slice(0, 40); if (!n) return null;
    myName = n; try { localStorage.setItem("drpool-board-name", n); } catch (e) {}
    $("who").textContent = "Checking off as " + n; return n;
  }
  function toggle(it) {
    if (!it.done && !it.replied_at) { confirmDone(it, function () { doToggle(it); }); return; }
    doToggle(it);
  }
  function doToggle(it) {
    var nowDone = !it.done;
    var by = myName || (nowDone ? askName() : "");
    if (nowDone && !by) return;
    var prev = { done: it.done, done_by: it.done_by, done_at: it.done_at };
    Object.assign(it, nowDone ? { done: true, done_by: by, done_at: new Date().toISOString() } : { done: false, done_by: null, done_at: null });
    render();
    sb.rpc("inbox_board_toggle", { p_id: it.id, p_done: nowDone, p_by: by || null }).then(function (r) {
      if (r.error || r.data === false) { Object.assign(it, prev); render(); toast("Could not save. Try again."); }
    });
  }


  /* ---------- assign to (sends it to that person's CRM inbox) ---------- */
  var dlg = null, dlgItem = null;
  function openAssign(it) {
    dlgItem = it;
    if (!dlg) {
      dlg = document.createElement("dialog"); dlg.className = "assign";
      dlg.innerHTML = '<form method="dialog"><h3>Assign to</h3><p class="assign-what"></p>' +
        '<div class="people"></div><label>Note (optional)<textarea maxlength="500" rows="3" placeholder="e.g. please call her back today"></textarea></label>' +
        '<div class="assign-actions"><button class="btn" value="cancel" type="submit">Cancel</button></div></form>';
      document.body.appendChild(dlg);
    }
    dlg.querySelector(".assign-what").textContent = it.title + (it.assigned_to ? " (now: " + it.assigned_to + ")" : "");
    dlg.querySelector("textarea").value = "";
    var box = dlg.querySelector(".people"); box.textContent = "";
    people.forEach(function (p) {
      var b = el("button", "btn person" + (p === it.assigned_to ? " current" : ""), p); b.type = "button";
      b.addEventListener("click", function () { doAssign(p); });
      box.appendChild(b);
    });
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", "");
  }
  function doAssign(to) {
    var it = dlgItem; if (!it) return;
    var by = myName || askName(); if (!by) return;
    var note = dlg.querySelector("textarea").value.trim();
    dlg.close ? dlg.close() : dlg.removeAttribute("open");
    var prev = it.assigned_to; it.assigned_to = to; render();
    sb.rpc("inbox_board_assign", { p_id: it.id, p_to: to, p_by: by, p_note: note || null }).then(function (r) {
      if (r.error) { it.assigned_to = prev; render(); toast("Could not assign. Try again."); return; }
      toast("Sent to " + to + "'s CRM inbox"); load();
    });
  }

  /* ---------- render ---------- */
  function row(it, accent) {
    var fresh = isFresh(it);
    var kp = keyPayment(it);
    var li = el("li", "item" + (it.done ? " done" : "") + (fresh ? " fresh" : "") + (kp ? " keypay" : (it.bucket === "payments" ? " quietpay" : "")));
    li.style.setProperty("--accent", accent);
    var cb = el("button", "check"); cb.type = "button"; cb.setAttribute("role", "checkbox");
    cb.setAttribute("aria-checked", it.done ? "true" : "false"); cb.setAttribute("aria-label", (it.done ? "Reopen: " : "Mark done: ") + it.title);
    cb.addEventListener("click", function () { toggle(it); });
    var main = el("div", "main"), ttl = el("div", "title"), link = safeLink(it.link);
    if (link) { var a = el("a", "mail", it.title); a.href = link; a.target = "_blank"; a.rel = "noopener noreferrer"; ttl.appendChild(a); }
    else ttl.textContent = it.title;
    main.appendChild(ttl);
    if (it.detail) main.appendChild(el("div", "detail", it.detail));
    var m = el("div", "meta");
    if (kp) m.appendChild(el("span", "keytag", kp));
    if (fresh) m.appendChild(el("span", "newtag", "NEW"));
    m.appendChild(el("span", null, fmtTime(it.at)));
    if (Array.isArray(it.tags) && it.tags.length) m.appendChild(el("span", null, "Tagged: " + it.tags.join(", ")));
    var age = ageDays(it.at);
    if (!it.done && age >= 1) m.appendChild(el("span", "old" + (age >= 3 ? " stale" : ""), age === 1 ? "from yesterday" : "still open: " + age + " days"));
    if (it.done) m.appendChild(el("span", null, "done " + (it.done_by ? "by " + it.done_by + " " : "") + fmtTime(it.done_at)));
    main.appendChild(m);
    var side = el("div", "side");
    if (it.amount != null) side.appendChild(el("div", "amt", money(it.amount)));
    if (link) { var o = el("a", "grab open", "Open email"); o.href = link; o.target = "_blank"; o.rel = "noopener noreferrer"; side.appendChild(o); }
    if (!it.done) {
      var g = el("button", "grab assign-btn" + (it.assigned_to ? " assigned" : ""), it.assigned_to ? "Assigned: " + it.assigned_to : "Assign to"); g.type = "button";
      g.addEventListener("click", function () { openAssign(it); });
      side.appendChild(g);
    }
    li.appendChild(cb); li.appendChild(main); li.appendChild(side);
    return li;
  }
  function render() {
    var open = items.filter(function (i) { return !i.done && matchTag(i); }).sort(function (a, b) { return ts(b.at) - ts(a.at); });
    var done = items.filter(function (i) { return i.done; }).sort(function (a, b) { return ts(b.done_at) - ts(a.done_at); });
    drawTagFilter();
    var host = $("sections"); host.textContent = ""; var payOpen = 0;
    var known = BUCKETS.map(function (b) { return b.key; });
    var tabs = BUCKETS.slice();
    var lists = {};
    tabs.concat([OTHER]).forEach(function (b) {
      lists[b.key] = open.filter(function (i) { return b.key === "__other" ? known.indexOf(i.bucket) < 0 : i.bucket === b.key; });
    });
    if (lists.__other.length) tabs.push(OTHER);
    // payments: pinned key receipts first, quiet rest after (each newest first)
    lists.payments = lists.payments.filter(keyPayment).concat(lists.payments.filter(function (i) { return !keyPayment(i); }));
    if (activeTab !== "__all" && !tabs.some(function (t) { return t.key === activeTab; })) activeTab = "action";
    var bar = el("div", "tabs"); bar.setAttribute("role", "tablist");
    tabs.forEach(function (b) {
      var list = lists[b.key], fc = list.filter(isFresh).length;
      var t = el("button", "tab" + (b.key === activeTab ? " on" : "") + (fc ? " hasnew" : "")); t.type = "button";
      t.setAttribute("role", "tab"); t.setAttribute("aria-selected", b.key === activeTab ? "true" : "false"); t.title = b.hint;
      t.style.setProperty("--accent", b.accent);
      var top = el("span", "tab-top"); top.appendChild(el("span", "tab-label", b.label));
      top.appendChild(el("span", "tab-count" + (list.length ? "" : " zero"), String(list.length)));
      if (fc) top.appendChild(el("span", "newtag tab-new", "NEW"));
      t.appendChild(top); t.appendChild(el("span", "tab-hint", b.hint));
      t.addEventListener("click", function () { activeTab = (activeTab === b.key) ? "__all" : b.key; try { localStorage.setItem("drpool-board-tab", activeTab); } catch (e) {} render(); });
      bar.appendChild(t);
    });
    var allBtn = el("button", "tab alltab" + (activeTab === "__all" ? " on" : "")); allBtn.type = "button"; allBtn.setAttribute("aria-pressed", activeTab === "__all" ? "true" : "false");
    allBtn.title = "Show every tab as one scrolling list. Tap a tab again to do the same.";
    var atop = el("span", "tab-top"); atop.appendChild(el("span", "tab-label", "All in one list")); atop.appendChild(el("span", "tab-count", String(open.length)));
    allBtn.appendChild(atop); allBtn.appendChild(el("span", "tab-hint", "Scroll through everything. Tap a tab to go back."));
    allBtn.addEventListener("click", function () { activeTab = activeTab === "__all" ? "action" : "__all"; try { localStorage.setItem("drpool-board-tab", activeTab); } catch (e) {} render(); });
    bar.appendChild(allBtn);
    host.appendChild(bar);
    tabs.forEach(function (b) {
      var list = lists[b.key];
      if (b.key === "payments" && list.length) { var t = 0; list.forEach(function (i) { t += Number(i.amount) || 0; }); payOpen = t; }
      if (activeTab !== "__all" && b.key !== activeTab) return;
      var sec = el("section"); sec.style.setProperty("--accent", b.accent); sec.setAttribute("role", "tabpanel");
      var h = el("h2"); h.appendChild(el("span", null, b.label)); h.appendChild(el("span", "count", list.length ? list.length + " open" : ""));
      if (b.sum && list.length) h.appendChild(el("span", "sum", "total " + money(payOpen)));
      sec.appendChild(h);
      sec.appendChild(el("p", "tabnote", b.hint));
      if (!list.length) sec.appendChild(el("p", "none", "None"));
      else { var ul = el("ul"); list.forEach(function (i) { ul.appendChild(row(i, b.accent)); }); sec.appendChild(ul); }
      host.appendChild(sec);
    });
    $("empty").hidden = open.length > 0;
    var st = $("stats"); st.textContent = "";
    function stat(cls, n, label) { var d = el("div", cls); d.appendChild(el("b", null, n)); d.appendChild(document.createTextNode(label)); st.appendChild(d); }
    stat("s-open", String(open.length), "open");
    var fc = open.filter(isFresh).length; if (fc) stat("s-new", String(fc), "new this hour");
    stat("s-action", String(open.filter(function (i) { return i.bucket === "action"; }).length), "need action");
    stat("s-pay", money(payOpen), "payments to log");
    var dl = $("doneList"); dl.textContent = ""; $("tray").hidden = !done.length; $("traySum").textContent = "Done (" + done.length + ")";
    done.forEach(function (i) { dl.appendChild(row(i, "var(--chalk-dim)")); });
    $("sweep").textContent = meta && meta.updatedAt ? "Last sweep " + fmtTime(meta.updatedAt) + (meta.window ? " · covers " + meta.window : "") : "Waiting for the first sweep";
  }
  $("copyAll").addEventListener("click", function () {
    var lines = [];
    BUCKETS.forEach(function (b) {
      var l = items.filter(function (i) { return !i.done && i.bucket === b.key; }); if (!l.length) return;
      lines.push(b.label.toUpperCase()); l.forEach(function (i) { lines.push("- " + plain(i)); });
    });
    copy(lines.length ? "Dr. Pool open items\n" + lines.join("\n") : "Nothing open.", "Open list copied");
  });
  /* SEARCH START */
  // Look-up filter: searches every tab, open and done. Matches all typed words (any order, partial, no accents/case).
  // Local items come from the page's own data; older done items (not loaded by get_inbox_board) come from the
  // search_inbox_board() function when it exists (see supabase/search_inbox_board.sql). Without it, search still works
  // on everything the board loaded, and says so.
  var SEARCH_CAP = 50, SEARCH_MIN_REMOTE = 2;
  function sFold(s) {
    var out = "", str = String(s == null ? "" : s);
    for (var i = 0; i < str.length; i++) {
      var c = str.charAt(i), f = c.normalize ? c.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase() : c.toLowerCase();
      out += f.length === 1 ? f : c;
    }
    return out;
  }
  function sWords(q) { return sFold(q).split(/\s+/).filter(Boolean).slice(0, 8); }
  function sHay(it) {
    return sFold([it.id, it.title, it.detail, it.status_note, it.contact_email, it.assigned_to, it.done_by,
      Array.isArray(it.tags) ? it.tags.join(" ") : "", it.amount != null ? String(it.amount) : "", it.customer_name, it.account_no].join(" "));
  }
  function sMatch(it, words) {
    if (!words.length) return false;
    var h = sHay(it);
    for (var i = 0; i < words.length; i++) if (h.indexOf(words[i]) < 0) return false;
    return true;
  }
  function sBucket(key) {
    var list = typeof BUCKETS !== "undefined" ? BUCKETS : [];
    for (var i = 0; i < list.length; i++) if (list[i].key === key) return list[i];
    return { key: key, label: key || "Other", accent: "var(--c-misc)" };
  }
  function sHighlight(root, words) {
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null), nodes = [], n;
    while ((n = walker.nextNode())) nodes.push(n);
    nodes.forEach(function (tn) {
      var text = tn.nodeValue, f = sFold(text), marks = [];
      words.forEach(function (w) { var p = 0, k; while ((k = f.indexOf(w, p)) >= 0) { marks.push([k, k + w.length]); p = k + w.length; } });
      if (!marks.length) return;
      marks.sort(function (x, y) { return x[0] - y[0]; });
      var merged = [marks[0]];
      for (var i = 1; i < marks.length; i++) { var l = merged[merged.length - 1]; if (marks[i][0] <= l[1]) l[1] = Math.max(l[1], marks[i][1]); else merged.push(marks[i]); }
      var frag = document.createDocumentFragment(), pos = 0;
      merged.forEach(function (m) {
        if (m[0] > pos) frag.appendChild(document.createTextNode(text.slice(pos, m[0])));
        var mk = document.createElement("mark"); mk.className = "sr-hit"; mk.textContent = text.slice(m[0], m[1]); frag.appendChild(mk); pos = m[1];
      });
      if (pos < text.length) frag.appendChild(document.createTextNode(text.slice(pos)));
      tn.parentNode.replaceChild(frag, tn);
    });
  }
  var sQuery = "", sRemote = [], sRemoteMore = false, sRemoteState = "idle", sSeq = 0, sTimer = null;
  function searchRefresh() {
    var host = $("searchResults"); if (!host) return;
    var words = sWords(sQuery), app = $("app");
    $("searchClear").hidden = !$("searchBox").value;
    if (!words.length) { host.hidden = true; host.textContent = ""; app.classList.remove("searching"); return; }
    app.classList.add("searching"); host.hidden = false;
    var byId = {}, all = [];
    items.forEach(function (it) { if (sMatch(it, words)) { byId[it.id] = 1; all.push(it); } });
    sRemote.forEach(function (it) { if (!byId[it.id]) { byId[it.id] = 1; all.push(it); } });
    all.sort(function (a, b) { return ts(b.at) - ts(a.at); });
    var more = sRemoteMore || all.length > SEARCH_CAP, shown = all.slice(0, SEARCH_CAP);
    host.textContent = "";
    if (!shown.length) host.appendChild(el("div", "sr-empty", sRemoteState === "loading" ? "Searching..." : "No matches"));
    else {
      var ul = el("ul");
      shown.forEach(function (it) {
        var b = sBucket(it.bucket), li = row(it, it.done ? "var(--chalk-dim)" : b.accent), m = li.querySelector(".meta");
        var tag = el("span", "sr-tag" + (it.done ? " sr-done" : ""), b.label + " · " + (it.done ? "done" : "open"));
        if (m) m.insertBefore(tag, m.firstChild);
        sHighlight(li.querySelector(".main"), words);
        ul.appendChild(li);
      });
      host.appendChild(ul);
    }
    var note = more ? "Showing first " + SEARCH_CAP + ". Type more words to narrow it down." : shown.length ? shown.length + (shown.length === 1 ? " match" : " matches") : "";
    if (sRemoteState === "loading" && shown.length) note += (note ? " " : "") + "Checking older items...";
    if (sRemoteState === "unavailable") note += (note ? " " : "") + "Searching open items and the last 7 days of done items only.";
    if (note) host.insertBefore(el("p", "sr-note", note), host.firstChild);
  }
  function searchRemote(q, seq) {
    if (sFold(q).replace(/\s+/g, "").length < SEARCH_MIN_REMOTE) { sRemote = []; sRemoteMore = false; sRemoteState = "idle"; return; }
    sRemoteState = "loading";
    sb.rpc("search_inbox_board", { p_q: q }).then(function (r) {
      if (seq !== sSeq) return;
      if (r.error || !r.data) { sRemote = []; sRemoteMore = false; sRemoteState = "unavailable"; }
      else { sRemote = Array.isArray(r.data.items) ? r.data.items : []; sRemoteMore = !!r.data.more; sRemoteState = "ok"; }
      searchRefresh();
    }, function () { if (seq !== sSeq) return; sRemoteState = "unavailable"; searchRefresh(); });
  }
  function searchRun() {
    var q = $("searchBox").value.trim(); sSeq++; sQuery = q; sRemote = []; sRemoteMore = false; sRemoteState = "idle";
    if (sWords(q).length) searchRemote(q, sSeq);
    searchRefresh();
  }
  function searchClear() { $("searchBox").value = ""; clearTimeout(sTimer); searchRun(); }
  $("searchBox").addEventListener("input", function () { clearTimeout(sTimer); $("searchClear").hidden = !this.value; sTimer = setTimeout(searchRun, 150); });
  $("searchBox").addEventListener("keydown", function (e) { if (e.key === "Escape") { searchClear(); } });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && sQuery && !(dlg && dlg.open)) searchClear(); });
  $("searchClear").addEventListener("click", function () { searchClear(); $("searchBox").focus(); });
  // keep results in step with check-offs, assigns and the minute refresh (they all call render())
  var renderBase = render;
  render = function () { renderBase(); searchRefresh(); };
  /* SEARCH END */

  $("who").textContent = myName ? "Checking off as " + myName : "";
  $("who").addEventListener("click", askName);
  $("app").hidden = false;
  load();
  // refresh every minute (picks up the hourly sweep and other people's check-offs; lets the NEW glow expire)
  setInterval(function () { if (document.visibilityState === "visible") load(); }, 60000);
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") load(); });
})();
