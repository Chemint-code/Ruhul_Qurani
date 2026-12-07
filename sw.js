/* =====================================================================
   SERVICE WORKER — Pengembangan Santri (Dayah Ruhul Qurani)

   Strategi sengaja dibuat sederhana supaya mudah ditelusuri:
     · Kerangka aplikasi (HTML/JS/manifest)  -> CACHE-FIRST dari cache
       versi ini (v2.47). Berkas diunduh SEKALI saat service worker
       versi baru dipasang, bukan setiap kali aplikasi dibuka (dulu
       network-first: ±516 KB gzip tiap buka, lihat PERFORMA.md).
     · Aset pihak ketiga (font, ikon, pustaka CDN) -> cache-first di
       cache bernama tetap (CACHE_ASET) yang TIDAK dibuang saat VERSI
       naik. Pustaka CDN dikunci versi pastinya di index.html, jadi
       versi baru = URL baru = entri baru.

   !!! WAJIB SETIAP RILIS: naikkan VERSI di bawah. !!!
   Sejak v2.46.1 hanya kenaikan VERSI yang membawa app.js/index.html
   baru ke perangkat pengguna. Rilis tanpa kenaikan VERSI tidak sampai
   sampai rilis berikutnya menaikkannya.
     · Permintaan ke Supabase (API/Auth/Storage) -> TIDAK PERNAH
       di-cache. Data santri harus selalu berasal dari server;
       penyimpanan sementara saat luring ditangani antrean di app.js.

   ---------------------------------------------------------------------
   CATATAN v2.10 — mengapa pembaruan dulu bisa tidak sampai

   Network-first saja ternyata belum cukup. Ada DUA celah yang membuat
   pengguna tetap membuka versi lama meski berkas di server sudah baru:

     1. Singgahan HTTP peramban. `fetch(req)` biasa masih boleh dilayani
        dari cache peramban sendiri — lapisan yang berada di BAWAH
        service worker dan tidak terlihat olehnya. Kalau server memasang
        `Cache-Control: max-age`, app.js lama bisa terus disajikan
        berhari-hari padahal service worker merasa sudah "ambil dari
        jaringan". Perbaikannya: berkas inti diambil dengan
        `cache: 'reload'`, yang memaksa lewat singgahan HTTP.

     2. Tab yang sedang terbuka. `skipWaiting()` + `clients.claim()`
        membuat service worker baru langsung berkuasa, TETAPI halaman
        yang sudah terbuka tetap menjalankan app.js lama sampai dimuat
        ulang. Musyrif yang membiarkan tab terbuka seharian tidak pernah
        tahu ada pembaruan. Perbaikannya: setelah aktif, service worker
        MEMBERI TAHU semua halaman, dan app.js menawarkan tombol
        "Muat Ulang" — bukan memuat ulang sendiri, supaya isian yang
        belum tersimpan tidak hilang begitu saja.

   CARA MENERBITKAN VERSI BARU
   Cukup ubah satu baris: naikkan nilai VERSI di bawah. Peramban selalu
   memeriksa sw.js dengan melewati singgahan HTTP, jadi perubahan satu
   karakter pun sudah memicu seluruh rangkaian: pasang ulang berkas inti,
   hapus singgahan versi lama, lalu beri tahu halaman yang terbuka.
   ===================================================================== */

