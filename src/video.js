import {
  Input,
  Output,
  Conversion,
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  Mp4OutputFormat,
  WebMOutputFormat,
  CanvasSink,
  canEncodeVideo,
  canEncodeAudio,
  getFirstEncodableVideoCodec,
  Quality,
} from '../vendor/mediabunny.min.mjs';
import {
  $,
  els,
  ICONS,
  nextFrame,
  toast,
} from './core.js';
import {
  fmtBytes,
  fmtDur,
  savedPercent,
  compressedName,
  videoDims,
  calcBitrate,
} from './util.js';

const QUALITY_HINTS = {
  low: 'File paling kecil, detail cukup untuk berbagi.',
  medium: 'Keseimbangan ukuran dan kualitas — pilihan aman.',
  high: 'Detail lebih tajam, ukuran file lebih besar.',
};

class CancelError extends Error {
  constructor() {
    super('Dibatalkan');
    this.name = 'CancelError';
  }
}

const video = {
  items: [],
  busy: false,
  cancel: false,
  seq: 0,
  support: null,
  supportPromise: null,
  activeConversion: null,
  activeItem: null,
  analyzeChain: Promise.resolve(),
};

function safeCan(fn) {
  return Promise.resolve()
    .then(fn)
    .then((v) => !!v)
    .catch(() => false);
}

async function detectSupport() {
  const out = {
    webcodecs: typeof window !== 'undefined' && typeof window.VideoEncoder === 'function' && typeof window.VideoDecoder === 'function',
    avc: false,
    vp9: false,
    vp8: false,
    aac: false,
    opus: false,
  };
  if (!out.webcodecs) return out;
  out.avc = await safeCan(() => canEncodeVideo('avc', { width: 1280, height: 720 }));
  out.vp9 = await safeCan(() => canEncodeVideo('vp9', { width: 1280, height: 720 }));
  out.vp8 = await safeCan(() => canEncodeVideo('vp8', { width: 1280, height: 720 }));
  out.aac = await safeCan(() => canEncodeAudio('aac'));
  out.opus = await safeCan(() => canEncodeAudio('opus'));
  return out;
}

function updateCapabilityUI() {
  const s = video.support;
  const cap = els.videoCap;
  if (!cap) return;
  cap.classList.remove('cap-error');
  if (!s) return;
  if (!s.webcodecs) {
    cap.classList.add('cap-error');
    cap.textContent = 'Browser ini belum mendukung kompresi video (WebCodecs). Coba buka di Chrome terbaru.';
    return;
  }
  const parts = [];
  if (s.avc) parts.push(s.aac ? 'MP4 H.264 + AAC' : 'MP4 H.264 (audio AAC sesuai file)');
  else if (s.vp9 || s.vp8) parts.push(`WebM ${s.vp9 ? 'VP9' : 'VP8'}${s.opus ? ' + Opus' : ''}`);
  if (s.avc && !s.aac && (s.vp9 || s.vp8) && s.opus) parts.push('cadangan WebM + Opus');
  if (parts.length) {
    cap.textContent = `Encoder di HP ini: ${parts.join(' · ')}. Semua proses lokal, tanpa upload.`;
  } else {
    cap.classList.add('cap-error');
    cap.textContent = 'Encoder video tidak tersedia di browser ini. Coba Chrome terbaru atau perangkat lain.';
  }
}

function getSupport() {
  if (!video.supportPromise) {
    els.videoCap.textContent = 'Mendeteksi encoder video…';
    els.videoCap.classList.remove('cap-error');
    video.supportPromise = detectSupport()
      .then((s) => {
        video.support = s;
        updateCapabilityUI();
        return s;
      })
      .catch((err) => {
        console.error('Deteksi encoder gagal:', err);
        const s = { webcodecs: false, avc: false, vp9: false, vp8: false, aac: false, opus: false };
        video.support = s;
        updateCapabilityUI();
        return s;
      });
  }
  return video.supportPromise;
}

export function warmVideoSupport() {
  return getSupport();
}

