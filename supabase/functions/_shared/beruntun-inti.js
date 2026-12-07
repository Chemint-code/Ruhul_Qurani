/* beruntun-inti.js — logika murni halaman Pindai Beruntun
 * (v2.87: Pulang Libur · v2.88: Pelanggaran, Apresiasi, Presensi).
 *
 * Tanpa I/O. Dipakai halaman beruntun.html (peramban) dan Edge Function
 * pindai-beruntun (Deno). Hak di sini hanya CERMIN untuk pesan cepat di layar;
 * yang menentukan tetap RPC libur_* di server.
 */
import { kodeDariQr } from './pindai-inti.js';

export const PENJEMPUT = ['Orangtua', 'Wali', 'Mobil sewa', 'Lainnya'];
export const MAKS_KET = 40;
const WIB_MS = 7 * 3600 * 1000;

const tanpaNol = (v) => String(v).replace(/^0+(?=\d)/, '');

/** Peta pencocokan lokal kode QR → santri, cermin norm_nisn():
 *  persis lebih dulu, lalu kunci tanpa nol depan yang tunggal. */
export function buatPeta(daftar) {
  const persis = new Map(), longgar = new Map();
  for (const s of daftar || []) {
    if (!s || !s.nisn) continue;
    const n = String(s.nisn);
    persis.set(n, s);
    const k = tanpaNol(n);
    longgar.set(k, longgar.has(k) ? null : s);   // null = ambigu
  }
  return { persis, longgar };
}

/** {santri|null, kode|null}. kode = deret angka ternormalkan (untuk /kenal). */
export function cariLokal(peta, teks) {
  const kode = kodeDariQr(teks);
  if (!kode) return { santri: null, kode: null };
  const s = peta.persis.get(kode) || peta.longgar.get(kode) || null;
  return { santri: s, kode };
}

/** Hak mencatat pulang/kembali libur untuk satu santri (cermin _libur_hak di SQL).
 *  akun: {role, superAdmin, kelas_binaan, cuti} · periode: baris libur_periode aktif
 *  opsi.kelasPutriBuka: Set kelas putri yang punya musyrifah berakun. */
export function hakLibur(akun, santri, periode, opsi = {}, aksi = 'pulang') {
  const tolak = (alasan) => ({ boleh: false, alasan });
  if (!periode) return tolak('Belum ada periode libur');
  if (aksi === 'pulang' && !periode.pindai_buka) return tolak('Pemindaian libur belum dibuka');
  if (aksi === 'kembali' && !periode.kembali_buka) return tolak('Pencatatan kembali belum dibuka');
  if (!akun || !santri) return tolak('Tidak berwenang');
  const putri = String(santri.unit || '').toLowerCase() === 'putri';
  if (putri && !periode.putri_semua && !(opsi.kelasPutriBuka && opsi.kelasPutriBuka.has(santri.kelas))) {
    return tolak('Kelas putri ini belum dibuka');
  }
  if (akun.superAdmin === true) return { boleh: true, alasan: null };
  if (akun.role !== 'Guru') return tolak('Hanya musyrif dan musyrifah kelas binaan');
  if (akun.cuti) return tolak('Akun antum sedang tercatat cuti');
  if (!(akun.kelas_binaan || []).includes(santri.kelas)) return tolak('Bukan santri binaan antum');
  return { boleh: true, alasan: null };
}

/** Peredam bacaan kamera: kode yang sama diabaikan selama ia terus terbaca
 *  dalam selang < ms (diukur dari bacaan terakhir kode itu). */
export function buatPeredam(ms = 2500) {
  const akhir = new Map();
  return (kode, kini) => {
    const t = akhir.get(kode);
    akhir.set(kode, kini);
    return t === undefined || kini - t >= ms;
  };
}

/** 'Tepat' | 'Telat' | null — cermin libur_kembali_catat (WIB). */
export function statusKembali(periode, kini) {
  if (!periode || !periode.kembali) return null;
  const wib = new Date(kini.getTime() + WIB_MS).toISOString();
  const hari = wib.slice(0, 10), jam = wib.slice(11, 16);
  if (hari > periode.kembali) return 'Telat';
  if (hari === periode.kembali && periode.kembali_jam && jam > String(periode.kembali_jam).slice(0, 5)) return 'Telat';
  return 'Tepat';
}

/** Isian penjemput sah: Lainnya wajib keterangan (≤ 40), selain itu tanpa keterangan. */
export function isianPenjemput(dijemput, keterangan) {
  if (!PENJEMPUT.includes(dijemput)) return { ok: false, galat: 'Pilih penjemput' };
  if (dijemput !== 'Lainnya') return { ok: true, dijemput, keterangan: null };
  const k = String(keterangan ?? '').replace(/\s+/g, ' ').trim().slice(0, MAKS_KET);
  if (!k) return { ok: false, galat: 'Tulis siapa penjemputnya' };
  return { ok: true, dijemput, keterangan: k };
}

