# Kompres Foto & Video

Aplikasi web offline untuk memperkecil ukuran foto dan video langsung di HP.
Semua proses berjalan di browser perangkat — tidak ada file yang diunggah ke server.

## Cara pakai

1. Buka `index.html` di Chrome terbaru (atau lewat KSWEB: `http://IP-HP:8080/kompres/`).
2. Pilih tab **Foto** atau **Video**.
3. Pilih file lewat tombol area unggah, atau tarik-lepas file ke area tersebut (desktop/tablet dengan mouse).
4. Atur opsi, lalu tekan **Kompres Foto** / **Kompres Video**.
5. Setelah selesai, tekan **Unduh** pada tiap file. Untuk foto bisa juga **Unduh Semua (.zip)**.

## Fitur foto

- Banyak file sekaligus, format JPG, PNG, WebP, GIF, BMP, AVIF, HEIC/HEIF (selama bisa dibaca browser).
- Format hasil: JPEG (paling kompatibel) atau WebP (biasanya lebih kecil).
- Kualitas 10–100%, resolusi maksimal: Asli, 2560, 1920 (default), 1280, 1080, atau 720 px.
- Target ukuran file dalam KB (opsional): kualitas diturunkan otomatis, lalu resolusi bila masih perlu.
- Orientasi EXIF dihormati saat decode, dan metadata lokasi (EXIF) hilang dari hasil.
- Ringkasan total sebelum/sesudah dan persentase hemat.
- Unduh satuan atau semua hasil dalam satu ZIP.

## Fitur video

- Format input yang didukung Mediabunny: MP4, MOV, WebM, MKV, dan format lain yang bisa dibaca browser.
- Resolusi: Asli, 1080p, 720p (default), 480p, 360p — orientasi potret/lanskap mengikuti video.
- Mode kualitas: **Hemat**, **Seimbang** (default), **Tinggi** — mengatur bitrate video.
- FPS dibatasi maksimal 30.
- Audio: sertakan audio (default) atau matikan. Encoder dipilih otomatis:
  - MP4 H.264 + AAC (prioritas utama),
  - fallback WebM VP9/VP8 + Opus bila H.264/AAC tidak tersedia,
  - audio dilepas hanya jika tidak ada encoder audio yang cocok.
- Ada progress bar dan tombol **Batalkan** saat proses berjalan.
- Thumbnail diambil dari frame video; hasil diunduh satu per satu.

## Catatan penting

- **Video membutuhkan WebCodecs** (`VideoEncoder`/`VideoDecoder`/`AudioEncoder`). Gunakan Chrome/WebView berbasis Chromium 94+; Chrome terbaru paling disarankan. Jika area kapabilitas menampilkan pesan error, berarti browser yang dipakai belum mendukung WebCodecs.
- Kompresi video memakai memori dan CPU/GPU lumayan besar untuk file panjang. Untuk video di atas ±600 MB akan muncul peringatan; sebaiknya pakai video pendek dulu atau resolusi kecil.
- Halaman harus tetap terbuka dan layar sebaiknya menyala selama video diproses.
- Karena seluruh aplikasi ada dalam satu file `index.html` (Mediabunny sudah di-inline), file ini bisa dibuka tanpa internet.

## Tampilan

- Tema aktif: terang hangat (latar krem, kartu putih, aksen oranye untuk Foto dan ungu untuk Video).
- Versi tampilan lama (gelap mint) diarsipkan sebagai `index-lama.html` di folder yang sama.

## Struktur & build

- `index.html` — hasil build siap pakai (satu file, offline).
- `src/` — sumber: `app.js`, `core.js`, `photo.js`, `video.js`, `util.js`, `style.css`, `index.template.html`.
- `vendor/mediabunny.min.mjs` — Mediabunny 1.66.8 (lisensi MPL-2.0), di-bundle saat build.
- Build ulang (butuh Bun):
  ```
  cd /data/user/0/com.celoext/files/tmp/opencode
  LD_LIBRARY_PATH=$T/lib $T/bin/bun run /sdcard/htdocs/kompres/build.mjs
  ```
  Hasil build otomatis ditulis ke `index.html` dan disalin ke outbox `kompres.html` (outbox diberi izin baca 644).