function currentVideoQuality() {
  const checked = els.videoQuality.find((q) => q.checked);
  return checked ? checked.value : 'medium';
}

function updateQualityHint() {
  els.videoQualityHint.textContent = QUALITY_HINTS[currentVideoQuality()] || QUALITY_HINTS.medium;
}

function humanVideoError(err) {
  const name = err && err.name ? String(err.name) : '';
  const msg = String(err && err.message ? err.message : err || '');
  const low = `${name} ${msg}`.toLowerCase();
  if (name === 'CancelError' || name === 'ConversionCanceledError' || low.includes('canceled') || low.includes('cancelled') || msg === 'Dibatalkan') {
    return 'Dibatalkan';
  }
  if (typeof window === 'undefined' || typeof window.VideoEncoder !== 'function' || typeof window.VideoDecoder !== 'function') {
    return 'Browser ini belum mendukung kompresi video (WebCodecs). Coba Chrome terbaru.';
  }
  if (low.includes('memory') || low.includes('allocation') || low.includes('array buffer') || name === 'RangeError' || low.includes('quota')) {
    return 'Memori tidak cukup. Coba video lebih pendek atau resolusi lebih kecil.';
  }
  if (low.includes('audio')) {
    return 'Audio video ini tidak didukung di browser — coba matikan "Sertakan audio" lalu ulangi.';
  }
  if (low.includes('encoder') || low.includes('encoding')) {
    return 'Encoder video tidak mendukung ukuran/format ini. Coba turunkan resolusi.';
  }
  if (low.includes('unsupported') || low.includes('not supported') || low.includes('no decoder') || low.includes('codec')) {
    return 'Format atau codec video ini tidak didukung browser';
  }
  if (low.includes('invalid data') || low.includes('malformed') || low.includes('truncated') || low.includes('demux')) {
    return 'File video rusak atau formatnya tidak dikenali';
  }
  return msg || 'Gagal memproses video';
}

async function chooseVideoPlan(outW, outH, wantAudio, srcAudioCodec) {
  const avc = await safeCan(() => canEncodeVideo('avc', { width: outW, height: outH, frameRate: 30 }));
  let vp = null;
  if (!avc) {
    vp = await getFirstEncodableVideoCodec(['vp9', 'vp8'], { width: outW, height: outH, frameRate: 30 }).catch(() => null);
  }
  if (avc) {
    const aacOk = !wantAudio || srcAudioCodec === 'aac' || (await safeCan(() => canEncodeAudio('aac')));
    if (aacOk) {
      return {
        container: 'mp4',
        videoCodec: 'avc',
        audioCodec: wantAudio ? 'aac' : null,
        label: 'MP4 H.264',
        ext: 'mp4',
        droppedAudio: false,
      };
    }
  }
  if (!vp) {
    vp = await getFirstEncodableVideoCodec(['vp9', 'vp8'], { width: outW, height: outH, frameRate: 30 }).catch(() => null);
  }
  if (vp) {
    const opusOk = !wantAudio || srcAudioCodec === 'opus' || (await safeCan(() => canEncodeAudio('opus')));
    if (opusOk) {
      return {
        container: 'webm',
        videoCodec: vp,
        audioCodec: wantAudio ? 'opus' : null,
        label: `WebM ${String(vp).toUpperCase()}`,
        ext: 'webm',
        droppedAudio: false,
      };
    }
  }
  if (avc) {
    return { container: 'mp4', videoCodec: 'avc', audioCodec: null, label: 'MP4 H.264', ext: 'mp4', droppedAudio: wantAudio };
  }
  if (vp) {
    return { container: 'webm', videoCodec: vp, audioCodec: null, label: `WebM ${String(vp).toUpperCase()}`, ext: 'webm', droppedAudio: wantAudio };
  }
  return null;
}

