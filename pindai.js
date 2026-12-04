/* pindai.js — alur layar halaman Pindai Kartu Santri (v2.85).
 *
 * Dua tingkat: akun chemint (sesi Supabase di asal yang sama) atau tamu ber-PIN
 * (token 30 hari di localStorage 'rq:pindai-token'). Data dipilah di server
 * (Edge Function pindai-kartu); halaman hanya menampilkan.
 * Halaman ini dibangun Vite (npm run bangun) — import bare tidak jalan dari sumber.
 */
import { createClient } from '@supabase/supabase-js';
import { mulaiPemindai, bacaFoto } from './pindai-mesin.js';
import { urlWa, jenisKode, hariWib, geserHari } from './supabase/functions/_shared/pindai-inti.js';

const SUPABASE_URL = 'https://tuthhfdpcknocebliuhq.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InR1dGhoZmRwY2tub2NlYmxpdWhxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODY4NDY2NzUsImV4cCI6MjEwMjQyMjY3NX0.E3Jq7I5YWdO7zzZvRH6l4F0o-wV-hfCDJbRGHtYOrUk';
const FUNGSI = SUPABASE_URL + '/functions/v1/pindai-kartu/';
const KUNCI_TOKEN = 'rq:pindai-token';
const KUNCI_PELAPOR = 'rq:pindai-pelapor';

export const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } });

const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const tglPendek = (t) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(t || '')); return m ? `${+m[3]} ${BULAN[+m[2] - 1]}` : ''; };

export const keadaan = {
  akun: null,          // { id, nama, superAdmin }
  pemindai: null,
  hasil: null,
  kodeMentah: null,
  beruntun: false,     // super admin: kamera langsung aktif lagi sesudah menautkan
  tertaut: 0,          // penghitung sesi
  pilihTaut: null      // { nisn, nama, kelas }
};

/* ---------------------------------------------------------------- token tamu */
export function simpanToken(t) { try { localStorage.setItem(KUNCI_TOKEN, t); } catch (e) { /* penyimpanan ditolak */ } }
export function ambilToken() {
  let t = null;
  try { t = localStorage.getItem(KUNCI_TOKEN); } catch (e) { return null; }
  const exp = Number(String(t || '').split('.')[1]);
  return t && exp * 1000 > Date.now() ? t : null;
}
export function hapusToken() { try { localStorage.removeItem(KUNCI_TOKEN); } catch (e) { /* abaikan */ } }

/* ---------------------------------------------------------------- server */
async function jwt() {
  try { return (await db.auth.getSession()).data.session?.access_token || null; } catch (e) { return null; }
}

/** POST ke Edge Function; JWT sesi chemint bila ada, selain itu token PIN. */
export async function panggilFungsi(rute, isi = {}) {
  const h = { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY };
  const sesi = rute === 'pin' ? null : await jwt();
  if (sesi) h.Authorization = 'Bearer ' + sesi;
  else if (rute !== 'pin' && ambilToken()) h['X-Pindai-Token'] = ambilToken();
  return fetch(FUNGSI + rute, { method: 'POST', headers: h, body: JSON.stringify(isi), cache: 'no-store' });
}

async function galatDari(res, cadangan) {
  try { return (await res.json()).galat || cadangan; } catch (e) { return cadangan; }
}

/* ---------------------------------------------------------------- layar */
function tampil(bagian) {
  for (const [id, nama] of [['pindaiGerbang', 'gerbang'], ['pindaiKamera', 'kamera'], ['pindaiHasil', 'hasil']]) $(id).hidden = bagian !== nama;
  document.body.dataset.layar = bagian;
}

function tampilGerbang(pesan = '') {
  hentiKamera();
  tampil('gerbang');
  $('pindaiPinGalat').textContent = pesan;
  $('pindaiPin').value = '';
  setTimeout(() => $('pindaiPin').focus(), 0);
}

function status(teks) { $('pindaiStatus').textContent = teks; }

export function hentiKamera() {
  if (keadaan.pemindai) { keadaan.pemindai.henti(); keadaan.pemindai = null; }
}

