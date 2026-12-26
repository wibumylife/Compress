// Shared DOM helpers and small utilities for Kompres Foto & Video.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export const ICONS = {
  image:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.6"/><path d="m21 15-4.5-4.5L6 21"/></svg>',
  video:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m16 13 5.2 3.2a.6.6 0 0 0 .8-.5V8.3a.6.6 0 0 0-.8-.5L16 11"/><rect x="2" y="6" width="14" height="12" rx="2.5"/></svg>',
  x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>',
  download:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11"/><path d="m7.5 11 4.5 4.5 4.5-4.5"/><path d="M5 19h14"/></svg>',
};

export const els = {
  tabsWrap: $('#tabs'),
  tabs: $$('.tab'),
  panels: { foto: $('#panel-foto'), video: $('#panel-video') },

  photoDrop: $('#foto-drop'),
  photoInput: $('#foto-input'),
  photoSettings: $('#foto-settings'),
  photoQuality: $('#foto-quality'),
  photoQualityOut: $('#foto-quality-out'),
  photoFormat: $('#foto-format'),
  photoResize: $('#foto-resize'),
  photoTarget: $('#foto-target'),
  photoGo: $('#foto-go'),
  photoGoLabel: $('#foto-go-label'),
  photoClear: $('#foto-clear'),
  photoSummary: $('#foto-summary'),
  photoSumOrig: $('#foto-sum-orig'),
  photoSumNew: $('#foto-sum-new'),
  photoSumSave: $('#foto-sum-save'),
  photoZip: $('#foto-zip'),
  photoZipLabel: $('#foto-zip-label'),
  photoList: $('#foto-list'),

  videoDrop: $('#video-drop'),
  videoInput: $('#video-input'),
  videoSettings: $('#video-settings'),
  videoRes: $('#video-res'),
  videoQuality: $$('input[name="video-quality"]'),
  videoQualityHint: $('#video-quality-hint'),
  videoAudio: $('#video-audio'),
  videoCap: $('#video-capability'),
  videoGo: $('#video-go'),
  videoGoLabel: $('#video-go-label'),
  videoClear: $('#video-clear'),
  videoList: $('#video-list'),

  toast: $('#toast'),
};

export const state = { tab: 'foto' };

export function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

let toastTimer = null;

export function toast(msg) {
  if (!els.toast) return;
  els.toast.textContent = msg;
  els.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('show'), 3400);
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function setTab(tab, focus = false) {
  if (tab !== 'foto' && tab !== 'video') return;
  state.tab = tab;
  if (els.tabsWrap) els.tabsWrap.dataset.active = tab;
  for (const btn of els.tabs) {
    const active = btn.dataset.tab === tab;
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
    btn.tabIndex = active ? 0 : -1;
    if (active && focus) btn.focus();
  }
  for (const key of ['foto', 'video']) {
    const panel = els.panels[key];
    if (!panel) continue;
    if (key === tab) {
      panel.hidden = false;
      panel.removeAttribute('aria-hidden');
    } else {
      panel.hidden = true;
      panel.setAttribute('aria-hidden', 'true');
    }
  }
}

const IMAGE_EXT = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i;
const VIDEO_EXT = /\.(mp4|m4v|mov|webm|mkv|3gp|3g2|ts|mts|m2ts|avi|flv|ogv)$/i;

export function isImageFile(file) {
  if (!file) return false;
  if (file.type && file.type.startsWith('image/')) return true;
  return IMAGE_EXT.test(file.name || '');
}

export function isVideoFile(file) {
  if (!file) return false;
  if (file.type && file.type.startsWith('video/')) return true;
  return VIDEO_EXT.test(file.name || '');
}
