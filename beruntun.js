/* beruntun.js — halaman Pindai Beruntun.
 *
 * v2.87: Pulang Libur (pulang + penjemput, kembali).
 * v2.88: Pelanggaran, Apresiasi (satu pasal, banyak santri, jendela batal 5 detik)
 *        dan Presensi agenda (jamaah, ikhtitam, dsb.; agenda bersama per nama+tanggal+unit).
 *        Semua musyrif boleh memindai santri seunit; santri kelas lain menjadi USULAN yang
 *        disahkan musyrif kelasnya di tab Pengesahan. Perpulangan tetap hanya musyrif kelas.
 *
 * Kamera tetap menyala; setiap kartu terbaca → satu catatan. Hanya akun
 * musyrif/musyrifah (Guru berkelas binaan) dan super admin. Penulisan lewat
 * RPC (hak ditentukan server); kartu dikenali di HP dari daftar santri
 * cakupan, cadangan Edge Function pindai-beruntun untuk kartu tertaut.
 * Tidak ada WA dari halaman ini: perpulangan tidak ditulis ke log_perizinan,
 * pelanggaran lewat catat_pelanggaran apa adanya, presensi di tabelnya sendiri.
 * Halaman ini dibangun Vite (npm run bangun) — import bare tidak jalan dari sumber.
 */
import { createClient } from '@supabase/supabase-js';
import { mulaiPemindaiTerus } from './pindai-mesin.js';
import {
  PENJEMPUT, buatPeta, cariLokal, hakLibur, buatPeredam, isianPenjemput, saringNama, Antrean,
  STATUS_AKHIR, JENDELA_MS, jenisGalat, hasilCatat, wajibKet, labelKet, saringPasal, ingatTerakhir,
  tanggalPilihan, ringkasSesi, sisaDetik, csvPresensi, kunciBaru
} from './supabase/functions/_shared/beruntun-inti.js';

const SUPABASE_URL = 'https://tuthhfdpcknocebliuhq.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InR1dGhoZmRwY2tub2NlYmxpdWhxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODY4NDY2NzUsImV4cCI6MjEwMjQyMjY3NX0.E3Jq7I5YWdO7zzZvRH6l4F0o-wV-hfCDJbRGHtYOrUk';
const FUNGSI = SUPABASE_URL + '/functions/v1/pindai-beruntun/';
export const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } });

const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const jam = (t) => { try { return new Date(t).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' }); } catch (e) { return ''; } };
const getar = (p) => { try { navigator.vibrate?.(p); } catch (e) { /* tidak didukung */ } };
const GETAR = { ok: 40, ganda: [30, 60, 30], galat: 220 };
const IKON = { Orangtua: 'fa-user-group', Wali: 'fa-user-shield', 'Mobil sewa': 'fa-route', Lainnya: 'fa-user-pen' };   // hanya ikon yang ada di ikon/fa-subset.css
const JENIS = ['libur', 'pelanggaran', 'apresiasi', 'presensi', 'sahkan'];
const CATAT = ['pelanggaran', 'apresiasi', 'presensi'];
const JUDUL = {
  pulang: ['العودة إلى الأهل', 'Pulang Libur'], kembali: ['العودة إلى المعهد', 'Kembali dari Libur'],
  pelanggaran: ['الانضباط', 'Pelanggaran'], apresiasi: ['التقدير', 'Apresiasi'], presensi: ['الحضور', 'Presensi'],
  sahkan: ['التصديق', 'Pengesahan']
};
/** Tanggal WIB dari jam perangkat: untuk mengetahui bila hari sudah berganti sejak halaman dimuat. */
const hariPerangkat = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
const jendelaMs = () => (window.__RQ_UJI && window.__RQ_UJI_JENDELA) || JENDELA_MS;

export const K = {
  data: null,            // hasil libur_keadaan()
  umum: null,            // hasil beruntun_keadaan()
  akun: null,            // {role, superAdmin, kelas_binaan, cuti, nama}
  uid: null,
  boleh: new Set(),      // jenis yang tersedia
  jenis: 'libur',
  peta: null, santri: new Map(),   // daftar AKTIF (berganti menurut jenis)
  libur: { santri: new Map(), peta: buatPeta([]) },
  catat: { santri: new Map(), peta: buatPeta([]) },
  kelasPutriBuka: new Set(),
  mode: 'pulang',
  kini: null,            // santri yang sedang di kartu (libur)
  cadangan: false,       // kartu kini dipilih dari nama
  pemindai: null, peredam: buatPeredam(2500), peredamTahan: buatPeredam(2500),
  antrean: null,         // antrean AKTIF
  ant: {},               // jenis → Antrean
  sesi: {},              // jenis → {tahap, id, pasal, tanggal, ket, berat, agenda, ucapan, hadir}
  setel: {}              // jenis → isian layar Mulai
};

/* ---------------------------------------------------------------- server */
async function jwt() { try { return (await db.auth.getSession()).data.session?.access_token || null; } catch (e) { return null; } }

/** Galat jaringan (perlu kirim ulang) vs penolakan server (pesan untuk musyrif). */
export function galatJaringan(e) { return jenisGalat(e) === 'jaringan'; }

async function kenalServer(teks) {
  const t = await jwt();
  const res = await fetch(FUNGSI + 'kenal', { method: 'POST', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, ...(t ? { Authorization: 'Bearer ' + t } : {}) },
    body: JSON.stringify({ kode: teks }) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(j.galat || 'Kartu belum dapat diperiksa.'), { code: String(res.status) });
  return j;
}

/* ---------------------------------------------------------------- muat */
function terapkanData(d) {
  K.data = d;
  K.akun = { role: d.akun.role, superAdmin: d.akun.super_admin === true, kelas_binaan: d.akun.kelas_binaan || [], cuti: d.akun.cuti === true, nama: d.akun.nama };
  K.kelasPutriBuka = new Set(d.kelas_putri_buka || []);
  K.libur.santri = new Map((d.santri || []).map((s) => [s.nisn, s]));
  K.libur.peta = buatPeta(d.santri || []);
  K.santri = K.libur.santri; K.peta = K.libur.peta;
}

function terapkanUmum(u) {
  K.umum = u;
  if (!K.akun) K.akun = { role: u.akun.role, superAdmin: u.akun.super_admin === true, kelas_binaan: u.akun.kelas_binaan || [], cuti: false, nama: u.akun.nama };
  K.catat.santri = new Map((u.santri || []).map((s) => [s.nisn, s]));
  K.catat.peta = buatPeta(u.santri || []);
}

function keadaan(judul, isi = '', aksi = '') {
  $('brKerja').hidden = true; $('brKeadaan').hidden = false;
  $('brKeadaan').innerHTML = `<div class="pindai-keadaan"><p class="pindai-keadaan-teks">${esc(judul)}</p>${isi ? `<p class="pindai-keadaan-nama">${esc(isi)}</p>` : ''}
    <div class="pindai-aksi">${aksi || '<a class="pindai-tombol" href="./"><i class="fa-solid fa-arrow-left"></i> Kembali ke chemint</a>'}</div></div>`;
}

export async function muat() {
  let sesi = null;
  try { sesi = (await db.auth.getSession()).data.session; } catch (e) { sesi = null; }
  if (!sesi) return keadaan('Masuk ke chemint lebih dulu', 'Halaman ini memakai akun musyrif.', '<a class="pindai-tombol pindai-tombol--emas" href="./">Buka chemint</a>');
  K.uid = sesi.user.id;
  const [lr, br] = await Promise.all([db.rpc('libur_keadaan'), db.rpc('beruntun_keadaan')].map((p) => Promise.resolve(p).catch((e) => ({ error: e }))));
  const ulang = '<button class="pindai-tombol pindai-tombol--emas" type="button" onclick="location.reload()">Muat ulang</button>';
  if (lr.error && (br.error || !br.data)) {
    const j = galatJaringan(lr.error);
    return keadaan(j ? 'Sambungan terputus' : 'Belum dapat dibuka', j ? 'Periksa internet, lalu muat ulang.' : (lr.error.message || ''), ulang);
  }
  if (!lr.error && lr.data) terapkanData(lr.data);
  if (!br.error && br.data && br.data.boleh) terapkanUmum(br.data);
  const nama = K.akun?.nama || lr.data?.akun?.nama || br.data?.akun?.nama;
  const l = $('brLencana'); l.hidden = !nama; l.textContent = nama || '';

  const p = lr.data?.periode;
  const liburSiap = !!(lr.data?.boleh && p && (p.pindai_buka || p.kembali_buka));
  const pengesah = !!K.umum && (K.akun.superAdmin || (K.akun.kelas_binaan || []).length > 0);
  K.boleh = new Set([...(liburSiap ? ['libur'] : []), ...(K.umum ? CATAT : []), ...(pengesah ? ['sahkan'] : [])]);
  K.usulanN = K.umum?.usulan_n || 0; tandaUsulan();
  if (!K.boleh.size) {
    if (!lr.data?.boleh && !K.umum) return keadaan('Hanya musyrif dan musyrifah kelas binaan', lr.data?.akun?.cuti ? 'Akun antum sedang tercatat cuti.' : '');
    if (!p) return keadaan('Belum ada periode libur', K.akun?.superAdmin ? 'Atur periode di chemint: Perpulangan Libur.' : 'Super admin belum membuka libur.');
    return keadaan('Pemindaian libur belum dibuka', `${p.nama} · mulai ${tglId(p.mulai)}`);
  }
  if (liburSiap) {
    K.ant.libur = new Antrean(gudang(), `rq:beruntun:libur:${K.uid}:${p.id}`);
    K.mode = p.pindai_buka ? 'pulang' : 'kembali';
    $('brModePulang').disabled = !p.pindai_buka; $('brModeKembali').disabled = !p.kembali_buka;
  }
  if (K.umum) for (const j of CATAT) K.ant[j] = new Antrean(gudang(), `rq:beruntun:${j}:${K.uid}`);
  for (const b of document.querySelectorAll('.br-jenis-pil')) b.hidden = !K.boleh.has(b.dataset.jenis);
  $('brJenis').hidden = K.boleh.size < 2;
  $('brKeadaan').hidden = true; $('brKerja').hidden = false;
  const dariAlamat = location.hash.replace('#', '');
  await pilihJenis(K.boleh.has(dariAlamat) ? dariAlamat : JENIS.find((j) => K.boleh.has(j) && j !== 'sahkan'));
  if (detakPerlu()) mulaiDetak();
}

function gudang() { try { localStorage.setItem('rq:uji', '1'); localStorage.removeItem('rq:uji'); return localStorage; } catch (e) { return null; } }
const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const tglId = (t) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(t || '')); return m ? `${+m[3]} ${BULAN[+m[2] - 1]} ${m[1]}` : '-'; };

