/* tamu.js — v2.85.1 · antrean laporan tamu (halaman Pindai Kartu) untuk musyrif di chemint.
 * v2.86: laporan APRESIASI ikut antrean yang sama; pengesahannya menulis log_prestasi
 *        (jalur RLS log_prestasi_catat yang sama dengan halaman Apresiasi) lalu tandai_laporan_tamu.
 *
 * Skrip klasik, dimuat `defer` sesudah app.js. Tidak mengubah isi fungsi lama:
 *   · amanahLembar dibungkus (butir "Sahkan laporan tamu"); antrean dimuat di latar dan
 *     butirnya disisipkan ke kolom amanah tanpa menahan Ringkasan;
 *   · #laporan-tamu/<id> (tautan WA dari tamu) membuka laporan sesudah login;
 *   · pengesahan = simpanPelanggaranAman() lama → catat_pelanggaran (trigger lama
 *     berjalan seperti biasa; penindak = musyrif yang mengesahkan) → tandai_laporan_tamu.
 */
/* global db, Swal, APP, esc, angka, namaContoh, htmlButirAmanah, simpanPelanggaranAman, toast, fireError */
(function () {
  'use strict';
  const T = { daftar: [], hashAwal: null, dimuatPada: 0 };
  const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const tgl = (t) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(t || '')); return m ? `${+m[3]} ${BULAN[+m[2] - 1]} ${m[1]}` : ''; };
  const idDariHash = (h) => { const m = /^#?laporan-tamu\/(\d+)$/.exec(decodeURIComponent(String(h || ''))); return m ? Number(m[1]) : null; };
  const umurHari = (iso) => (Date.now() - Date.parse(iso)) / 86400000;
  T.hashAwal = idDariHash(location.hash);

  /* ------------------------------------------------------------ data */
  let muatBerjalan = null;
  function muatLaporanTamu() {
    if (!muatBerjalan) muatBerjalan = muatSekali().finally(() => { muatBerjalan = null; });
    return muatBerjalan;
  }
  async function muatSekali() {
    try {
      const { data, error } = await db.rpc('daftar_laporan_tamu');
      T.daftar = error ? [] : (data || []).filter((r) => r && r.status === 'menunggu');
    } catch (e) { T.daftar = []; }
    T.dimuatPada = Date.now();
    perbaruiLencanaTamu();
    pasangButirTamu();
    return T.daftar;
  }

  async function satuLaporan(id) {
    try {
      const { data, error } = await db.rpc('daftar_laporan_tamu', { p_id: id });
      return error ? null : (data || [])[0] || null;
    } catch (e) { return null; }
  }

  function perbaruiLencanaTamu() {
    const n = T.daftar.length;
    document.querySelectorAll('[data-lencana-tamu]').forEach((el) => { el.textContent = n ? angka(n) : ''; el.hidden = !n; });
  }

  /** Butir amanah Ringkasan (sinkron, dari muatan terakhir). Merah bila ada yang menunggu ≥ 2 hari. */
  function butirAmanahTamu() {
    const n = T.daftar.length;
    if (!n) return [];
    return [{ jumlah: n, merah: T.daftar.some((r) => umurHari(r.dibuat_pada) >= 2), kerja: 'Sahkan laporan tamu',
      ket: 'Laporan dari halaman pindai kartu', nama: namaContoh(T.daftar, (r) => r.nama_siswa),
      tujuan: { view: 'laporan-tamu' }, tombol: `Buka ${angka(n)} laporan` }];
  }

  /** Sisipkan/perbarui butir laporan tamu di kolom amanah Ringkasan yang sedang tampil. */
  function pasangButirTamu() {
    const d = document.getElementById('lkDaftar');
    if (!d) return;
    const ada = d.querySelector('[data-view="laporan-tamu"]'), t = butirAmanahTamu()[0];
    if (!t) { if (ada) ada.remove(); return; }
    if (ada) { if (ada.dataset.jumlah !== String(t.jumlah)) ada.outerHTML = htmlButirAmanah(t, 900); return; }
    d.insertAdjacentHTML('beforeend', htmlButirAmanah(t, 900));
    d.closest('.lembar-kerja')?.querySelector('.lk-lega')?.remove();
  }

  /* ------------------------------------------------------------ tampilan */
  function modal(html, judul) {
    return Swal.fire({ title: judul, html, showConfirmButton: false, showCloseButton: true, focusConfirm: false,
      customClass: { popup: 'tamu-modal' }, didOpen: (el) => el.addEventListener('click', klikModal) });
  }

  const apresiasi = (r) => r.jenis === 'apresiasi';
  const butirTeks = (r) => apresiasi(r) ? `${r.kode_prestasi} · ${r.nama_prestasi}` : `${r.kode_pelanggaran} · ${r.nama_pelanggaran}`;

  function htmlLaporan(r) {
    const bahasa = !apresiasi(r) && r.bidang === 'Bahasa';
    const status = r.status === 'disahkan'
      ? `<p class="tamu-status tamu-status--sah"><i class="fa-solid fa-circle-check"></i> Sudah disahkan oleh ${esc(r.diproses_nama || 'musyrif')}${r.diproses_pada ? ` · ${esc(tgl(r.diproses_pada))}` : ''}</p>`
      : r.status === 'ditolak'
        ? `<p class="tamu-status tamu-status--tolak"><i class="fa-solid fa-xmark"></i> Sudah ditolak oleh ${esc(r.diproses_nama || 'musyrif')}${r.alasan_tolak ? ` · ${esc(r.alasan_tolak)}` : ''}</p>`
        : `<div class="tamu-aksi">
            <button type="button" class="btn btn-primary" data-tamu="sahkan" data-id="${r.id}"><i class="fa-solid fa-circle-check"></i> Sahkan</button>
            <button type="button" class="btn" data-tamu="tolak-buka"><i class="fa-solid fa-xmark"></i> Tolak</button>
          </div>
          <div class="tamu-tolak" hidden>
            <textarea id="tamuAlasan" class="input" rows="2" maxlength="300" placeholder="Alasan penolakan"></textarea>
            <button type="button" class="btn" data-tamu="tolak" data-id="${r.id}" disabled>Tolak laporan</button>
          </div>`;
    return `<div class="tamu-lapor">
      <p class="tamu-santri"><b>${esc(r.nama_siswa)}</b> <span>${esc(r.kelas)}</span></p>
      <dl class="tamu-rinci">
        ${apresiasi(r)
          ? `<dt>Apresiasi</dt><dd><b>${esc(r.kode_prestasi)}</b> ${esc(r.nama_prestasi)} <span class="tamu-kat">+${esc(r.poin_prestasi)} poin</span></dd>`
          : `<dt>Peraturan</dt><dd><b>${esc(r.kode_pelanggaran)}</b> ${esc(r.nama_pelanggaran)} <span class="tamu-kat">${esc(r.kategori)}</span></dd>`}
        <dt>Tanggal</dt><dd>${esc(tgl(r.tanggal))}</dd>
        <dt>${bahasa ? 'Ucapan yang terdengar' : 'Keterangan'}</dt><dd>${esc(r.keterangan)}</dd>
        <dt>Pelapor</dt><dd>${esc(r.pelapor_nama)} · ${esc(r.pelapor_peran)}</dd>
      </dl>
      ${status}
    </div>`;
  }

  async function bukaLaporanTamu(id) {
    const r = await satuLaporan(Number(id));
    if (!r) return Swal.fire({ icon: 'info', title: 'Laporan tidak ditemukan', text: 'Di luar santri binaan antum, atau sudah dihapus.', customClass: { popup: 'tamu-modal' } });
    return modal(htmlLaporan(r), apresiasi(r) ? 'Laporan apresiasi' : 'Laporan tamu');
  }

  async function bukaAntreanTamu() {
    await muatLaporanTamu();
    if (!T.daftar.length) return Swal.fire({ icon: 'success', title: 'Antrean kosong', customClass: { popup: 'tamu-modal' }, timer: 1600, showConfirmButton: false });
    return modal(`<div class="tamu-antrean">${T.daftar.map((r) => `<button type="button" class="tamu-butir" data-tamu-buka="${r.id}">
        <b>${esc(r.nama_siswa)}</b> <span>${esc(r.kelas)}</span>
        <small>${apresiasi(r) ? 'Apresiasi · ' : ''}${esc(butirTeks(r))} · ${esc(tgl(r.tanggal))} · ${esc(r.pelapor_nama)}</small></button>`).join('')}</div>`,
    `Laporan tamu · ${angka(T.daftar.length)}`);
  }

  function klikModal(e) {
    const buka = e.target.closest('[data-tamu-buka]');
    if (buka) return bukaLaporanTamu(Number(buka.dataset.tamuBuka));
    const b = e.target.closest('[data-tamu]');
    if (!b) return;
    if (b.dataset.tamu === 'sahkan') return sahkanLaporanTamu(Number(b.dataset.id));
    if (b.dataset.tamu === 'tolak-buka') {
      const p = document.querySelector('.tamu-modal .tamu-tolak'); p.hidden = false;
      const a = document.getElementById('tamuAlasan');
      a.addEventListener('input', () => { document.querySelector('.tamu-modal [data-tamu="tolak"]').disabled = !a.value.trim(); });
      return a.focus();
    }
    if (b.dataset.tamu === 'tolak') return tolakLaporanTamu(Number(b.dataset.id), document.getElementById('tamuAlasan').value);
  }

  /* ------------------------------------------------------------ putusan */
  async function sahkanLaporanTamu(id) {
    const r = await satuLaporan(id);
    if (!r || r.status !== 'menunggu') return bukaLaporanTamu(id);   // sudah diputus musyrif lain
    Swal.close();
    if (apresiasi(r)) return sahkanApresiasiTamu(r);
    const h = await simpanPelanggaranAman({ p_nisn: r.nisn, p_tanggal: r.tanggal, p_kode: r.kode_pelanggaran,
      p_catatan: `Laporan ${r.pelapor_nama} · ${r.pelapor_peran} (pindai kartu). ${r.keterangan}` });
    if (!h.ok) { if (!h.batal) fireError(h.galat); return; }
    const idLog = h.data && h.data.id_log;
    const { error } = await db.rpc('tandai_laporan_tamu', { p_id: id, p_status: 'disahkan', p_id_log: idLog });
    if (error) {
      await Swal.fire({ icon: 'warning', title: 'Catatan tersimpan', text: `Pelanggaran tercatat (${idLog}), tetapi laporan belum tertandai: ${error.message}` });
    } else toast('success', 'Laporan disahkan');
    await muatLaporanTamu();
  }

  /** v2.86 · Apresiasi dari tamu → log_prestasi (sama seperti halaman Apresiasi) → tandai_laporan_tamu. */
  async function sahkanApresiasiTamu(r) {
    let idPrs = null;
    try {
      const sis = await db.from('siswa').select('jenjang').eq('nisn', r.nisn).maybeSingle();
      const { data, error } = await db.from('log_prestasi').insert({
        nisn: r.nisn, nama_siswa: r.nama_siswa || null, kelas: r.kelas || null, jenjang: sis.data?.jenjang || null,
        tanggal: r.tanggal, kode_prestasi: r.kode_prestasi, judul: r.nama_prestasi,
        kategori: r.kategori_prestasi || 'Perunggu', bidang: r.bidang_prestasi || null,
        poin: Math.max(1, Number(r.poin_prestasi) || 0),
        catatan: `Laporan ${r.pelapor_nama} · ${r.pelapor_peran} (pindai kartu). ${r.keterangan}`,
        sumber: 'Pengasuhan', pencatat: APP.profil?.nama || null, pencatat_id: APP.profil?.id || null
      }).select('id').single();
      if (error) throw error;
      idPrs = data.id;
    } catch (e) { return fireError(e); }
    const { error } = await db.rpc('tandai_laporan_tamu', { p_id: r.id, p_status: 'disahkan', p_id_log: String(idPrs) });
    if (error) {
      await Swal.fire({ icon: 'warning', title: 'Apresiasi tersimpan', text: `Apresiasi tercatat (#${idPrs}), tetapi laporan belum tertandai: ${error.message}` });
    } else toast('success', 'Apresiasi disahkan');
    await muatLaporanTamu();
  }

  async function tolakLaporanTamu(id, alasan) {
    alasan = String(alasan || '').trim();
    if (!alasan) return;
    const { error } = await db.rpc('tandai_laporan_tamu', { p_id: id, p_status: 'ditolak', p_alasan: alasan });
    if (error) return fireError(error);
    Swal.close();
    toast('success', 'Laporan ditolak');
    await muatLaporanTamu();
  }

  /* ------------------------------------------------------------ kait ke app.js (pembungkus) */
  const asliAmanah = amanahLembar;
  amanahLembar = function (b) {
    const h = asliAmanah(b), t = butirAmanahTamu();
    return t.length ? { kini: [...h.kini, ...t], sisa: h.sisa } : h;
  };
  amanahLembar.__asli = asliAmanah;

  // Ringkasan tidak menunggu antrean ini: begitu kolom amanah tampil, butir disisipkan dari muatan
  // terakhir, dan antrean dimuat ulang di latar (paling sering semenit sekali).
  const akar = document.getElementById('viewRoot');
  let terjadwal = false;
  if (akar) new MutationObserver(() => {
    if (terjadwal) return;
    terjadwal = true;
    requestAnimationFrame(() => {
      terjadwal = false;
      if (!document.getElementById('lkDaftar')) return;
      pasangButirTamu();
      if (Date.now() - T.dimuatPada > 60000) muatLaporanTamu();
    });
  }).observe(akar, { childList: true, subtree: true });

  // Butir amanah laporan tamu membuka antrean di tempat (tanpa pindah halaman).
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-amanah][data-view="laporan-tamu"]');
    if (!b) return;
    e.stopPropagation(); e.preventDefault();
    bukaAntreanTamu();
  }, true);

  function sesudahMasuk(cb) {
    const mulai = Date.now();
    (function cek() {
      if (typeof APP !== 'undefined' && APP.profil && document.querySelector('#viewRoot')?.children.length) return cb();
      if (Date.now() - mulai < 30 * 60000) setTimeout(cek, 400);
    })();
  }
  sesudahMasuk(() => {
    if (T.hashAwal) setTimeout(() => bukaLaporanTamu(T.hashAwal), 800);
    else muatLaporanTamu();
  });
  window.addEventListener('hashchange', () => {
    const id = idDariHash(location.hash);
    if (id && typeof APP !== 'undefined' && APP.profil) bukaLaporanTamu(id);
  });

  Object.assign(window, { muatLaporanTamu, bukaLaporanTamu, bukaAntreanTamu, sahkanLaporanTamu, tolakLaporanTamu, butirAmanahTamu, perbaruiLencanaTamu });
})();
