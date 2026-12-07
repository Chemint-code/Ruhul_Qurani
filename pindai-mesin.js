/* pindai-mesin.js — mesin pemindai QR halaman pindai.html (v2.85).
 *
 * Dua lapis: BarcodeDetector bawaan (Chrome Android) bila mengenal qr_code;
 * selain itu ponyfill barcode-detector 3.2.5 (ZXing-C++ via WASM) yang dimuat
 * saat perlu. Berkas WASM disajikan sendiri dari pustaka/zxing_reader.wasm
 * (disalin & dicek SHA-256 saat build), tidak pernah dari jsDelivr.
 *
 * Kamera dimatikan di setiap jalan keluar: setelah kode terbaca, halaman
 * disembunyikan, pagehide, atau henti() (tombol Kembali).
 */
const LEBAR_BINGKAI = 640;
const JEDA_BACA = 125;            // ±8 bacaan/detik

let detektorJanji = null;

function urlWasm(sidik) {
  const berkas = 'zxing_reader.wasm';
  return new URL('pustaka/' + berkas, import.meta.url).href + '?v=' + String(sidik || '').slice(0, 12);
}

async function detektorBawaan() {
  if (!('BarcodeDetector' in globalThis)) return null;
  try {
    const f = await globalThis.BarcodeDetector.getSupportedFormats();
    return f.includes('qr_code') ? new globalThis.BarcodeDetector({ formats: ['qr_code'] }) : null;
  } catch (e) { return null; }
}

function buatDetektor() {
  if (!detektorJanji) {
    detektorJanji = (async () => {
      const bawaan = await detektorBawaan();
      if (bawaan) return bawaan;
      const m = await import('barcode-detector/ponyfill');
      const wasm = urlWasm(m.ZXING_WASM_SHA256);
      m.prepareZXingModule({ overrides: { locateFile: (p, awal) => (p.endsWith('.wasm') ? wasm : awal + p) } });
      return new m.BarcodeDetector({ formats: ['qr_code'] });
    })().catch((e) => { detektorJanji = null; throw e; });
  }
  return detektorJanji;
}

const nilaiPertama = (hasil) => (hasil && hasil.length ? String(hasil[0].rawValue ?? '') : null) || null;

/** Mulai kamera belakang dan baca QR sampai satu kode terbaca. */
export async function mulaiPemindai({ video, padaKode }) {
  const detektor = await buatDetektor();
  const aliran = await navigator.mediaDevices.getUserMedia({
    audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }
  });
  const track = aliran.getVideoTracks()[0];
  video.setAttribute('playsinline', ''); video.muted = true;
  video.srcObject = aliran;
  try { await video.play(); } catch (e) { /* autoplay ditolak: bingkai tetap mengalir */ }

  const kanvas = document.createElement('canvas');
  const ctx = kanvas.getContext('2d', { willReadFrequently: true });
  let hidup = true, sibuk = false, terakhir = 0, idBingkai = 0, idWaktu = 0;

  const adaRvfc = typeof video.requestVideoFrameCallback === 'function';
  const jadwal = () => {
    if (!hidup) return;
    if (adaRvfc) idBingkai = video.requestVideoFrameCallback(langkah);
    else idWaktu = setTimeout(langkah, JEDA_BACA);
  };

  async function langkah() {
    if (!hidup) return;
    const kini = performance.now();
    if (sibuk || kini - terakhir < JEDA_BACA || !video.videoWidth) return jadwal();
    sibuk = true; terakhir = kini;
    try {
      const skala = Math.min(1, LEBAR_BINGKAI / video.videoWidth);
      kanvas.width = Math.round(video.videoWidth * skala); kanvas.height = Math.round(video.videoHeight * skala);
      ctx.drawImage(video, 0, 0, kanvas.width, kanvas.height);
      const teks = nilaiPertama(await detektor.detect(kanvas));
      if (teks && hidup) {
        henti();
        try { navigator.vibrate?.(60); } catch (e) { /* tidak didukung */ }
        padaKode(teks);
        return;
      }
    } catch (e) { /* bingkai gagal dibaca: lanjut ke bingkai berikutnya */ }
    finally { sibuk = false; }
    jadwal();
  }

  function padaTersembunyi() { if (document.visibilityState === 'hidden') henti(); }

  function henti() {
    if (!hidup) return;
    hidup = false;
    if (adaRvfc && idBingkai) { try { video.cancelVideoFrameCallback(idBingkai); } catch (e) { /* abaikan */ } }
    clearTimeout(idWaktu);
    aliran.getTracks().forEach((t) => t.stop());
    try { video.pause(); } catch (e) { /* abaikan */ }
    document.removeEventListener('visibilitychange', padaTersembunyi);
    window.removeEventListener('pagehide', henti);
  }

  document.addEventListener('visibilitychange', padaTersembunyi);
  window.addEventListener('pagehide', henti);
  jadwal();

  let adaSenter = false;
  try { adaSenter = !!track.getCapabilities?.().torch; } catch (e) { adaSenter = false; }

  return {
    henti,
    adaSenter,
    async senter(nyala) {
      if (!adaSenter || !hidup) return false;
      try { await track.applyConstraints({ advanced: [{ torch: !!nyala }] }); return true; } catch (e) { return false; }
    }
  };
}