/* ---------------------------------------------------------------- jenis & tahap */
const catatan = () => CATAT.includes(K.jenis);
const S = () => (K.sesi[K.jenis] ||= { tahap: 'setel' });
const perluKamera = () => K.jenis === 'libur' || (catatan() && S().tahap === 'pindai');

function judul() {
  const [ar, teks] = JUDUL[K.jenis === 'libur' ? K.mode : K.jenis];
  document.querySelector('.pindai-ar').textContent = ar;
  document.querySelector('.pindai-judul').textContent = teks;
}

export async function pilihJenis(j) {
  if (!K.boleh.has(j)) return;
  // Baris di jendela batal milik jenis yang ditinggalkan ditahan (tidak terkirim tanpa terlihat);
  // berjalan lagi dari awal 5 detik saat jenis itu dibuka kembali.
  if (K.ant[K.jenis] && K.jenis !== j) for (const r of K.ant[K.jenis].baris) if (r.status === 'jendela') { r.tahan = true; r.tinggal = true; }
  K.jenis = j;
  if (K.ant[j]) for (const r of K.ant[j].baris) if (r.status === 'jendela' && r.tinggal) { r.tinggal = false; r.tahan = false; r.batas = Date.now() + jendelaMs(); }
  const sumber = j === 'libur' ? K.libur : K.catat;
  K.santri = sumber.santri; K.peta = sumber.peta; K.antrean = K.ant[j] || null;
  K.kini = null; K.cadangan = false;
  $('brSantri').hidden = true; $('brCariPanel').hidden = true;
  for (const b of document.querySelectorAll('.br-jenis-pil')) b.setAttribute('aria-pressed', String(b.dataset.jenis === j));
  $('brModeLibur').hidden = j !== 'libur';
  try { history.replaceState(null, '', '#' + j); } catch (e) { /* abaikan */ }
  $('brSesi').hidden = j === 'sahkan';
  if (j === 'sahkan') {
    matikanKamera();
    for (const id of ['brSetel', 'brKepalaSesi', 'brPindai', 'brTunda', 'brSesiJudul']) $(id).hidden = true;
    $('brRingkas').hidden = false;
    judul();
    return muatUsulan();
  }
  if (j === 'libur') pilihMode(K.mode, { kamera: false });
  await tahap(j === 'libur' ? 'pindai' : S().tahap);
}

/** Tahap jenis catat: setel (layar Mulai) · pindai · ringkas (akhir sesi) · rekap (presensi). */
export async function tahap(t) {
  if (K.jenis === 'sahkan') return;
  if (catatan()) S().tahap = t;
  const pindai = t === 'pindai';
  $('brSetel').hidden = !(catatan() && t === 'setel');
  $('brKepalaSesi').hidden = !(catatan() && pindai);
  $('brRingkas').hidden = !(catatan() && (t === 'ringkas' || t === 'rekap'));
  $('brPindai').hidden = !pindai;
  judul();
  if (catatan()) {
    if (t === 'setel') gambarSetel();
    if (pindai) gambarKepalaSesi();
    if (t === 'ringkas') gambarRingkas();
    if (t === 'rekap') muatRekap();
  }
  hitung(); gambarTunda(); gambarSesi();
  if (perluKamera()) { status('Arahkan ke QR kartu'); await nyalakanKamera(); }
  else matikanKamera();
}

/* ---------------------------------------------------------------- kamera */
function status(t) { $('brStatus').textContent = t; }

async function nyalakanKamera() {
  if (K.pemindai?.hidup || K.menyalakan) return;
  K.menyalakan = true;
  status('Arahkan ke QR kartu');
  try {
    const p = await mulaiPemindaiTerus({ video: $('brVideo'), padaKode: terbaca });
    if (!perluKamera()) { p.henti(); return; }   // jenis/tahap berganti selama kamera menyala
    K.pemindai = p;
    $('brSenter').hidden = !K.pemindai.adaSenter;
    if (sedangMengetik()) K.pemindai.tahan(true);
  } catch (e) {
    status(e && e.name === 'NotAllowedError' ? 'Izin kamera ditolak' : 'Kamera tidak dapat dibuka');
  } finally { K.menyalakan = false; }
}
function matikanKamera() { try { K.pemindai?.henti(); } catch (e) { /* sudah mati */ } K.pemindai = null; $('brSenter').hidden = true; }
const KETIK = '#brCariIsi, #brLainIsi, .br-baris-ket';
const sedangMengetik = () => !!document.activeElement?.matches?.(KETIK);

function denyut(jenis) {
  const b = $('brBidik');
  b.classList.remove('br-ok', 'br-ganda', 'br-galat'); void b.offsetWidth;
  b.classList.add('br-' + jenis);
  getar(GETAR[jenis]);
}

/* ---------------------------------------------------------------- kartu terbaca */
export async function terbaca(teks) {
  if (!perluKamera()) return;
  if (menungguPilihan()) {
    const { santri } = cariLokal(K.peta, teks);
    if (!santri || santri.nisn !== K.kini.nisn) {
      // Peredam terpisah: kartu yang ditahan tidak ditandai "sudah terbaca", sehingga sesudah
      // Lewati / memilih penjemput, kartu yang masih di depan lensa langsung terbaca.
      if (K.peredamTahan(String(teks).trim(), performance.now())) { denyut('ganda'); status(`Selesaikan dulu: ${K.kini.nama}`); }
      return;
    }
  }
  if (!K.peredam(String(teks).trim(), performance.now())) return;
  const jenis = K.jenis;
  let { santri, kode } = cariLokal(K.peta, teks);
  if (!santri) {
    if (!kode) { denyut('galat'); return status('Isi kartu tidak terbaca'); }
    status('Memeriksa kartu…');
    try {
      const j = await kenalServer(teks);
      if (K.jenis !== jenis) return;
      if (!j.dikenal) { denyut('galat'); status('Kartu belum terdaftar'); return tawarkanCari('Kartu belum terdaftar'); }
      santri = K.santri.get(j.santri.nisn) || null;
      if (!santri) {
        denyut('galat');
        if (jenis === 'libur') {
          const h = hakLibur(K.akun, j.santri, K.data.periode, { kelasPutriBuka: K.kelasPutriBuka }, K.mode);
          return tampilTolak(j.santri, h.alasan || 'Bukan santri binaan antum');
        }
        return tampilTolak(j.santri, jenis === 'presensi' ? 'Santri di luar unit agenda' : 'Bukan santri binaan antum');
      }
    } catch (e) {
      denyut('galat');
      status(galatJaringan(e) ? 'Sambungan terputus' : (e.message || 'Kartu belum dapat diperiksa'));
      return tawarkanCari(galatJaringan(e) ? 'Sambungan terputus' : 'Kartu belum dapat diperiksa');
    }
  }
  K.cadangan = false;
  prosesSantri(santri);
}

/** Kartu yang menunggu pilihan penjemput tidak boleh tertimpa kartu lain: santri pertama bisa
 *  hilang tanpa jejak, atau ketukan berikutnya tercatat untuk santri yang salah. */
export const menungguPilihan = () => K.jenis === 'libur' && K.mode === 'pulang' && !!K.kini && !K.kini.pulang && !$('brSantri').hidden;

export function prosesSantri(s) {
  if (catatan()) return catatBaris(s);
  if (menungguPilihan() && K.kini.nisn !== s.nisn) {
    denyut('ganda');
    return status(`Selesaikan dulu: ${K.kini.nama}`);
  }
  const h = hakLibur(K.akun, s, K.data.periode, { kelasPutriBuka: K.kelasPutriBuka }, K.mode);
  if (!h.boleh) { denyut('galat'); return tampilTolak(s, h.alasan); }
  if (K.mode === 'kembali') return catatKembali(s);
  K.kini = s;
  denyut(s.pulang ? 'ganda' : 'ok');
  status(s.pulang ? 'Sudah tercatat pulang' : 'Pilih penjemput');
  gambarKartuPulang(s);
}

function tampilTolak(s, alasan) {
  K.kini = null;
  status(alasan);
  $('brSantri').hidden = false;
  $('brSantri').innerHTML = `<div class="br-kartu br-kartu--tolak"><p class="br-nama">${esc(s.nama || s.nama_siswa || '')}</p>
    <p class="br-meta">${esc(s.kelas || '')}</p><p class="br-tolak"><i class="fa-solid fa-circle-xmark"></i> ${esc(alasan)}</p></div>`;
}

