/* pindai-inti.js — logika murni halaman Pindai Kartu (v2.85; v2.86 Tiga Pintu).
 *
 * Tanpa impor dan tanpa I/O: dipakai bersama oleh Edge Function pindai-kartu
 * (Deno) dan halaman pindai.html (peramban). Waktu selalu WIB (UTC+7, tanpa
 * musim panas), dihitung aritmetik agar tidak bergantung pada data zona.
 */

const WIB_MS = 7 * 3600 * 1000;
const KATEGORI = ['Ringan', 'Sedang', 'Berat'];

/** Deret angka 5–20 digit pertama dari isi QR, nol depan dibuang. null bila tak ada. */
export function kodeDariQr(teks) {
  const m = String(teks ?? '').match(/(?<!\d)\d{5,20}(?!\d)/);
  if (!m) return null;
  return m[0].replace(/^0+/, '') || null;
}

/** Jenis kunci menurut panjang deret angka asli (nol depan ikut dihitung). */
export function jenisKode(teks) {
  const m = String(teks ?? '').match(/(?<!\d)\d{5,20}(?!\d)/);
  const n = m ? m[0].length : 0;
  if (n === 12) return 'kartu';
  if (n === 9 || n === 10) return 'nisn';
  return 'induk';
}

export const hariWib = (kini) => new Date(kini.getTime() + WIB_MS).toISOString().slice(0, 10);
export const bulanWib = (kini) => hariWib(kini).slice(0, 7);

export function semesterWib(kini) {
  const [y, m] = hariWib(kini).split('-').map(Number);
  return m >= 7 ? { mulai: `${y}-07-01`, selesai: `${y}-12-31` } : { mulai: `${y}-01-01`, selesai: `${y}-06-30` };
}

/** Tanggal 'YYYY-MM-DD' digeser n hari (kalender murni). */
export function geserHari(tgl, n) {
  const d = new Date(tgl + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Tanggal laporan sah: hari ini WIB atau paling lama mundur 2 hari. */
export function tanggalBoleh(tgl, hariIni, mundur = 2) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(tgl || ''))) return false;
  return tgl <= hariIni && tgl >= geserHari(hariIni, -mundur);
}

const TIDAK_IZIN = { status: 'tidak', jenis: null, mulai: null, selesai: null, pemberi: null, alasan: null, id: null };

/** Izin aktif = status 'Pending' yang sudah mulai; 'lewat' bila tanggal selesai sudah terlewati. */
export function statusIzin(izin, hariIni) {
  const kandidat = (izin || [])
    .filter((r) => r.status_persetujuan === 'Pending' && r.tanggal_mulai && r.tanggal_mulai <= hariIni)
    .sort((a, b) => (a.tanggal_mulai < b.tanggal_mulai ? 1 : a.tanggal_mulai > b.tanggal_mulai ? -1 : 0));
  const r = kandidat[0];
  if (!r) return { ...TIDAK_IZIN };
  return {
    status: r.tanggal_selesai && r.tanggal_selesai < hariIni ? 'lewat' : 'aktif',
    jenis: r.jenis_izin ?? null, mulai: r.tanggal_mulai, selesai: r.tanggal_selesai ?? null,
    pemberi: r.pemberi_izin ?? null, alasan: r.alasan ?? null, id: r.id_izin ?? null
  };
}

const aktif = (r) => String(r.status || '').toLowerCase() === 'active';
const kategoriDari = (r, master) => r.kategori ?? master?.get(r.kode_pelanggaran)?.kategori;

/** Jumlah pelanggaran Active per kategori dalam [dari, sampai]. */
export function hitungKategori(plg, dari, sampai, master) {
  const n = { Ringan: 0, Sedang: 0, Berat: 0 };
  for (const r of plg || []) {
    if (!aktif(r) || r.tanggal < dari || r.tanggal > sampai) continue;
    const k = kategoriDari(r, master);
    if (KATEGORI.includes(k)) n[k]++;
  }
  return n;
}

/** Peraturan Active paling sering; bila seri, yang terakhir terjadi. */
export function peraturanDominan(plg, master) {
  const peta = new Map();
  for (const r of plg || []) {
    if (!aktif(r)) continue;
    const e = peta.get(r.kode_pelanggaran) || { kali: 0, akhir: '' };
    e.kali++; if (r.tanggal > e.akhir) e.akhir = r.tanggal;
    peta.set(r.kode_pelanggaran, e);
  }
  let pilih = null;
  for (const [kode, e] of peta) {
    if (!pilih || e.kali > pilih.kali || (e.kali === pilih.kali && e.akhir > pilih.akhir)) pilih = { kode, ...e };
  }
  return pilih ? { kode: pilih.kode, nama: master?.get(pilih.kode)?.nama ?? pilih.kode, kali: pilih.kali,
                   kategori: master?.get(pilih.kode)?.kategori ?? null } : null;
}