/** Angka kepala dari hasil libur_rekap(). */
export function hitungKepala(rekap) {
  const n = { total: 0, pulang: 0, belum: 0, kembali: 0, belumKembali: 0, telat: 0 };
  for (const k of (rekap && rekap.kelas) || []) {
    for (const s of k.santri || []) {
      n.total++;
      if (s.status === 'belum') { n.belum++; continue; }
      n.pulang++;
      if (s.status === 'kembali') { n.kembali++; if (s.kembali_status === 'Telat') n.telat++; }
      else n.belumKembali++;
    }
  }
  return n;
}

/** Cadangan kartu tak terbaca: cari nama (≥ 2 huruf) dalam daftar cakupan sendiri. */
export function saringNama(daftar, q, maks = 8) {
  const t = String(q || '').toLowerCase().replace(/\b(bin|binti)\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (t.length < 2) return [];
  const kata = t.split(' ');
  return (daftar || []).filter((s) => {
    const n = String(s.nama || '').toLowerCase();
    return kata.every((k) => n.includes(k));
  }).slice(0, maks);
}

/** UUID v4 untuk kunci baris antrean. */
export function kunciBaru() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID();
  const b = new Uint8Array(16);
  if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') globalThis.crypto.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Status akhir baris antrean: tidak dikirim lagi dan tidak disimpan di gudang. */
export const STATUS_AKHIR = new Set(['tertulis', 'ganda', 'ditolak', 'diusulkan']);
/** Jendela batal pelanggaran/apresiasi: baris ditahan sekian ms sebelum dikirim. */
export const JENDELA_MS = 5000;

/** Antrean sesi: satu baris per (aksi, nisn).
 *  Status: [jendela →] menunggu → mengirim → tertulis | diusulkan | ganda | ditolak | gagal | konflik.
 *  "diusulkan" = santri kelas lain: menunggu pengesahan musyrif kelasnya (v2.88).
 *  Yang belum berakhir disimpan di gudang (localStorage) agar tidak hilang diam-diam
 *  bila halaman tertutup atau jaringan putus; saat dibuka lagi tampil sebagai "gagal"
 *  (tidak dikirim diam-diam), kecuali "konflik" yang menunggu keputusan pencatat. */
export class Antrean {
  constructor(gudang, kunci) {
    this.gudang = gudang; this.kunci = kunci; this.baris = [];
    try {
      const isi = gudang ? JSON.parse(gudang.getItem(kunci) || '[]') : [];
      if (Array.isArray(isi)) {
        this.baris = isi.filter((r) => r && r.kunci && r.nisn && r.aksi)
          .map((r) => ({ ...r, status: STATUS_AKHIR.has(r.status) ? r.status : (r.status === 'konflik' ? 'konflik' : 'gagal') }));
      }
    } catch (e) { this.baris = []; }
  }
  simpan() {
    if (!this.gudang) return;
    try {
      const sisa = this.baris.filter((r) => !STATUS_AKHIR.has(r.status))
        .map(({ sedang, batas, tahan, segera, tinggal, ...r }) => r);   // bidang sementara tidak disimpan
      if (sisa.length) this.gudang.setItem(this.kunci, JSON.stringify(sisa));
      else this.gudang.removeItem(this.kunci);
    } catch (e) { /* gudang penuh/ditolak: status tetap tampil di layar */ }
  }
  /** opsi.pakaiAkhir=false: baris yang sudah berakhir tidak dipakai ulang (kunci baru). */
  tambah({ aksi, nisn, data = {}, santri = null, status = 'menunggu', pakaiAkhir = true }) {
    let r = this.baris.find((x) => x.aksi === aksi && x.nisn === nisn && (pakaiAkhir || !STATUS_AKHIR.has(x.status)));
    if (r) Object.assign(r, { data, status, galat: null, jaringan: false, coba: 0, waktu: Date.now(), santri: santri || r.santri });
    else { r = { kunci: kunciBaru(), aksi, nisn, data, santri, status, galat: null, waktu: Date.now() }; this.baris.push(r); }
    this.simpan();
    return r;
  }
  tandai(kunci, status, galat = null) {
    const r = this.baris.find((x) => x.kunci === kunci);
    if (r) { r.status = status; r.galat = galat; this.simpan(); }
    return r;
  }
  buang(kunci) { this.baris = this.baris.filter((x) => x.kunci !== kunci); this.simpan(); }
  punya(r) { return this.baris.includes(r); }
  daftar() { return this.baris.slice(); }
  tertunda() { return this.baris.filter((r) => !STATUS_AKHIR.has(r.status)); }
}

/* ------------------------------------------------------------------ v2.88 */

/** Galat RPC → 'jaringan' (kirim ulang) | 'ditolak' (penolakan server, akhir) | 'gagal' (lainnya, boleh ulang).
 *  Hanya RAISE dari fungsi (P0001) yang dianggap penolakan tetap; sesi kedaluwarsa (PGRST3xx) dsb. boleh diulang. */
export function jenisGalat(e) {
  if (!e) return null;
  if (e.code === 'P0001') return 'ditolak';
  if (e.code) return 'gagal';
  return /fetch|network|jaringan|terputus|timeout|load failed/i.test(String(e.message || e)) || !e.message ? 'jaringan' : 'gagal';
}

/** Hasil RPC catat beruntun → {status, galat}. jenis: 'pelanggaran' | 'apresiasi' | 'presensi'. */
export function hasilCatat(jenis, data, { ulang = false } = {}) {
  if (!data) return { status: 'gagal', galat: 'Jawaban server kosong' };
  if (jenis === 'presensi') {
    // kiriman ulang yang ternyata sudah tersimpan oleh akun yang sama (jawaban pertama hilang) = tertulis
    if (data.sudah && !(ulang && data.sendiri)) return { status: 'ganda', galat: 'Sudah hadir' };
    return { status: 'tertulis', galat: null };
  }
  if (data.usulan) {
    if (data.ganda) return { status: 'ganda', galat: 'Sudah diusulkan' };
    return { status: 'diusulkan', galat: `Menunggu pengesahan ${data.pengesah || 'musyrif kelas'}` };
  }
  if (data.ok === false) {
    if (data.konflik) return { status: 'konflik', galat: data.message || 'Ada izin pada tanggal itu' };
    return { status: 'ditolak', galat: data.message || 'Gagal tersimpan' };
  }
  if (data.ganda) return { status: 'ganda', galat: 'Sudah tercatat hari itu' };
  return { status: 'tertulis', galat: null };
}

/** Pasal/apresiasi wajib keterangan (cermin server: tampil_keterangan atau bidang Bahasa). */
export const wajibKet = (p) => !!p && (p.wajib_ket === true || String(p.bidang || '').toLowerCase() === 'bahasa');
export const labelKet = (p) => (String(p?.bidang || '').toLowerCase() === 'bahasa' ? 'Ucapan yang terdengar' : 'Keterangan');

/** Cari pasal: kosong → yang terakhir dipakai (urut terbaru); berisi → cocok kode atau semua kata nama. */
export function saringPasal(daftar, q, terakhir = [], maks = 12) {
  const t = String(q || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!t) return terakhir.map((k) => (daftar || []).find((p) => p.kode === k)).filter(Boolean).slice(0, 5);
  const kata = t.split(' ');
  return (daftar || []).filter((p) => {
    const kode = String(p.kode || '').toLowerCase(), n = String(p.nama || '').toLowerCase();
    return kode.startsWith(t) || kata.every((k) => n.includes(k) || kode === k);
  }).slice(0, maks);
}

/** Daftar "terakhir dipakai": kode terbaru di depan, tanpa ulang, paling banyak `maks`. */
export const ingatTerakhir = (daftar, kode, maks = 5) => [kode, ...(daftar || []).filter((k) => k !== kode)].slice(0, maks);

/** Tanggal pilihan (YYYY-MM-DD): hari ini dan `mundur` hari ke belakang. */
export function tanggalPilihan(hariIni, mundur = 2) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(hariIni || ''));
  if (!m) return [];
  const d0 = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  return Array.from({ length: mundur + 1 }, (_, i) => new Date(d0 - i * 86400000).toISOString().slice(0, 10));
}