function pitaSantri(s) {
  const p = s.pulang;
  if (p && p.kembali_pada) return `<p class="br-pita br-pita--kembali">Sudah kembali · ${esc(p.kembali_status)} · ${jam(p.kembali_pada)}</p>`;
  if (p) return `<p class="br-pita br-pita--pulang">Pulang · ${esc(p.dijemput)}${p.keterangan ? ' (' + esc(p.keterangan) + ')' : ''} · ${jam(p.pulang_pada)}${p.pencatat ? ' · ' + esc(p.pencatat) : ''}</p>`;
  if (s.izin) return `<p class="br-pita br-pita--izin">Sedang izin ${esc(s.izin)}</p>`;
  return '';
}

function gambarKartuPulang(s) {
  const pilih = s.pulang?.dijemput || null;
  $('brSantri').hidden = false;
  $('brSantri').innerHTML = `<div class="br-kartu">
    <p class="br-nama">${esc(s.nama)}</p><p class="br-meta">${esc(s.kelas)}${K.cadangan ? ' · dipilih dari nama' : ''}</p>
    ${pitaSantri(s)}
    <div class="br-jemput" role="group" aria-label="Dijemput oleh">
      ${PENJEMPUT.map((p) => `<button class="br-jemput-pil${pilih === p ? ' br-jemput-pil--kini' : ''}" type="button" data-jemput="${esc(p)}" data-untuk="${esc(s.nisn)}"><i class="fa-solid ${IKON[p]}" aria-hidden="true"></i>${esc(p)}</button>`).join('')}
    </div>
    <form class="br-lain" id="brLain" hidden>
      <label class="pindai-sub" for="brLainIsi">Dijemput oleh</label>
      <div class="br-lain-baris"><input class="pindai-isian" id="brLainIsi" maxlength="40" autocomplete="off" enterkeyhint="done" value="${esc(s.pulang?.dijemput === 'Lainnya' ? s.pulang.keterangan || '' : '')}">
      <button class="pindai-tombol pindai-tombol--emas" type="submit">Simpan</button></div>
      <p class="pindai-galat" id="brLainGalat" role="alert"></p>
    </form>
    ${s.pulang && !s.pulang.kembali_pada ? '<button class="br-batal" type="button" data-batal="pulang">Batalkan pulang</button>'
      : '<button class="br-lewat" type="button" data-lewat="1">Lewati</button>'}
  </div>`;
}

/* ---------------------------------------------------------------- tulis: libur */
export async function catatPulang(dijemput, ket, untuk) {
  const s = K.kini; if (!s) return;
  if (untuk && untuk !== s.nisn) return;   // ketukan milik kartu yang sudah tidak tampil
  const isian = isianPenjemput(dijemput, ket);
  if (!isian.ok) { $('brLainGalat') && ($('brLainGalat').textContent = isian.galat); return; }
  const r = K.antrean.tambah({ aksi: 'pulang', nisn: s.nisn, santri: { nama: s.nama, kelas: s.kelas },
    data: { dijemput: isian.dijemput, keterangan: isian.keterangan, cadangan: K.cadangan } });
  K.kini = null; K.cadangan = false;
  $('brSantri').hidden = true; $('brSantri').innerHTML = '';
  K.pemindai?.tahan(false);
  status('Arahkan ke QR kartu berikutnya');
  gambarSesi();
  await kirim(r);
}

async function catatKembali(s) {
  if (!s.pulang) { denyut('galat'); return tampilTolak(s, 'Belum tercatat pulang'); }
  if (s.pulang.kembali_pada) { denyut('ganda'); K.kini = s; status('Sudah tercatat kembali'); return gambarKartuKembali(s); }
  denyut('ok');
  K.kini = s;
  const r = K.antrean.tambah({ aksi: 'kembali', nisn: s.nisn, santri: { nama: s.nama, kelas: s.kelas }, data: { cadangan: K.cadangan } });
  K.cadangan = false;
  gambarKartuKembali(s, true);
  gambarSesi();
  await kirim(r);
}

function gambarKartuKembali(s, menunggu = false) {
  $('brSantri').hidden = false;
  $('brSantri').innerHTML = `<div class="br-kartu"><p class="br-nama">${esc(s.nama)}</p><p class="br-meta">${esc(s.kelas)}</p>
    ${menunggu ? '<p class="br-pita">Mencatat…</p>' : pitaSantri(s)}
    ${!menunggu && s.pulang?.kembali_pada ? '<button class="br-batal" type="button" data-batal="kembali">Batalkan kembali</button>' : ''}</div>`;
}

/* ---------------------------------------------------------------- tulis: pelanggaran, apresiasi, presensi */
const aksiDari = (j, ss) => (j === 'presensi' ? `hadir|${ss.agenda.id}` : `${j}|${ss.pasal.kode}|${ss.tanggal}`);

/** Satu kartu dalam sesi catat → satu baris antrean. */
export function catatBaris(s) {
  const j = K.jenis, ss = S();
  if (ss.tahap !== 'pindai') return;
  $('brSantri').hidden = true; K.kini = null;
  const aksi = aksiDari(j, ss);
  const ada = K.antrean.baris.find((x) => x.aksi === aksi && x.nisn === s.nisn && (x.data.sesi === ss.id || !STATUS_AKHIR.has(x.status)));
  if (ada && !['gagal', 'ditolak'].includes(ada.status)) { denyut('ganda'); return status(`Sudah di daftar · ${s.nama}`); }
  if (ada && ada.status === 'ditolak') K.antrean.buang(ada.kunci);   // dipindai ulang: baris lama diganti, bukan digandakan
  if (j === 'presensi') {
    if (s.unit !== ss.agenda.unit) { denyut('galat'); return tampilTolak(s, 'Santri di luar unit agenda'); }
  } else {
    // santri kelas lain tidak ditolak: server menjadikannya usulan untuk musyrif kelasnya
    if (j === 'pelanggaran' && ss.pasal.unit && ss.pasal.unit !== s.unit) { denyut('galat'); return tampilTolak(s, 'Peraturan ini bukan untuk unit santri tersebut'); }
  }
  denyut('ok');
  const wajib = j !== 'presensi' && wajibKet(ss.pasal);
  const data = j === 'presensi'
    ? { jenis: j, agenda: ss.agenda.id, cadangan: K.cadangan, sesi: ss.id }
    : { jenis: j, kode: ss.pasal.kode, pasal: ss.pasal.nama, tanggal: ss.tanggal, wajib, bahasa: !!ss.bahasa,
        catatan: wajib && ss.bahasa ? (ss.ucapan || ss.ket) : ss.ket, force: false, cadangan: K.cadangan, sesi: ss.id };
  const r = K.antrean.tambah({ aksi, nisn: s.nisn, santri: { nama: s.nama, kelas: s.kelas }, data,
    status: j === 'presensi' ? 'menunggu' : 'jendela', pakaiAkhir: false });
  K.cadangan = false;
  status(`${s.nama} · ${s.kelas}`);
  if (j === 'presensi') { gambarSesi(); return kirim(r); }
  r.batas = Date.now() + jendelaMs(); r.tahan = false;
  gambarSesi(); hitung(); mulaiDetak();
}

/* Jendela batal: satu detak untuk semua baris yang masih ditahan. */
const detakPerlu = () => Object.values(K.ant).some((a) => a.baris.some((r) => r.status === 'jendela'));
function mulaiDetak() { if (!K.detak) K.detak = setInterval(detak, 200); }
export function detak() {
  const kini = Date.now();
  for (const a of Object.values(K.ant)) {
    for (const r of a.baris.filter((x) => x.status === 'jendela')) {
      if (r.batas === undefined) { r.batas = kini + jendelaMs(); r.tahan = false; }
      if (r.tahan) continue;
      if (kini >= r.batas) { kirim(r); continue; }
      const el = document.querySelector(`[data-hitung="${r.kunci}"]`);
      if (el) el.textContent = String(sisaDetik(r.batas, kini));
    }
  }
  if (!detakPerlu()) { clearInterval(K.detak); K.detak = null; }
}

const milik = (r) => Object.values(K.ant).find((a) => a.punya(r)) || K.antrean;

