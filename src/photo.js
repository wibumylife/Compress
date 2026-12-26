import {
  $,
  els,
  ICONS,
  nextFrame,
  toast,
  downloadBlob,
} from './core.js';
import {
  fmtBytes,
  savedPercent,
  compressedName,
  uniqueFileName,
  photoDims,
  buildZip,
} from './util.js';

const photo = { items: [], busy: false, busyLabel: '', seq: 0, zipBusy: false };
const settingControls = [els.photoQuality, els.photoFormat, els.photoResize, els.photoTarget];

function readSettings() {
  const mime = els.photoFormat.value === 'image/webp' ? 'image/webp' : 'image/jpeg';
  const quality = Math.min(1, Math.max(0.05, Number(els.photoQuality.value) / 100));
  const maxDim = Number(els.photoResize.value) || 0;
  const rawTarget = Number(els.photoTarget.value);
  const targetBytes = Number.isFinite(rawTarget) && rawTarget > 0 ? Math.round(rawTarget * 1024) : 0;
  return { mime, ext: mime === 'image/webp' ? 'webp' : 'jpg', quality, maxDim, targetBytes };
}

function humanPhotoError(err) {
  const msg = String(err && err.message ? err.message : err || '');
  if (/memory|allocation|too large|toBlob|failed to execute|canvas/i.test(msg)) {
    return 'Gambar terlalu besar untuk diproses di perangkat ini';
  }
  if (/decode|bitmap|image|gambar tidak bisa|format/i.test(msg)) {
    return 'Gambar tidak bisa dibaca browser ini';
  }
  return msg || 'Gagal mengompres gambar';
}

async function decodeImage(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch (err) {
      try {
        return await createImageBitmap(file);
      } catch (err2) {
        // fall through to Image fallback
      }
    }
  }
  return await new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Gambar tidak bisa dibaca browser ini'));
    };
    img.src = url;
  });
}

function renderPhotoCanvas(src, w, h, fill) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas tidak tersedia di browser ini');
  if (fill) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, w, h);
  return canvas;
}

function canvasToBlob(canvas, mime, quality) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Gagal mengompres gambar'));
        },
        mime,
        quality
      );
    } catch (err) {
      reject(err);
    }
  });
}