/** v2.86 · Pelanggaran Active terakhir (tanggal terbaru). */
export function pelanggaranTerbaru(plg, master) {
  let r = null;
  for (const x of plg || []) if (aktif(x) && (!r || x.tanggal > r.tanggal)) r = x;
  if (!r) return null;
  const m = master?.get(r.kode_pelanggaran);
  return { tanggal: r.tanggal, kode: r.kode_pelanggaran, nama: m?.nama ?? r.kode_pelanggaran, kategori: kategoriDari(r, master) ?? null };
}

/** v2.86 · Jumlah & poin pelanggaran Active dalam [dari, sampai] (poin dari master). */
export function skorPelanggaran(plg, dari, sampai, master) {
  let jumlah = 0, poin = 0;
  for (const r of plg || []) {
    if (!aktif(r) || r.tanggal < dari || r.tanggal > sampai) continue;
    jumlah++; poin += Number(master?.get(r.kode_pelanggaran)?.poin) || 0;
  }
  return { jumlah, poin };
}

/** v2.86 · Butir pelanggaran BERAT tidak pernah sampai ke tamu: kode & nama dikosongkan. */
export function samarkanBerat(x) {
  if (!x || x.kategori !== 'Berat') return x;
  return { ...x, kode: null, nama: null };
}

/** v2.86 · Ringkasan apresiasi (log_prestasi Active): bulan & semester, terbanyak, terbaru. */
export function ringkasPrestasi(pres, bulan, sem) {
  const pakai = (pres || []).filter(aktif);
  const dalam = (dari, sampai) => pakai.filter((r) => r.tanggal >= dari && r.tanggal <= sampai);
  const jp = (rs) => ({ jumlah: rs.length, poin: rs.reduce((a, r) => a + (Number(r.poin) || 0), 0) });
  const semR = dalam(sem.mulai, sem.selesai).sort(urutTurun);
  const peta = new Map();
  for (const r of semR) { const e = peta.get(r.judul) || { judul: r.judul, kali: 0 }; e.kali++; peta.set(r.judul, e); }
  let terbanyak = null;
  for (const e of peta.values()) if (!terbanyak || e.kali > terbanyak.kali) terbanyak = e;
  return {
    bulan: jp(dalam(bulan + '-01', bulan + '-31')), semester: jp(semR),
    terbanyak, terbaru: semR[0] ? { tanggal: semR[0].tanggal, judul: semR[0].judul } : null
  };
}

/** v2.86 · Hak akun pada santri yang dipindai — cermin RPC/RLS yang dipakai halaman pindai:
 *  izin      : hanya musyrif santri itu (peran Guru berkelas binaan) atau super admin
 *              (Guru BK, walas, dan peran lain tidak memberi izin, seperti chemint);
 *  catat     : catat_pelanggaran = boleh_tulis() dan (lihat_semua_kelas() atau kelas binaan);
 *              selain itu laporan lewat antrean pengesahan musyrif;
 *  apresiasi : kebijakan RLS log_prestasi_catat (Admin, Guru, Walas, Guru BK, Ustadz GEN-Z). */
const BOLEH_TULIS = ['Admin', 'Guru', 'Walas', 'Guru BK', 'Ustadz GEN-Z', 'Osis', 'Klinik'];
const LIHAT_SEMUA = ['Admin', 'Osis', 'Ustadz GEN-Z', 'Pimpinan', 'Guru Piket'];
const CATAT_APRESIASI = ['Admin', 'Guru', 'Walas', 'Guru BK', 'Ustadz GEN-Z'];
export function hakAkun(akun, kelas) {
  const role = akun?.role || '', binaan = Array.isArray(akun?.kelas_binaan) ? akun.kelas_binaan : [];
  const musyrif = role === 'Guru' && binaan.includes(kelas);
  return {
    musyrif,
    izin: musyrif || akun?.superAdmin === true,
    catat: BOLEH_TULIS.includes(role) && (LIHAT_SEMUA.includes(role) || binaan.includes(kelas)),
    apresiasi: CATAT_APRESIASI.includes(role)
  };
}

const urutTurun = (a, b) => (a.tanggal < b.tanggal ? 1 : a.tanggal > b.tanggal ? -1 : 0);

function susunDasar(b, tingkat) {
  const s = b.siswa;
  if (s.unit_gender === 'putri') return { dikenal: true, ditahan: true };
  const santri = { nama: s.nama_siswa, kelas: s.kelas, jenjang: s.jenjang ?? null, kamar: s.nomor_kamar ?? null, status: s.status_santri };
  if (s.status_santri !== 'Aktif') return { dikenal: true, tingkat, santri: { nama: santri.nama, kelas: santri.kelas, status: santri.status } };
  const hari = hariWib(b.kini), bulan = bulanWib(b.kini), sem = semesterWib(b.kini);
  const plgSem = (b.plg || []).filter((r) => r.tanggal >= sem.mulai && r.tanggal <= sem.selesai);
  const presSem = (b.prestasi || []).filter((r) => aktif(r) && r.tanggal >= sem.mulai && r.tanggal <= sem.selesai).sort(urutTurun);
  const izin = statusIzin(b.izin, hari);
  return {
    dikenal: true, tingkat, santri,
    musyrif: (b.musyrif || []).map((m) => ({ nama: m.nama, wa: m.wa ?? null })),
    izin, plgSem,
    pelanggaran: {
      bulan: hitungKategori(b.plg, bulan + '-01', bulan + '-31', b.master),
      semester: hitungKategori(b.plg, sem.mulai, sem.selesai, b.master),
      skor: { bulan: skorPelanggaran(b.plg, bulan + '-01', bulan + '-31', b.master), semester: skorPelanggaran(plgSem, sem.mulai, sem.selesai, b.master) },
      dominan: peraturanDominan(plgSem, b.master),
      terbaru: pelanggaranTerbaru(plgSem, b.master)
    },
    prestasi: { jumlah: presSem.length, judul: presSem.slice(0, 5).map((r) => r.judul), ...ringkasPrestasi(b.prestasi, bulan, sem) }
  };
}