/** Kirim satu baris antrean. Tidak ada kirim/buang diam-diam: status selalu tampil di daftar sesi. */
export async function kirim(r) {
  if (!r || STATUS_AKHIR.has(r.status)) return;
  if (r.sedang) return;   // sedang dikirim; bila datanya berubah selama itu, dikirim lagi sesudahnya (lihat versi)
  const A = milik(r);
  const j = r.data?.jenis || (r.aksi === 'pulang' || r.aksi === 'kembali' ? 'libur' : null);
  if (r.data?.wajib && String(r.data.catatan || '').trim().length < 2) {
    A.tandai(r.kunci, 'jendela', `${labelKet({ bidang: r.data.bahasa ? 'Bahasa' : '' })} wajib diisi`); r.tahan = true;
    return gambarSesi();
  }
  r.sedang = true; r.coba = (r.coba || 0) + 1;
  const versi = JSON.stringify(r.data);
  A.tandai(r.kunci, 'mengirim'); gambarSesi();
  let rpc;
  if (r.aksi === 'pulang') rpc = db.rpc('libur_pulang_catat', { p_nisn: r.nisn, p_dijemput: r.data.dijemput, p_keterangan: r.data.keterangan, p_cadangan: !!r.data.cadangan });
  else if (r.aksi === 'kembali') rpc = db.rpc('libur_kembali_catat', { p_nisn: r.nisn, p_cadangan: !!r.data.cadangan });
  else if (j === 'pelanggaran') rpc = db.rpc('beruntun_catat_pelanggaran', { p_kunci: r.kunci, p_nisn: r.nisn, p_tanggal: r.data.tanggal, p_kode: r.data.kode,
    p_catatan: r.data.catatan || '', p_force: !!r.data.force, p_cadangan: !!r.data.cadangan });
  else if (j === 'apresiasi') rpc = db.rpc('beruntun_catat_apresiasi', { p_kunci: r.kunci, p_nisn: r.nisn, p_tanggal: r.data.tanggal, p_kode: r.data.kode,
    p_catatan: r.data.catatan || '', p_cadangan: !!r.data.cadangan });
  else rpc = db.rpc('presensi_catat', { p_agenda: r.data.agenda, p_nisn: r.nisn, p_cadangan: !!r.data.cadangan,
    p_waktu: new Date(r.waktu || Date.now()).toISOString() });   // jam pindai, bukan jam kirim
  let hasil;
  try { hasil = await rpc; } catch (e) { hasil = { error: e }; }
  r.sedang = false;
  const { data, error } = hasil || {};
  if (!error && JSON.stringify(r.data) !== versi) { r.status = 'menunggu'; return kirim(r); }
  if (error) {
    const jg = jenisGalat(error);
    r.jaringan = jg === 'jaringan';
    const pesan = r.jaringan ? 'Sambungan terputus' : (error.message || 'Gagal tersimpan');
    A.tandai(r.kunci, j !== 'libur' && jg === 'ditolak' ? 'ditolak' : 'gagal', pesan);
    getar(GETAR.galat);
    if (j === 'libur' && K.kini && K.kini.nisn === r.nisn && r.aksi === 'kembali') tampilTolak(K.kini, r.jaringan ? 'Sambungan terputus · tersimpan di HP, dikirim ulang' : pesan);
  } else if (j === 'libur') {
    A.tandai(r.kunci, 'tertulis');
    const s = K.libur.santri.get(r.nisn);
    if (s && data && data.pulang) s.pulang = data.pulang;
    if (r.aksi === 'kembali' && K.kini && K.kini.nisn === r.nisn) { gambarKartuKembali(K.kini); status(`Kembali · ${data.pulang?.kembali_status || ''}`); }
  } else {
    const h = hasilCatat(j, data, { ulang: r.coba > 1 });
    if (j === 'presensi') {
      r.hasil = { waktu: data?.waktu, terlambat: !!data?.terlambat, pencatat: data?.pencatat };
      if (h.status === 'ganda') h.galat = `Sudah hadir · ${jam(data.waktu)}${data.pencatat ? ' · ' + data.pencatat : ''}`;
      const ss = K.sesi.presensi;
      if (ss?.agenda && ss.agenda.id === r.data.agenda && data && data.hadir !== undefined) ss.agenda.hadir = data.hadir;
    }
    A.tandai(r.kunci, h.status, h.galat);
    if (h.status === 'ganda') getar(GETAR.ganda);
    else if (h.status !== 'tertulis') getar(GETAR.galat);
  }
  gambarSesi(); hitung(); gambarTunda();
  if (catatan() && S().tahap === 'ringkas') gambarRingkas();
  if (catatan() && S().tahap === 'pindai') gambarKepalaSesi();
}

async function batal(jenis) {
  const s = K.kini; if (!s) return;
  const b = document.querySelector('.br-batal');
  if (b && b.dataset.pasti !== '1') { b.dataset.pasti = '1'; b.textContent = 'Ketuk lagi untuk membatalkan'; return; }
  const { data, error } = await db.rpc(jenis === 'pulang' ? 'libur_pulang_batal' : 'libur_kembali_batal', { p_nisn: s.nisn });
  if (error) { status(error.message || 'Gagal membatalkan'); getar(GETAR.galat); return; }
  if (jenis === 'pulang') { s.pulang = null; K.antrean.baris.filter((x) => x.nisn === s.nisn && x.aksi === 'pulang').forEach((x) => K.antrean.buang(x.kunci)); }
  else if (s.pulang) { s.pulang = { ...s.pulang, kembali_pada: null, kembali_status: null }; K.antrean.baris.filter((x) => x.nisn === s.nisn && x.aksi === 'kembali').forEach((x) => K.antrean.buang(x.kunci)); }
  K.kini = null; $('brSantri').hidden = true;
  status(data && (data.dihapus || data.dibatalkan) ? 'Dibatalkan' : 'Tidak ada yang dibatalkan');
  gambarSesi(); hitung();
}

/** Batalkan kehadiran (presensi): pencatatnya pada hari yang sama, atau super admin (diperiksa server). */
async function batalHadir(t) {
  const A = K.antrean;
  const r = A.daftar().find((x) => x.kunci === t.dataset.batalHadir); if (!r) return;
  if (t.dataset.pasti !== '1') { t.dataset.pasti = '1'; t.textContent = 'Ketuk lagi'; return; }
  const { data, error } = await db.rpc('presensi_batal', { p_agenda: r.data.agenda, p_nisn: r.nisn });
  if (error) { status(error.message || 'Gagal membatalkan'); getar(GETAR.galat); t.dataset.pasti = ''; t.textContent = 'Batal'; return; }
  A.buang(r.kunci);
  const ss = K.sesi.presensi;
  if (data?.dihapus && ss?.agenda && ss.agenda.id === r.data.agenda) ss.agenda.hadir = Math.max(0, (ss.agenda.hadir || 1) - 1);
  status(`Kehadiran ${r.santri?.nama || ''} dibatalkan`);
  if (K.jenis === 'presensi') { gambarSesi(); hitung(); if (S().tahap === 'pindai') gambarKepalaSesi(); }
}

/* ---------------------------------------------------------------- daftar sesi & angka */
const LABEL_ST = { menunggu: 'menunggu', mengirim: 'mengirim', tertulis: 'tertulis', gagal: 'gagal', ganda: 'sudah ada', ditolak: 'ditolak', konflik: 'perlu keputusan', jendela: '', diusulkan: 'diusulkan' };

function ketBaris(r) {
  if (r.aksi === 'pulang') return esc(r.data.dijemput) + (r.data.keterangan ? ' (' + esc(r.data.keterangan) + ')' : '');
  if (r.aksi === 'kembali') return 'kembali';
  if (r.data.jenis === 'presensi') return r.status === 'tertulis' && r.hasil?.terlambat ? '<span class="br-telat">terlambat</span>' : 'hadir';
  const lain = r.data.sesi !== K.sesi[r.data.jenis]?.id;
  return `${esc(r.data.kode)}${lain ? ' ' + esc(r.data.pasal || '') + ' · ' + esc(tglId(r.data.tanggal)) : ''}${r.data.catatan && r.data.wajib && r.status !== 'jendela' ? ' · “' + esc(r.data.catatan) + '”' : ''}`;
}

function htmlBaris(r) {
  const kanan = r.status === 'jendela'
    ? `<span class="br-jendela"><span class="br-hitung-mundur pindai-mono" data-hitung="${esc(r.kunci)}">${r.tahan ? '‖' : sisaDetik(r.batas ?? Date.now(), Date.now())}</span><button class="br-urung" type="button" data-urung="${esc(r.kunci)}">Batalkan</button></span>`
    : r.status === 'gagal' ? `<button class="br-ulang" type="button" data-ulang="${esc(r.kunci)}">Ulang</button>`
      : r.status === 'konflik' ? `<span class="br-jendela"><button class="br-ulang" type="button" data-paksa="${esc(r.kunci)}">Tetap catat</button><button class="br-urung" type="button" data-urung="${esc(r.kunci)}">Buang</button></span>`
        : r.status === 'tertulis' && r.data?.jenis === 'presensi' ? `<button class="br-urung" type="button" data-batal-hadir="${esc(r.kunci)}">Batal</button>`
          : `<span class="br-st">${LABEL_ST[r.status] || esc(r.status)}</span>`;
  const isian = r.status === 'jendela' && r.data?.wajib
    ? `<input class="pindai-isian br-baris-ket" data-kunci="${esc(r.kunci)}" maxlength="500" autocomplete="off" enterkeyhint="send" aria-label="${esc(labelKet({ bidang: r.data.bahasa ? 'Bahasa' : '' }))} · ${esc(r.santri?.nama || '')}" value="${esc(r.data.catatan || '')}">` : '';
  return `<li class="br-baris br-baris--${r.status}" data-kunci="${esc(r.kunci)}">
    <span class="br-baris-nama"><b>${esc(r.santri?.nama || r.nisn)}</b><small>${esc(r.santri?.kelas || '')} · ${ketBaris(r)} · ${jam(r.waktu)}${r.data?.cadangan ? ' · dari nama' : ''}</small>
    ${['gagal', 'ditolak', 'konflik', 'ganda', 'jendela', 'diusulkan'].includes(r.status) && r.galat ? `<small class="br-baris-galat">${esc(r.galat)}</small>` : ''}${isian}</span>
    ${kanan}
  </li>`;
}
const tandaBaris = (r) => [r.status, r.galat, r.tahan ? 1 : 0, r.data?.catatan, r.hasil?.terlambat, K.sesi[r.data?.jenis]?.id === r.data?.sesi].join('|');

/** Daftar sesi digambar per baris: baris yang tidak berubah tidak disentuh, dan baris yang
 *  isiannya sedang diketik tidak ditimpa (isian & kursor tetap). */
