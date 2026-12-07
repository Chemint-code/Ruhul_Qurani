/* chemint · vite.config.mjs — Vite tahap 1 (v2.60)
 *
 * Prinsip: berkas sumber tetap bisa dibuka apa adanya (tanpa build).
 * Build hanya MEMADATKAN dan MENGGANTI jalur pustaka:
 *   · app.js, meja.js, panggung.js, showreel.js tetap skrip klasik dengan nama
 *     yang sama — dipadatkan Oxc (nama tingkat atas TIDAK diubah, karena
 *     onclick di HTML, pembungkus fungsi, dan Web Worker dari toString()
 *     bergantung padanya).
 *   · Tag CDN supabase-js & sweetalert2 → satu vendor.js swa-saji.
 *   · Chart.js & ECharts → potongan pustaka/*.js, dimuat app.js saat perlu.
 *   · sw.js: './vendor.js' ditambahkan ke INTI.
 *   · manifest.webmanifest TIDAK dipindah (start_url/scope relatif terhadapnya).
 *
 *   npm run bangun       → dist/      (yang diterbitkan)
 *   npm run bangun:uji   → dist-uji/  (Supabase diganti tiruan, untuk uji/)
 */
import { defineConfig, minify, build as bangunVite } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { ZXING_WASM_SHA256 } from 'barcode-detector/ponyfill';

const AKAR = path.dirname(new URL(import.meta.url).pathname);
const UJI = process.env.RQ_UJI === '1';
const KLASIK = ['app.js', 'meja.js', 'panggung.js', 'showreel.js', 'sidang.js', 'sarpras.js', 'penempatan.js', 'mentor.js', 'tamu.js'];   // v2.64: + sidang.js · v2.73: + sarpras.js · v2.76: + penempatan.js · v2.79: + mentor.js · v2.85.1: + tamu.js
const SALIN = ['templat-csv/templat-sarpras-butir.csv', 'templat-csv/templat-sarpras-lokasi.csv', 'templat-csv/templat-sarpras-standar.csv',
  'templat-csv/templat-sarpras-butir-umum.csv',   // v2.73: templat impor sarpras
  'manifest.webmanifest', 'favicon-64.png', 'icon-192.png', 'icon-512.png', 'icon-512-maskable.png', 'diagnosa.html',
  'ikon/fa-solid-subset.woff2', 'ikon/fa-regular-subset.woff2', 'ikon/fa-brands-subset.woff2'];
/* v2.62: gaya klasik — hanya komentar yang dibuang (bukan dipadatkan lightningcss:
   pemadat mengubah `max-width` menjadi sintaks rentang & warna menjadi oklab(), yang
   tidak dikenal Safari lama). Nama berkas tetap agar tercantum di INTI sw.js.
   Tag <link>-nya disembunyikan dari Vite (lihat GAYA_TAG). */
const GAYA = ['gaya.css', 'ikon/fa-subset.css'];
/* v2.85: mesin WASM pemindai disajikan sendiri (bukan jsDelivr). Build GAGAL bila
   isinya berbeda dari sidik yang ditanam barcode-detector (versi terkunci 3.2.5). */
const WASM_ZXING = { dari: 'node_modules/zxing-wasm/dist/reader/zxing_reader.wasm', ke: 'pustaka/zxing_reader.wasm' };
const GAYA_TAG = (f) => `<link rel="stylesheet" href="${f}">`;
const GAYA_PENANDA = (f) => `<!--RQ_GAYA:${f}-->`;
const TAG_CDN = (paket) => new RegExp(`<script defer src="https://cdn\\.jsdelivr\\.net/npm/${paket.replace(/[./]/g, '\\$&')}@[^"]+"></script>\\n?`);

/* v2.85: pindai.html dibangun bersama index.html (masukan kedua). */
const halamanPindai = (ctx) => /(^|\/)pindai\.html$/.test(ctx?.filename || ctx?.path || '');
function lindungiGaya(html) {
  for (const f of GAYA) {
    if (!html.includes(GAYA_TAG(f))) throw new Error(`[chemint] ${GAYA_TAG(f)} tidak ditemukan di halaman`);
    html = html.replace(GAYA_TAG(f), GAYA_PENANDA(f));
  }
  return html;
}

/** Buang komentar CSS di luar string; selebihnya byte demi byte sama. */
function buangKomentarCss(css) {
  let o = '', i = 0, q = null;
  while (i < css.length) {
    const c = css[i];
    if (q) { o += c; if (c === '\\') { o += css[i + 1] ?? ''; i += 2; continue; } if (c === q) q = null; i++; continue; }
    if (c === '"' || c === "'") { q = c; o += c; i++; continue; }
    if (c === '/' && css[i + 1] === '*') { const z = css.indexOf('*/', i + 2); i = z < 0 ? css.length : z + 2; continue; }
    o += c; i++;
  }
  return o.replace(/\n[ \t]*\n+/g, '\n');
}