/** JsonTamu: ringkasan tanpa nisn, alasan & id izin, rincian, maupun pembinaan.
 *  v2.86: butir (kode & nama) pelanggaran BERAT tidak pernah dikirim — hanya kategorinya. */
export function susunTamu(b) {
  const j = susunDasar(b, 'tamu');
  if (!j.izin) return j;
  const { plgSem, ...hasil } = j;
  const { alasan, id, ...izin } = j.izin;
  hasil.pelanggaran = { ...hasil.pelanggaran, dominan: samarkanBerat(hasil.pelanggaran.dominan), terbaru: samarkanBerat(hasil.pelanggaran.terbaru) };
  return { ...hasil, izin };
}

/** JsonAkun: JsonTamu + nisn, alasan izin, rincian pelanggaran (semester), prestasi (seluruh), pembinaan. */
export function susunAkun(b, { osis = false } = {}) {
  const j = susunDasar(b, 'akun');
  if (j.ditahan) return j;
  j.santri = { ...j.santri, nisn: b.siswa.nisn };
  if (!j.izin) return j;
  const { plgSem, ...hasil } = j;
  hasil.pelanggaran.rincian = plgSem.filter(aktif).sort(urutTurun).map((r) => {
    const m = b.master?.get(r.kode_pelanggaran) || {};
    return { tanggal: r.tanggal, kode: r.kode_pelanggaran, nama: m.nama ?? r.kode_pelanggaran, kategori: kategoriDari(r, b.master) ?? null,
             poin: m.poin ?? null, penindak: r.penindak ?? null, catatan: r.catatan ?? null };
  });
  hasil.prestasi.rincian = (b.prestasi || []).filter(aktif).sort(urutTurun)
    .map((r) => ({ tanggal: r.tanggal, judul: r.judul, kategori: r.kategori ?? null, poin: r.poin ?? null }));
  hasil.pembinaan = osis ? [] : (b.pembinaan || [])
    .map((r) => ({ tanggal: r.tanggal_pembinaan, kategori: r.kategori, tahap: r.pengulangan_ke, status: r.status_pembinaan }))
    .sort(urutTurun);
  // v2.86: riwayat izin semester (akun saja)
  const sem = semesterWib(b.kini);
  hasil.izinRiwayat = (b.izinSem || []).filter((r) => r.tanggal_mulai >= sem.mulai && r.tanggal_mulai <= sem.selesai)
    .sort((x, y) => (x.tanggal_mulai < y.tanggal_mulai ? 1 : x.tanggal_mulai > y.tanggal_mulai ? -1 : 0))
    .map((r) => ({ id: r.id_izin ?? null, jenis: r.jenis_izin ?? null, mulai: r.tanggal_mulai, selesai: r.tanggal_selesai ?? null,
                   status: r.status_persetujuan, alasan: r.alasan ?? null, pemberi: r.pemberi_izin ?? null }));
  return hasil;
}

/** Teks baku WA laporan tamu ke musyrif. */
export function pesanWa({ musyrif, santri, laporan, url }) {
  const l = laporan, apr = l.jenis === 'apresiasi';
  return [
    `Assalamu'alaikum ${musyrif}.`,
    apr ? 'Laporan apresiasi santri binaan antum:' : 'Laporan pelanggaran santri binaan antum:',
    `${santri.nama} · ${santri.kelas}`,
    apr ? `${l.kode_prestasi} · ${l.nama_prestasi} (+${l.poin} poin)` : `${l.kode_pelanggaran} · ${l.nama_pelanggaran} (${l.kategori})`,
    `${l.tanggal} · ${l.keterangan}`,
    `Pelapor: ${l.pelapor_nama} (${l.pelapor_peran})`,
    `Mohon disahkan di chemint: ${url}`
  ].join('\n');
}

/** Tautan wa.me dari nomor 08…/8…/62…/+62…; null bila nomor kosong. */
export function urlWa(no, teks) {
  let d = String(no ?? '').replace(/\D/g, '');
  if (!d) return null;
  if (d.startsWith('0')) d = '62' + d.slice(1);
  else if (d.startsWith('8')) d = '62' + d;
  return `https://wa.me/${d}` + (teks ? `?text=${encodeURIComponent(teks)}` : '');
}