export async function tampilKamera() {
  hentiKamera();
  tampil('kamera');
  $('pindaiKetik').hidden = !keadaan.akun;
  $('pindaiSenter').hidden = true; $('pindaiSenter').setAttribute('aria-pressed', 'false');
  status('Arahkan ke QR kartu');
  try {
    keadaan.pemindai = await mulaiPemindai({ video: $('pindaiVideo'), padaKode: proses });
    $('pindaiSenter').hidden = !keadaan.pemindai.adaSenter;
  } catch (e) {
    status(e && e.name === 'NotAllowedError' ? 'Izin kamera ditolak' : 'Kamera tidak dapat dibuka');
  }
}

/** Kode terbaca (kamera, foto, atau ketik) → /lihat → tampilkan. */
export async function proses(teks) {
  hentiKamera();
  keadaan.kodeMentah = String(teks || '').trim();
  tampil('kamera'); status('Membaca kartu…');
  let res;
  try { res = await panggilFungsi('lihat', { kode: keadaan.kodeMentah }); }
  catch (e) { return tampilKeadaan('Sambungan terputus. Coba lagi.'); }
  if (res.status === 401 && !keadaan.akun) { hapusToken(); return tampilGerbang(); }
  if (res.status === 429) return tampilKeadaan('Batas pindai tercapai, coba lagi nanti.');
  if (!res.ok) return tampilKeadaan(await galatDari(res, 'Terjadi kendala. Coba lagi.'));
  tampilkanHasil(await res.json());
}

function tombolPindaiLagi() {
  return '<button class="pindai-tombol pindai-tombol--emas" type="button" data-aksi="lagi"><i class="fa-solid fa-camera"></i> Pindai lagi</button>';
}

export function tampilKeadaan(teks, { kelas = '', tambahan = '' } = {}) {
  hentiKamera();
  tampil('hasil');
  $('pindaiHasil').innerHTML = `<div class="pindai-keadaan ${kelas}"><p class="pindai-keadaan-teks">${esc(teks)}</p>${tambahan}
    <div class="pindai-aksi">${tombolPindaiLagi()}</div></div>`;
}

function pitaIzin(iz) {
  if (!iz || iz.status === 'tidak') return '';
  if (iz.status === 'lewat') return '<p class="pindai-pita pindai-pita--lewat"><i class="fa-solid fa-triangle-exclamation"></i> Izin lewat batas · belum tercatat kembali</p>';
  const bagian = [`Sedang izin ${esc(iz.jenis || '')}`.trim(), iz.selesai ? `s.d. ${esc(tglPendek(iz.selesai))}` : '', esc(iz.pemberi || '')].filter(Boolean);
  return `<p class="pindai-pita pindai-pita--aktif"><i class="fa-solid fa-door-open"></i> ${bagian.join(' · ')}</p>`;
}

function angka(label, n, kelas) {
  return `<div class="pindai-angka pindai-angka--${kelas}"><b>${n}</b><span>${label}</span></div>`;
}

function rincianAkun(j) {
  const plg = j.pelanggaran.rincian || [];
  const baris = plg.map((r) => `<tr><td>${esc(tglPendek(r.tanggal))}</td><td><b>${esc(r.kode)}</b> ${esc(r.nama)}${r.catatan ? `<small>${esc(r.catatan)}</small>` : ''}</td>
    <td>${esc(r.kategori || '')}</td><td>${r.poin ?? ''}</td><td>${esc(r.penindak || '')}</td></tr>`).join('');
  const pemb = (j.pembinaan || []).map((r) => `<li>${esc(tglPendek(r.tanggal))} · ${esc(r.kategori)} ke-${esc(r.tahap)} · ${esc(r.status)}</li>`).join('');
  const pres = (j.prestasi.rincian || []).map((r) => `<li>${esc(tglPendek(r.tanggal))} · ${esc(r.judul)}${r.poin ? ` · ${r.poin}` : ''}</li>`).join('');
  return `<section class="pindai-rinci">
    ${j.izin && j.izin.status !== 'tidak' && j.izin.alasan ? `<p class="pindai-rinci-izin"><span>Alasan izin</span> ${esc(j.izin.alasan)}</p>` : ''}
    <details ${plg.length ? 'open' : ''}><summary>Pelanggaran semester · ${plg.length}</summary>
      ${plg.length ? `<div class="pindai-tabel-gulir"><table class="pindai-tabel"><thead><tr><th>Tgl</th><th>Butir</th><th>Kat.</th><th>Poin</th><th>Penindak</th></tr></thead><tbody>${baris}</tbody></table></div>` : '<p class="pindai-kosong">Nihil</p>'}
    </details>
    <details><summary>Pembinaan · ${(j.pembinaan || []).length}</summary>${pemb ? `<ul class="pindai-daftar">${pemb}</ul>` : '<p class="pindai-kosong">Nihil</p>'}</details>
    <details><summary>Riwayat prestasi · ${(j.prestasi.rincian || []).length}</summary>${pres ? `<ul class="pindai-daftar">${pres}</ul>` : '<p class="pindai-kosong">Nihil</p>'}</details>
  </section>`;
}

