/* LINE 動態表情貼／動態貼圖：APNG 編碼與規格檢查核心（瀏覽器與 Node 共用） */
(function (root) {
  "use strict";
  var UPNG = root.UPNG || (typeof require === "function" ? require("./lib/UPNG.js") : null);

  // ---- 規格（依 LINE Creators Market 製作準則） ----
  var SPECS = {
    emoji: {
      key: "emoji",
      name: "動態表情貼",
      fixedW: 180, fixedH: 180,
      maxBytes: 300 * 1000,          // 每張小於 300KB
      zipMaxBytes: 20 * 1000 * 1000, // ZIP 小於 20MB
      counts: { min: 8, max: 40 },
      fileName: function (i) { return String(i + 1).padStart(3, "0") + ".png"; },
      hasMain: false
    },
    sticker: {
      key: "sticker",
      name: "動態貼圖",
      maxW: 320, maxH: 270, minSide: 270,
      maxBytes: 1000 * 1000,         // 每張小於 1MB
      zipMaxBytes: 60 * 1000 * 1000, // ZIP 小於 60MB
      counts: { list: [8, 16, 24] },
      fileName: function (i) { return String(i + 1).padStart(2, "0") + ".png"; },
      hasMain: true, mainW: 240, mainH: 240
    }
  };
  var TAB_W = 96, TAB_H = 74;
  var MIN_FRAMES = 5, MAX_FRAMES = 20, MAX_TOTAL_SEC = 4;

  // ---- CRC32 ----
  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(u8, start, len) {
    var c = 0xffffffff;
    for (var i = start; i < start + len; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function readChunks(u8) {
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var out = [], off = 8;
    while (off + 8 <= u8.length) {
      var len = dv.getUint32(off);
      var type = String.fromCharCode(u8[off + 4], u8[off + 5], u8[off + 6], u8[off + 7]);
      out.push({ type: type, off: off, len: len, data: off + 8 });
      off += 12 + len;
      if (type === "IEND") break;
    }
    return out;
  }

  // UPNG 寫入的 num_plays 固定為 0（無限循環），這裡改成指定的次數並重算 CRC
  function setNumPlays(buf, plays) {
    var u8 = new Uint8Array(buf.slice(0));
    var dv = new DataView(u8.buffer);
    readChunks(u8).forEach(function (c) {
      if (c.type === "acTL") {
        dv.setUint32(c.data + 4, plays);
        dv.setUint32(c.data + c.len, crc32(u8, c.off + 4, c.len + 4));
      }
    });
    return u8.buffer;
  }

  // 讀出 APNG 的實際內容，用來驗證輸出
  function inspectApng(buf) {
    var u8 = new Uint8Array(buf), dv = new DataView(buf);
    var info = { bytes: u8.length, width: 0, height: 0, numFrames: 1, numPlays: 0, delaysMs: [], animated: false, colorType: null };
    readChunks(u8).forEach(function (c) {
      if (c.type === "IHDR") {
        info.width = dv.getUint32(c.data);
        info.height = dv.getUint32(c.data + 4);
        info.colorType = u8[c.data + 9];
      } else if (c.type === "acTL") {
        info.animated = true;
        info.numFrames = dv.getUint32(c.data);
        info.numPlays = dv.getUint32(c.data + 4);
      } else if (c.type === "fcTL") {
        var num = dv.getUint16(c.data + 20), den = dv.getUint16(c.data + 22) || 100;
        info.delaysMs.push((num / den) * 1000);
      }
    });
    info.loopMs = info.delaysMs.reduce(function (a, b) { return a + b; }, 0);
    info.totalMs = info.loopMs * (info.numPlays || Infinity);
    return info;
  }

  // 把 totalMs 平均分給 n 格（整數毫秒，總和剛好等於 totalMs）
  function distributeDelays(n, totalMs) {
    var base = Math.floor(totalMs / n), rem = totalMs - base * n, out = [];
    for (var i = 0; i < n; i++) out.push(base + (i < rem ? 1 : 0));
    return out;
  }

  function sameFrame(a, b) {
    var x = new Uint32Array(a), y = new Uint32Array(b);
    if (x.length !== y.length) return false;
    for (var i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
    return true;
  }

  // 連續相同的畫格合併成一格（時間相加），避免 LINE 判定格數不符
  function mergeDuplicates(frames, delays) {
    var outF = [], outD = [], merged = 0;
    for (var i = 0; i < frames.length; i++) {
      if (outF.length && sameFrame(outF[outF.length - 1], frames[i])) {
        outD[outD.length - 1] += delays[i];
        merged++;
      } else {
        outF.push(frames[i]);
        outD.push(delays[i]);
      }
    }
    return { frames: outF, delays: outD, merged: merged };
  }

  // 編碼 APNG；超過大小上限時逐步減少顏色數
  var PALETTE_STEPS = [0, 256, 200, 160, 128, 96, 64, 48, 32];
  function encodeApng(frames, w, h, delays, plays, maxBytes) {
    var best = null;
    for (var s = 0; s < PALETTE_STEPS.length; s++) {
      var ps = PALETTE_STEPS[s];
      var copies = frames.map(function (f) { return f.slice(0); });
      var buf = UPNG.encode(copies, w, h, ps, delays.slice());
      if (frames.length > 1) buf = setNumPlays(buf, plays);
      best = { buf: buf, colors: ps, fits: buf.byteLength < maxBytes };
      if (best.fits) return best;
    }
    return best;
  }

  function encodePng(frame, w, h) {
    return UPNG.encode([frame.slice(0)], w, h, 0);
  }

  // 依規格檢查一張已輸出的 APNG，回傳錯誤訊息陣列
  function validateApng(info, spec, opts) {
    var errs = [];
    opts = opts || {};
    var expectW = opts.w, expectH = opts.h;
    if (expectW && (info.width !== expectW || info.height !== expectH))
      errs.push("尺寸應為 " + expectW + "×" + expectH + "，目前是 " + info.width + "×" + info.height);
    if (spec.maxW && !expectW) {
      if (info.width > spec.maxW || info.height > spec.maxH) errs.push("尺寸超過 " + spec.maxW + "×" + spec.maxH);
      if (Math.max(info.width, info.height) < spec.minSide) errs.push("寬或高至少要有一邊 ≥ " + spec.minSide + "px");
    }
    if (!info.animated) errs.push("不是動畫（只有 1 格）");
    if (info.numFrames < MIN_FRAMES) errs.push("畫格數 " + info.numFrames + "，至少要 " + MIN_FRAMES + " 格（不同的圖）");
    if (info.numFrames > MAX_FRAMES) errs.push("畫格數 " + info.numFrames + "，最多 " + MAX_FRAMES + " 格");
    if (info.numPlays < 1 || info.numPlays > 4) errs.push("播放次數需為 1～4 次");
    if (info.totalMs > MAX_TOTAL_SEC * 1000 + 0.5) errs.push("總播放時間超過 " + MAX_TOTAL_SEC + " 秒");
    if (Math.abs(info.loopMs / 1000 - Math.round(info.loopMs / 1000)) > 0.001) errs.push("單次播放時間需為整數秒");
    var limit = opts.maxBytes || spec.maxBytes;
    if (info.bytes >= limit) errs.push("檔案 " + fmtBytes(info.bytes) + "，需小於 " + fmtBytes(limit));
    return errs;
  }

  function fmtBytes(n) {
    if (n >= 1000 * 1000) return (n / 1000 / 1000).toFixed(2) + " MB";
    return (n / 1000).toFixed(1) + " KB";
  }

  var api = {
    SPECS: SPECS, TAB_W: TAB_W, TAB_H: TAB_H,
    MIN_FRAMES: MIN_FRAMES, MAX_FRAMES: MAX_FRAMES, MAX_TOTAL_SEC: MAX_TOTAL_SEC,
    crc32: crc32, setNumPlays: setNumPlays, inspectApng: inspectApng,
    distributeDelays: distributeDelays, mergeDuplicates: mergeDuplicates,
    encodeApng: encodeApng, encodePng: encodePng, validateApng: validateApng, fmtBytes: fmtBytes
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.LineCore = api;
})(typeof window !== "undefined" ? window : globalThis);