async function compressVideo(item, opts, hooks) {
  const info = item.info;
  if (!info) throw new Error('Info video belum siap');
  const { w: outW, h: outH } = videoDims(info.w, info.h, opts.res);
  const srcFps = info.fps > 0 ? info.fps : 30;
  const fps = Math.round(Math.min(30, Math.max(1, srcFps)) * 1000) / 1000;
  const wantAudio = !!(opts.includeAudio && info.audio);
  const plan = await chooseVideoPlan(outW, outH, wantAudio, info.acodec);
  if (!plan) throw new Error('Encoder video tidak tersedia untuk ukuran ini di browser kamu');
  if (hooks.isCanceled()) throw new CancelError();

  const videoBitrate = calcBitrate(outW, outH, fps, opts.quality, info.bitrate);
  const input = new Input({ source: new BlobSource(item.file), formats: ALL_FORMATS });
  try {
    const buildAttempt = async (useAudio) => {
      const format = plan.container === 'mp4' ? new Mp4OutputFormat() : new WebMOutputFormat();
      const output = new Output({ format, target: new BufferTarget() });
      let audioConfig = { discard: true };
      if (useAudio) {
        audioConfig =
          info.acodec === plan.audioCodec
            ? { codec: plan.audioCodec }
            : { codec: plan.audioCodec, quality: new Quality(opts.quality) };
      }
      const conversion = await Conversion.init({
        input,
        output,
        video: {
          codec: plan.videoCodec,
          width: outW,
          height: outH,
          fit: 'contain',
          frameRate: fps,
          quality: new Quality({ bitrate: videoBitrate, bitrateMode: 'variable' }),
          forceTranscode: true,
        },
        audio: audioConfig,
        showWarnings: false,
      });
      return { output, conversion };
    };

    let useAudio = !!(wantAudio && plan.audioCodec);
    let attempt = await buildAttempt(useAudio);
    if (!attempt.conversion.isValid && useAudio) {
      try {
        await attempt.conversion.cancel();
      } catch (err) {
        // ignore
      }
      useAudio = false;
      plan.droppedAudio = true;
      attempt = await buildAttempt(false);
    }
    if (hooks.isCanceled()) {
      try {
        await attempt.conversion.cancel();
      } catch (err) {
        // ignore
      }
      throw new CancelError();
    }
    if (!attempt.conversion.isValid) {
      const reasons = (attempt.conversion.discardedTracks || [])
        .map((t) => t && t.reason)
        .filter(Boolean)
        .join('; ');
      throw new Error('Konversi tidak didukung' + (reasons ? ` (${reasons})` : ''));
    }

    const conversion = attempt.conversion;
    hooks.onConversion(conversion);
    let lastPaint = 0;
    conversion.onProgress = (p) => {
      const pct = Math.max(0, Math.min(1, Number(p) || 0));
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (pct >= 1 || now - lastPaint > 70) {
        lastPaint = now;
        hooks.onProgress(pct);
      }
    };

    await conversion.execute();
    if (hooks.isCanceled()) throw new CancelError();
    const buffer = attempt.output.target.buffer;
    if (!buffer) throw new Error('Hasil konversi kosong');
    hooks.onProgress(1);

    const blob = new Blob([buffer], { type: plan.container === 'mp4' ? 'video/mp4' : 'video/webm' });
    let audioNote = '';
    if (info.audio) {
      if (!wantAudio) audioNote = ' · tanpa audio';
      else if (plan.droppedAudio || !useAudio) audioNote = ' · audio tidak didukung';
    }
    return {
      blob,
      w: outW,
      h: outH,
      ext: plan.ext,
      formatLabel: plan.label,
      droppedAudio: !!(plan.droppedAudio && wantAudio),
      audioNote,
    };
  } finally {
    try {
      input.dispose();
    } catch (err) {
      // ignore
    }
  }
}