function chemint() {
  return {
    name: 'chemint-tahap-1',
    enforce: 'pre',   // resolveId tiruan harus mendahului penyelesai modul bawaan Vite

    // Supabase tiruan untuk uji (hanya bangun:uji).
    resolveId(id) { if (UJI && id === '@supabase/supabase-js') return '\0supabase-tiruan'; },
    load(id) {
      if (id !== '\0supabase-tiruan') return;
      const { MOCK } = createRequire(import.meta.url)('./uji/mock.cjs');
      return MOCK + '\nexport const createClient = window.supabase.createClient;\n';
    },

    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        if (halamanPindai(ctx)) return lindungiGaya(html);   // v2.85: pindai.html — modul sendiri, tanpa tag CDN
        const sb = TAG_CDN('@supabase/supabase-js'), sw = TAG_CDN('sweetalert2');
        if (!sb.test(html) || !sw.test(html)) throw new Error('[chemint] tag CDN supabase-js/sweetalert2 tidak ditemukan di index.html');
        html = html.replace(sb, '<script type="module" src="./vite/vendor.js"></script>\n').replace(sw, '');
        html = lindungiGaya(html);
        if (TAG_CDN('chart.js').test(html)) this.warn?.('[chemint] tag CDN chart.js masih ada — dibiarkan (index.html lama).');
        // Lindungi manifest dari pemindahan ke assets/ (start_url & scope relatif terhadap berkasnya).
        return html.replace('<link rel="manifest" href="manifest.webmanifest">', '<link rel="manifest" href="__RQ_MANIFEST__">');
      }
    },

    async generateBundle() {
      // 1. Skrip klasik: padatkan, nama berkas tetap.
      for (const f of KLASIK) {
        const kode = fs.readFileSync(path.join(AKAR, f), 'utf8');
        const r = await minify(f, kode, { compress: true, mangle: { toplevel: false }, codegen: { removeWhitespace: true }, module: false, sourcemap: false });
        if (r.errors && r.errors.length) throw new Error(`[chemint] gagal memadatkan ${f}: ${JSON.stringify(r.errors).slice(0, 400)}`);
        this.emitFile({ type: 'asset', fileName: f, source: r.code });
      }
      // 1b. Gaya: buang komentar saja, nama berkas tetap.
      for (const f of GAYA) this.emitFile({ type: 'asset', fileName: f, source: buangKomentarCss(fs.readFileSync(path.join(AKAR, f), 'utf8')) });
      // 2. Berkas statis apa adanya.
      for (const f of SALIN) this.emitFile({ type: 'asset', fileName: f, source: fs.readFileSync(path.join(AKAR, f)) });
      // 2b. v2.85: WASM pemindai + cek sha256.
      const wasm = fs.readFileSync(path.join(AKAR, WASM_ZXING.dari));
      const sidik = createHash('sha256').update(wasm).digest('hex');
      if (sidik !== ZXING_WASM_SHA256) throw new Error(`[chemint] sha256 ${WASM_ZXING.dari} = ${sidik}, seharusnya ZXING_WASM_SHA256 ${ZXING_WASM_SHA256}`);
      this.emitFile({ type: 'asset', fileName: WASM_ZXING.ke, source: wasm });
      // 3. Service worker: vendor.js ikut INTI (cache-first, ganti hanya saat VERSI naik).
      const sw = fs.readFileSync(path.join(AKAR, 'sw.js'), 'utf8');
      const swBaru = sw.replace("  './app.js',\n", "  './app.js',\n  './vendor.js',        // v2.60: hasil Vite (supabase-js + sweetalert2)\n");
      if (swBaru === sw) throw new Error("[chemint] baris './app.js', di INTI sw.js tidak ditemukan");
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: swBaru });
    }
  };
}

/* v2.85: pindai.html dibangun TERPISAH sesudah build utama (closeBundle), agar supabase-js
   tidak menjadi potongan bersama: vendor.js & index.html tetap persis seperti sebelumnya.
   Hasil: pindai.html + pindai.js (+ pustaka/ponyfill-*.js dimuat saat perlu) di folder yang sama. */
function bangunPindai() {
  return {
    name: 'chemint-pindai',
    apply: 'build',
    async closeBundle() {
      if (process.env.RQ_DALAM_PINDAI) return;
      process.env.RQ_DALAM_PINDAI = '1';
      try {
        await bangunVite({
          configFile: false, root: AKAR, base: './', publicDir: false, logLevel: 'warn',
          plugins: [{
            name: 'chemint-pindai-html', enforce: 'pre',
            resolveId(id) { if (UJI && id === '@supabase/supabase-js') return '\0supabase-tiruan'; },
            load(id) {
              if (id !== '\0supabase-tiruan') return;
              const { MOCK } = createRequire(import.meta.url)('./uji/mock.cjs');
              return MOCK + '\nexport const createClient = window.supabase.createClient;\n';
            },
            transformIndexHtml: {
              order: 'pre', handler: (html) => lindungiGaya(html)
            }
          }, {
            name: 'chemint-pindai-periksa',
            transformIndexHtml: {
              order: 'post',
              handler(html) {
                for (const f of GAYA) html = html.replace(GAYA_PENANDA(f), GAYA_TAG(f));
                if (!/<script type="module"[^>]*src="\.\/pindai\.js"/.test(html)) throw new Error('[chemint] pindai.html hasil build tidak memuat ./pindai.js');
                return html;
              }
            }
          }],
          build: {
            outDir: UJI ? 'dist-uji' : 'dist', emptyOutDir: false, target: ['es2020', 'safari14'], modulePreload: false, reportCompressedSize: true,
            rolldownOptions: {
              input: { pindai: path.join(AKAR, 'pindai.html') },
              output: { entryFileNames: 'pindai.js', chunkFileNames: 'pustaka/[name]-[hash].js', assetFileNames: 'pustaka/[name]-[hash][extname]' }
            }
          }
        });
      } finally { delete process.env.RQ_DALAM_PINDAI; }
    }
  };
}