async function encodeAttempt(src, w, h, mime, q, fill) {
  const canvas = renderPhotoCanvas(src, w, h, fill);
  try {
    return await canvasToBlob(canvas, mime, q);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function compressPhoto(file, opts) {
  const src = await decodeImage(file);
  try {
    const srcW = src.width || src.naturalWidth;
    const srcH = src.height || src.naturalHeight;
    if (!srcW || !srcH) throw new Error('Ukuran gambar tidak valid');

    let { w, h } = photoDims(srcW, srcH, opts.maxDim);
    const fill = opts.mime === 'image/jpeg';
    const q0 = opts.quality;
    const attempt = (tw, th, q) => encodeAttempt(src, tw, th, opts.mime, q, fill);

    let blob = await attempt(w, h, q0);
    let targetMissed = false;

    if (opts.targetBytes && blob.size > opts.targetBytes) {
      const target = opts.targetBytes;
      const minQ = 0.1;
      const minBlob = await attempt(w, h, minQ);

      if (minBlob.size <= target) {
        // Turunkan kualitas saja: cari kualitas tertinggi yang masih di bawah target.
        let bestBlob = minBlob;
        let lo = minQ;
        let hi = q0;
        for (let i = 0; i < 8; i++) {
          const mid = Math.round(((lo + hi) / 2) * 100) / 100;
          if (mid <= lo || mid >= hi) break;
          const b = await attempt(w, h, mid);
          if (b.size <= target) {
            bestBlob = b;
            lo = mid;
          } else {
            hi = mid;
          }
        }
        blob = bestBlob;
      } else {
        // Kualitas minimum masih terlalu besar: kecilkan resolusi bertahap.
        let curW = w;
        let curH = h;
        let curQ = Math.min(q0, 0.75);
        let curBlob = minBlob;
        for (let step = 0; step < 5 && curBlob.size > target && Math.max(curW, curH) > 360; step++) {
          const ratio = Math.sqrt(target / curBlob.size) * 0.95;
          const factor = Math.max(0.5, Math.min(0.86, ratio));
          curW = Math.max(1, Math.round(curW * factor));
          curH = Math.max(1, Math.round(curH * factor));
          curQ = Math.min(q0, 0.75);
          curBlob = await attempt(curW, curH, curQ);
        }
        if (curBlob.size <= target) {
          let bestBlob = curBlob;
          let lo = 0.15;
          let hi = Math.min(q0, 0.95);
          for (let i = 0; i < 7; i++) {
            const mid = Math.round(((lo + hi) / 2) * 100) / 100;
            if (mid <= lo || mid >= hi) break;
            const b = await attempt(curW, curH, mid);
            if (b.size <= target) {
              bestBlob = b;
              lo = mid;
            } else {
              hi = mid;
            }
          }
          curBlob = bestBlob;
        }
        blob = curBlob;
        w = curW;
        h = curH;
      }
    }

    if (opts.targetBytes && blob.size > opts.targetBytes) targetMissed = true;
    return { blob, srcW, srcH, w, h, targetMissed };
  } finally {
    if (src && typeof src.close === 'function') {
      try {
        src.close();
      } catch (err) {
        // ignore
      }
    }
  }
}

function buildRow(item) {
  const li = document.createElement('li');
  li.className = 'file-item';
  li.dataset.id = String(item.id);
  li.innerHTML = `
    <div class="thumb">
      <span class="thumb-badge">${ICONS.image}</span>
      <img alt="" loading="lazy" decoding="async">
    </div>
    <div class="file-main">
      <div class="file-head">
        <strong class="file-name"></strong>
        <button type="button" class="icon-btn remove" aria-label="Hapus foto">${ICONS.x}</button>
      </div>
      <div class="file-meta">
        <span class="size-orig"></span>
        <span class="size-arrow" hidden>&rarr;</span>
        <span class="size-new" hidden></span>
        <span class="badge save" hidden></span>
      </div>
      <div class="file-sub"></div>
      <div class="progress-row" hidden>
        <div class="progress"><div class="progress-fill"></div></div>
        <span class="progress-pct"></span>
      </div>
    </div>
    <div class="file-actions" hidden>
      <a class="btn small primary download" hidden>${ICONS.download}<span>Unduh</span></a>
    </div>`;
  const refs = {
    thumbImg: $('img', li),
    name: $('.file-name', li),
    remove: $('.remove', li),
    sizeOrig: $('.size-orig', li),
    sizeArrow: $('.size-arrow', li),
    sizeNew: $('.size-new', li),
    badge: $('.badge', li),
    sub: $('.file-sub', li),
    progressRow: $('.progress-row', li),
    progressFill: $('.progress-fill', li),
    progressPct: $('.progress-pct', li),
    download: $('.download', li),
    actions: $('.file-actions', li),
  };
  item.el = li;
  item.refs = refs;
  refs.thumbImg.addEventListener('error', () => {
    refs.thumbImg.style.display = 'none';
  });
  refs.remove.addEventListener('click', () => removeItem(item));
  return li;
}

function renderItem(item) {
  const r = item.refs;
  const el = item.el;
  el.dataset.state = item.state;
  el.dataset.error = item.error ? 'true' : 'false';
  r.name.textContent = item.name;
  r.sizeOrig.textContent = fmtBytes(item.size);
  r.remove.hidden = photo.busy;
  r.remove.disabled = photo.busy;
  r.badge.className = 'badge save';

  if (item.state === 'queued') {
    r.sizeArrow.hidden = true;
    r.sizeNew.hidden = true;
    r.badge.hidden = true;
    r.sub.textContent = 'Siap dikompres';
    r.progressRow.hidden = true;
    r.progressRow.classList.remove('indeterminate');
    r.download.hidden = true;
    r.actions.hidden = true;
    r.thumbImg.src = item.srcUrl;
    r.thumbImg.style.display = '';
  } else if (item.state === 'working') {
    r.sizeArrow.hidden = true;
    r.sizeNew.hidden = true;
    r.badge.hidden = true;
    r.sub.textContent = 'Mengompres…';
    r.progressRow.hidden = false;
    r.progressRow.classList.add('indeterminate');
    r.actions.hidden = true;
    r.download.hidden = true;
  } else if (item.state === 'done' && item.result) {
    const res = item.result;
    r.sizeArrow.hidden = false;
    r.sizeNew.hidden = false;
    r.sizeNew.textContent = fmtBytes(res.size);
    r.badge.hidden = false;
    const pct = savedPercent(item.size, res.size);
    if (pct >= 0) {
      r.badge.textContent = `\u2212${pct}%`;
    } else {
      r.badge.textContent = `+${Math.abs(pct)}%`;
      r.badge.classList.add('warn');
    }
    let sub = `${res.srcW}\u00d7${res.srcH} \u2192 ${res.w}\u00d7${res.h}`;
    if (res.targetMissed) sub += ' · target belum tercapai';
    r.sub.textContent = sub;
    r.progressRow.hidden = true;
    r.progressRow.classList.remove('indeterminate');
    r.download.hidden = false;
    r.download.href = res.url;
    r.download.download = res.name;
    r.actions.hidden = false;
    r.thumbImg.src = res.url;
    r.thumbImg.style.display = '';
  } else {
    r.sizeArrow.hidden = true;
    r.sizeNew.hidden = true;
    r.badge.hidden = false;
    r.badge.textContent = 'Gagal';
    r.badge.classList.add('danger');
    r.sub.textContent = item.error || 'Gagal mengompres gambar';
    r.progressRow.hidden = true;
    r.progressRow.classList.remove('indeterminate');
    r.download.hidden = true;
    r.actions.hidden = true;
    r.thumbImg.src = item.srcUrl;
    r.thumbImg.style.display = '';
  }
}

function updateUI() {
  const total = photo.items.length;
  const done = photo.items.filter((i) => i.state === 'done' && i.result);
  const pending = photo.items.filter((i) => i.state === 'queued' || i.state === 'error').length;

  els.photoGo.disabled = photo.busy || pending === 0;
  if (photo.busy) els.photoGoLabel.textContent = photo.busyLabel || 'Mengompres…';
  else if (pending > 0) els.photoGoLabel.textContent = `Kompres ${pending} Foto`;
  else if (total > 0 && done.length > 0) els.photoGoLabel.textContent = 'Semua Foto Selesai';
  else els.photoGoLabel.textContent = 'Kompres Foto';

  els.photoClear.hidden = total === 0 || photo.busy;

  const disable = photo.busy;
  els.photoSettings.classList.toggle('is-disabled', disable);
  for (const c of settingControls) c.disabled = disable;
  els.photoInput.disabled = disable;
  els.photoDrop.setAttribute('aria-disabled', disable ? 'true' : 'false');

  for (const item of photo.items) {
    if (!item.refs) continue;
    item.refs.remove.hidden = disable;
    item.refs.remove.disabled = disable;
  }

  if (done.length > 0) {
    const orig = done.reduce((sum, i) => sum + i.size, 0);
    const now = done.reduce((sum, i) => sum + i.result.size, 0);
    const pct = savedPercent(orig, now);
    els.photoSummary.hidden = false;
    els.photoSumOrig.textContent = fmtBytes(orig);
    els.photoSumNew.textContent = fmtBytes(now);
    els.photoSumSave.textContent = pct >= 0 ? `\u2212${pct}%` : `+${Math.abs(pct)}%`;
  } else {
    els.photoSummary.hidden = true;
  }
}

function addFiles(fileList) {
  if (photo.busy) {
    toast('Tunggu proses kompresi selesai dulu ya');
    return;
  }
  const files = Array.from(fileList || []);
  const valid = files.filter((f) => f && f.size > 0 && isPhoto(f));
  if (!valid.length) {
    if (files.length) toast('File itu bukan gambar');
    return;
  }
  let added = 0;
  for (const file of valid) {
    const item = {
      id: ++photo.seq,
      file,
      name: file.name || 'foto',
      size: file.size,
      srcUrl: URL.createObjectURL(file),
      state: 'queued',
      result: null,
      error: null,
      el: null,
      refs: null,
    };
    photo.items.push(item);
    const li = buildRow(item);
    item.refs.name.textContent = item.name;
    item.refs.name.title = item.name;
    els.photoList.appendChild(li);
    renderItem(item);
    added++;
  }
  const skipped = files.length - added;
  if (skipped > 0) toast(`${skipped} file dilewati karena bukan gambar`);
  if (added) updateUI();
}

function isImageName(file) {
  return /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i.test(file.name || '');
}

function isPhoto(file) {
  return (file.type && file.type.startsWith('image/')) || isImageName(file);
}

function revokeItem(item) {
  if (item.srcUrl) {
    URL.revokeObjectURL(item.srcUrl);
    item.srcUrl = '';
  }
  if (item.result && item.result.url) {
    URL.revokeObjectURL(item.result.url);
    item.result.url = '';
  }
}

function removeItem(item) {
  if (photo.busy) return;
  revokeItem(item);
  photo.items = photo.items.filter((i) => i !== item);
  if (item.el) item.el.remove();
  updateUI();
}

async function compressAll() {
  if (photo.busy) return;
  const queue = photo.items.filter((i) => i.state === 'queued' || i.state === 'error');
  if (!queue.length) return;
  const opts = readSettings();
  photo.busy = true;
  let idx = 0;
  for (const item of queue) {
    idx++;
    photo.busyLabel = `Mengompres ${idx}/${queue.length}…`;
    item.state = 'working';
    item.error = null;
    if (item.result) {
      URL.revokeObjectURL(item.result.url);
      item.result = null;
    }
    renderItem(item);
    updateUI();
    await nextFrame();
    try {
      const res = await compressPhoto(item.file, opts);
      item.result = {
        blob: res.blob,
        url: URL.createObjectURL(res.blob),
        size: res.blob.size,
        w: res.w,
        h: res.h,
        srcW: res.srcW,
        srcH: res.srcH,
        targetMissed: res.targetMissed,
        name: compressedName(item.name, opts.ext),
      };
      item.state = 'done';
    } catch (err) {
      console.error('Kompres foto gagal:', err);
      item.state = 'error';
      item.error = humanPhotoError(err);
    }
    renderItem(item);
    updateUI();
    await nextFrame();
  }
  photo.busy = false;
  photo.busyLabel = '';
  for (const item of photo.items) {
    if (item.state === 'working') {
      item.state = 'queued';
      renderItem(item);
    }
  }
  updateUI();
  const ok = queue.filter((i) => i.state === 'done').length;
  const failed = queue.filter((i) => i.state === 'error').length;
  if (ok > 0 && failed > 0) toast(`${ok} foto berhasil, ${failed} gagal`);
  else if (ok > 0) toast(`${ok} foto selesai dikompres`);
  else if (failed > 0) toast('Foto gagal dikompres — lihat pesan di kartu');
}

function updateRangeFill() {
  const v = Number(els.photoQuality.value);
  const min = Number(els.photoQuality.min || 0);
  const max = Number(els.photoQuality.max || 100);
  const pct = ((v - min) / (max - min)) * 100;
  els.photoQuality.style.setProperty('--fill', pct.toFixed(1) + '%');
  els.photoQualityOut.textContent = `${v}%`;
}

function onSettingsChange() {
  updateRangeFill();
  if (photo.busy) return;
  let changed = false;
  for (const item of photo.items) {
    if (item.state === 'done' || item.state === 'error') {
      if (item.result) {
        URL.revokeObjectURL(item.result.url);
        item.result = null;
      }
      item.error = null;
      item.state = 'queued';
      renderItem(item);
      changed = true;
    }
  }
  if (changed) updateUI();
}

async function downloadZip() {
  if (photo.zipBusy) return;
  const done = photo.items.filter((i) => i.state === 'done' && i.result);
  if (!done.length) return;
  photo.zipBusy = true;
  els.photoZip.disabled = true;
  els.photoZipLabel.textContent = 'Menyiapkan ZIP…';
  try {
    const used = new Set();
    const entries = [];
    for (const item of done) {
      const data = new Uint8Array(await item.result.blob.arrayBuffer());
      entries.push({ name: uniqueFileName(item.result.name, used), data });
    }
    const zipBlob = buildZip(entries);
    downloadBlob(zipBlob, `kompres-foto-${done.length}.zip`);
    toast(`ZIP berisi ${done.length} foto siap diunduh`);
  } catch (err) {
    console.error(err);
    toast('Gagal membuat ZIP: ' + (err && err.message ? err.message : 'kesalahan tidak dikenal'));
  } finally {
    photo.zipBusy = false;
    els.photoZip.disabled = false;
    els.photoZipLabel.textContent = 'Unduh Semua (.zip)';
  }
}

export function initPhoto() {
  els.photoInput.addEventListener('change', () => {
    const files = Array.from(els.photoInput.files || []);
    els.photoInput.value = '';
    addFiles(files);
  });
  els.photoGo.addEventListener('click', compressAll);
  els.photoClear.addEventListener('click', () => {
    if (photo.busy) return;
    for (const item of photo.items) revokeItem(item);
    photo.items = [];
    els.photoList.innerHTML = '';
    updateUI();
  });
  els.photoQuality.addEventListener('input', onSettingsChange);
  els.photoFormat.addEventListener('change', onSettingsChange);
  els.photoResize.addEventListener('change', onSettingsChange);
  els.photoTarget.addEventListener('change', onSettingsChange);
  els.photoZip.addEventListener('click', downloadZip);
  updateRangeFill();
  updateUI();
}

export { addFiles as addPhotoFiles };