/** Ringkasan sesi: baris dikelompokkan menurut status. */
export function ringkasSesi(baris) {
  const g = { tertulis: [], diusulkan: [], ganda: [], ditolak: [], belum: [] };
  for (const r of baris || []) {
    if (r.status === 'tertulis') g.tertulis.push(r);
    else if (r.status === 'diusulkan') g.diusulkan.push(r);
    else if (r.status === 'ganda') g.ganda.push(r);
    else if (r.status === 'ditolak') g.ditolak.push(r);
    else g.belum.push(r);
  }
  return g;
}

/** Sisa detik jendela batal (≥ 0, dibulatkan ke atas). */
export const sisaDetik = (batas, kini) => Math.max(0, Math.ceil((batas - kini) / 1000));

/** CSV rekap presensi (hasil presensi_rekap). Pemisah titik koma agar terbuka rapi di Excel berlokal Indonesia. */
export function csvPresensi(rekap) {
  // sel berawalan = + - @ diberi petik tunggal agar tidak dijalankan sebagai rumus saat dibuka di Excel
  const sel = (v) => { let t = String(v ?? ''); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return /[;"\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
  const jamWib = (t) => { if (!t) return ''; const d = new Date(new Date(t).getTime() + WIB_MS); return d.toISOString().slice(11, 16); };
  const a = rekap?.agenda || {};
  const baris = [['Agenda', a.nama || ''], ['Tanggal', a.tanggal || ''], ['Unit', a.unit || ''], [],
    ['Kelas', 'Nama', 'Status', 'Jam', 'Terlambat', 'Pencatat']];
  for (const k of rekap?.kelas || []) {
    for (const s of k.santri || []) {
      baris.push([k.kelas, s.nama, s.waktu ? 'Hadir' : 'Belum hadir', jamWib(s.waktu), s.waktu ? (s.terlambat ? 'Ya' : '') : '', s.pencatat || '']);
    }
  }
  return '\ufeff' + baris.map((b) => b.map(sel).join(';')).join('\r\n') + '\r\n';
}