const VERSI = 'rq-v2.88';   // v2.88: Pindai Beruntun — Pelanggaran, Apresiasi (satu pasal banyak santri, jendela batal 5 dtk), Presensi agenda bersama (rekap hadir/belum, CSV); v2.87: Pindai Beruntun — Pulang Libur (beruntun.html: pindai kartu → penjemput, tab Kembali; tanpa WA; rekap Perpulangan Libur PDF/Excel); v2.86.1: v2.86.1: kategori pelanggaran tamu = akumulasi semester (poin tetap bulan berjalan); v2.86: Pindai "Tiga Pintu" (Izin · Pelanggaran · Apresiasi per peran, beri izin & tandai kembali oleh musyrif, catat langsung, apresiasi tamu lewat antrean, butir Berat tidak tampil bagi tamu); v2.85: Pindai Kartu Santri — halaman pindai.html (PIN asatidz, ringkasan & izin aktif, tautkan kartu), mesin WASM swa-saji; v2.85.1: laporan tamu → antrean pengesahan musyrif; v2.84: Ramping Berkarakter (bilah profil 68 px, spanduk Catat lebih ramping, aurora langit malam, bilah judul kaca, lampu sorot, bingkai bercahaya tombol Catat, isi halaman saja yang bergeser saat pindah, bobot & jarak huruf dirapikan); animasi masuk tidak diputar ulang saat bangun dari tidur (Mode Mentor, Peta Kamar, panel kamar), kursor bergerak dihitung bangun, lencana Perizinan per kelas binaan; v2.83: Satu Bahasa — irama gerak & komponen bersama (kb-), Mode Mentor & Sarpras Kamar dibangun ulang (kepala ringkas, sakelar bidang, kartu kamar bertingkat, rincian berkembang, Urungkan), teks penjelasan dipangkas, apresiasi panitia sidang maks 20 poin/bulan; v2.82.1: kuota tier 3 5%, Grafik tanpa pembanding bulan lalu, cakupan santri di Peta Kamar, dialog SweetAlert tidak lagi tertahan saat gerak dikurangi (uji CI hijau kembali); v2.82: Meja Keputusan (beranda super admin), Ringkasan satu bulan tanpa bulan lalu, Kabar Dayah tanpa pembanding bulan lalu, menu super admin per pekerjaan, Keterlibatan & Rekap dibetulkan; v2.81: Siaran langsung sidang ta'dib (kabar sidang & nomor panggil santri binaan), lembar pengumuman mading, Berita Acara Persidangan bernomor ber-QR, Ruang Sidang berwarna chemint; v2.80.2: v2.80.2: Mode Mentor bergaya ruang komando (sakelar geser, tirai iris, Berita Acara Sitaan), aksi tanpa penyegaran berulang; v2.80.1: buka #mentor saat muat ulang tanpa notif hak akses; v2.80: Inspeksi kebersihan per kamar & koridor, sitaan barang (penyerahan di Sidang Ta'dib, hitungan berulang), lapisan Kebersihan di Peta Kamar; v2.79: Mode Mentor — sakelar Musyrif/Mentor, Meja Mentor (pelanggaran seluruh santri, agenda, standar), Pengaturan Mentor; v2.78: Peta Kamar "Denah Hidup" — lorong per lantai, panel Berkas Kamar dengan butir pelanggaran per santri, Mode Ronda, gerak denah; v2.77: Kop baku semua laporan (Administrasi Musyrif Pengasuhan, alamat dayah, Chemint App) + TTD penanggung jawab ber-QR keabsahan di laporan sarpras; v2.76: Penempatan kamar oleh musyrif (rekomendasi se-angkatan, denah, kamar baru) + Sarpras bergaya Denah; v2.75: Sarpras — barang milik santri (NISN), sarana umum Admin, lembar laporan; v2.74: Sarpras ramping — lapor masalah, Laporan Sarpras PDF/Excel, Peta Kamar; v2.73: Pengaturan Sarpras (sarpras.js); v2.71.1: laporan individu — tahap pembinaan per bulan, Penilaian Musyrif tulis tangan, tanpa teks penjelasan; v2.71: laporan ramping, motor izin, Catat lengkap, OSIM tanpa Para Pendidik; v2.70: Alur Mahkamah — Meja Majelis, bilah lengket, Pelantikan, gerak sidang; v2.69: majelis bernama, apresiasi keadilan, Disahkan OSDA (v2.68: antrean dan banding; v2.67: Peta Amanah)
const CACHE_INTI  = `${VERSI}-inti`;
const CACHE_ASET  = 'rq-aset-v1';   // nama tetap: bertahan melewati kenaikan VERSI

const INTI = [
  './',
  './index.html',
  './app.js',
  './showreel.js',      // v2.47: showreel layar masuk (dimuat lambat oleh index.html)
  './panggung.js',      // v2.51: panggung grafik Ringkasan (dimuat lambat oleh app.js)
  './meja.js',          // v2.52: gerak Meja Pimpinan & Meja BK (dimuat lambat oleh app.js)
  './sidang.js',        // v2.64: Ruang Sidang Ta'dib OSDA (dimuat lambat oleh app.js)
  './sarpras.js',       // v2.73: modul Sarpras Asrama (dimuat lambat oleh app.js)
  './penempatan.js',    // v2.76: penempatan kamar oleh musyrif (dimuat lambat oleh app.js)
  './mentor.js',        // v2.79: Meja Mentor (dimuat lambat oleh app.js)
  './pindai.html',      // v2.85: halaman Pindai Kartu Santri (dibuka terpisah dari index.html)
  './pindai.js',        // v2.85: alur layar pindai (hasil build: satu berkas bersama mesin)
  './pindai-mesin.js',  // v2.85: mesin pemindai (berkas sumber; di hasil build sudah menyatu dengan pindai.js)
  './tamu.js',          // v2.85.1: antrean laporan tamu (dimuat index.html sesudah app.js)
  './beruntun.html',    // v2.87: halaman Pindai Beruntun (Pulang Libur), dibuka terpisah
  './beruntun.js',      // v2.87: alur pindai beruntun (hasil build: satu berkas bersama mesin)
  './gaya.css',         // v2.62: seluruh gaya (dulu blok <style> di index.html)
  './ikon/fa-subset.css',            // v2.62: ikon swa-saji (pengganti cdnjs font-awesome)
  './ikon/fa-solid-subset.woff2',
  './ikon/fa-regular-subset.woff2',
  './ikon/fa-brands-subset.woff2',
  './manifest.webmanifest'
];