/** Hook tambahan untuk tombol di bawah hasil (Task 6/7 menambah lewat sini). */
export const kaitHasil = { tombol: [], tautkan: null };

/** Tampilkan JsonTamu / JsonAkun / keadaan khusus. */
export function tampilkanHasil(j) {
  keadaan.hasil = j;
  if (j && j.ditahan) return tampilKeadaan('Unit putri belum dibuka di halaman pindai.', { kelas: 'pindai-keadaan--tahan' });
  if (!j || j.dikenal === false) {
    const taut = j && j.boleh_tautkan && kaitHasil.tautkan ? kaitHasil.tautkan(j) : '';
    return tampilKeadaan('Kartu belum terdaftar', { kelas: 'pindai-keadaan--asing', tambahan: taut });
  }
  const s = j.santri;
  if (s.status !== 'Aktif') {
    return tampilKeadaan('Bukan santri aktif.', { kelas: 'pindai-keadaan--pindah',
      tambahan: `<p class="pindai-keadaan-nama">${esc(s.nama)} · ${esc(s.kelas)} · ${esc(s.status)}</p>` });
  }
  hentiKamera();
  tampil('hasil');
  const p = j.pelanggaran, sem = p.semester;
  const musyrif = (j.musyrif || []).map((m) => {
    const u = urlWa(m.wa);
    return u ? `<a class="pindai-wa" href="${esc(u)}" target="_blank" rel="noopener"><i class="fa-brands fa-whatsapp"></i> ${esc(m.nama)}</a>`
             : `<span class="pindai-wa pindai-wa--mati">${esc(m.nama)}</span>`;
  }).join('');
  const tombolTambah = kaitHasil.tombol.map((f) => f(j)).join('');
  $('pindaiHasil').innerHTML = `<article class="pindai-hasil pindai-hasil--${esc(j.tingkat)}">
    ${pitaIzin(j.izin)}
    <header class="pindai-santri">
      <h2 class="pindai-nama">${esc(s.nama)}</h2>
      <p class="pindai-meta"><span>${esc(s.kelas)}</span>${s.kamar != null ? `<span><i class="fa-solid fa-bed"></i> Kamar ${esc(s.kamar)}</span>` : ''}${s.jenjang ? `<span>${esc(s.jenjang)}</span>` : ''}${s.nisn ? `<span class="pindai-mono">${esc(s.nisn)}</span>` : ''}</p>
    </header>
    <section class="pindai-musyrif"><h3 class="pindai-sub">Musyrif</h3><div class="pindai-musyrif-isi">${musyrif || '<span class="pindai-kosong">Belum ada</span>'}</div></section>
    <section class="pindai-ringkas"><h3 class="pindai-sub">Pelanggaran bulan ini</h3>
      <div class="pindai-angka-baris">${angka('Ringan', p.bulan.Ringan, 'ringan')}${angka('Sedang', p.bulan.Sedang, 'sedang')}${angka('Berat', p.bulan.Berat, 'berat')}</div>
      <p class="pindai-semester">Semester · Ringan ${sem.Ringan} · Sedang ${sem.Sedang} · Berat ${sem.Berat}</p>
      ${p.dominan ? `<p class="pindai-dominan"><span>Paling sering</span> ${esc(p.dominan.nama)} (${p.dominan.kali}×)</p>` : ''}
    </section>
    <section class="pindai-prestasi"><h3 class="pindai-sub">Prestasi semester · ${j.prestasi.jumlah}</h3>
      ${j.prestasi.judul.length ? `<ul class="pindai-daftar">${j.prestasi.judul.map((t) => `<li><i class="fa-solid fa-medal"></i> ${esc(t)}</li>`).join('')}</ul>` : ''}
    </section>
    ${j.tingkat === 'akun' ? rincianAkun(j) : ''}
    <div class="pindai-aksi">${tombolTambah}${tombolPindaiLagi()}</div>
  </article>`;
}