export function gambarSesi() {
  if (K.jenis === 'sahkan') { $('brSesiJudul').hidden = true; return; }
  const ol = $('brSesi');
  const ss = catatan() ? S() : null;
  const rows = !K.antrean ? [] : K.antrean.daftar().filter((r) => !ss || r.data?.sesi === ss.id || !STATUS_AKHIR.has(r.status)).reverse();
  $('brSesiN').textContent = rows.length ? `· ${rows.length}` : '';
  $('brSesiJudul').hidden = !rows.length && catatan() && ss.tahap !== 'pindai';
  const ada = new Map([...ol.children].map((li) => [li.dataset.kunci, li]));
  const fokus = document.activeElement?.matches?.('.br-baris-ket') ? document.activeElement : null;   // hanya isian yang dilindungi, bukan tombol
  let sebelum = null;
  for (const r of rows) {
    let li = ada.get(r.kunci); ada.delete(r.kunci);
    const tanda = tandaBaris(r);
    if (!li) {
      const t = document.createElement('template'); t.innerHTML = htmlBaris(r).trim(); li = t.content.firstChild;
      li.classList.add('br-baris--baru'); li.dataset.tanda = tanda;
    } else if (li.dataset.tanda !== tanda && !(fokus && li.contains(fokus))) {
      const t = document.createElement('template'); t.innerHTML = htmlBaris(r).trim();
      const baru = t.content.firstChild; baru.dataset.tanda = tanda; li.replaceWith(baru); li = baru;
    }
    const tujuan = sebelum ? sebelum.nextSibling : ol.firstChild;
    if (li !== tujuan) ol.insertBefore(li, tujuan);
    sebelum = li;
  }
  for (const li of ada.values()) if (!(fokus && li.contains(fokus))) li.remove();
}

export function hitung() {
  if (K.jenis === 'libur') {
    const semua = [...K.libur.santri.values()];
    const pulang = semua.filter((s) => s.pulang).length, kembali = semua.filter((s) => s.pulang?.kembali_pada).length;
    $('brHitung').innerHTML = K.mode === 'pulang'
      ? `Pulang <b>${pulang}</b>/${semua.length} · belum <b>${semua.length - pulang}</b>`
      : `Kembali <b>${kembali}</b>/${pulang} · belum kembali <b>${pulang - kembali}</b>`;
    return;
  }
  const ss = S();
  const g = ringkasSesi(K.antrean ? K.antrean.daftar().filter((r) => r.data?.sesi === ss.id) : []);
  const tahan = (K.antrean?.baris || []).filter((r) => r.data?.sesi === ss.id && r.status === 'jendela').length;
  $('brHitung').innerHTML = K.jenis === 'presensi'
    ? `Hadir <b>${ss.agenda?.hadir ?? 0}</b> di agenda ini · sesi ini <b>${g.tertulis.length}</b>`
    : `Tertulis <b>${g.tertulis.length}</b>${g.diusulkan.length ? ` · diusulkan <b>${g.diusulkan.length}</b>` : ''}${tahan ? ` · menunggu <b>${tahan}</b>` : ''}${g.ganda.length ? ` · sudah ada ${g.ganda.length}` : ''}`;
}

function gambarTunda() {
  const t = K.antrean ? K.antrean.tertunda().filter((r) => r.status === 'gagal') : [];
  const el = $('brTunda');
  el.hidden = !t.length;
  if (t.length) el.innerHTML = `<span>${t.length} catatan belum terkirim</span><button class="pindai-tombol" type="button" data-tunda="kirim">Kirim</button><button class="br-batal" type="button" data-tunda="buang">Buang</button>`;
}

async function kirimSemua({ hanyaJaringan = false, semua = false } = {}) {
  const daftar = semua ? Object.values(K.ant) : [K.antrean];
  for (const a of daftar) for (const r of a.tertunda().filter((x) => x.status === 'gagal' && (!hanyaJaringan || x.jaringan))) await kirim(r);
}

/* ---------------------------------------------------------------- layar Mulai (catat) */
const tersimpan = (k, awal) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? awal; } catch (e) { return awal; } };
const simpanLokal = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* abaikan */ } };
const kunciTerakhir = (j) => `rq:beruntun:terakhir:${j}:${K.uid}`;
const daftarPasal = (j) => (j === 'pelanggaran' ? K.umum.pelanggaran : K.umum.apresiasi) || [];
const STG = () => (K.setel[K.jenis] ||= { kode: null, tgl: K.umum.hari_ini, ket: '', berat: false, q: '', nama: '', unit: (K.umum.unit || [])[0] || 'putra', batas: '' });
const labelTgl = (t, i) => (i === 0 ? 'Hari ini' : i === 1 ? 'Kemarin' : tglId(t));

export function gambarSetel() {
  const j = K.jenis, st = STG();
  const tgl = tanggalPilihan(K.umum.hari_ini, 2);
  if (!tgl.includes(st.tgl)) st.tgl = tgl[0];
  const pilTgl = (daftar) => `<div class="br-pil-baris" role="group" aria-label="Tanggal">${daftar.map((t, i) =>
    `<button class="br-mode-pil" type="button" data-tgl="${t}" aria-pressed="${st.tgl === t}">${labelTgl(t, i)}</button>`).join('')}</div>`;
  if (j === 'presensi') {
    const unitAll = K.umum.unit || [];
    const hariIni = (K.umum.agenda || []).filter((a) => a.tanggal === st.tgl && unitAll.includes(a.unit));
    const namaLama = [...new Set((K.umum.agenda || []).map((a) => a.nama))].filter((n) => !hariIni.some((a) => a.nama === n)).slice(0, 8);
    $('brSetel').innerHTML = `<div class="br-setel-isi">
      ${pilTgl(tgl.slice(0, 2))}
      ${hariIni.length ? `<div class="br-agenda-daftar">${hariIni.map((a) => `<button class="br-agenda" type="button" data-agenda="${a.id}"><b>${esc(a.nama)}</b><span>${unitAll.length > 1 ? esc(a.unit) + ' · ' : ''}hadir ${a.hadir}${a.batas_jam ? ' · batas ' + esc(String(a.batas_jam).slice(0, 5)) : ''}</span></button>`).join('')}</div>` : ''}
      <label class="pindai-sub" for="brAgendaNama">Agenda baru</label>
      <input class="pindai-isian" id="brAgendaNama" maxlength="60" autocomplete="off" enterkeyhint="go" value="${esc(st.nama)}">
      ${namaLama.length ? `<div class="br-pil-baris br-pil-baris--saran">${namaLama.map((n) => `<button class="br-saran" type="button" data-saran="${esc(n)}">${esc(n)}</button>`).join('')}</div>` : ''}
      ${unitAll.length > 1 ? `<div class="br-pil-baris" role="group" aria-label="Unit">${unitAll.map((u) => `<button class="br-mode-pil" type="button" data-unit="${u}" aria-pressed="${st.unit === u}">${u === 'putra' ? 'Putra' : 'Putri'}</button>`).join('')}</div>` : ''}
      <label class="pindai-sub" for="brBatasJam">Terlambat sesudah jam <small>(boleh kosong)</small></label>
      <input class="pindai-isian br-isian-jam" id="brBatasJam" type="time" value="${esc(st.batas)}">
      <p class="pindai-galat" id="brSetelGalat" role="alert"></p>
      <button class="pindai-tombol pindai-tombol--emas br-mulai" type="button" data-mulai="1">Mulai</button>
    </div>`;
    return;
  }
  const daftar = daftarPasal(j);
  const pasal = daftar.find((p) => p.kode === st.kode) || null;
  const hasil = saringPasal(daftar, st.q, tersimpan(kunciTerakhir(j), []));
  const unitBanyak = (K.umum.unit || []).length > 1;
  $('brSetel').innerHTML = `<div class="br-setel-isi">
    <label class="pindai-sub" for="brPasalCari">${j === 'pelanggaran' ? 'Pasal' : 'Apresiasi'}</label>
    ${pasal ? `<div class="br-pasal-kini br-pasal-kini--${esc(String(pasal.kategori || '').toLowerCase())}"><b class="pindai-mono">${esc(pasal.kode)}</b><span>${esc(pasal.nama)}</span><small>${esc(pasal.kategori || '')}${pasal.poin ? ' · ' + esc(pasal.poin) + ' poin' : ''}${unitBanyak && pasal.unit ? ' · ' + esc(pasal.unit) : ''}</small><button class="br-lewat" type="button" data-ganti-pasal="1">Ganti</button></div>`
      : `<input class="pindai-isian" id="brPasalCari" type="search" autocomplete="off" enterkeyhint="search" placeholder="Kode atau nama" value="${esc(st.q)}">
         <div class="br-pasal-daftar" id="brPasalDaftar">${htmlPasal(hasil, unitBanyak)}</div>`}
    ${pilTgl(tgl)}
    ${pasal ? `<label class="pindai-sub" for="brKetBersama">${wajibKet(pasal) ? esc(labelKet(pasal)) : 'Catatan bersama <small>(boleh kosong)</small>'}</label>
      <input class="pindai-isian" id="brKetBersama" maxlength="500" autocomplete="off" value="${esc(st.ket)}">` : ''}
    ${pasal && String(pasal.kategori).toLowerCase() === 'berat' ? `<label class="br-berat"><input type="checkbox" id="brBerat"${st.berat ? ' checked' : ''}> Pasal Berat · tahap pembinaan berjalan untuk setiap santri</label>` : ''}
    <p class="pindai-galat" id="brSetelGalat" role="alert"></p>
    <button class="pindai-tombol pindai-tombol--emas br-mulai" type="button" data-mulai="1"${pasal ? '' : ' disabled'}>Mulai</button>
  </div>`;
}

