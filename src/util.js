// Pure helpers for Kompres Foto & Video. No DOM access here so they can be unit-tested with Bun.

export function fmtBytes(n) {
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${Math.round(n)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  const digits = v >= 100 ? 0 : v >= 10 ? 1 : 2;
  return `${v.toFixed(digits).replace('.', ',')} ${units[i]}`;
}

export function fmtDur(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
  return `${m}:${String(ss).padStart(2, '0')}`;
}

export function savedPercent(before, after) {
  if (!before || before <= 0) return 0;
  return Math.round((1 - after / before) * 100);
}

export function stripExt(name) {
  const n = String(name || '').trim();
  const dot = n.lastIndexOf('.');
  return dot > 0 ? n.slice(0, dot) : n;
}

export function compressedName(name, ext) {
  const base = stripExt(name) || 'file';
  return `${base}-kompres.${ext}`;
}

export function uniqueFileName(name, used) {
  if (!used.has(name)) {
    used.add(name);
    return name;
  }
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let i = 2; i < 10000; i++) {
    const candidate = `${stem} (${i})${ext}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
  }
  const fallback = `${stem}-${Date.now()}${ext}`;
  used.add(fallback);
  return fallback;
}

/** Photo output dimensions: fit inside maxDim (longest edge), never upscale, cap at hardCap. */
export function photoDims(srcW, srcH, maxDim, hardCap = 8192) {
  const sw = Math.max(1, Number(srcW) || 1);
  const sh = Math.max(1, Number(srcH) || 1);
  const longest = Math.max(sw, sh);
  let scale = 1;
  if (maxDim && maxDim > 0) scale = Math.min(scale, maxDim / longest);
  scale = Math.min(scale, hardCap / longest);
  return {
    w: Math.max(1, Math.round(sw * scale)),
    h: Math.max(1, Math.round(sh * scale)),
  };
}

export const VIDEO_PRESETS = {
  original: null,
  '1080': { landscape: [1920, 1080], portrait: [1080, 1920] },
  '720': { landscape: [1280, 720], portrait: [720, 1280] },
  '480': { landscape: [854, 480], portrait: [480, 854] },
  '360': { landscape: [640, 360], portrait: [360, 640] },
};

/** Video output dimensions for a resolution preset. Always even and at least 16px per side. */
export function videoDims(srcW, srcH, presetKey) {
  const sw = Math.max(1, Number(srcW) || 1);
  const sh = Math.max(1, Number(srcH) || 1);
  const preset = VIDEO_PRESETS[presetKey] || null;
  let w = sw;
  let h = sh;
  if (preset) {
    const box = sh > sw ? preset.portrait : preset.landscape;
    const scale = Math.min(1, box[0] / sw, box[1] / sh);
    w = sw * scale;
    h = sh * scale;
  }
  const even = (v) => 2 * Math.max(8, Math.floor(v / 2));
  return { w: even(w), h: even(h) };
}

const BPP = { low: 0.045, medium: 0.075, high: 0.12 };

export function calcBitrate(w, h, fps, quality, srcBitrate) {
  const bpp = BPP[quality] || BPP.medium;
  let br = w * h * fps * bpp;
  br = Math.max(180000, Math.min(br, 20000000));
  if (srcBitrate && srcBitrate > 0) {
    br = Math.min(br, Math.max(60000, srcBitrate * 0.9));
  }
  return Math.round(br);
}

let crcTable = null;

export function crc32(bytes) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Build a simple store-only ZIP (method 0). Good for already-compressed photos/videos.
 * entries: Array<{ name: string, data: Uint8Array }>
 * Returns a Blob with type application/zip.
 */
export function buildZip(entries, mime = 'application/zip') {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  const now = new Date();
  const dosTime =
    ((now.getHours() & 31) << 11) |
    ((now.getMinutes() & 63) << 5) |
    ((Math.floor(now.getSeconds() / 2)) & 31);
  const dosDate =
    (((now.getFullYear() - 1980) & 127) << 9) |
    (((now.getMonth() + 1) & 15) << 5) |
    (now.getDate() & 31);

  for (const entry of entries) {
    const nameBytes = enc.encode(entry.name);
    const data = entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data);
    const crc = crc32(data);

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 names
    lv.setUint16(8, 0, true); // store
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    parts.push(local, data);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    // extra len, comment len, disk start, internal attrs, external attrs stay 0
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    central.push(cd);

    offset += local.length + data.length;
  }

  const centralSize = central.reduce((sum, c) => sum + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  return new Blob([...parts, ...central, end], { type: mime });
}