/* Berkas yang TIDAK BOLEH dilayani singgahan HTTP peramban. Inilah
   berkas yang berubah setiap kali aplikasi diperbarui; sisanya (gambar
   lambang, ikon) boleh memakai jalur biasa supaya tetap hemat kuota. */
/* v2.60: vendor.js (hasil Vite) & potongan pustaka di /pustaka/ (nama berhash,
   isinya tidak pernah berubah) ikut cache-first. Pada berkas sumber apa adanya
   keduanya tidak ada, jadi pola ini tidak berpengaruh. Hasil build menambahkan
   './vendor.js' ke INTI secara otomatis (vite.config.mjs). */
const POLA_INTI = /(?:^\/?$|\/$|index\.html$|app\.js$|showreel\.js$|panggung\.js$|sidang\.js$|sarpras\.js$|penempatan\.js$|mentor\.js$|pindai\.html$|pindai\.js$|pindai-mesin\.js$|tamu\.js$|beruntun\.html$|beruntun\.js$|vendor\.js$|gaya\.css$|\/ikon\/[^/]+$|\/pustaka\/[^/]+\.js$|manifest\.webmanifest$)/i;

const CDN_DIIZINKAN = [
  'https://fonts.googleapis.com',
  'https://fonts.gstatic.com',
  'https://cdnjs.cloudflare.com',
  'https://cdn.jsdelivr.net'
];

// ---------------------------------------------------------------------
self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE_INTI);
    // addAll gagal total bila satu berkas meleset; tambahkan satu per satu.
    // `cache: 'reload'` memaksa lewat singgahan HTTP peramban — tanpa ini,
    // versi baru bisa "terpasang" tetapi isinya masih berkas lama.
    await Promise.all(INTI.map(async (u) => {
      try {
        const res = await fetch(new Request(u, { cache: 'reload' }));
        if (res && res.ok) await c.put(u, res);
      } catch (err) { /* satu berkas meleset tidak boleh menggagalkan sisanya */ }
    }));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    // v2.46.1: navigation preload DIMATIKAN. Kerangka dilayani dari cache,
    // jadi permintaan preload hanya akan mengunduh index.html sia-sia.
    if (self.registration.navigationPreload) {
      try { await self.registration.navigationPreload.disable(); } catch (err) {}
    }

    // Buang cache versi lama; cache aset bernama tetap dipertahankan.
    const nama = await caches.keys();
    await Promise.all(nama
      .filter(n => !n.startsWith(VERSI) && n !== CACHE_ASET)
      .map(n => caches.delete(n)));
    await self.clients.claim();

    // Beri tahu setiap tab yang sedang terbuka bahwa ada versi baru.
    // Keputusan memuat ulang diserahkan kepada app.js — service worker
    // tidak boleh membuang isian yang belum tersimpan.
    const klien = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    klien.forEach(k => { try { k.postMessage({ tipe: 'versi-baru', versi: VERSI }); } catch (err) {} });
  })());
});

// ---------------------------------------------------------------------
function keSupabase(url) {
  return /supabase\.(co|in)$/.test(url.hostname) ||
         url.pathname.startsWith('/rest/') ||
         url.pathname.startsWith('/auth/') ||
         url.pathname.startsWith('/storage/') ||
         url.pathname.startsWith('/realtime/');
}

function asetPihakKetiga(url) {
  return CDN_DIIZINKAN.some(d => url.origin === d);
}