/** Baca QR dari foto (galeri/kamera bawaan). */
export async function bacaFoto(file) {
  const detektor = await buatDetektor();
  const gambar = await createImageBitmap(file);
  try { return nilaiPertama(await detektor.detect(gambar)); }
  finally { try { gambar.close(); } catch (e) { /* abaikan */ } }
}

/* v2.87 · Pindai beruntun: kamera TETAP menyala, setiap kode terbaca diteruskan ke
 * padaKode(teks). Peredam bacaan ganda ada di pemanggil (beruntun-inti.js).
 * mulaiPemindai() di atas tidak berubah: halaman pindai per orang tetap berhenti
 * sesudah satu kode. Getar diatur pemanggil (pola berbeda untuk sukses/ganda/galat). */
export async function mulaiPemindaiTerus({ video, padaKode }) {
  const detektor = await buatDetektor();
  const aliran = await navigator.mediaDevices.getUserMedia({
    audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }
  });
  const track = aliran.getVideoTracks()[0];
  video.setAttribute('playsinline', ''); video.muted = true;
  video.srcObject = aliran;
  try { await video.play(); } catch (e) { /* autoplay ditolak: bingkai tetap mengalir */ }

  const kanvas = document.createElement('canvas');
  const ctx = kanvas.getContext('2d', { willReadFrequently: true });
  let hidup = true, jeda = false, sibuk = false, terakhir = 0, idBingkai = 0, idWaktu = 0;
  const adaRvfc = typeof video.requestVideoFrameCallback === 'function';
  const jadwal = () => {
    if (!hidup) return;
    if (adaRvfc) idBingkai = video.requestVideoFrameCallback(langkah);
    else idWaktu = setTimeout(langkah, JEDA_BACA);
  };

  async function langkah() {
    if (!hidup) return;
    const kini = performance.now();
    if (jeda || sibuk || kini - terakhir < JEDA_BACA || !video.videoWidth) return jadwal();
    sibuk = true; terakhir = kini;
    try {
      const skala = Math.min(1, LEBAR_BINGKAI / video.videoWidth);
      kanvas.width = Math.round(video.videoWidth * skala); kanvas.height = Math.round(video.videoHeight * skala);
      ctx.drawImage(video, 0, 0, kanvas.width, kanvas.height);
      const teks = nilaiPertama(await detektor.detect(kanvas));
      if (teks && hidup && !jeda) { try { padaKode(teks); } catch (e) { /* galat pemanggil tidak menghentikan kamera */ } }
    } catch (e) { /* bingkai gagal dibaca: lanjut */ }
    finally { sibuk = false; }
    jadwal();
  }

  function padaTersembunyi() { if (document.visibilityState === 'hidden') henti(); }
  function henti() {
    if (!hidup) return;
    hidup = false;
    if (adaRvfc && idBingkai) { try { video.cancelVideoFrameCallback(idBingkai); } catch (e) { /* abaikan */ } }
    clearTimeout(idWaktu);
    aliran.getTracks().forEach((t) => t.stop());
    try { video.pause(); } catch (e) { /* abaikan */ }
    document.removeEventListener('visibilitychange', padaTersembunyi);
    window.removeEventListener('pagehide', henti);
  }
  document.addEventListener('visibilitychange', padaTersembunyi);
  window.addEventListener('pagehide', henti);
  jadwal();

  let adaSenter = false;
  try { adaSenter = !!track.getCapabilities?.().torch; } catch (e) { adaSenter = false; }
  return {
    henti,
    get hidup() { return hidup; },
    /** Tahan pembacaan (mis. saat mengetik keterangan) tanpa mematikan kamera. */
    tahan(nyala) { jeda = !!nyala; },
    adaSenter,
    async senter(nyala) {
      if (!adaSenter || !hidup) return false;
      try { await track.applyConstraints({ advanced: [{ torch: !!nyala }] }); return true; } catch (e) { return false; }
    }
  };
}
