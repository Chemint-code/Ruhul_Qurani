#!/usr/bin/env node
/* pindai-rahasia.mjs — menyiapkan secret Edge Function pindai-kartu (v2.85).
 *
 *   node alat/pindai-rahasia.mjs            → pertama kali: buat PINDAI_RAHASIA + PIN + PINDAI_ASAL
 *   node alat/pindai-rahasia.mjs --pin      → ganti PIN saja (tiap semester / bila bocor)
 *
 * PIN diketik tersembunyi dan TIDAK pernah ditulis ke layar, berkas, atau riwayat.
 * Yang dikirim ke Supabase hanya "<garam>.<hmac>" dari PIN.
 * PINDAI_RAHASIA dibuat sekali saja: mengubahnya memutus semua tautan kartu.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const ASAL = 'https://chemint-code.github.io';
const hanyaPin = process.argv.includes('--pin');

function tanya(label) {
  return new Promise((ok) => {
    process.stdout.write(label);
    const masuk = process.stdin; let isi = '';
    masuk.setRawMode?.(true); masuk.resume(); masuk.setEncoding('utf8');
    const dengar = (c) => {
      for (const h of c) {
        if (h === '\r' || h === '\n') { masuk.setRawMode?.(false); masuk.pause(); masuk.off('data', dengar); process.stdout.write('\n'); return ok(isi); }
        if (h === '\u0003') process.exit(1);
        if (h === '\u007f') isi = isi.slice(0, -1); else isi += h;
      }
    };
    masuk.on('data', dengar);
  });
}

const pin = await tanya('PIN asatidz baru (6 digit, tidak tampil): ');
const ulang = await tanya('Ulangi PIN: ');
if (!/^\d{6}$/.test(pin) || pin !== ulang) { console.error('PIN harus 6 digit dan sama.'); process.exit(1); }
const garam = randomBytes(16).toString('hex');
const pinHmac = `${garam}.${createHmac('sha256', garam).update(pin).digest('hex')}`;
const pasang = [`PINDAI_PIN_HMAC=${pinHmac}`];
if (!hanyaPin) pasang.push(`PINDAI_RAHASIA=${randomBytes(32).toString('hex')}`, `PINDAI_ASAL=${ASAL}`);
execFileSync('supabase', ['secrets', 'set', ...pasang, '--project-ref', 'tuthhfdpcknocebliuhq'], { stdio: 'inherit' });
console.log(hanyaPin ? '✓ PIN diganti. Token perangkat lama gugur; asatidz memasukkan PIN baru sekali.' : '✓ Secret pindai-kartu terpasang.');