function htmlPasal(daftar, unitBanyak) {
  return daftar.map((p) => `<button class="br-pasal" type="button" data-pasal="${esc(p.kode)}"><b class="pindai-mono">${esc(p.kode)}</b><span>${esc(p.nama)}</span><small>${esc(p.kategori || '')}${unitBanyak && p.unit ? ' · ' + esc(p.unit) : ''}</small></button>`).join('');
}

/** Halaman yang dibiarkan terbuka melewati tengah malam: "Hari ini" dimuat ulang dari server
 *  agar catatan tidak bertanggal kemarin. true = hari berganti (layar Mulai digambar ulang). */
export async function segarkanHari() {
  if (!K.umum || hariPerangkat() === K.umum.hari_ini) return false;
  let r; try { r = await db.rpc('beruntun_keadaan'); } catch (e) { return false; }
  if (r.error || !r.data?.boleh || r.data.hari_ini === K.umum.hari_ini) return false;
  const lama = K.umum.hari_ini;
  terapkanUmum(r.data);
  if (K.jenis !== 'libur') { K.santri = K.catat.santri; K.peta = K.catat.peta; }
  for (const st of Object.values(K.setel)) if (st.tgl === lama) st.tgl = r.data.hari_ini;
  if (catatan() && S().tahap === 'setel') gambarSetel();
  return true;
}

/** Mulai sesi: pasal + tanggal (+ catatan bersama) tetap selama sesi; ganti pasal = sesi baru. */
export async function mulaiSesi() {
  if (K.memulai) return;
  K.memulai = true;
  try { return await mulaiSesiInti(); } finally { K.memulai = false; }
}
async function mulaiSesiInti() {
  const j = K.jenis, st = STG(), galat = (t) => { if (K.jenis === j && $('brSetelGalat')) $('brSetelGalat').textContent = t; };
  if (await segarkanHari()) return galat('Tanggal sudah berganti. Periksa lagi, lalu Mulai.');
  if (j === 'presensi') {
    const nama = String(st.nama || '').replace(/\s+/g, ' ').trim();
    if (nama.length < 2) return galat('Tulis nama agenda');
    if (/libur|balik/i.test(nama)) return galat('Kembali dari libur dicatat di Libur, tab Kembali');
    const { data, error } = await db.rpc('presensi_agenda_buka', { p_nama: nama, p_tanggal: st.tgl, p_unit: st.unit, p_batas_jam: st.batas || null });
    if (error) return galat(galatJaringan(error) ? 'Sambungan terputus' : (error.message || 'Agenda belum dapat dibuka'));
    return masukAgenda(data);   // masukAgenda sendiri tidak berpindah tahap bila jenis sudah berganti
  }
  const pasal = daftarPasal(j).find((p) => p.kode === st.kode);
  if (!pasal) return galat('Pilih pasal');
  const ket = String(st.ket || '').replace(/\s+/g, ' ').trim();
  if (wajibKet(pasal) && ket.length < 2) return galat(`${labelKet(pasal)} wajib diisi`);
  if (String(pasal.kategori).toLowerCase() === 'berat' && !st.berat) return galat('Centang tanda Pasal Berat lebih dulu');
  simpanLokal(kunciTerakhir(j), ingatTerakhir(tersimpan(kunciTerakhir(j), []), pasal.kode));
  K.sesi[j] = { tahap: 'pindai', id: kunciBaru(), pasal, tanggal: st.tgl, ket, ucapan: ket, bahasa: String(pasal.bidang || '').toLowerCase() === 'bahasa' };
  await tahap('pindai');
}

export async function masukAgenda(a) {
  if (!a || !a.id) return;
  const ada = (K.umum.agenda || []).findIndex((x) => x.id === a.id);
  if (ada >= 0) K.umum.agenda[ada] = { ...K.umum.agenda[ada], ...a }; else (K.umum.agenda ||= []).unshift(a);
  K.sesi.presensi = { tahap: 'pindai', id: kunciBaru(), agenda: { ...a } };
  if (K.jenis === 'presensi') await tahap('pindai');
}

function gambarKepalaSesi() {
  const ss = S(), el = $('brKepalaSesi');
  if (K.jenis === 'presensi') {
    const a = ss.agenda || {};
    el.innerHTML = `<div class="br-kepala-isi"><span class="br-kepala-nama"><b>${esc(a.nama)}</b><small>${esc(tglId(a.tanggal))}${(K.umum.unit || []).length > 1 ? ' · ' + esc(a.unit) : ''}${a.batas_jam ? ' · batas ' + esc(String(a.batas_jam).slice(0, 5)) : ''}</small></span>
      <button class="pindai-tombol" type="button" data-rekap="1">Rekap</button><button class="br-lewat" type="button" data-selesai="1">Selesai</button></div>`;
    return;
  }
  const p = ss.pasal || {};
  el.innerHTML = `<div class="br-kepala-isi br-kepala-isi--${esc(String(p.kategori || '').toLowerCase())}"><span class="br-kepala-nama"><b><span class="pindai-mono">${esc(p.kode)}</span> ${esc(p.nama)}</b><small>${esc(tglId(ss.tanggal))}${ss.ket ? ' · ' + esc(ss.ket) : ''}</small></span>
    <button class="br-lewat" type="button" data-selesai="1">Selesai</button></div>`;
}

/** Akhir sesi: baris yang masih di jendela dikirim sekarang, lalu ringkasan (pasal, jumlah, nama). */
async function selesai() {
  const ss = S();
  if (K.jenis === 'presensi') { K.sesi.presensi = { tahap: 'setel' }; return tahap('setel'); }
  const tahan = K.antrean.baris.filter((r) => r.data?.sesi === ss.id && r.status === 'jendela');
  await tahap('ringkas');
  for (const r of tahan) { r.tahan = false; kirim(r); }
}

function gambarRingkas() {
  const ss = S(), p = ss.pasal || {};
  const g = ringkasSesi(K.antrean.daftar().filter((r) => r.data?.sesi === ss.id));
  const nama = (rs, alasan) => rs.map((r) => `<li>${esc(r.santri?.nama || r.nisn)} <small>${esc(r.santri?.kelas || '')}${alasan && r.galat ? ' · ' + esc(r.galat) : ''}</small></li>`).join('');
  $('brRingkas').innerHTML = `<div class="br-ringkas-isi">
    <p class="br-ringkas-pasal"><b class="pindai-mono">${esc(p.kode)}</b> ${esc(p.nama)}<small>${esc(tglId(ss.tanggal))}</small></p>
    <p class="br-ringkas-angka"><b>${g.tertulis.length}</b> santri tertulis</p>
    ${g.tertulis.length ? `<ol class="br-ringkas-nama">${nama(g.tertulis)}</ol>` : ''}
    ${g.diusulkan.length ? `<h3 class="pindai-sub">Diusulkan ke musyrif kelas · ${g.diusulkan.length}</h3><ol class="br-ringkas-nama">${nama(g.diusulkan, true)}</ol>` : ''}
    ${g.ganda.length ? `<h3 class="pindai-sub">Sudah tercatat sebelumnya · ${g.ganda.length}</h3><ol class="br-ringkas-nama">${nama(g.ganda)}</ol>` : ''}
    ${g.ditolak.length ? `<h3 class="pindai-sub">Ditolak · ${g.ditolak.length}</h3><ol class="br-ringkas-nama">${nama(g.ditolak, true)}</ol>` : ''}
    ${g.belum.length ? `<h3 class="pindai-sub">Belum tertulis · ${g.belum.length}</h3><ol class="br-ringkas-nama">${nama(g.belum, true)}</ol>` : ''}
    <div class="pindai-aksi"><button class="pindai-tombol" type="button" data-lanjut="1">Lanjut memindai</button>
    <button class="pindai-tombol pindai-tombol--emas" type="button" data-sesi-baru="1">Sesi baru</button></div>
  </div>`;
}

/* ---------------------------------------------------------------- rekap presensi */
async function muatRekap(cakupan) {
  const ss = S();
  const binaan = (K.akun.kelas_binaan || []).length > 0;
  ss.cakupan = cakupan || ss.cakupan || (binaan ? 'binaan' : 'unit');
  const pil = [...(binaan ? [['binaan', 'Binaan']] : []), ['unit', 'Unit'], ...['VII', 'VIII', 'IX', 'X', 'XI', 'XII'].map((a) => [a, a])];
  $('brRingkas').innerHTML = `<div class="br-ringkas-isi"><p class="br-ringkas-pasal"><b>${esc(ss.agenda.nama)}</b><small>${esc(tglId(ss.agenda.tanggal))}</small></p>
    <div class="br-pil-baris" role="group" aria-label="Cakupan">${pil.map(([v, t]) => `<button class="br-mode-pil" type="button" data-cakupan="${v}" aria-pressed="${ss.cakupan === v}">${t}</button>`).join('')}</div>
    <div id="brRekapIsi"><p class="pindai-redup">Memuat…</p></div>
    <div class="pindai-aksi"><button class="pindai-tombol" type="button" data-lanjut="1">Lanjut memindai</button></div></div>`;
  const no = (K.rekapNo = (K.rekapNo || 0) + 1);
  const { data, error } = await db.rpc('presensi_rekap', { p_agenda: ss.agenda.id, p_cakupan: ss.cakupan });
  if (no !== K.rekapNo || K.jenis !== 'presensi' || S().tahap !== 'rekap') return;   // jawaban basi diabaikan
  const isi = $('brRekapIsi');
  if (error) { isi.innerHTML = `<p class="pindai-galat">${esc(galatJaringan(error) ? 'Sambungan terputus' : error.message)}</p>`; return; }
  ss.rekap = data;
  const kelas = data.kelas || [];
  const h = kelas.reduce((a, k) => a + k.hadir, 0), t = kelas.reduce((a, k) => a + k.total, 0);
  isi.innerHTML = `<p class="br-ringkas-angka"><b>${h}</b>/${t} hadir · belum <b>${t - h}</b></p>
    <div class="br-rekap-kelas">${kelas.map((k) => `<details class="br-rekap"><summary><b>${esc(k.kelas)}</b><span class="pindai-mono">${k.hadir}/${k.total}</span></summary>
      <ol class="br-ringkas-nama">${k.santri.map((s) => `<li class="${s.waktu ? 'br-hadir' : 'br-absen'}">${esc(s.nama)} <small>${s.waktu ? jam(s.waktu) + (s.terlambat ? ' · terlambat' : '') : 'belum hadir'}</small></li>`).join('')}</ol></details>`).join('')}</div>
    ${t ? '<button class="pindai-tombol" type="button" data-csv="1"><i class="fa-solid fa-download" aria-hidden="true"></i> Unduh CSV</button>' : ''}`;
}