/** Berkas kerangka aplikasi yang wajib selalu segar. */
function berkasInti(req, url) {
  return req.mode === 'navigate' || POLA_INTI.test(url.pathname);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Halaman diagnosa (diagnosa.html) selalu langsung dari jaringan. Tanpa
  // pengecualian ini, navigasi ke halaman yang belum tersimpan diganti
  // index.html (langkah 3a), sehingga alat diagnosa malah membuka login.
  if (url.origin === self.location.origin && /\/diagnosa\.html$/.test(url.pathname)) return;

  // 1. Data & autentikasi: selalu langsung ke jaringan.
  if (keSupabase(url)) return;

  // 2. Aset CDN berversi: cache-first.
  if (asetPihakKetiga(url)) {
    e.respondWith((async () => {
      const c = await caches.open(CACHE_ASET);
      const simpanan = await c.match(req);
      if (simpanan) return simpanan;
      try {
        const res = await fetch(req);
        if (res && (res.ok || res.type === 'opaque')) c.put(req, res.clone());
        return res;
      } catch (err) {
        return simpanan || Response.error();
      }
    })());
    return;
  }

  // 2b. v2.85: mesin WASM pemindai (pustaka/zxing_reader.wasm?v=<sidik>) — cache-first di
  //     cache aset bernama tetap; versi baru = sidik baru di URL = entri baru.
  if (url.origin === self.location.origin && /\.wasm$/.test(url.pathname)) {
    e.respondWith((async () => {
      const c = await caches.open(CACHE_ASET);
      const simpanan = await c.match(req);
      if (simpanan) return simpanan;
      const res = await fetch(req);
      if (res && res.ok) c.put(req, res.clone());
      return res;
    })());
    return;
  }

  // 3. Berkas milik aplikasi sendiri.
  if (url.origin === self.location.origin) {
    e.respondWith((async () => {
      const c = await caches.open(CACHE_INTI);
      const inti = berkasInti(req, url);
      // 3a. Kerangka: cache-first dari cache versi ini. Versi baru datang
      //     lewat install (VERSI naik), bukan lewat setiap pembukaan.
      if (inti) {
        const simpanan = await c.match(req, { ignoreSearch: true })
          || (req.mode === 'navigate' ? await c.match('./index.html') : null);
        if (simpanan) return simpanan;
      }
      // 3b. Belum ada di cache (atau bukan kerangka): jaringan, lalu simpan.
      try {
        // Berkas inti diambil dengan melewati singgahan HTTP peramban;
        // aset lain memakai jalur biasa agar tetap hemat kuota.
        const res = await fetch(inti ? new Request(req, { cache: 'reload' }) : req);
        if (res && res.ok) c.put(req, res.clone());
        return res;
      } catch (err) {
        const simpanan = await c.match(req) || await c.match('./index.html');
        if (simpanan) return simpanan;
        return new Response(
          '<h1 style="font-family:system-ui;padding:40px">Sedang luring</h1>' +
          '<p style="font-family:system-ui;padding:0 40px">Halaman ini belum tersimpan di perangkat. ' +
          'Sambungkan internet sebentar, lalu coba lagi.</p>',
          { headers: { 'Content-Type': 'text/html; charset=utf-8' }, status: 503 });
      }
    })());
  }
});

// ---------------------------------------------------------------------
// Saluran pesan dari halaman.
self.addEventListener('message', (e) => {
  const pesan = e.data;

  // Memungkinkan halaman memaksa pembaruan tanpa menutup tab.
  if (pesan === 'lewati-tunggu' || pesan?.tipe === 'lewati-tunggu') {
    self.skipWaiting();
    return;
  }

  // Halaman menanyakan versi yang sedang melayani — dipakai app.js untuk
  // menampilkan nomor versi pada panel diagnosa.
  if (pesan?.tipe === 'tanya-versi') {
    try { e.source?.postMessage({ tipe: 'versi', versi: VERSI }); } catch (err) {}
    return;
  }

  // Buang seluruh singgahan lalu pasang ulang berkas inti. Jalan keluar
  // terakhir bila satu perangkat benar-benar tersangkut di versi lama.
  if (pesan?.tipe === 'bersihkan-singgahan') {
    e.waitUntil((async () => {
      const nama = await caches.keys();
      await Promise.all(nama.map(n => caches.delete(n)));
      const c = await caches.open(CACHE_INTI);
      await Promise.all(INTI.map(async (u) => {
        try {
          const res = await fetch(new Request(u, { cache: 'reload' }));
          if (res && res.ok) await c.put(u, res);
        } catch (err) {}
      }));
      try { e.source?.postMessage({ tipe: 'singgahan-bersih', versi: VERSI }); } catch (err) {}
    })());
  }
});