/* ---------------------------------------------------------------- tautkan (super admin) */
const NAMA_JENIS = { kartu: 'QR 12 digit', nisn: 'QR NISN', induk: 'QR nomor induk', lain: 'QR lain' };

/** Mode tautkan beruntun: sesudah tersimpan, kamera langsung siap untuk kartu berikutnya. */
export function modeTautkan(nyala) {
  keadaan.beruntun = !!nyala;
  const h = $('pindaiTautHitung');
  h.hidden = !keadaan.beruntun || keadaan.tertaut === 0;
  h.textContent = `${keadaan.tertaut} kartu ditautkan`;
}

kaitHasil.tautkan = () => {
  if (!keadaan.akun || !keadaan.akun.superAdmin) return '';
  keadaan.pilihTaut = null;
  return `<div class="pindai-taut">
    <h3 class="pindai-sub">Tautkan ke santri · ${esc(NAMA_JENIS[jenisKode(keadaan.kodeMentah)] || '')}</h3>
    <input class="pindai-isian" id="pindaiTautCari" type="search" placeholder="Nama atau nomor tercetak" aria-label="Cari santri" autocomplete="off">
    <div class="pindai-taut-daftar" id="pindaiTautDaftar" role="listbox"></div>
    <p class="pindai-galat" id="pindaiTautGalat" role="alert"></p>
    <button class="pindai-tombol pindai-tombol--emas" type="button" data-aksi="tautkan" disabled><i class="fa-solid fa-circle-check"></i> Simpan</button>
  </div>`;
};

let jedaCari = 0, nomorCari = 0;
function cariSantri(q) {
  clearTimeout(jedaCari);
  const daftar = $('pindaiTautDaftar');
  q = q.trim().replace(/[,()*%]/g, ' ').trim();
  if (q.length < 2) { daftar.innerHTML = ''; return; }
  jedaCari = setTimeout(async () => {
    const nomor = ++nomorCari;
    const { data } = await Promise.resolve(db.from('siswa').select('nisn,nama_siswa,kelas')
      .or(`nama_siswa.ilike.*${q}*,nisn.ilike.*${q}*`).eq('status_santri', 'Aktif').eq('unit_gender', 'putra')
      .order('nama_siswa').limit(8)).catch(() => ({ data: [] }));
    if (nomor !== nomorCari || !$('pindaiTautDaftar')) return;
    $('pindaiTautDaftar').innerHTML = (data || []).map((r) => `<button type="button" class="pindai-taut-pilih" role="option" aria-selected="false"
        data-nisn="${esc(r.nisn)}" data-nama="${esc(r.nama_siswa)}" data-kelas="${esc(r.kelas)}"><b>${esc(r.nama_siswa)}</b><span>${esc(r.kelas)} · ${esc(r.nisn)}</span></button>`).join('')
      || '<p class="pindai-kosong">Tidak ditemukan</p>';
  }, 250);
}

function pilihSantri(b) {
  document.querySelectorAll('.pindai-taut-pilih').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
  keadaan.pilihTaut = { nisn: b.dataset.nisn, nama: b.dataset.nama, kelas: b.dataset.kelas };
  const simpan = document.querySelector('[data-aksi="tautkan"]');
  simpan.disabled = false;
  simpan.innerHTML = `<i class="fa-solid fa-circle-check"></i> Tautkan ke ${esc(keadaan.pilihTaut.nama)}`;
}