function unduhCsv() {
  const ss = S(); if (!ss.rekap) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csvPresensi(ss.rekap)], { type: 'text/csv;charset=utf-8' }));
  a.download = `presensi-${String(ss.agenda.nama).toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${ss.agenda.tanggal}-${ss.cakupan}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/* ---------------------------------------------------------------- pengesahan usulan */
function tandaUsulan() {
  const b = document.querySelector('.br-jenis-pil[data-jenis="sahkan"]'); if (!b) return;
  b.innerHTML = 'Pengesahan' + (K.usulanN > 0 ? ` <span class="br-jenis-angka">${K.usulanN}</span>` : '');
}

const HASIL_SAH = { disahkan: 'disahkan', ditolak: 'ditolak', gugur: 'tidak berlaku', ditarik: 'ditarik pengusul' };

export async function muatUsulan() {
  const el = $('brRingkas');
  el.innerHTML = '<div class="br-ringkas-isi"><p class="pindai-redup">Memuat…</p></div>';
  const no = (K.usulanNo = (K.usulanNo || 0) + 1);
  const { data, error } = await db.rpc('beruntun_usulan_daftar');
  if (no !== K.usulanNo || K.jenis !== 'sahkan') return;
  if (error) { el.innerHTML = `<div class="br-ringkas-isi"><p class="pindai-galat">${esc(galatJaringan(error) ? 'Sambungan terputus' : error.message)}</p></div>`; return; }
  K.usulan = (data.sahkan || []).map((u) => ({ ...u, hasil: null }));
  K.usulanN = K.usulan.length; tandaUsulan();
  gambarUsulan(data.saya || 0);
}

function htmlUsulan(u) {
  const aksi = u.hasil?.status === 'konflik'
    ? `<span class="br-baris-galat">${esc(u.hasil.pesan)}</span><span class="br-jendela"><button class="br-ulang" type="button" data-sah="${u.id}" data-paksa-sah="1">Tetap sahkan</button><button class="br-urung" type="button" data-tolak="${u.id}">Tolak</button></span>`
    : u.hasil ? `<span class="br-st br-st--${esc(u.hasil.status)}">${esc(HASIL_SAH[u.hasil.status] || u.hasil.pesan || u.hasil.status)}${u.hasil.alasan ? ' · ' + esc(u.hasil.alasan) : ''}</span>`
      : u.sedang ? '<span class="br-st">mengirim…</span>'
        : `<span class="br-jendela"><button class="pindai-tombol pindai-tombol--emas br-sah" type="button" data-sah="${u.id}">Sahkan</button><button class="br-urung" type="button" data-tolak="${u.id}">Tolak</button></span>`;
  return `<li class="br-baris br-usulan br-usulan--${esc(u.jenis)}${u.hasil ? ' br-usulan--putus' : ''}" data-usulan="${u.id}">
    <span class="br-baris-nama"><b>${esc(u.nama)}</b><small>${esc(u.kelas)} · ${esc(tglId(u.tanggal))}</small>
    <span class="br-usulan-pasal"><span class="pindai-mono">${esc(u.kode)}</span> ${esc(u.pasal || '')}${u.kategori ? ' · ' + esc(u.kategori) : ''}</span>
    ${u.catatan ? `<small>“${esc(u.catatan)}”</small>` : ''}<small>${u.jenis === 'apresiasi' ? 'Apresiasi' : 'Pelanggaran'} · diusulkan ${esc(u.pengusul || '')} · ${jam(u.dibuat_pada)}${u.cadangan ? ' · <b class="br-telat">dipilih dari nama</b>' : ''}${u.kelas_usul && u.kelas_usul !== u.kelas ? ' · diusulkan saat di ' + esc(u.kelas_usul) : ''}</small></span>
    ${aksi}</li>`;
}

function gambarUsulan(saya = K.usulanSaya || 0) {
  K.usulanSaya = saya;
  const belum = K.usulan.filter((u) => !u.hasil || u.hasil.status === 'konflik').length;
  const bisaSemua = K.usulan.filter((u) => !u.hasil).length;
  $('brRingkas').innerHTML = `<div class="br-ringkas-isi">
    <p class="br-ringkas-angka"><b>${belum}</b> usulan menunggu pengesahan</p>
    ${bisaSemua > 1 && !K.sahSemuaJalan ? '<button class="pindai-tombol pindai-tombol--emas" type="button" data-sah-semua="1">Sahkan semua</button>' : ''}
    ${K.usulan.length ? `<ol class="br-sesi br-usulan-daftar">${K.usulan.map(htmlUsulan).join('')}</ol>` : ''}
    ${saya ? `<p class="br-ringkas-angka">Usulan antum yang belum disahkan musyrif kelas lain: <b>${saya}</b></p>` : ''}
  </div>`;
}

/** Sahkan atau tolak satu usulan. Hasil tampil di barisnya; tidak ada yang diputus diam-diam. */
export async function putusUsulan(id, sah, paksa = false) {
  const u = (K.usulan || []).find((x) => String(x.id) === String(id)); if (!u || u.sedang) return;
  u.sedang = true;
  if (K.jenis === 'sahkan') gambarUsulan();
  const { data, error } = await db.rpc('beruntun_usulan_putus', { p_id: u.id, p_sah: sah, p_force: paksa, p_alasan: null });
  u.sedang = false;
  if (error) { u.hasil = { status: 'galat', pesan: galatJaringan(error) ? 'Sambungan terputus' : (error.message || 'Gagal') }; getar(GETAR.galat); }
  else if (data && data.ok === false) { u.hasil = { status: data.konflik ? 'konflik' : 'galat', pesan: data.message || 'Gagal tersimpan' }; getar(GETAR.galat); }
  else { u.hasil = { status: data.status, alasan: data.alasan || null }; if (data.status === 'disahkan') getar(GETAR.ok); }
  if (u.hasil.status === 'galat') { const h = u.hasil; u.hasil = null; u.galatTerakhir = h.pesan; status(h.pesan); }
  K.usulanN = K.usulan.filter((x) => !x.hasil || x.hasil.status === 'konflik').length; tandaUsulan();
  if (K.jenis === 'sahkan') gambarUsulan();
  if (u.galatTerakhir && K.jenis === 'sahkan') { const li = document.querySelector(`[data-usulan="${u.id}"] .br-baris-nama`); if (li) li.insertAdjacentHTML('beforeend', `<small class="br-baris-galat">${esc(u.galatTerakhir)}</small>`); u.galatTerakhir = null; }
}

/* ---------------------------------------------------------------- cari nama (kartu tak terbaca) */
function tawarkanCari(alasan) {
  $('brCariPanel').hidden = false;
  $('brCariIsi').placeholder = alasan ? `${alasan} · ketik nama` : 'Ketik nama santri';
}
function gambarCari(q) {
  const daftar = [...K.santri.values()];
  const hasil = saringNama(daftar, q);
  const tanda = (s) => (K.jenis === 'libur' && s.pulang ? ' · ' + (s.pulang.kembali_pada ? 'sudah kembali' : 'sudah pulang') : '');
  $('brCariDaftar').innerHTML = hasil.map((s) => `<button class="pindai-taut-pilih" type="button" data-nisn="${esc(s.nisn)}">${esc(s.nama)}<span>${esc(s.kelas)}${tanda(s)}</span></button>`).join('')
    || (String(q).trim().length >= 2 ? `<p class="pindai-kosong">${K.jenis === 'libur' ? 'Tidak ada di santri binaan antum.' : 'Tidak ada di unit ini.'}</p>` : '');
}

/* ---------------------------------------------------------------- mode libur */
export function pilihMode(m, { kamera = true } = {}) {
  K.mode = m; K.kini = null; $('brSantri').hidden = true;
  for (const b of document.querySelectorAll('.br-mode-pil[data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === m));
  judul();
  hitung();
  if (kamera) status('Arahkan ke QR kartu');
}

/* ---------------------------------------------------------------- isian catatan per baris */
function barisDari(el) { return K.antrean?.baris.find((x) => x.kunci === el.dataset.kunci) || null; }
function simpanKetBaris(el) {
  const r = barisDari(el); if (!r || r.status !== 'jendela') return r;   // sesudah terkirim catatan tidak diubah (kunci yang sama)
  r.data = { ...r.data, catatan: String(el.value || '').replace(/\s+/g, ' ').trim().slice(0, 500) };
  if (r.data.bahasa && r.data.catatan && K.sesi[r.data.jenis]?.id === r.data.sesi) K.sesi[r.data.jenis].ucapan = r.data.catatan;
  milik(r).simpan();
  return r;
}

/* ---------------------------------------------------------------- peristiwa */
function pasang() {
  $('brKerja').addEventListener('click', (e) => {
    const t = e.target.closest('button'); if (!t || t.disabled) return;
    if (t.dataset.jenis) return pilihJenis(t.dataset.jenis);
    if (t.dataset.mode) return pilihMode(t.dataset.mode);
    if (t.dataset.jemput) {
      if (t.dataset.jemput === 'Lainnya') { $('brLain').hidden = false; return $('brLainIsi').focus(); }
      return catatPulang(t.dataset.jemput, null, t.dataset.untuk);
    }
    if (t.dataset.batal) return batal(t.dataset.batal);
    if (t.dataset.lewat) { K.kini = null; $('brSantri').hidden = true; K.pemindai?.tahan(false); return status('Dilewati · arahkan ke kartu berikutnya'); }
    if (t.dataset.ulang) { const r = K.antrean.daftar().find((x) => x.kunci === t.dataset.ulang); return kirim(r); }
    if (t.dataset.paksa) {
      const r = K.antrean.daftar().find((x) => x.kunci === t.dataset.paksa); if (!r) return;
      r.data = { ...r.data, force: true }; r.status = 'menunggu'; return kirim(r);
    }
    if (t.dataset.urung) {
      const r = K.antrean.daftar().find((x) => x.kunci === t.dataset.urung); if (!r || r.sedang) return;
      K.antrean.buang(r.kunci); status(`Dibatalkan · ${r.santri?.nama || ''}`);
      return (gambarSesi(), hitung(), gambarTunda());
    }
    if (t.dataset.batalHadir) return batalHadir(t);
    if (t.dataset.sah) return putusUsulan(t.dataset.sah, true, t.dataset.paksaSah === '1');
    if (t.dataset.tolak) {
      if (t.dataset.pasti !== '1') { t.dataset.pasti = '1'; t.textContent = 'Ketuk lagi'; return; }
      return putusUsulan(t.dataset.tolak, false);
    }
    if (t.dataset.sahSemua) {
      if (t.dataset.pasti !== '1') { t.dataset.pasti = '1'; t.textContent = `Ketuk lagi untuk mengesahkan ${(K.usulan || []).filter((x) => !x.hasil).length} usulan`; return; }
      const daftar = K.usulan;
      K.sahSemuaJalan = true;
      return (async () => {
        try { for (const u of daftar.filter((x) => !x.hasil)) { if (K.usulan !== daftar) break; await putusUsulan(u.id, true); } }   // daftar dimuat ulang: berhenti
        finally { K.sahSemuaJalan = false; if (K.jenis === 'sahkan' && K.usulan === daftar) gambarUsulan(); }
      })();
    }
    if (t.dataset.tunda === 'kirim') return kirimSemua();
    if (t.dataset.tunda === 'buang') {
      if (t.dataset.pasti !== '1') { t.dataset.pasti = '1'; t.textContent = 'Ketuk lagi'; return; }
      K.antrean.tertunda().filter((x) => x.status === 'gagal').forEach((x) => K.antrean.buang(x.kunci));
      gambarTunda(); return gambarSesi();
    }
    // layar Mulai
    if (t.dataset.pasal) { const st = STG(); st.kode = t.dataset.pasal; st.berat = false; return gambarSetel(); }
    if (t.dataset.gantiPasal) { const st = STG(); st.kode = null; st.berat = false; gambarSetel(); return $('brPasalCari')?.focus(); }
    if (t.dataset.tgl) { STG().tgl = t.dataset.tgl; return gambarSetel(); }
    if (t.dataset.unit) { STG().unit = t.dataset.unit; return gambarSetel(); }
    if (t.dataset.saran) { STG().nama = t.dataset.saran; gambarSetel(); return $('brAgendaNama')?.focus(); }
    if (t.dataset.agenda) {
      const a = (K.umum.agenda || []).find((x) => String(x.id) === t.dataset.agenda);
      return segarkanHari().then((ganti) => (ganti ? null : masukAgenda(a)));
    }
    if (t.dataset.mulai) { t.disabled = true; return mulaiSesi().finally(() => { t.disabled = false; }); }
    if (t.dataset.selesai) return selesai();
    if (t.dataset.lanjut) return tahap('pindai');
    if (t.dataset.sesiBaru) { Object.assign(STG(), { kode: null, q: '', ket: '', berat: false }); K.sesi[K.jenis] = { tahap: 'setel' }; return tahap('setel'); }
    if (t.dataset.rekap) return tahap('rekap');
    if (t.dataset.cakupan) return muatRekap(t.dataset.cakupan);
    if (t.dataset.csv) return unduhCsv();
    if (t.dataset.nisn) {
      const s = K.santri.get(t.dataset.nisn); if (!s) return;
      $('brCariPanel').hidden = true; $('brCariIsi').value = ''; $('brCariDaftar').innerHTML = '';
      K.cadangan = true;
      if (catatan()) return catatBaris(s);
      const h = hakLibur(K.akun, s, K.data.periode, { kelasPutriBuka: K.kelasPutriBuka }, K.mode);
      if (!h.boleh) return tampilTolak(s, h.alasan);
      if (K.mode === 'kembali') return catatKembali(s);
      K.kini = s; status('Pilih penjemput'); return gambarKartuPulang(s);
    }
    if (t.id === 'brCari') { const buka = $('brCariPanel').hidden; $('brCariPanel').hidden = !buka; if (buka) $('brCariIsi').focus(); return; }
    if (t.id === 'brSenter') {
      const nyala = t.getAttribute('aria-pressed') !== 'true';
      K.pemindai?.senter(nyala).then((ok) => ok && t.setAttribute('aria-pressed', String(nyala)));
    }
  });
  $('brKerja').addEventListener('change', (e) => { if (e.target.id === 'brBerat') STG().berat = e.target.checked; });
  $('brKerja').addEventListener('input', (e) => {
    const id = e.target.id;
    if (id === 'brCariIsi') return gambarCari(e.target.value);
    if (id === 'brPasalCari') {
      const st = STG(); st.q = e.target.value;
      $('brPasalDaftar').innerHTML = htmlPasal(saringPasal(daftarPasal(K.jenis), st.q, tersimpan(kunciTerakhir(K.jenis), [])), (K.umum.unit || []).length > 1);
      return;
    }
    if (id === 'brKetBersama') STG().ket = e.target.value;
    if (id === 'brAgendaNama') STG().nama = e.target.value;
    if (id === 'brBatasJam') STG().batas = e.target.value;
  });
  $('brKerja').addEventListener('submit', (e) => {
    if (e.target.id !== 'brLain') return;
    e.preventDefault();
    catatPulang('Lainnya', $('brLainIsi').value);
  });
  $('brKerja').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    if (e.target.matches('.br-baris-ket')) { e.preventDefault(); const r = barisDari(e.target); if (r) { r.segera = true; e.target.blur(); } return; }
    if (e.target.id === 'brAgendaNama') { e.preventDefault(); return mulaiSesi(); }
    if (e.target.id === 'brPasalCari') { const b = $('brPasalDaftar')?.querySelector('[data-pasal]'); if (b) { e.preventDefault(); b.click(); } }
  });
  // Selama mengetik pembacaan ditahan agar kartu lain tidak menyela; isian baris juga menahan jendela batal baris itu.
  $('brKerja').addEventListener('focusin', (e) => {
    if (!e.target.matches(KETIK)) return;
    K.pemindai?.tahan(true);
    if (e.target.matches('.br-baris-ket')) { const r = barisDari(e.target); if (r) r.tahan = true; }
  });
  $('brKerja').addEventListener('focusout', (e) => {
    if (!e.target.matches(KETIK)) return;
    K.pemindai?.tahan(false);
    if (e.target.matches('.br-baris-ket')) {
      const r = simpanKetBaris(e.target); if (!r || r.status !== 'jendela') return;
      r.tahan = false; r.galat = null; r.batas = Date.now() + jendelaMs();
      const segera = r.segera; r.segera = false;
      if (segera) kirim(r); else { setTimeout(gambarSesi, 0); mulaiDetak(); }
    }
  });
  window.addEventListener('online', () => kirimSemua({ hanyaJaringan: true, semua: true }));
  window.addEventListener('hashchange', () => { const j = location.hash.replace('#', ''); if (j !== K.jenis && K.boleh.has(j)) pilihJenis(j); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || $('brKerja').hidden) return;
    segarkanHari();
    if (perluKamera()) nyalakanKamera();
  });
  $('brKembali').addEventListener('click', () => K.pemindai?.henti());
}

/** Mode hemat chemint (setelan yang sama dengan aplikasi utama): tanpa kaca buram & gerak. */
export function terapkanHemat() {
  let hemat = false;
  try {
    const p = localStorage.getItem('rq-efek-pilih');
    if (p === 'hemat' || p === 'penuh') hemat = p === 'hemat';
    else { const v = JSON.parse(localStorage.getItem('rq-efek-ukur') || 'null'); hemat = !!(v && v.mode === 'hemat'); }
  } catch (e) { hemat = false; }
  document.documentElement.classList.toggle('hemat', hemat);
}

export async function mulai() { terapkanHemat(); pasang(); await muat(); }
if (window.__RQ_UJI) window.__beruntun = { K, terbaca, prosesSantri, catatPulang, kirim, pilihMode, muat, pilihJenis, mulaiSesi, catatBaris, detak, tahap, masukAgenda, muatUsulan, putusUsulan };   // kait uji (hanya bila diminta uji)
if (!window.__BERUNTUN_TANPA_MULAI) mulai();
