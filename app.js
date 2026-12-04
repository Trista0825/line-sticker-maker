/* 介面邏輯 */
(function () {
  "use strict";
  var C = window.LineCore;
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var natural = function (a, b) { return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }); };
  var IMG_RE = /\.(png|webp|jpe?g)$/i;

  var state = {
    mode: "emoji",
    items: [],
    trim: true,
    pixel: false,
    defSec: 1,
    defPlays: 1,
    tab: { source: 0, custom: null, result: null },
    main: { source: 0, result: null }
  };
  var nextId = 1;

  function spec() { return C.SPECS[state.mode]; }

  // ---------- 載入圖片 ----------
  function loadFrame(file) {
    return createImageBitmap(file).then(function (bmp) {
      return { name: file.name, bmp: bmp, url: URL.createObjectURL(file) };
    });
  }
  function loadFrames(files) {
    files = Array.prototype.filter.call(files, function (f) { return IMG_RE.test(f.name); });
    files.sort(function (a, b) { return natural(a.name, b.name); });
    return Promise.all(files.map(function (f) {
      return loadFrame(f).catch(function () { return null; });
    })).then(function (arr) { return arr.filter(Boolean); });
  }

  function newItem(frames) {
    return { id: nextId++, frames: frames || [], sec: state.defSec, plays: state.defPlays, result: null, dirty: true };
  }

  // ---------- 影像處理 ----------
  function canvas(w, h) {
    var c = document.createElement("canvas");
    c.width = w; c.height = h;
    return c;
  }
  function pixelsOf(bmp) {
    var c = canvas(bmp.width, bmp.height), g = c.getContext("2d");
    g.drawImage(bmp, 0, 0);
    return g.getImageData(0, 0, c.width, c.height);
  }

  // 把一組畫格對齊、裁邊、縮放到目標尺寸，回傳 RGBA ArrayBuffer 陣列
  // target: {w,h} 固定畫布；或 {maxW,maxH} 依比例縮放到上限
  function normalize(bmps, target) {
    var W = 0, H = 0;
    bmps.forEach(function (b) { W = Math.max(W, b.width); H = Math.max(H, b.height); });
    // 每格置中到同一張 W×H 畫布
    var layers = bmps.map(function (b) {
      var c = canvas(W, H), g = c.getContext("2d");
      g.drawImage(b, Math.floor((W - b.width) / 2), Math.floor((H - b.height) / 2));
      return c;
    });
    var x0 = 0, y0 = 0, x1 = W - 1, y1 = H - 1;
    if (state.trim) {
      x0 = W; y0 = H; x1 = -1; y1 = -1;
      layers.forEach(function (c) {
        var d = c.getContext("2d").getImageData(0, 0, W, H).data;
        for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) {
          if (d[(y * W + x) * 4 + 3] > 0) {
            if (x < x0) x0 = x; if (x > x1) x1 = x;
            if (y < y0) y0 = y; if (y > y1) y1 = y;
          }
        }
      });
      if (x1 < 0) { x0 = 0; y0 = 0; x1 = W - 1; y1 = H - 1; }
    }
    var cw = x1 - x0 + 1, ch = y1 - y0 + 1;
    var outW, outH, dw, dh;
    if (target.w) {
      var s = Math.min(target.w / cw, target.h / ch);
      outW = target.w; outH = target.h;
      dw = Math.round(cw * s); dh = Math.round(ch * s);
    } else {
      var s2 = Math.min(target.maxW / cw, target.maxH / ch);
      outW = Math.min(target.maxW, Math.round(cw * s2));
      outH = Math.min(target.maxH, Math.round(ch * s2));
      dw = outW; dh = outH;
    }
    var dx = Math.floor((outW - dw) / 2), dy = Math.floor((outH - dh) / 2);
    var frames = layers.map(function (src) {
      var c = canvas(outW, outH), g = c.getContext("2d");
      g.imageSmoothingEnabled = !state.pixel;
      g.imageSmoothingQuality = "high";
      g.drawImage(src, x0, y0, cw, ch, dx, dy, dw, dh);
      var img = g.getImageData(0, 0, outW, outH), d = img.data;
      for (var i = 0; i < d.length; i += 4) if (d[i + 3] === 0) { d[i] = d[i + 1] = d[i + 2] = 0; }
      return img.data.buffer;
    });
    return { w: outW, h: outH, frames: frames, srcW: cw, srcH: ch };
  }

  function makeApng(item, target, maxBytes, validateOpts) {
    var errs = [], warns = [];
    var n = item.frames.length;
    if (n === 0) return null;
    if (n > C.MAX_FRAMES) errs.push("上傳了 " + n + " 格，最多 " + C.MAX_FRAMES + " 格");
    if (item.sec * item.plays > C.MAX_TOTAL_SEC) errs.push("單次 " + item.sec + " 秒 × " + item.plays + " 次超過 4 秒");
    var norm = normalize(item.frames.map(function (f) { return f.bmp; }), target);
    var delays = C.distributeDelays(n, item.sec * 1000);
    var m = C.mergeDuplicates(norm.frames, delays);
    if (m.merged) warns.push("有 " + m.merged + " 格和前一格完全相同，已合併成較長的停留時間");
    if (m.frames.length < C.MIN_FRAMES) {
      errs.push("不同的畫格只有 " + m.frames.length + " 格，至少要 " + C.MIN_FRAMES + " 格");
      return { errs: errs, warns: warns, w: norm.w, h: norm.h };
    }
    var enc = C.encodeApng(m.frames, norm.w, norm.h, m.delays, item.plays, maxBytes);
    var info = C.inspectApng(enc.buf);
    errs = errs.concat(C.validateApng(info, spec(), validateOpts));
    if (enc.colors) warns.push("為了壓到大小上限，已減為 " + enc.colors + " 色（請確認預覽畫質）");
    var scale = Math.min(norm.w / norm.srcW, norm.h / norm.srcH);
    if (scale > 1.05) warns.push("原圖較小，已放大 " + scale.toFixed(1) + " 倍，可能會模糊");
    return { buf: enc.buf, info: info, errs: errs, warns: warns, w: norm.w, h: norm.h };
  }

  function itemTarget() {
    var sp = spec();
    return sp.fixedW ? { w: sp.fixedW, h: sp.fixedH } : { maxW: sp.maxW, maxH: sp.maxH };
  }

  function processItem(item) {
    var sp = spec();
    revoke(item.result);
    item.result = makeApng(item, itemTarget(), sp.maxBytes, sp.fixedW ? { w: sp.fixedW, h: sp.fixedH } : {});
    if (item.result && item.result.buf) item.result.url = URL.createObjectURL(new Blob([item.result.buf], { type: "image/png" }));
    item.dirty = false;
  }
  function revoke(r) { if (r && r.url) URL.revokeObjectURL(r.url); }

  // ---------- 排程（逐張處理，避免卡住畫面） ----------
  var queued = false;
  function schedule() {
    if (queued) return;
    queued = true;
    setTimeout(runQueue, 30);
  }
  function runQueue() {
    var item = state.items.find(function (it) { return it.dirty; });
    if (item) {
      updateCard(item, true);
      setTimeout(function () {
        try { processItem(item); } catch (e) { item.result = { errs: ["處理失敗：" + e.message], warns: [] }; item.dirty = false; }
        updateCard(item);
        runQueue();
      }, 10);
      return;
    }
    queued = false;
    processExtras();
    renderSummary();
  }
  function markAll() { state.items.forEach(function (it) { it.dirty = true; }); schedule(); }

  // ---------- tab / main ----------
  function processExtras() {
    var sp = spec();
    // tab.png
    revoke(state.tab.result);
    state.tab.result = null;
    var tabBmp = null;
    if (state.tab.source === "custom" && state.tab.custom) tabBmp = state.tab.custom.bmp;
    else {
      var src = state.items[state.tab.source] || state.items[0];
      if (src && src.frames.length) tabBmp = src.frames[0].bmp;
    }
    if (tabBmp) {
      var t = normalize([tabBmp], { w: C.TAB_W, h: C.TAB_H });
      var buf = C.encodePng(t.frames[0], C.TAB_W, C.TAB_H);
      state.tab.result = { buf: buf, url: URL.createObjectURL(new Blob([buf], { type: "image/png" })) };
    }
    $("#tabImg").src = state.tab.result ? state.tab.result.url : "";
    if (!state.tab.result) $("#tabImg").removeAttribute("src");

    // main.png（動態貼圖）
    revoke(state.main.result);
    state.main.result = null;
    if (sp.hasMain) {
      var m = state.items[state.main.source] || state.items[0];
      if (m && m.frames.length) {
        try {
          state.main.result = makeApng(m, { w: sp.mainW, h: sp.mainH }, sp.maxBytes, { w: sp.mainW, h: sp.mainH });
          if (state.main.result && state.main.result.buf)
            state.main.result.url = URL.createObjectURL(new Blob([state.main.result.buf], { type: "image/png" }));
        } catch (e) { state.main.result = { errs: ["處理失敗：" + e.message] }; }
      }
      var mr = state.main.result;
      if (mr && mr.url) $("#mainImg").src = mr.url; else $("#mainImg").removeAttribute("src");
      $("#mainStatus").innerHTML = !mr ? "需要先有至少一張貼圖" :
        mr.errs.length ? '<span style="color:var(--bad)">' + mr.errs.join("、") + "</span>" :
        "✓ 符合規格・" + C.fmtBytes(mr.info.bytes);
    }
  }

  // ---------- 畫面 ----------
  function secOptions(sel, val) {
    sel.innerHTML = "";
    [1, 2, 3, 4].forEach(function (s) {
      var o = document.createElement("option"); o.value = s; o.textContent = s + " 秒"; sel.appendChild(o);
    });
    sel.value = val;
  }
  function playOptions(sel, sec, val) {
    sel.innerHTML = "";
    for (var p = 1; p <= 4; p++) {
      if (sec * p > C.MAX_TOTAL_SEC) break;
      var o = document.createElement("option"); o.value = p; o.textContent = p + " 次"; sel.appendChild(o);
    }
    sel.value = Math.min(val, Math.floor(C.MAX_TOTAL_SEC / sec));
    return +sel.value;
  }

  function renderSpec() {
    var sp = spec();
    var size = sp.fixedW ? sp.fixedW + "×" + sp.fixedH + " px" : "最大 " + sp.maxW + "×" + sp.maxH + "，一邊 ≥ " + sp.minSide;
    var count = sp.counts.list ? sp.counts.list.join("、") + " 張" : sp.counts.min + "～" + sp.counts.max + " 張";
    var maxN = sp.counts.list ? sp.counts.list[sp.counts.list.length - 1] : sp.counts.max;
    var names = sp.fileName(0) + "～" + sp.fileName(maxN - 1) + (sp.hasMain ? "、main.png" : "") + "、tab.png";
    $("#spec").innerHTML = [
      ["張數", count], ["尺寸", size], ["每張大小", "小於 " + C.fmtBytes(sp.maxBytes)],
      ["畫格", "5～20 格"], ["時間", "1～4 整秒 × 1～4 次，總長 ≤ 4 秒"], ["ZIP 檔名", names]
    ].map(function (r) { return "<div><b>" + r[0] + "</b>" + r[1] + "</div>"; }).join("");
    document.querySelectorAll(".mode-btn").forEach(function (b) { b.classList.toggle("on", b.dataset.mode === state.mode); });
    $("#mainBox").hidden = !sp.hasMain;
    $("#emojiMainNote").hidden = sp.hasMain;
  }

  function renderItems() {
    var box = $("#items");
    box.innerHTML = "";
    state.items.forEach(function (item, idx) { box.appendChild(buildCard(item, idx)); });
    $("#empty").style.display = state.items.length ? "none" : "";
    renderSources();
    renderSummary();
  }

  function buildCard(item, idx) {
    var el = $("#itemTpl").content.firstElementChild.cloneNode(true);
    el.dataset.id = item.id;
    $(".num", el).textContent = spec().fileName(idx).replace(".png", "");
    var secSel = $('[data-k="sec"]', el), playSel = $('[data-k="plays"]', el);
    secOptions(secSel, item.sec);
    playOptions(playSel, item.sec, item.plays);
    secSel.onchange = function () {
      item.sec = +secSel.value;
      item.plays = playOptions(playSel, item.sec, item.plays);
      item.dirty = true; schedule();
    };
    playSel.onchange = function () { item.plays = +playSel.value; item.dirty = true; schedule(); };
    $('[data-k="files"]', el).onchange = function (e) { addFramesTo(item, e.target.files); e.target.value = ""; };
    el.querySelectorAll("[data-act]").forEach(function (b) {
      b.onclick = function () { itemAction(item, b.dataset.act); };
    });
    $(".preview", el).onclick = function () { replay(item, el); };
    bindDrop(el, function (files) { addFramesTo(item, files); });
    renderFrames(item, el);
    updateCard(item, item.dirty && item.frames.length > 0, el);
    return el;
  }

  function renderFrames(item, el) {
    var box = $(".frames", el);
    box.innerHTML = "";
    item.frames.forEach(function (f, i) {
      var d = document.createElement("div");
      d.className = "frame" + (i === 0 ? " first" : "");
      d.title = f.name + (i === 0 ? "（第 1 格＝不播放時顯示的靜態圖）" : "");
      d.innerHTML = '<div class="thumb checker"><img alt=""></div><div>' + (i === 0 ? "靜態圖" : i + 1) +
        '</div><div class="frame-ctl"><button data-a="l" title="往前">‹</button><button data-a="dup" title="複製這格（停留久一點）">＋</button><button data-a="x" title="刪除">×</button><button data-a="r" title="往後">›</button></div>';
      $("img", d).src = f.url;
      d.querySelectorAll("button").forEach(function (b) {
        b.onclick = function () {
          var a = b.dataset.a, fr = item.frames;
          if (a === "l" && i > 0) fr.splice(i - 1, 2, fr[i], fr[i - 1]);
          if (a === "r" && i < fr.length - 1) fr.splice(i, 2, fr[i + 1], fr[i]);
          if (a === "x") fr.splice(i, 1);
          if (a === "dup") fr.splice(i + 1, 0, fr[i]);
          item.dirty = true;
          renderFrames(item, el);
          if (a === "x" || a === "dup" || i === 0 || (a === "l" && i === 1)) renderSources();
          schedule();
        };
      });
      box.appendChild(d);
    });
  }

  function updateCard(item, busy, el) {
    el = el || document.querySelector('.card[data-id="' + item.id + '"]');
    if (!el) return;
    var st = $(".status", el), msgs = $(".msgs", el), meta = $(".meta", el), img = $(".preview img", el);
    el.classList.remove("good", "bad");
    msgs.innerHTML = "";
    if (!item.frames.length) {
      st.className = "status"; st.textContent = "尚未加入畫格";
      meta.textContent = ""; img.removeAttribute("src");
      return;
    }
    if (busy) { st.className = "status busy"; st.textContent = "處理中…"; return; }
    var r = item.result;
    if (!r) return;
    var ok = r.errs.length === 0;
    el.classList.add(ok ? "good" : "bad");
    st.className = "status " + (ok ? "ok" : "ng");
    st.textContent = ok ? "✓ 符合規格" : "✕ 需要修正";
    if (r.url) img.src = r.url; else img.removeAttribute("src");
    meta.innerHTML = r.info ?
      r.info.width + "×" + r.info.height + "・" + r.info.numFrames + " 格<br>" +
      (r.info.loopMs / 1000) + " 秒 × " + r.info.numPlays + " 次・" + C.fmtBytes(r.info.bytes) :
      item.frames.length + " 格";
    r.errs.forEach(function (t) { var li = document.createElement("li"); li.className = "err"; li.textContent = t; msgs.appendChild(li); });
    r.warns.forEach(function (t) { var li = document.createElement("li"); li.className = "warn"; li.textContent = t; msgs.appendChild(li); });
  }

  function replay(item, el) {
    var r = item.result;
    if (!r || !r.buf) return;
    revoke(r);
    r.url = URL.createObjectURL(new Blob([r.buf], { type: "image/png" }));
    $(".preview img", el).src = r.url;
  }

  function itemAction(item, act) {
    var i = state.items.indexOf(item);
    if (act === "del") { revoke(item.result); state.items.splice(i, 1); }
    if (act === "up" && i > 0) state.items.splice(i - 1, 2, state.items[i], state.items[i - 1]);
    if (act === "down" && i < state.items.length - 1) state.items.splice(i, 2, state.items[i + 1], state.items[i]);
    renderItems();
    schedule();
  }

  function renderSources() {
    var tabSel = $("#tabSource"), mainSel = $("#mainSource");
    var label = function (i) { return "第 " + spec().fileName(i).replace(".png", "") + " 張"; };
    tabSel.innerHTML = ""; mainSel.innerHTML = "";
    state.items.forEach(function (it, i) {
      tabSel.add(new Option(label(i) + " 的第 1 格", i));
      mainSel.add(new Option(label(i), i));
    });
    if (state.tab.custom) tabSel.add(new Option("自訂上傳：" + state.tab.custom.name, "custom"));
    if (state.tab.source !== "custom" && state.tab.source >= state.items.length) state.tab.source = 0;
    if (state.main.source >= state.items.length) state.main.source = 0;
    tabSel.value = state.tab.source;
    mainSel.value = state.main.source;
  }

  function renderSummary() {
    var sp = spec(), n = state.items.length;
    var probs = [];
    var countOk = sp.counts.list ? sp.counts.list.indexOf(n) >= 0 : n >= sp.counts.min && n <= sp.counts.max;
    if (!countOk) probs.push("目前 " + n + " 張，" + sp.name + "需要 " + (sp.counts.list ? sp.counts.list.join("、") : sp.counts.min + "～" + sp.counts.max) + " 張");
    var busy = state.items.some(function (it) { return it.dirty && it.frames.length; });
    var empty = state.items.filter(function (it) { return !it.frames.length; }).length;
    var bad = state.items.filter(function (it) { return it.frames.length && it.result && it.result.errs.length; }).length;
    if (empty) probs.push(empty + " 張還沒有畫格");
    if (bad) probs.push(bad + " 張不符合規格");
    if (!state.tab.result && n) probs.push("缺少 tab.png");
    if (sp.hasMain && n && (!state.main.result || state.main.result.errs.length)) probs.push("main.png 不符合規格");
    var ready = !busy && n > 0 && probs.length === 0;
    $("#summary").innerHTML = busy ? '<span class="dim">處理中…</span>' :
      ready ? '<span class="ok">✓ 全部 ' + n + " 張都符合規格，可以下載</span>" :
      n === 0 ? '<span class="dim">先加入圖片</span>' :
      probs.map(function (p) { return '<div class="ng">• ' + p + "</div>"; }).join("");
    var dl = $("#download");
    dl.disabled = !ready;
    dl.title = ready ? "" : "請先修正上面的問題";
  }

  // ---------- 匯入 ----------
  function addFramesTo(item, files) {
    loadFrames(files).then(function (frames) {
      if (!frames.length) return;
      item.frames = item.frames.concat(frames);
      item.dirty = true;
      renderItems();
      schedule();
    });
  }

  function addGroups(groups) {
    var keys = Object.keys(groups).sort(natural);
    return Promise.all(keys.map(function (k) { return loadFrames(groups[k]); })).then(function (all) {
      all.forEach(function (frames) { if (frames.length) state.items.push(newItem(frames)); });
      renderItems();
      schedule();
    });
  }

  function groupByPrefix(files) {
    var g = {};
    Array.prototype.forEach.call(files, function (f) {
      if (!IMG_RE.test(f.name)) return;
      var base = f.name.replace(/\.[^.]+$/, "");
      var key = base.replace(/[\s_\-.]*\d+$/, "") || "_";
      (g[key] = g[key] || []).push(f);
    });
    return g;
  }

  function groupByFolder(files) {
    var g = {};
    Array.prototype.forEach.call(files, function (f) {
      if (!IMG_RE.test(f.name)) return;
      var p = f.webkitRelativePath || f.name;
      var key = p.split("/").slice(0, -1).join("/") || "_";
      (g[key] = g[key] || []).push(f);
    });
    return g;
  }

  function bindDrop(el, onFiles) {
    el.addEventListener("dragover", function (e) { e.preventDefault(); e.stopPropagation(); el.classList.add("over"); });
    el.addEventListener("dragleave", function (e) { if (!el.contains(e.relatedTarget)) el.classList.remove("over"); });
    el.addEventListener("drop", function (e) {
      e.preventDefault(); e.stopPropagation(); el.classList.remove("over");
      if (e.dataTransfer.files.length) onFiles(e.dataTransfer.files);
    });
  }

  // ---------- 下載 ----------
  function download() {
    var sp = spec();
    var zip = new JSZip();
    state.items.forEach(function (it, i) { zip.file(sp.fileName(i), it.result.buf); });
    zip.file("tab.png", state.tab.result.buf);
    if (sp.hasMain) zip.file("main.png", state.main.result.buf);
    zip.generateAsync({ type: "blob", compression: "STORE" }).then(function (blob) {
      if (blob.size >= sp.zipMaxBytes) {
        alert("ZIP 為 " + C.fmtBytes(blob.size) + "，超過 " + C.fmtBytes(sp.zipMaxBytes) + " 上限。");
        return;
      }
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = (state.mode === "emoji" ? "line_animated_emoji" : "line_animated_sticker") + ".zip";
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
    });
  }

  // ---------- 綁定 ----------
  function init() {
    document.querySelectorAll(".mode-btn").forEach(function (b) {
      b.onclick = function () {
        if (state.mode === b.dataset.mode) return;
        state.mode = b.dataset.mode;
        renderSpec(); renderItems(); markAll();
      };
    });
    secOptions($("#allSec"), state.defSec);
    playOptions($("#allPlays"), state.defSec, state.defPlays);
    $("#allSec").onchange = function () { state.defSec = +this.value; state.defPlays = playOptions($("#allPlays"), state.defSec, state.defPlays); };
    $("#allPlays").onchange = function () { state.defPlays = +this.value; };
    $("#applyAll").onclick = function () {
      state.items.forEach(function (it) { it.sec = state.defSec; it.plays = state.defPlays; it.dirty = true; });
      renderItems(); schedule();
    };
    $("#addItem").onclick = function () { state.items.push(newItem()); renderItems(); };
    $("#clearAll").onclick = function () {
      if (state.items.length && !confirm("確定要清除全部嗎？")) return;
      state.items.forEach(function (it) { revoke(it.result); });
      state.items = []; renderItems(); schedule();
    };
    $("#importFiles").onchange = function (e) { addGroups(groupByPrefix(e.target.files)); e.target.value = ""; };
    $("#importDir").onchange = function (e) { addGroups(groupByFolder(e.target.files)); e.target.value = ""; };
    $("#trim").onchange = function () { state.trim = this.checked; markAll(); };
    $("#pixel").onchange = function () { state.pixel = this.checked; markAll(); };
    $("#darkBg").onchange = function () { document.body.classList.toggle("dark-bg", this.checked); };
    $("#tabSource").onchange = function () { state.tab.source = this.value === "custom" ? "custom" : +this.value; schedule(); };
    $("#mainSource").onchange = function () { state.main.source = +this.value; schedule(); };
    $("#tabUpload").onchange = function (e) {
      var f = e.target.files[0]; e.target.value = "";
      if (!f) return;
      loadFrame(f).then(function (fr) { state.tab.custom = fr; state.tab.source = "custom"; renderSources(); schedule(); });
    };
    $("#download").onclick = download;
    // 拖到空白區＝新增一張
    bindDrop($("#empty"), function (files) { addGroups(groupByPrefix(files)); });
    bindDrop($("#items"), function (files) { addGroups(groupByPrefix(files)); });
    renderSpec();
    renderItems();
  }

  window.__lineState = state; // 方便除錯
  init();
})();
