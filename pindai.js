/* pindai.js — alur layar halaman Pindai Kartu Santri (v2.85; v2.86 Tiga Pintu).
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
  pilihTaut: null,     // { nisn, nama, kelas }
  pintu: null,         // v2.86: 'izin' | 'pelanggaran' | 'apresiasi'
  bukaBulan: undefined // v2.86: bulan 'YYYY-MM' yang terbuka di lini bulan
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
  $('pindaiSenter').hidden = true; $('pindaiSenter').setAttribute('aria-pressed', 'false');
  status('Arahkan ke QR kartu');
  try {
    keadaan.pemindai = await mulaiPemindai({ video: $('pindaiVideo'), padaKode: proses });
    $('pindaiSenter').hidden = !keadaan.pemindai.adaSenter;
  } catch (e) {
    status(e && e.name === 'NotAllowedError' ? 'Izin kamera ditolak' : 'Kamera tidak dapat dibuka');
  }
}

/** Kode terbaca (kamera atau foto kartu) → /lihat → tampilkan. v2.86: tanpa ketik nomor manual — hanya QR kartu. */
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

/* ---------------------------------------------------------------- v2.86 · Tiga Pintu
 * Kartu identitas di langit malam, tiga pintu (Izin · Pelanggaran · Apresiasi) yang menyala putih
 * saat dipilih, benang emas turun ke panel kaca. Angka tamu = bulan berjalan; skor semester kecil.
 * Butir pelanggaran Berat tidak pernah dikirim ke tamu (disamarkan di server). */