async function simpanTautan(tombol) {
  const p = keadaan.pilihTaut;
  if (!p) return;
  tombol.disabled = true; $('pindaiTautGalat').textContent = '';
  let res;
  try { res = await panggilFungsi('tautkan', { kode: keadaan.kodeMentah, nisn: p.nisn, jenis: jenisKode(keadaan.kodeMentah) }); }
  catch (e) { $('pindaiTautGalat').textContent = 'Sambungan terputus. Coba lagi.'; tombol.disabled = false; return; }
  if (!res.ok) {
    $('pindaiTautGalat').textContent = res.status === 409 ? 'Kartu ini sudah milik santri lain' : await galatDari(res, 'Gagal menautkan.');
    tombol.disabled = false; return;
  }
  const j = await res.json();
  keadaan.tertaut++;
  $('pindaiHasil').innerHTML = `<div class="pindai-keadaan pindai-cap" role="status"><i class="fa-solid fa-circle-check"></i>
    <p class="pindai-keadaan-teks">Tertaut · ${esc(j.santri?.nama || p.nama)}</p><p class="pindai-keadaan-nama">${esc(j.santri?.kelas || p.kelas)}</p></div>`;
  modeTautkan(true);
  setTimeout(() => (keadaan.beruntun ? tampilKamera() : proses(keadaan.kodeMentah)), 1200);
}

/* ---------------------------------------------------------------- laporan tamu (v2.85.1) */
let masterPutra = null;
const pelapor = {
  ambil() { try { return localStorage.getItem(KUNCI_PELAPOR) || ''; } catch (e) { return ''; } },
  simpan(v) { try { localStorage.setItem(KUNCI_PELAPOR, v); } catch (e) { /* abaikan */ } }
};
const laporIsi = { kode: null, bidang: null };

kaitHasil.tombol.push((j) => (j.tingkat ? '<button class="pindai-tombol" type="button" data-aksi="lapor"><i class="fa-solid fa-pen-to-square"></i> Catat pelanggaran</button>' : ''));

function pilihanTanggal() {
  const kini = hariWib(new Date());
  return [0, -1, -2].map((n, i) => { const t = geserHari(kini, n);
    return `<option value="${t}">${['Hari ini', 'Kemarin', '2 hari lalu'][i]} · ${esc(tglPendek(t))}</option>`; }).join('');
}

async function bukaLapor() {
  const j = keadaan.hasil;
  if (!j || !j.santri) return;
  laporIsi.kode = null; laporIsi.bidang = null;
  $('pindaiHasil').innerHTML = `<form class="pindai-hasil pindai-lapor" id="pindaiLapor" novalidate>
    <h2 class="pindai-keadaan-teks">Catat pelanggaran</h2>
    <p class="pindai-meta"><span>${esc(j.santri.kelas)}</span><span>${esc(j.santri.nama)}</span></p>
    <fieldset class="pindai-peran"><legend class="pindai-sub">Peran</legend>
      ${['Guru Mapel', 'Guru Piket'].map((r) => `<label class="pindai-pil"><input type="radio" name="pindaiPeran" value="${r}"><span>${r}</span></label>`).join('')}
    </fieldset>
    <label class="pindai-sub" for="pindaiLaporNama">Nama pelapor</label>
    <input class="pindai-isian" id="pindaiLaporNama" maxlength="60" autocomplete="name" value="${esc(pelapor.ambil() || keadaan.akun?.nama || '')}">
    <label class="pindai-sub" for="pindaiLaporCari">Peraturan</label>
    <input class="pindai-isian" id="pindaiLaporCari" type="search" placeholder="Kode atau nama peraturan" autocomplete="off">
    <div class="pindai-taut-daftar" id="pindaiLaporDaftar" role="listbox"></div>
    <label class="pindai-sub" for="pindaiLaporTgl">Tanggal</label>
    <select class="pindai-isian" id="pindaiLaporTgl">${pilihanTanggal()}</select>
    <label class="pindai-sub" id="pindaiLaporKetLabel" for="pindaiLaporKet">Keterangan</label>
    <textarea class="pindai-isian pindai-ket" id="pindaiLaporKet" maxlength="500" rows="3"></textarea>
    <p class="pindai-galat" id="pindaiLaporGalat" role="alert"></p>
    <div class="pindai-aksi">
      <button class="pindai-tombol" type="button" data-aksi="batal-lapor">Batal</button>
      <button class="pindai-tombol pindai-tombol--emas" id="pindaiLaporSimpan" type="submit" disabled><i class="fa-solid fa-paper-plane"></i> Simpan</button>
    </div>
  </form>`;
  periksaLapor();
  if (!masterPutra) {
    try {
      const res = await panggilFungsi('master', { unit: 'putra' });
      if (res.ok) masterPutra = await res.json(); else $('pindaiLaporGalat').textContent = await galatDari(res, 'Daftar peraturan tidak terbaca.');
    } catch (e) { $('pindaiLaporGalat').textContent = 'Sambungan terputus. Coba lagi.'; }
  }
}