function canvasThumbUrl(source) {
  try {
    const c = document.createElement('canvas');
    c.width = source.width || 220;
    c.height = source.height || 220;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(source, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/jpeg', 0.72);
    c.width = 0;
    c.height = 0;
    return url;
  } catch (err) {
    return null;
  }
}

async function analyzeVideo(item) {
  let input = null;
  try {
    input = new Input({ source: new BlobSource(item.file), formats: ALL_FORMATS });
    const readable = await input.canRead();
    if (!readable) throw new Error('Format video tidak dikenali atau tidak didukung browser ini');
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('File ini tidak memiliki trek video');
    const w = await track.getDisplayWidth();
    const h = await track.getDisplayHeight();

    let dur = null;
    try {
      dur = await input.getDurationFromMetadata();
    } catch (err) {
      // ignore
    }
    if (!dur || !Number.isFinite(dur) || dur <= 0) {
      try {
        dur = await input.computeDuration();
      } catch (err) {
        // ignore
      }
    }
    if (!dur || !Number.isFinite(dur) || dur <= 0) dur = 0;

    const atrack = await input.getPrimaryAudioTrack();
    let acodec = null;
    if (atrack) {
      try {
        acodec = await atrack.getCodec();
      } catch (err) {
        acodec = null;
      }
    }

    let fps = 30;
    try {
      const metrics = await track.computeFrameRateMetrics({ targetPacketCount: 96 });
      if (metrics && metrics.averageFrameRate > 0) fps = metrics.averageFrameRate;
    } catch (err) {
      // keep default
    }

    let bitrate = null;
    try {
      bitrate = await track.getBitrate();
    } catch (err) {
      bitrate = null;
    }

    let thumb = null;
    try {
      const sink = new CanvasSink(track, { width: 220, height: 220, fit: 'cover', poolSize: 1 });
      let wrapped = await sink.getCanvas(Math.min(0.5, Math.max(0, dur * 0.25)));
      if (!wrapped) wrapped = await sink.getCanvas(0);
      if (wrapped) thumb = canvasThumbUrl(wrapped.canvas);
    } catch (err) {
      thumb = null;
    }

    item.info = {
      w: Math.round(w),
      h: Math.round(h),
      dur,
      audio: !!atrack,
      acodec: acodec || null,
      fps,
      bitrate: bitrate && Number.isFinite(bitrate) ? bitrate : null,
      thumb,
    };
    item.state = 'ready';
    item.error = null;
  } catch (err) {
    console.error('Analisis video gagal:', err);
    item.state = 'invalid';
    item.error = humanVideoError(err);
  } finally {
    try {
      if (input) input.dispose();
    } catch (err) {
      // ignore
    }
    if (video.items.includes(item)) {
      renderItem(item);
      updateUI();
    }
  }
}

function enqueueAnalyze(item) {
  video.analyzeChain = video.analyzeChain
    .then(() => analyzeVideo(item))
    .catch((err) => {
      console.error(err);
      item.state = 'invalid';
      item.error = humanVideoError(err);
      if (video.items.includes(item)) {
        renderItem(item);
        updateUI();
      }
    });
}

function buildRow(item) {
  const li = document.createElement('li');
  li.className = 'file-item';
  li.dataset.id = String(item.id);
  li.innerHTML = `
    <div class="thumb">
      <span class="thumb-badge">${ICONS.video}</span>
      <img alt="" loading="lazy" decoding="async">
    </div>
    <div class="file-main">
      <div class="file-head">
        <strong class="file-name"></strong>
        <button type="button" class="icon-btn remove" aria-label="Hapus video">${ICONS.x}</button>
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
      <button type="button" class="btn small ghost cancel" hidden>Batalkan</button>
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
    cancel: $('.cancel', li),
    download: $('.download', li),
    actions: $('.file-actions', li),
  };
  item.el = li;
  item.refs = refs;
  refs.thumbImg.addEventListener('error', () => {
    refs.thumbImg.style.display = 'none';
  });
  refs.remove.addEventListener('click', () => removeItem(item));
  refs.cancel.addEventListener('click', () => cancelActive(item));
  return li;
}

function renderItem(item) {
  const r = item.refs;
  const el = item.el;
  el.dataset.state = item.state;
  el.dataset.error = item.error ? 'true' : 'false';
  r.name.textContent = item.name;
  r.sizeOrig.textContent = fmtBytes(item.size);
  r.remove.hidden = video.busy;
  r.remove.disabled = video.busy;
  r.badge.className = 'badge save';

  const info = item.info;
  const infoLine = info
    ? `${info.w}\u00d7${info.h} · ${fmtDur(info.dur)}${info.audio ? '' : ' · tanpa audio'}`
    : '';

  if (info && info.thumb) {
    r.thumbImg.src = info.thumb;
    r.thumbImg.style.display = '';
  }

  if (item.state === 'analyzing') {
    r.sizeArrow.hidden = true;
    r.sizeNew.hidden = true;
    r.badge.hidden = true;
    r.sub.textContent = 'Memeriksa video…';
    r.progressRow.hidden = true;
    r.progressRow.classList.remove('indeterminate');
    r.actions.hidden = true;
    r.cancel.hidden = true;
    r.download.hidden = true;
  } else if (item.state === 'invalid') {
    r.sizeArrow.hidden = true;
    r.sizeNew.hidden = true;
    r.badge.hidden = false;
    r.badge.textContent = 'Tidak didukung';
    r.badge.classList.add('danger');
    r.sub.textContent = item.error || 'Format video tidak dikenali';
    r.progressRow.hidden = true;
    r.progressRow.classList.remove('indeterminate');
    r.actions.hidden = true;
    r.cancel.hidden = true;
    r.download.hidden = true;
  } else if (item.state === 'ready') {
    r.sizeArrow.hidden = true;
    r.sizeNew.hidden = true;
    r.progressRow.hidden = true;
    r.progressRow.classList.remove('indeterminate');
    r.progressFill.style.width = '0%';
    r.progressPct.textContent = '';
    r.actions.hidden = true;
    r.cancel.hidden = true;
    r.download.hidden = true;
    if (item.error) {
      r.badge.hidden = false;
      if (item.error === 'Dibatalkan') {
        r.badge.className = 'badge warn';
        r.badge.textContent = 'Dibatalkan';
      } else {
        r.badge.className = 'badge danger';
        r.badge.textContent = 'Gagal';
      }
      r.sub.textContent = item.error;
    } else {
      r.badge.hidden = true;
      r.sub.textContent = infoLine;
    }
  } else if (item.state === 'working') {
    r.sizeArrow.hidden = true;
    r.sizeNew.hidden = true;
    r.badge.hidden = true;
    r.sub.textContent = info ? `${info.w}\u00d7${info.h} · ${fmtDur(info.dur)} · mengompres…` : 'Mengompres…';
    r.progressRow.hidden = false;
    r.progressRow.classList.remove('indeterminate');
    const pct = Math.round((item.progress || 0) * 100);
    r.progressFill.style.width = `${pct}%`;
    r.progressPct.textContent = `${pct}%`;
    r.cancel.hidden = false;
    r.cancel.disabled = false;
    r.download.hidden = true;
    r.actions.hidden = false;
  } else if (item.state === 'done' && item.result) {
    const res = item.result;
    r.sizeArrow.hidden = false;
    r.sizeNew.hidden = false;
    r.sizeNew.textContent = fmtBytes(res.size);
    const pct = savedPercent(item.size, res.size);
    r.badge.hidden = false;
    if (pct >= 0) {
      r.badge.textContent = `\u2212${pct}%`;
    } else {
      r.badge.textContent = `+${Math.abs(pct)}%`;
      r.badge.classList.add('warn');
    }
    const durTxt = info ? ` · ${fmtDur(info.dur)}` : '';
    r.sub.textContent = `${info ? `${info.w}\u00d7${info.h} \u2192 ` : ''}${res.w}\u00d7${res.h}${durTxt} · ${res.formatLabel}${res.audioNote || ''}`;
    r.progressRow.hidden = true;
    r.progressRow.classList.remove('indeterminate');
    r.progressFill.style.width = '0%';
    r.progressPct.textContent = '';
    r.cancel.hidden = true;
    r.download.hidden = false;
    r.download.href = res.url;
    r.download.download = res.name;
    r.actions.hidden = false;
  }
}

function updateProgress(item) {
  if (!item.refs || item.state !== 'working') return;
  const pct = Math.max(0, Math.min(100, Math.round((item.progress || 0) * 100)));
  item.refs.progressFill.style.width = `${pct}%`;
  item.refs.progressPct.textContent = `${pct}%`;
}

function updateUI() {
  const ready = video.items.filter((i) => i.state === 'ready').length;
  const analyzing = video.items.filter((i) => i.state === 'analyzing').length;

  els.videoGo.disabled = video.busy || analyzing > 0 || ready === 0;
  if (video.busy) els.videoGoLabel.textContent = 'Mengompres Video…';
  else if (analyzing > 0) els.videoGoLabel.textContent = 'Memeriksa Video…';
  else if (ready > 0) els.videoGoLabel.textContent = `Kompres ${ready} Video`;
  else if (video.items.length > 0) els.videoGoLabel.textContent = 'Tidak Ada Video Siap';
  else els.videoGoLabel.textContent = 'Kompres Video';

  els.videoClear.hidden = video.items.length === 0 || video.busy;

  const disable = video.busy;
  els.videoSettings.classList.toggle('is-disabled', disable);
  els.videoRes.disabled = disable;
  els.videoAudio.disabled = disable;
  for (const q of els.videoQuality) q.disabled = disable;
  els.videoInput.disabled = disable;
  els.videoDrop.setAttribute('aria-disabled', disable ? 'true' : 'false');

  for (const item of video.items) {
    if (!item.refs) continue;
    item.refs.remove.hidden = disable;
    item.refs.remove.disabled = disable;
  }
}

function revokeItem(item) {
  if (item.result && item.result.url) {
    URL.revokeObjectURL(item.result.url);
    item.result.url = '';
  }
}

function removeItem(item) {
  if (video.busy) return;
  revokeItem(item);
  video.items = video.items.filter((i) => i !== item);
  if (item.el) item.el.remove();
  updateUI();
}

async function cancelActive(item) {
  if (video.activeItem !== item || !video.busy) return;
  video.cancel = true;
  if (item.refs) item.refs.cancel.disabled = true;
  if (video.activeConversion) {
    try {
      await video.activeConversion.cancel();
    } catch (err) {
      // ignore
    }
  }
}

function addFiles(fileList) {
  if (video.busy) {
    toast('Tunggu proses kompresi selesai dulu ya');
    return;
  }
  const files = Array.from(fileList || []);
  const valid = files.filter((f) => f && f.size > 0 && isVideo(f));
  if (!valid.length) {
    if (files.length) toast('File itu bukan video');
    return;
  }
  let added = 0;
  let big = 0;
  for (const file of valid) {
    const item = {
      id: ++video.seq,
      file,
      name: file.name || 'video',
      size: file.size,
      state: 'analyzing',
      info: null,
      result: null,
      error: null,
      progress: 0,
      el: null,
      refs: null,
    };
    video.items.push(item);
    const li = buildRow(item);
    item.refs.name.textContent = item.name;
    item.refs.name.title = item.name;
    els.videoList.appendChild(li);
    renderItem(item);
    enqueueAnalyze(item);
    added++;
    if (file.size > 600 * 1024 * 1024) big++;
  }
  if (big > 0) toast('Video di atas 600 MB bisa berat dan memakan memori');
  else if (files.length - added > 0) toast(`${files.length - added} file dilewati karena bukan video`);
  if (added) updateUI();
}

function isVideoName(file) {
  return /\.(mp4|m4v|mov|webm|mkv|3gp|3g2|ts|mts|m2ts|avi|flv|ogv)$/i.test(file.name || '');
}

function isVideo(file) {
  return (file.type && file.type.startsWith('video/')) || isVideoName(file);
}

async function compressAll() {
  if (video.busy) return;
  const queue = video.items.filter((i) => i.state === 'ready');
  if (!queue.length) return;

  const support = await getSupport();
  if (!support.webcodecs) {
    toast('Browser ini belum mendukung kompresi video');
    return;
  }

  const opts = {
    res: els.videoRes.value,
    quality: currentVideoQuality(),
    includeAudio: els.videoAudio.checked,
  };

  video.busy = true;
  video.cancel = false;
  updateUI();

  let completed = 0;
  let failed = 0;
  let canceled = false;

  for (const item of queue) {
    if (video.cancel) {
      canceled = true;
      break;
    }
    if (!video.items.includes(item) || item.state !== 'ready') continue;

    item.state = 'working';
    item.error = null;
    item.progress = 0;
    if (item.result) {
      URL.revokeObjectURL(item.result.url);
      item.result = null;
    }
    video.activeItem = item;
    video.activeConversion = null;
    renderItem(item);
    updateUI();
    await nextFrame();

    try {
      const res = await compressVideo(item, opts, {
        onConversion: (conversion) => {
          video.activeConversion = conversion;
          if (video.cancel) conversion.cancel().catch(() => {});
        },
        onProgress: (p) => {
          item.progress = p;
          updateProgress(item);
        },
        isCanceled: () => video.cancel || !video.items.includes(item),
      });

      if (!video.items.includes(item)) continue;

      item.result = {
        blob: res.blob,
        url: URL.createObjectURL(res.blob),
        size: res.blob.size,
        w: res.w,
        h: res.h,
        ext: res.ext,
        formatLabel: res.formatLabel,
        droppedAudio: res.droppedAudio,
        audioNote: res.audioNote,
        name: compressedName(item.name, res.ext),
      };
      item.state = 'done';
      completed++;
      const pct = savedPercent(item.size, res.blob.size);
      if (res.droppedAudio) toast('Audio tidak didukung di browser ini — hasil tanpa audio');
      else toast(`Video selesai: ${pct >= 0 ? 'hemat ' + pct + '%' : 'ukuran naik ' + Math.abs(pct) + '%'}`);
    } catch (err) {
      console.error('Kompres video gagal:', err);
      const msg = humanVideoError(err);
      item.state = 'ready';
      item.error = msg;
      if (msg === 'Dibatalkan') {
        canceled = true;
        video.cancel = true;
      } else {
        failed++;
      }
    } finally {
      video.activeConversion = null;
      video.activeItem = null;
      item.progress = 0;
      if (video.items.includes(item)) renderItem(item);
      updateUI();
      await nextFrame();
    }
  }

  video.busy = false;
  video.cancel = false;
  video.activeConversion = null;
  video.activeItem = null;
  for (const item of video.items) {
    if (item.state === 'working') {
      item.state = 'ready';
      item.progress = 0;
      renderItem(item);
    }
  }
  updateUI();

  if (canceled) toast('Kompresi video dibatalkan');
  else if (completed > 0 && failed > 0) toast(`${completed} video berhasil, ${failed} gagal`);
  else if (failed > 0 && completed === 0) toast('Video gagal dikompres — lihat pesan di kartu');
}

function onSettingsChange() {
  updateQualityHint();
  if (video.busy) return;
  let changed = false;
  for (const item of video.items) {
    if (item.state === 'done') {
      if (item.result) {
        URL.revokeObjectURL(item.result.url);
        item.result = null;
      }
      item.state = 'ready';
      item.error = null;
      renderItem(item);
      changed = true;
    } else if (item.state === 'ready' && item.error) {
      item.error = null;
      renderItem(item);
      changed = true;
    }
  }
  if (changed) updateUI();
}

export function initVideo() {
  els.videoInput.addEventListener('change', () => {
    const files = Array.from(els.videoInput.files || []);
    els.videoInput.value = '';
    addFiles(files);
  });
  els.videoGo.addEventListener('click', compressAll);
  els.videoClear.addEventListener('click', () => {
    if (video.busy) return;
    for (const item of video.items) revokeItem(item);
    video.items = [];
    els.videoList.innerHTML = '';
    updateUI();
  });
  els.videoRes.addEventListener('change', onSettingsChange);
  els.videoAudio.addEventListener('change', onSettingsChange);
  for (const q of els.videoQuality) q.addEventListener('change', onSettingsChange);
  updateQualityHint();
  updateUI();
}

export { addFiles as addVideoFiles };