/* v2.87: beruntun.html dibangun TERPISAH juga (pola sama dengan pindai.html), sesudah build
   utama, sehingga vendor.js, index.html, pindai.html, dan pindai.js tidak berubah.
   Hasil: beruntun.html + beruntun.js (+ pustaka/ponyfill-*.js bersama bila perlu). */
function bangunBeruntun() {
  return {
    name: 'chemint-beruntun',
    apply: 'build',
    async closeBundle() {
      if (process.env.RQ_DALAM_PINDAI || process.env.RQ_DALAM_BERUNTUN) return;
      process.env.RQ_DALAM_BERUNTUN = '1';
      try {
        await bangunVite({
          configFile: false, root: AKAR, base: './', publicDir: false, logLevel: 'warn',
          plugins: [{
            name: 'chemint-beruntun-html', enforce: 'pre',
            resolveId(id) { if (UJI && id === '@supabase/supabase-js') return '\0supabase-tiruan'; },
            load(id) {
              if (id !== '\0supabase-tiruan') return;
              const { MOCK } = createRequire(import.meta.url)('./uji/mock.cjs');
              return MOCK + '\nexport const createClient = window.supabase.createClient;\n';
            },
            transformIndexHtml: { order: 'pre', handler: (html) => lindungiGaya(html) }
          }, {
            name: 'chemint-beruntun-periksa',
            transformIndexHtml: {
              order: 'post',
              handler(html) {
                for (const f of GAYA) html = html.replace(GAYA_PENANDA(f), GAYA_TAG(f));
                if (!/<script type="module"[^>]*src="\.\/beruntun\.js"/.test(html)) throw new Error('[chemint] beruntun.html hasil build tidak memuat ./beruntun.js');
                return html;
              }
            }
          }],
          build: {
            outDir: UJI ? 'dist-uji' : 'dist', emptyOutDir: false, target: ['es2020', 'safari14'], modulePreload: false, reportCompressedSize: true,
            rolldownOptions: {
              input: { beruntun: path.join(AKAR, 'beruntun.html') },
              output: { entryFileNames: 'beruntun.js', chunkFileNames: 'pustaka/[name]-[hash].js', assetFileNames: 'pustaka/[name]-[hash][extname]' }
            }
          }
        });
      } finally { delete process.env.RQ_DALAM_BERUNTUN; }
    }
  };
}

/* index.html sesudah Vite menyuntikkan vendor.js: kembalikan alamat manifest,
   pastikan rangkaian skrip lengkap dan berurutan. */
function periksaHtml() {
  return {
    name: 'chemint-periksa-html',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        for (const f of GAYA) html = html.replace(GAYA_PENANDA(f), GAYA_TAG(f));
        if (halamanPindai(ctx)) {
          if (!/<script type="module"[^>]*src="\.\/pindai\.js"/.test(html)) throw new Error('[chemint] pindai.html hasil build tidak memuat ./pindai.js');
          return html;
        }
        html = html.replace('__RQ_MANIFEST__', 'manifest.webmanifest');
        for (const wajib of ['src="./vendor.js"', 'src="app.js"', 'href="manifest.webmanifest"', ...GAYA.map(GAYA_TAG)])
          if (!html.includes(wajib)) throw new Error(`[chemint] index.html hasil build tidak memuat ${wajib}`);
        if (html.indexOf('src="./vendor.js"') > html.indexOf('src="app.js"')) throw new Error('[chemint] vendor.js harus mendahului app.js');
        return html;
      }
    }
  };
}

export default defineConfig({
  root: AKAR,
  base: './',
  publicDir: false,
  logLevel: 'info',
  plugins: [chemint(), periksaHtml(), bangunPindai(), bangunBeruntun()],   // v2.87: + beruntun.html
  build: {
    outDir: UJI ? 'dist-uji' : 'dist',
    emptyOutDir: true,
    target: ['es2020', 'safari14'],      // setara batas app.js (Safari ≥ 14.5)
    modulePreload: false,                // potongan pustaka hanya diunduh saat diminta
    reportCompressedSize: true,
    rolldownOptions: {
      output: {
        entryFileNames: 'vendor.js',
        chunkFileNames: (c) => `pustaka/${c.name === 'auto' ? 'chart' : c.name}-[hash].js`,   // chart.js/auto → chart-*.js
        assetFileNames: 'pustaka/[name]-[hash][extname]'
      }
    }
  }
});