function saringPeraturan(q) {
  const d = $('pindaiLaporDaftar'); if (!d) return;
  q = q.trim().toLowerCase();
  if (!q || !masterPutra) { d.innerHTML = ''; return; }
  const cocok = masterPutra.filter((m) => m.kode.toLowerCase().includes(q) || String(m.nama).toLowerCase().includes(q)).slice(0, 8);
  d.innerHTML = cocok.map((m) => `<button type="button" class="pindai-taut-pilih" role="option" aria-selected="${m.kode === laporIsi.kode}" data-kode="${esc(m.kode)}">
      <b>${esc(m.kode)} · ${esc(m.nama)}</b><span>${esc(m.kategori)} · ${esc(m.bidang || '')}</span></button>`).join('')
    || '<p class="pindai-kosong">Tidak ditemukan</p>';
}

function pilihPeraturan(b) {
  const m = (masterPutra || []).find((x) => x.kode === b.dataset.kode); if (!m) return;
  laporIsi.kode = m.kode; laporIsi.bidang = m.bidang;
  $('pindaiLaporCari').value = `${m.kode} · ${m.nama}`;
  $('pindaiLaporDaftar').innerHTML = '';
  $('pindaiLaporKetLabel').textContent = m.bidang === 'Bahasa' ? 'Ucapan yang terdengar' : 'Keterangan';
  periksaLapor();
}

function periksaLapor() {
  const f = $('pindaiLapor'); if (!f) return;
  const ok = !!f.querySelector('input[name="pindaiPeran"]:checked') && $('pindaiLaporNama').value.trim().length >= 2
    && !!laporIsi.kode && !!$('pindaiLaporTgl').value && $('pindaiLaporKet').value.trim().length > 0;
  $('pindaiLaporSimpan').disabled = !ok;
}

async function kirimLapor(e) {
  e.preventDefault();
  if ($('pindaiLaporSimpan').disabled) return;
  const nama = $('pindaiLaporNama').value.trim();
  const isi = { kode: keadaan.kodeMentah, kode_pelanggaran: laporIsi.kode, tanggal: $('pindaiLaporTgl').value,
    keterangan: $('pindaiLaporKet').value.trim(), pelapor_nama: nama,
    pelapor_peran: document.querySelector('input[name="pindaiPeran"]:checked').value };
  $('pindaiLaporSimpan').disabled = true; $('pindaiLaporGalat').textContent = '';
  let res;
  try { res = await panggilFungsi('lapor', isi); } catch (err) { $('pindaiLaporGalat').textContent = 'Sambungan terputus. Coba lagi.'; return periksaLapor(); }
  if (!res.ok) { $('pindaiLaporGalat').textContent = await galatDari(res, 'Laporan gagal tersimpan.'); return periksaLapor(); }
  pelapor.simpan(nama);
  const j = await res.json(), s = keadaan.hasil.santri;
  $('pindaiHasil').innerHTML = `<div class="pindai-keadaan pindai-cap pindai-tercatat" role="status"><i class="fa-solid fa-circle-check"></i>
    <p class="pindai-keadaan-teks">Laporan tercatat</p><p class="pindai-keadaan-nama">${esc(s.nama)} · ${esc(s.kelas)}</p>
    <div class="pindai-aksi pindai-aksi--kolom">${(j.musyrif || []).filter((m) => m.wa).map((m) => `<a class="pindai-tombol pindai-tombol--wa" href="${esc(m.wa)}" target="_blank" rel="noopener">
      <i class="fa-brands fa-whatsapp"></i> Kabari ${esc(m.nama)}</a>`).join('')}${tombolPindaiLagi()}</div></div>`;
}