const NAMA_BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const PINTU = ['izin', 'pelanggaran', 'apresiasi'];
const gerakPenuh = () => !(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
const hariKe = (t) => Math.round(Date.parse(String(t) + 'T00:00:00Z') / 86400000);
const angkaId = (n) => Number(n || 0).toLocaleString('id-ID');

export function inisial(nama) {
  const k = String(nama || '').split(/\s+/).filter((w) => w && !/^(bin|binti)$/i.test(w));
  return ((k[0] || '?')[0] + (k.length > 1 ? k[1][0] : '')).toUpperCase();
}

function pitaIzin(iz) {
  if (!iz || iz.status === 'tidak') return '';
  if (iz.status === 'lewat') return '<p class="pindai-pita pindai-pita--lewat"><i class="fa-solid fa-triangle-exclamation"></i> Izin lewat batas · belum tercatat kembali</p>';
  const bagian = [`Sedang izin ${esc(iz.jenis || '')}`.trim(), iz.selesai ? `s.d. ${esc(tglPendek(iz.selesai))}` : '', esc(iz.pemberi || '')].filter(Boolean);
  return `<p class="pindai-pita pindai-pita--aktif"><i class="fa-solid fa-door-open"></i> ${bagian.join(' · ')}</p>`;
}

/** Bulan 'YYYY-MM' → 'Desember 2026'. */
const namaBulan = (b) => { const [y, m] = String(b).split('-'); return `${NAMA_BULAN[+m - 1] || ''} ${y}`; };

/** Kelompokkan baris bertanggal per bulan, terbaru dulu. */
export function perBulan(rows) {
  const peta = new Map();
  for (const r of rows || []) {
    const k = String(r.tanggal || '').slice(0, 7); if (!k) continue;
    if (!peta.has(k)) peta.set(k, []);
    peta.get(k).push(r);
  }
  return [...peta.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([bulan, isi]) => ({ bulan, isi }));
}

function sub(teks) { return `<p class="pindai-sub">${teks}</p>`; }

function isiPintu(j) {
  const tamu = j.tingkat !== 'akun', p = j.pelanggaran, pr = j.prestasi;
  const iz = j.izin || { status: 'tidak' };
  return {
    izin: iz.status === 'tidak' ? { n: '—', sub: 'di dayah' } : { n: iz.status === 'lewat' ? '!' : '1', sub: iz.status === 'lewat' ? 'lewat batas' : 'aktif' },
    pelanggaran: tamu ? { n: angkaId(p.skor?.bulan?.poin), sub: 'poin bulan ini' } : { n: angkaId(p.skor?.bulan?.jumlah), sub: 'bulan ini' },
    apresiasi: tamu ? { n: '+' + angkaId(pr.bulan?.poin), sub: 'poin bulan ini' } : { n: angkaId(pr.bulan?.jumlah), sub: 'bulan ini' }
  };
}

/* ---------- panel Izin */
function panelIzin(j) {
  const iz = j.izin || { status: 'tidak' }, hak = j.hak || {};
  let h;
  if (iz.status === 'tidak') {
    h = `<div class="pindai-izin-kosong"><p class="pindai-panel-judul">Tidak sedang izin</p><p class="pindai-redup">Berada di dayah</p></div>`;
  } else {
    const sisa = iz.selesai ? hariKe(iz.selesai) - hariKe(hariWib(new Date())) : null;
    const cincin = sisa === null ? '' : sisa > 0 ? `<b>${sisa}</b><span>hari lagi</span>` : sisa === 0 ? '<b>0</b><span>kembali hari ini</span>' : `<b>${-sisa}</b><span>hari lewat</span>`;
    h = `<div class="pindai-izin-atas">
        <div><p class="pindai-label-emas">${iz.status === 'lewat' ? 'Izin lewat batas' : 'Sedang izin'}</p>
          <p class="pindai-panel-judul">Izin ${esc(iz.jenis || '')}</p>
          <p class="pindai-mono pindai-redup">${esc(tglPendek(iz.mulai))} → ${esc(tglPendek(iz.selesai))}</p></div>
        ${cincin ? `<div class="pindai-cincin${sisa < 0 ? ' pindai-cincin--lewat' : ''}">${cincin}</div>` : ''}
      </div>
      <p class="pindai-redup pindai-izin-ket">Diberi ${esc(iz.pemberi || '—')}${iz.alasan ? ` · ${esc(iz.alasan)}` : ''}</p>
      ${hak.izin && iz.id ? `<button class="pindai-tombol pindai-tombol--garis" type="button" data-aksi="kembali" data-id="${esc(iz.id)}">
        <i class="fa-solid fa-house-circle-check"></i> ${sisa !== null && sisa < 0 ? 'Tandai kembali · telat' : 'Tandai kembali'}</button>` : ''}`;
  }
  if (j.tingkat === 'akun' && !hak.izin) h += '<p class="pindai-catatan">Izin diberikan oleh musyrif santri.</p>';
  if (j.tingkat === 'akun') {
    const r = j.izinRiwayat || [];
    h += sub(`Riwayat semester · ${r.length}`) + (r.length ? `<ul class="pindai-riwayat">${r.map((x, i) => `<li style="--i:${i}">
        <span>${esc(x.jenis || '')}</span><span class="pindai-mono">${esc(tglPendek(x.mulai))}${x.selesai && x.selesai !== x.mulai ? '–' + esc(tglPendek(x.selesai)) : ''}</span>
        <b class="pindai-st pindai-st--${x.status === 'Telat Balik' ? 'telat' : x.status === 'Pending' ? 'aktif' : 'ok'}">${esc(x.status === 'Pending' ? 'Aktif' : x.status)}</b></li>`).join('')}</ul>` : '<p class="pindai-kosong">Nihil</p>');
  }
  return h;
}

/* ---------- ringkas tamu (pelanggaran / apresiasi) */
function kotakSorot(baris) {
  return `<dl class="pindai-sorot">${baris.filter(Boolean).map(([label, isi, n]) => `<div><dt>${label}</dt><dd><span>${isi}</span>${n ? `<b>${n}</b>` : ''}</dd></div>`).join('')}</dl>`;
}
const butirTamu = (x) => (x.kode ? `${esc(x.kode)} · ${esc(x.nama)}` : `<em>Pelanggaran kategori ${esc(x.kategori || 'berat').toLowerCase()}</em>`);

const NOL = { jumlah: 0, poin: 0 };
function ringkasTamuPelanggaran(p) {
  p = { ...p, skor: { bulan: p.skor?.bulan || NOL, semester: p.skor?.semester || NOL } };
  // Jumlah per kategori = akumulasi semester (sejak awal semester sampai bulan berjalan), agar tamu tahu
  // santri ini memang sering melanggar atau baru sekali; hanya POIN yang diukur bulan berjalan.
  const b = p.semester || { Ringan: 0, Sedang: 0, Berat: 0 }, total = b.Ringan + b.Sedang + b.Berat;
  const pita = total ? `<div class="pindai-proporsi" aria-hidden="true">${['Ringan', 'Sedang', 'Berat'].filter((k) => b[k]).map((k) =>
      `<i class="pindai-kat--${k.toLowerCase()}" style="flex-grow:${b[k]}"></i>`).join('')}</div>` : '';
  return `<div class="pindai-skor">
      <div><p class="pindai-label-emas">Skor bulan ini</p><b class="pindai-skor-besar" data-hitung="${p.skor.bulan.poin}">${angkaId(p.skor.bulan.poin)}</b></div>
      <div class="pindai-skor-kecil"><b>${angkaId(p.skor.semester.poin)}</b><span>skor semester · ${angkaId(p.skor.semester.jumlah)} catatan</span></div>
    </div>
    <p class="pindai-label-emas pindai-kat-judul">Akumulasi semester · ${angkaId(total)} pelanggaran</p>
    ${pita}
    <div class="pindai-kat-baris">${['Ringan', 'Sedang', 'Berat'].map((k) => `<span><i class="pindai-kat--${k.toLowerCase()}"></i><b data-hitung="${b[k]}">${b[k]}</b> ${k}</span>`).join('')}</div>
    ${p.dominan || p.terbaru ? kotakSorot([
      p.dominan && ['Paling sering · semester', butirTamu(p.dominan), `${p.dominan.kali}×`],
      p.terbaru && ['Terbaru', butirTamu(p.terbaru), esc(tglPendek(p.terbaru.tanggal))]
    ]) : '<p class="pindai-kosong">Nihil semester ini</p>'}`;
}

function ringkasTamuApresiasi(pr) {
  pr = { ...pr, bulan: pr.bulan || NOL, semester: pr.semester || { jumlah: pr.jumlah || 0, poin: 0 } };
  return `<div class="pindai-skor">
      <div><p class="pindai-label-emas">Apresiasi bulan ini</p><b class="pindai-skor-besar">+<span data-hitung="${pr.bulan.poin}">${angkaId(pr.bulan.poin)}</span></b></div>
      <div class="pindai-skor-kecil"><b>+${angkaId(pr.semester.poin)}</b><span>semester · ${angkaId(pr.semester.jumlah)} catatan</span></div>
    </div>
    ${pr.terbanyak || pr.terbaru ? kotakSorot([
      pr.terbanyak && ['Paling sering · semester', esc(pr.terbanyak.judul), `${pr.terbanyak.kali}×`],
      pr.terbaru && ['Terbaru', esc(pr.terbaru.judul), esc(tglPendek(pr.terbaru.tanggal))]
    ]) : '<p class="pindai-kosong">Belum ada apresiasi semester ini</p>'}`;
}

/* ---------- lini bulan (akun) */
function liniBulan(rows, jenis) {
  const kel = perBulan(rows), kini = hariWib(new Date()).slice(0, 7);
  if (!kel.length) return '<p class="pindai-kosong">Nihil</p>';
  if (keadaan.bukaBulan === undefined) keadaan.bukaBulan = kel[0].bulan;
  return `<ol class="pindai-lini">${kel.map((g, i) => {
    const buka = keadaan.bukaBulan === g.bulan, apr = jenis === 'apresiasi';
    const poin = g.isi.reduce((a, r) => a + (Number(r.poin) || 0), 0);
    return `<li class="pindai-lini-bulan${g.bulan === kini ? ' pindai-lini-bulan--kini' : ''}" style="--i:${i}">
      <button type="button" class="pindai-lini-kepala" data-bulan="${g.bulan}" aria-expanded="${buka}">
        <span><b>${namaBulan(g.bulan)}</b>${g.bulan === kini ? '<small>berjalan</small>' : ''}</span>
        <span class="pindai-mono">${g.isi.length}×</span><span class="pindai-mono pindai-emas">${apr ? '+' + poin : poin + ' poin'}</span>
      </button>
      ${buka ? `<ul class="pindai-lini-isi">${g.isi.map((r, k) => `<li style="--i:${k}">
          <span class="pindai-mono pindai-redup">${esc(tglPendek(r.tanggal))}</span>
          <span><b>${esc(apr ? r.judul : r.nama)}</b><small>${apr ? esc(r.kategori || 'Apresiasi')
            : `<i class="pindai-kat--${String(r.kategori || '').toLowerCase()}"></i><span class="pindai-mono pindai-emas">${esc(r.kode)}</span> ${esc(r.kategori || '')}${r.penindak ? ' · ' + esc(r.penindak) : ''}`}</small>
            ${r.catatan ? `<small class="pindai-redup">${esc(r.catatan)}</small>` : ''}</span>
          <span class="pindai-mono">${apr ? '+' + (r.poin ?? '') : (r.poin ?? '')}</span></li>`).join('')}</ul>` : ''}
    </li>`;
  }).join('')}</ol>`;
}

function panelPelanggaran(j) {
  const p = j.pelanggaran;
  if (j.tingkat !== 'akun') return ringkasTamuPelanggaran(p);
  const r = p.rincian || [], pemb = j.pembinaan || [];
  return `<div class="pindai-panel-kepala"><p class="pindai-label-emas">Lini bulan</p>
      <span class="pindai-mono pindai-redup">semester · ${angkaId(p.skor?.semester?.poin)} poin</span></div>
    ${liniBulan(r, 'pelanggaran')}
    ${pemb.length ? `<details class="pindai-pembinaan"><summary>Pembinaan semester · ${pemb.length}</summary>
      <ul class="pindai-daftar">${pemb.map((x) => `<li>${esc(tglPendek(x.tanggal))} · ${esc(x.kategori)} ke-${esc(x.tahap)} · ${esc(x.status)}</li>`).join('')}</ul></details>` : ''}`;
}

function panelApresiasi(j) {
  if (j.tingkat !== 'akun') return ringkasTamuApresiasi(j.prestasi);
  return `<div class="pindai-panel-kepala"><p class="pindai-label-emas">Lini bulan</p>
      <span class="pindai-mono pindai-redup">semester · +${angkaId(j.prestasi.semester?.poin)}</span></div>
    ${liniBulan(j.prestasi.rincian || [], 'apresiasi')}`;
}

/** Tombol utama mengapung per pintu & peran. */
function aksiPintu(j, pintu) {
  const akun = j.tingkat === 'akun', hak = j.hak || {};
  if (pintu === 'izin') return hak.izin ? { label: 'Beri izin', aksi: 'izin', ket: '' } : null;
  const apr = pintu === 'apresiasi';
  const langsung = akun && (apr ? hak.apresiasi : hak.catat);
  return { label: `${langsung ? 'Catat' : 'Laporkan'} ${apr ? 'apresiasi' : 'pelanggaran'}`, aksi: 'lapor', jenis: pintu,
    ket: langsung ? '' : 'Diteruskan ke musyrif untuk disahkan' };
}

function gambarPanel(j, { awal = false } = {}) {
  const pintu = keadaan.pintu;
  document.querySelectorAll('.pindai-pintu').forEach((b) => {
    const pilih = b.dataset.pintu === pintu;
    b.setAttribute('aria-selected', String(pilih));
    b.tabIndex = pilih ? 0 : -1;
    b.classList.toggle('pindai-pintu--pilih', pilih);
  });
  const lama = $('pindaiPanel');
  const panel = document.createElement('section');
  panel.className = 'pindai-panel'; panel.id = 'pindaiPanel';
  panel.setAttribute('role', 'tabpanel');
  panel.setAttribute('aria-labelledby', 'pindaiPintu-' + pintu);
  panel.style.setProperty('--asal', ['17%', '50%', '83%'][PINTU.indexOf(pintu)]);
  if (awal) panel.classList.add('pindai-panel--awal');
  panel.innerHTML = '<i class="pindai-benang" aria-hidden="true"></i>'
    + (pintu === 'izin' ? panelIzin(j) : pintu === 'pelanggaran' ? panelPelanggaran(j) : panelApresiasi(j));
  lama.replaceWith(panel);
  document.querySelectorAll('.pindai-tetes').forEach((t) => { t.hidden = t.dataset.pintu !== pintu; });
  const a = aksiPintu(j, pintu), wadah = $('pindaiApung');
  wadah.innerHTML = a ? `<button class="pindai-apung" type="button" data-aksi="${a.aksi}"${a.jenis ? ` data-jenis="${a.jenis}"` : ''}>
      <span aria-hidden="true"><i class="fa-solid fa-plus"></i></span>${esc(a.label)}</button>${a.ket ? `<p class="pindai-apung-ket">${esc(a.ket)}</p>` : ''}` : '';
  wadah.hidden = !a;
  hitungBerjalan(panel);
}

/** Angka berjalan 0 → n (≤ 0,9 dtk); langsung angka akhir bila gerak dikurangi. */
export function hitungBerjalan(akar) {
  if (!gerakPenuh()) return;
  akar.querySelectorAll('[data-hitung]').forEach((el) => {
    const n = Number(el.dataset.hitung) || 0;
    if (n <= 0) return;
    const mulai = performance.now(), lama = 900;
    el.textContent = '0';
    const langkah = (t) => {
      const k = Math.min(1, (t - mulai) / lama), e = 1 - Math.pow(1 - k, 3);
      el.textContent = angkaId(Math.round(n * e));
      if (k < 1) requestAnimationFrame(langkah);
    };
    requestAnimationFrame(langkah);
  });
}

export function pilihPintu(pintu) {
  if (!PINTU.includes(pintu) || pintu === keadaan.pintu || !keadaan.hasil) return;
  keadaan.pintu = pintu; keadaan.bukaBulan = undefined;
  gambarPanel(keadaan.hasil);
}

/** Hook tambahan untuk tombol di bawah hasil. */
export const kaitHasil = { tombol: [], tautkan: null };

/** Tampilkan JsonTamu / JsonAkun / keadaan khusus. */
export function tampilkanHasil(j) {
  const santriSama = keadaan.hasil && j && j.santri && keadaan.hasil.santri && keadaan.hasil.santri.nama === j.santri.nama && keadaan.hasil.santri.kelas === j.santri.kelas;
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
  if (!santriSama || !keadaan.pintu) {
    keadaan.pintu = j.izin && j.izin.status !== 'tidak' ? 'izin' : 'pelanggaran';
    keadaan.bukaBulan = undefined;
  }
  const musyrif = (j.musyrif || []).map((m) => {
    const u = urlWa(m.wa);
    return `<div class="pindai-musyrif-baris"><span>Musyrif <b>${esc(m.nama)}</b></span>${u
      ? `<a class="pindai-wa" href="${esc(u)}" target="_blank" rel="noopener"><i class="fa-brands fa-whatsapp"></i> Kabari</a>`
      : '<span class="pindai-wa pindai-wa--mati">Tanpa WA</span>'}</div>`;
  }).join('') || '<p class="pindai-kosong">Musyrif belum ditetapkan</p>';
  const n = isiPintu(j), tombolTambah = kaitHasil.tombol.map((f) => f(j)).join('');
  $('pindaiHasil').innerHTML = `<article class="pindai-hasil pindai-b pindai-hasil--${esc(j.tingkat)}">
    <header class="pindai-kartu">
      <div class="pindai-kartu-atas">
        <span class="pindai-monogram" aria-hidden="true">${esc(inisial(s.nama))}</span>
        <div class="pindai-kartu-id">
          <h2 class="pindai-nama">${esc(s.nama)}</h2>
          <p class="pindai-meta"><span>${esc(s.kelas)}</span>${s.jenjang ? `<span>${esc(s.jenjang)}</span>` : ''}${s.kamar != null ? `<span>Kamar ${esc(s.kamar)}</span>` : ''}${s.nisn ? `<span class="pindai-mono">${esc(s.nisn)}</span>` : ''}</p>
        </div>
      </div>
      ${pitaIzin(j.izin)}
      <div class="pindai-musyrif">${musyrif}</div>
    </header>
    <div class="pindai-pintu-baris" role="tablist" aria-label="Riwayat santri">
      ${PINTU.map((p, i) => `<button type="button" role="tab" class="pindai-pintu pindai-pintu--${p}" id="pindaiPintu-${p}" data-pintu="${p}"
          aria-controls="pindaiPanel" aria-selected="false" style="--i:${i}">
        <span class="pindai-pintu-label">${['Izin', 'Pelanggaran', 'Apresiasi'][i]}<i aria-hidden="true"></i></span>
        <b class="pindai-pintu-n">${esc(n[p].n)}</b><small>${esc(n[p].sub)}</small></button>`).join('')}
    </div>
    <div class="pindai-tetes-baris" aria-hidden="true">${PINTU.map((p) => `<span><i class="pindai-tetes" data-pintu="${p}" hidden></i></span>`).join('')}</div>
    <section class="pindai-panel" id="pindaiPanel"></section>
    <div class="pindai-apung-wadah" id="pindaiApung" hidden></div>
    <div class="pindai-aksi">${tombolTambah}${tombolPindaiLagi()}</div>
  </article>`;
  gambarPanel(j, { awal: true });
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

/* ---------------------------------------------------------------- catat / laporan (v2.85.1; v2.86: apresiasi, langsung, izin)
 * Langsung  : akun yang berhak (hak.catat → catat_pelanggaran; hak.apresiasi → log_prestasi) — jalur yang sama dengan chemint.
 * Antrean   : tamu, atau akun tanpa hak itu → /lapor → laporan_tamu → disahkan musyrif (tamu.js).
 * Izin      : hanya hak.izin (musyrif santri / super admin) → ajukan_perizinan; kembali → proses_perizinan. */
const master = { pelanggaran: null, apresiasi: null };
const pelapor = {
  ambil() { try { return localStorage.getItem(KUNCI_PELAPOR) || ''; } catch (e) { return ''; } },
  simpan(v) { try { localStorage.setItem(KUNCI_PELAPOR, v); } catch (e) { /* abaikan */ } }
};
const laporIsi = { jenis: 'pelanggaran', langsung: false, kode: null, bidang: null, paksa: false };

function pilihanTanggal() {
  const kini = hariWib(new Date());
  return [0, -1, -2].map((n, i) => { const t = geserHari(kini, n);
    return `<option value="${t}">${['Hari ini', 'Kemarin', '2 hari lalu'][i]} · ${esc(tglPendek(t))}</option>`; }).join('');
}

async function muatMaster(jenis) {
  if (master[jenis]) return master[jenis];
  const res = await panggilFungsi('master', { unit: 'putra', ...(jenis === 'apresiasi' ? { jenis } : {}) });
  if (!res.ok) throw new Error(await galatDari(res, 'Daftar tidak terbaca.'));
  master[jenis] = await res.json();
  return master[jenis];
}

async function bukaLapor(jenis = 'pelanggaran') {
  const j = keadaan.hasil;
  if (!j || !j.santri) return;
  const apr = jenis === 'apresiasi', hak = j.hak || {};
  const langsung = j.tingkat === 'akun' && (apr ? hak.apresiasi : hak.catat);
  Object.assign(laporIsi, { jenis, langsung, kode: null, bidang: null, paksa: false });
  $('pindaiHasil').innerHTML = `<form class="pindai-hasil pindai-lapor" id="pindaiLapor" novalidate data-jenis="${jenis}">
    <h2 class="pindai-keadaan-teks">${langsung ? 'Catat' : 'Laporkan'} ${apr ? 'apresiasi' : 'pelanggaran'}</h2>
    <p class="pindai-meta"><span>${esc(j.santri.kelas)}</span><span>${esc(j.santri.nama)}</span></p>
    ${langsung ? '' : `<fieldset class="pindai-peran"><legend class="pindai-sub">Peran</legend>
      ${['Guru Mapel', 'Guru Piket'].map((r) => `<label class="pindai-pil"><input type="radio" name="pindaiPeran" value="${r}"><span>${r}</span></label>`).join('')}
    </fieldset>
    <label class="pindai-sub" for="pindaiLaporNama">Nama pelapor</label>
    <input class="pindai-isian" id="pindaiLaporNama" maxlength="60" autocomplete="name" value="${esc(pelapor.ambil() || keadaan.akun?.nama || '')}">`}
    <label class="pindai-sub" for="pindaiLaporCari">${apr ? 'Jenis apresiasi' : 'Peraturan'}</label>
    <input class="pindai-isian" id="pindaiLaporCari" type="search" placeholder="${apr ? 'Kode atau nama apresiasi' : 'Kode atau nama peraturan'}" autocomplete="off">
    <div class="pindai-taut-daftar" id="pindaiLaporDaftar" role="listbox"></div>
    <label class="pindai-sub" for="pindaiLaporTgl">Tanggal</label>
    <select class="pindai-isian" id="pindaiLaporTgl">${pilihanTanggal()}</select>
    <label class="pindai-sub" id="pindaiLaporKetLabel" for="pindaiLaporKet">${langsung ? 'Catatan' : 'Keterangan'}</label>
    <textarea class="pindai-isian pindai-ket" id="pindaiLaporKet" maxlength="500" rows="3"></textarea>
    <p class="pindai-galat" id="pindaiLaporGalat" role="alert"></p>
    ${langsung ? '' : '<p class="pindai-catatan">Diteruskan ke musyrif untuk disahkan.</p>'}
    <div class="pindai-aksi">
      <button class="pindai-tombol" type="button" data-aksi="batal-lapor">Batal</button>
      <button class="pindai-tombol pindai-tombol--emas" id="pindaiLaporSimpan" type="submit" disabled><i class="fa-solid fa-paper-plane"></i> Simpan</button>
    </div>
  </form>`;
  periksaLapor();
  try { await muatMaster(jenis); } catch (e) { if ($('pindaiLaporGalat')) $('pindaiLaporGalat').textContent = e.message || 'Sambungan terputus. Coba lagi.'; }
}

function saringPeraturan(q) {
  const d = $('pindaiLaporDaftar'); if (!d) return;
  q = q.trim().toLowerCase();
  const m = master[laporIsi.jenis];
  if (!q || !m) { d.innerHTML = ''; return; }
  const cocok = m.filter((x) => x.kode.toLowerCase().includes(q) || String(x.nama).toLowerCase().includes(q)).slice(0, 8);
  d.innerHTML = cocok.map((x) => `<button type="button" class="pindai-taut-pilih" role="option" aria-selected="${x.kode === laporIsi.kode}" data-kode="${esc(x.kode)}">
      <b>${esc(x.kode)} · ${esc(x.nama)}</b><span>${laporIsi.jenis === 'apresiasi' ? `${esc(x.kategori || '')} · +${esc(x.poin)} poin` : `${esc(x.kategori)} · ${esc(x.bidang || '')}`}</span></button>`).join('')
    || '<p class="pindai-kosong">Tidak ditemukan</p>';
}

function pilihPeraturan(b) {
  const m = (master[laporIsi.jenis] || []).find((x) => x.kode === b.dataset.kode); if (!m) return;
  laporIsi.kode = m.kode; laporIsi.bidang = m.bidang; laporIsi.paksa = false;
  $('pindaiLaporCari').value = `${m.kode} · ${m.nama}`;
  $('pindaiLaporDaftar').innerHTML = '';
  if (laporIsi.jenis === 'pelanggaran') {
    $('pindaiLaporKetLabel').textContent = m.bidang === 'Bahasa' ? 'Ucapan yang terdengar' : laporIsi.langsung ? 'Catatan' : 'Keterangan';
  }
  periksaLapor();
}

/** Keterangan wajib untuk antrean & bidang Bahasa; catatan langsung lainnya boleh kosong. */
function periksaLapor() {
  const f = $('pindaiLapor'); if (!f) return;
  const wajibKet = !laporIsi.langsung || laporIsi.bidang === 'Bahasa';
  const ok = (laporIsi.langsung || (!!f.querySelector('input[name="pindaiPeran"]:checked') && $('pindaiLaporNama').value.trim().length >= 2))
    && !!laporIsi.kode && !!$('pindaiLaporTgl').value && (!wajibKet || $('pindaiLaporKet').value.trim().length > 0);
  $('pindaiLaporSimpan').disabled = !ok;
}

function capTercatat(judul, { tambahan = '', muatUlang = true } = {}) {
  const s = keadaan.hasil.santri;
  $('pindaiHasil').innerHTML = `<div class="pindai-keadaan pindai-cap pindai-tercatat" role="status"><i class="fa-solid fa-circle-check"></i>
    <p class="pindai-keadaan-teks">${esc(judul)}</p><p class="pindai-keadaan-nama">${esc(s.nama)} · ${esc(s.kelas)}</p>${tambahan}</div>`;
  if (muatUlang) setTimeout(() => proses(keadaan.kodeMentah), 1300);
}

async function simpanLangsung() {
  const j = keadaan.hasil, s = j.santri, tgl = $('pindaiLaporTgl').value, ket = $('pindaiLaporKet').value.trim();
  if (laporIsi.jenis === 'pelanggaran') {
    const { data, error } = await db.rpc('catat_pelanggaran', { p_nisn: s.nisn, p_tanggal: tgl, p_kode: laporIsi.kode, p_catatan: ket, p_force: laporIsi.paksa });
    if (error) throw error;
    if (data && data.conflict) {
      laporIsi.paksa = true;
      $('pindaiLaporSimpan').innerHTML = '<i class="fa-solid fa-paper-plane"></i> Tetap catat';
      throw new Error(data.message || 'Santri memiliki izin pada tanggal tersebut.');
    }
    return capTercatat('Pelanggaran tercatat');
  }
  const m = (master.apresiasi || []).find((x) => x.kode === laporIsi.kode);
  const { error } = await db.from('log_prestasi').insert({
    nisn: s.nisn, nama_siswa: s.nama, kelas: s.kelas, jenjang: s.jenjang || null, tanggal: tgl,
    kode_prestasi: m.kode, judul: m.nama, kategori: m.kategori || 'Perunggu', bidang: m.bidang || null,
    poin: Math.max(1, Number(m.poin) || 0), catatan: ket || null, sumber: 'Pengasuhan',
    pencatat: keadaan.akun?.nama || null, pencatat_id: keadaan.akun?.id || null
  });
  if (error) throw error;
  return capTercatat('Apresiasi tercatat');
}

async function kirimLapor(e) {
  e.preventDefault();
  if ($('pindaiLaporSimpan').disabled) return;
  $('pindaiLaporSimpan').disabled = true; $('pindaiLaporGalat').textContent = '';
  if (laporIsi.langsung) {
    try { return await simpanLangsung(); }
    catch (err) { $('pindaiLaporGalat').textContent = err.message || 'Gagal menyimpan.'; return periksaLapor(); }
  }
  const nama = $('pindaiLaporNama').value.trim(), apr = laporIsi.jenis === 'apresiasi';
  const isi = { kode: keadaan.kodeMentah, ...(apr ? { jenis: 'apresiasi', kode_prestasi: laporIsi.kode } : { kode_pelanggaran: laporIsi.kode }),
    tanggal: $('pindaiLaporTgl').value, keterangan: $('pindaiLaporKet').value.trim(), pelapor_nama: nama,
    pelapor_peran: document.querySelector('input[name="pindaiPeran"]:checked').value };
  let res;
  try { res = await panggilFungsi('lapor', isi); } catch (err) { $('pindaiLaporGalat').textContent = 'Sambungan terputus. Coba lagi.'; return periksaLapor(); }
  if (!res.ok) { $('pindaiLaporGalat').textContent = await galatDari(res, 'Laporan gagal tersimpan.'); return periksaLapor(); }
  pelapor.simpan(nama);
  const r = await res.json();
  capTercatat('Laporan tercatat', { muatUlang: false,
    tambahan: `<div class="pindai-aksi pindai-aksi--kolom">${(r.musyrif || []).filter((m) => m.wa).map((m) => `<a class="pindai-tombol pindai-tombol--wa" href="${esc(m.wa)}" target="_blank" rel="noopener">
      <i class="fa-brands fa-whatsapp"></i> Kabari ${esc(m.nama)}</a>`).join('')}<button class="pindai-tombol" type="button" data-aksi="kembali-hasil">Kembali ke santri</button>${tombolPindaiLagi()}</div>` });
}

/* ---------- izin (musyrif santri / super admin) */
function bukaIzin() {
  const j = keadaan.hasil;
  if (!j || !j.hak || !j.hak.izin) return;
  const kini = hariWib(new Date());
  $('pindaiHasil').innerHTML = `<form class="pindai-hasil pindai-lapor" id="pindaiIzin" novalidate>
    <h2 class="pindai-keadaan-teks">Beri izin</h2>
    <p class="pindai-meta"><span>${esc(j.santri.kelas)}</span><span>${esc(j.santri.nama)}</span></p>
    <fieldset class="pindai-peran"><legend class="pindai-sub">Jenis izin</legend>
      ${['Keperluan', 'Sakit', 'Pemberitahuan'].map((r, i) => `<label class="pindai-pil"><input type="radio" name="pindaiIzinJenis" value="${r}"${i ? '' : ' checked'}><span>${r}</span></label>`).join('')}
    </fieldset>
    <div class="pindai-dua">
      <div><label class="pindai-sub" for="pindaiIzinMulai">Mulai</label><input class="pindai-isian" id="pindaiIzinMulai" type="date" value="${kini}" min="${geserHari(kini, -2)}"></div>
      <div><label class="pindai-sub" for="pindaiIzinSelesai">Kembali</label><input class="pindai-isian" id="pindaiIzinSelesai" type="date" value="${kini}" min="${kini}"></div>
    </div>
    <label class="pindai-sub" for="pindaiIzinAlasan">Alasan</label>
    <textarea class="pindai-isian pindai-ket" id="pindaiIzinAlasan" maxlength="300" rows="2"></textarea>
    <p class="pindai-galat" id="pindaiIzinGalat" role="alert"></p>
    <div class="pindai-aksi">
      <button class="pindai-tombol" type="button" data-aksi="batal-lapor">Batal</button>
      <button class="pindai-tombol pindai-tombol--emas" id="pindaiIzinSimpan" type="submit"><i class="fa-solid fa-door-open"></i> Simpan izin</button>
    </div>
  </form>`;
}

async function kirimIzin(e) {
  e.preventDefault();
  const mulai = $('pindaiIzinMulai').value, selesai = $('pindaiIzinSelesai').value, alasan = $('pindaiIzinAlasan').value.trim();
  if (!mulai || !selesai) { $('pindaiIzinGalat').textContent = 'Tanggal mulai dan kembali wajib diisi.'; return; }
  if (selesai < mulai) { $('pindaiIzinGalat').textContent = 'Tanggal kembali tidak boleh lebih awal dari tanggal mulai.'; return; }
  if (!alasan) { $('pindaiIzinGalat').textContent = 'Alasan wajib diisi.'; return; }
  $('pindaiIzinSimpan').disabled = true;
  const { error } = await db.rpc('ajukan_perizinan', { p_nisn: keadaan.hasil.santri.nisn, p_mulai: mulai, p_selesai: selesai,
    p_jenis: document.querySelector('input[name="pindaiIzinJenis"]:checked').value, p_alasan: alasan });
  if (error) { $('pindaiIzinGalat').textContent = error.message; $('pindaiIzinSimpan').disabled = false; return; }
  keadaan.pintu = 'izin';
  capTercatat('Izin tersimpan');
}

/** Tandai kembali: ketukan pertama meminta kepastian, kedua menyimpan. Telat bila lewat tanggal kembali. */
async function tandaiKembali(b) {
  const iz = keadaan.hasil && keadaan.hasil.izin;
  if (!iz || !iz.id) return;
  if (b.dataset.pasti !== '1') { b.dataset.pasti = '1'; b.innerHTML = '<i class="fa-solid fa-circle-check"></i> Ketuk lagi untuk memastikan'; return; }
  b.disabled = true;
  const telat = iz.selesai && hariWib(new Date()) > iz.selesai;
  const { error } = await db.rpc('proses_perizinan', { p_id_izin: iz.id, p_keputusan: telat ? 'Telat Balik' : 'Sesuai Waktu' });
  if (error) { b.disabled = false; b.textContent = error.message; return; }
  keadaan.pintu = 'izin';
  capTercatat(telat ? 'Tercatat kembali · telat' : 'Tercatat kembali tepat waktu');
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
    else if (t.dataset.aksi === 'lapor') bukaLapor(t.dataset.jenis || 'pelanggaran');
    else if (t.dataset.aksi === 'izin') bukaIzin();
    else if (t.dataset.aksi === 'kembali') tandaiKembali(t);
    else if (t.dataset.aksi === 'batal-lapor' || t.dataset.aksi === 'kembali-hasil') tampilkanHasil(keadaan.hasil);
  });
  // v2.86 · pintu & lini bulan
  $('pindaiHasil').addEventListener('click', (e) => {
    const p = e.target.closest('.pindai-pintu[data-pintu]');
    if (p) return pilihPintu(p.dataset.pintu);
    const b = e.target.closest('.pindai-lini-kepala[data-bulan]');
    if (b) { keadaan.bukaBulan = keadaan.bukaBulan === b.dataset.bulan ? null : b.dataset.bulan; gambarPanel(keadaan.hasil); }
  });
  $('pindaiHasil').addEventListener('keydown', (e) => {
    const p = e.target.closest('.pindai-pintu[data-pintu]');
    if (!p || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const i = PINTU.indexOf(keadaan.pintu);
    const ke = e.key === 'Home' ? 0 : e.key === 'End' ? 2 : (i + (e.key === 'ArrowRight' ? 1 : 2)) % 3;
    pilihPintu(PINTU[ke]);
    $('pindaiPintu-' + PINTU[ke])?.focus();
  });
  $('pindaiHasil').addEventListener('click', (e) => { const k = e.target.closest('#pindaiLaporDaftar [data-kode]'); if (k) pilihPeraturan(k); });
  $('pindaiHasil').addEventListener('input', (e) => {
    if (e.target.id === 'pindaiTautCari') return cariSantri(e.target.value);
    if (e.target.id === 'pindaiLaporCari') { laporIsi.kode = null; saringPeraturan(e.target.value); }
    periksaLapor();
  });
  $('pindaiHasil').addEventListener('change', periksaLapor);
  $('pindaiHasil').addEventListener('submit', (e) => {
    if (e.target.id === 'pindaiLapor') kirimLapor(e);
    else if (e.target.id === 'pindaiIzin') kirimIzin(e);
  });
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
