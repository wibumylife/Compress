import { $, $$, els, state, setTab, toast, isImageFile, isVideoFile } from './core.js';
import { initPhoto, addPhotoFiles } from './photo.js';
import { initVideo, addVideoFiles, warmVideoSupport } from './video.js';

function initTabs() {
  for (const btn of els.tabs) {
    btn.addEventListener('click', () => setTab(btn.dataset.tab));
  }
  els.tabsWrap.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const next = state.tab === 'foto' ? 'video' : 'foto';
    setTab(next, true);
  });
}

function initDragDrop() {
  let dragDepth = 0;

  const hasFiles = (e) => {
    const dt = e.dataTransfer;
    if (!dt) return false;
    if (dt.types) {
      for (let i = 0; i < dt.types.length; i++) {
        if (dt.types[i] === 'Files') return true;
      }
    }
    return false;
  };

  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth++;
    document.body.classList.add('dragging');
  });

  window.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    try {
      e.dataTransfer.dropEffect = 'copy';
    } catch (err) {
      // ignore
    }
  });

  window.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) document.body.classList.remove('dragging');
  });

  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    document.body.classList.remove('dragging');
    const files = Array.from(e.dataTransfer.files || []);
    if (!files.length) return;

    const images = files.filter(isImageFile);
    const videos = files.filter(isVideoFile);
    const unknown = files.length - images.length - videos.length;

    if (images.length && !videos.length) {
      setTab('foto');
      addPhotoFiles(images);
    } else if (videos.length && !images.length) {
      setTab('video');
      addVideoFiles(videos);
    } else if (images.length && videos.length) {
      if (state.tab === 'video') {
        addVideoFiles(videos);
        addPhotoFiles(images);
      } else {
        addPhotoFiles(images);
        addVideoFiles(videos);
      }
    }
    if (unknown > 0) toast(`${unknown} file dilewati (bukan foto/video)`);
  });
}

function init() {
  initTabs();
  setTab('foto');
  initPhoto();
  initVideo();
  initDragDrop();
  // Deteksi encoder video setelah tampilan pertama siap.
  setTimeout(() => {
    warmVideoSupport();
  }, 80);
}

init();