/* ---------------------------------------------------------------- peristiwa */
async function masukPin(e) {
  e.preventDefault();
  const pin = $('pindaiPin').value.trim();
  if (!/^\d{6}$/.test(pin)) { $('pindaiPinGalat').textContent = 'PIN 6 angka.'; return; }
  $('pindaiMasuk').disabled = true;
  try {
    const res = await panggilFungsi('pin', { pin });
    if (!res.ok) { $('pindaiPinGalat').textContent = await galatDari(res, 'PIN tidak sesuai.'); return; }
    simpanToken((await res.json()).token);
    pasangLencana();
    tampilKamera();
  } catch (err) {
    $('pindaiPinGalat').textContent = 'Sambungan terputus. Coba lagi.';
  } finally { $('pindaiMasuk').disabled = false; }
}

function pasangLencana() {
  const l = $('pindaiLencana');
  l.hidden = false;
  l.textContent = keadaan.akun ? `Asatidz · ${keadaan.akun.nama || ''}`.trim() : 'Asatidz';
  l.classList.toggle('pindai-lencana--tamu', !keadaan.akun);
}

async function muatAkun() {
  let sesi = null;
  try { sesi = (await db.auth.getSession()).data.session; } catch (e) { sesi = null; }
  if (!sesi) return null;
  const id = sesi.user?.id;
  const [prof, sa] = await Promise.all([
    Promise.resolve(db.from('profiles').select('nama,role').eq('id', id).maybeSingle()).catch(() => ({ data: null })),
    Promise.resolve(db.rpc('adalah_super_admin')).catch(() => ({ data: false }))
  ]);
  return { id, nama: prof?.data?.nama || '', superAdmin: sa?.data === true };
}

function pasangPeristiwa() {
  $('pindaiPinForm').addEventListener('submit', masukPin);
  $('pindaiHasil').addEventListener('click', (e) => {
    const pilih = e.target.closest('.pindai-taut-pilih[data-nisn]');
    if (pilih) return pilihSantri(pilih);
    const t = e.target.closest('[data-aksi]');
    if (!t) return;
    if (t.dataset.aksi === 'lagi') tampilKamera();
    else if (t.dataset.aksi === 'tautkan') simpanTautan(t);
    else if (t.dataset.aksi === 'lapor') bukaLapor();
    else if (t.dataset.aksi === 'batal-lapor') tampilkanHasil(keadaan.hasil);
  });
  $('pindaiHasil').addEventListener('click', (e) => { const k = e.target.closest('#pindaiLaporDaftar [data-kode]'); if (k) pilihPeraturan(k); });
  $('pindaiHasil').addEventListener('input', (e) => {
    if (e.target.id === 'pindaiTautCari') return cariSantri(e.target.value);
    if (e.target.id === 'pindaiLaporCari') { laporIsi.kode = null; saringPeraturan(e.target.value); }
    periksaLapor();
  });
  $('pindaiHasil').addEventListener('change', periksaLapor);
  $('pindaiHasil').addEventListener('submit', (e) => { if (e.target.id === 'pindaiLapor') kirimLapor(e); });
  $('pindaiSenter').addEventListener('click', async () => {
    const b = $('pindaiSenter'), nyala = b.getAttribute('aria-pressed') !== 'true';
    if (keadaan.pemindai && await keadaan.pemindai.senter(nyala)) b.setAttribute('aria-pressed', String(nyala));
  });
  $('pindaiFoto').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    hentiKamera(); status('Membaca foto…');
    let t = null;
    try { t = await bacaFoto(f); } catch (err) { t = null; }
    if (t) proses(t); else { status('QR tidak terbaca pada foto'); setTimeout(tampilKamera, 1400); }
  });
  $('pindaiKetik').addEventListener('click', () => { $('pindaiKetikForm').hidden = !$('pindaiKetikForm').hidden; $('pindaiKetikIsi').focus(); });
  $('pindaiKetikForm').addEventListener('submit', (e) => { e.preventDefault(); const v = $('pindaiKetikIsi').value.trim(); if (v) proses(v); });
  $('pindaiKembali').addEventListener('click', hentiKamera);
}

export async function mulai() {
  pasangPeristiwa();
  keadaan.akun = await muatAkun();
  $('pindaiKembali').hidden = !keadaan.akun;
  if (keadaan.akun && keadaan.akun.superAdmin) modeTautkan(true);
  if (keadaan.akun || ambilToken()) { pasangLencana(); return tampilKamera(); }
  tampilGerbang();
}

if (!window.__PINDAI_TANPA_MULAI) mulai();
