/**
 * ============================================================
 * TOKOKU — Frontend (JavaScript.html)
 * SPA: navigasi tanpa muat ulang, semua data lewat fetch() ke REST API Google Apps Script.
 * Perhitungan di layar hanya untuk tampilan cepat; angka resmi selalu dihitung server.
 * ============================================================
 */

// ════════════════════════════════════════════════════════
// BAGIAN 1: UTILITAS & PANGGILAN SERVER
// ════════════════════════════════════════════════════════
const $ = (s, r) => (r || document).querySelector(s);
const rp = n => 'Rp ' + Math.round(Number(n) || 0).toLocaleString('id-ID');
const num = n => Math.round(Number(n) || 0).toLocaleString('id-ID');
const esc = s => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtD = s => { const p = String(s).slice(0, 10).split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : s; };
const addDays = (iso, n) => { const p = iso.split('-'); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + n)).toISOString().slice(0, 10); };

const S = {
  token: null, user: null, perms: {}, isAdmin: false, settings: {}, headers: {}, barang: [], suplier: [], today: '',
  maxDiskon: 0, stokMinus: false, view: 'dashboard', q: '', cart: [], discType: 'pct', discVal: '', metode: 'tunai', pay: '',
  recv: { sup: '', nota: '', tanggal: '', rows: [] }, lap: { tab: 'jual', from: '', to: '', q: '', kasir: '', data: null },
  hppRange: { from: '', to: '' }, invQ: '', invF: '', dbQ: '', dbF: 'act', editId: '', log: { retur: [], rusak: [] }, users: [], promos: []
};

let busyN = 0;
function busy(d) { busyN = Math.max(0, busyN + d); $('#busy').hidden = busyN === 0; }

let toastT;
function toast(msg, type) {
  const t = $('#toast');
  t.textContent = msg; t.className = 'toast' + (type === 'bad' ? ' bad' : ''); t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 3200);
}

/** Panggil fungsi server lewat REST API (fetch). Token sesi otomatis disertakan.
 *  Resolve = data, reject = { handled: true }.
 *  Header text/plain wajib agar tidak memicu CORS preflight yang ditolak Apps Script. */
async function rpc(fn, args, ms) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms || 40000);
  try {
    const r = await fetch(GAS_URL, {
      method: 'POST', redirect: 'follow', signal: ctl.signal,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ fn: fn, args: args })
    });
    return await r.json();
  } finally { clearTimeout(timer); }
}
function call(fn, ...args) {
  const needsToken = fn !== 'apiLogin' && fn !== 'apiPublicInfo';
  busy(1);
  return rpc(fn, needsToken ? [S.token, ...args] : args).then(res => {
    busy(-1);
    if (res && res.success) { if (!WRITE_FREE.test(fn)) { for (const k in DC) delete DC[k]; schedulePrime(1200); } return res.data; }
    if (res && res.code === 'AUTH' && S.token) { endSession(res.message); }
    else toast((res && res.message) || 'Terjadi kesalahan.', 'bad');
    throw { handled: true, res };
  }, err => {
    busy(-1);
    const m = err && err.name === 'AbortError' ? 'Server terlalu lama menjawab. Coba lagi.' : 'Gagal terhubung ke server. Periksa koneksi internet.';
    toast(m, 'bad');
    throw { handled: true, res: { message: m } };
  });
}

/** Bungkus event handler async: error server sudah ditampilkan, error lain ditampilkan sebagai toast */
function safe(fn) {
  return async function (...a) {
    // Tombol yang menekan: nonaktifkan + tampilkan spinner agar terasa responsif dan tidak terkirim dua kali
    const ev = window.event, btn = ev && ev.currentTarget && ev.currentTarget.tagName === 'BUTTON' ? ev.currentTarget : null;
    if (btn) { if (btn.disabled) return; btn.disabled = true; btn.classList.add('ld'); }
    try { return await fn.apply(this, a); }
    catch (e) { if (!(e && e.handled)) { console.error(e); toast('Terjadi kesalahan: ' + (e && e.message ? e.message : e), 'bad'); } }
    finally { if (btn && btn.isConnected) { btn.disabled = false; btn.classList.remove('ld'); } }
  };
}

// ── Cache data tampilan (stale-while-revalidate): menu yang pernah dibuka tampil seketika,
//    lalu disegarkan diam-diam di latar belakang dan hanya digambar ulang bila datanya berubah ──
const DC = {}; let skipBg = false;
const WRITE_FREE = /^(apiDashboard|apiReport|apiHpp|apiPromoList|apiUsers|apiBootstrap|apiPublicInfo|apiStrukPdf)$/;
async function bgCall(fn, args) {
  const res = await rpc(fn, [S.token, ...args]);
  if (res && res.success) return res.data;
  if (res && res.code === 'AUTH' && S.token) endSession(res.message);
  throw { handled: true };
}
function callC(fn, ...args) {
  const k = fn + JSON.stringify(args), hit = DC[k], view = S.view;
  if (!hit) return call(fn, ...args).then(d => { DC[k] = { d: d, s: JSON.stringify(d) }; return d; });
  if (!skipBg) {
    bgCall(fn, args).then(d => {
      const j = JSON.stringify(d), changed = j !== hit.s;
      DC[k] = { d: d, s: j };
      if (changed && S.view === view && S.token) softRender();
    }).catch(() => {});
  }
  return Promise.resolve(hit.d);
}
/** Muat data menu berat lebih awal (diam-diam, satu per satu) agar saat menu dibuka datanya sudah siap */
let primeT = 0, primeRun = false;
function schedulePrime(ms) { clearTimeout(primeT); primeT = setTimeout(prime, ms || 600); }
async function prime() {
  if (primeRun || !S.token || !S.isAdmin) return;
  primeRun = true;
  const t = S.today, L = S.lap, H = S.hppRange;
  const jobs = [['apiDashboard', []], ['apiReport', [L.tab, L.from, L.to]], ['apiReport', ['terima', addDays(t, -30), t]], ['apiReport', ['retur', addDays(t, -30), t]], ['apiReport', ['rusak', addDays(t, -30), t]],
    ['apiHpp', [H.from, H.to]], ['apiPromoList', []]];
  if (S.user && S.user.peran === 'super') jobs.push(['apiUsers', []]);
  try {
    for (const j of jobs) {
      if (!S.token) break;
      const k = j[0] + JSON.stringify(j[1]);
      if (DC[k]) continue;
      try { const d = await bgCall(j[0], j[1]); DC[k] = { d: d, s: JSON.stringify(d) }; } catch (e) { /* lewati */ }
      await new Promise(r => setTimeout(r, 150));
    }
  } finally { primeRun = false; }
}
function softRender() {
  const ae = document.activeElement, typing = ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName);
  if (typing || $('#overlay').innerHTML.trim()) return;
  skipBg = true; render(true); skipBg = false;
}

// ── Tema cerah/gelap + latar warna (gradasi) ──
const PRESETS = [
  { id: 'hutan', nama: 'Hutan',
    t: { bg: '#f4f7ea', grad: 'linear-gradient(135deg,#f6f8ec 0%,#e3edcf 55%,#eef4dd 100%)', surface: '#fffdf6', soft: '#e5eed6', line: '#d9e2c9', band: '#a9c28a', accent: '#3b6a2a', on: '#ffffff', a: '#f6d98a', b: '#8fb66b', c: '#2f5a2a', tree: '#1f4220' },
    g: { bg: '#0e150c', grad: 'linear-gradient(160deg,#0e150c 0%,#16231a 55%,#101a12 100%)', surface: '#1a2517', soft: '#243320', line: '#2c3b27', band: '#3b5530', accent: '#8cc267', on: '#0e1b0a', a: '#c9a24f', b: '#3f6b35', c: '#16301a', tree: '#0c1a0d' } },
  { id: 'samudra', nama: 'Samudra',
    t: { bg: '#e8f4fb', grad: 'linear-gradient(135deg,#eaf6fc 0%,#d3eaf5 50%,#e2f4ef 100%)', surface: '#fbfeff', soft: '#d9ecf4', line: '#c6dfea', band: '#8fc3d6', accent: '#17607f', on: '#ffffff', a: '#bfe9f5', b: '#5fb0cc', c: '#17607f', tree: '#0f4259' },
    g: { bg: '#0a1822', grad: 'linear-gradient(160deg,#0a1822 0%,#0f2b36 55%,#0b2420 100%)', surface: '#12232d', soft: '#16303b', line: '#234350', band: '#2b5a6b', accent: '#6cc4e0', on: '#05212c', a: '#4f9fba', b: '#1f5f78', c: '#0f2f3f', tree: '#081d27' } },
  { id: 'senja', nama: 'Senja',
    t: { bg: '#fff1e6', grad: 'linear-gradient(135deg,#fff3e8 0%,#ffdfd0 50%,#fbd8e4 100%)', surface: '#fffaf6', soft: '#fde4d6', line: '#f3d2c2', band: '#e9a98f', accent: '#b5452a', on: '#ffffff', a: '#ffe3a3', b: '#f2a07b', c: '#b5452a', tree: '#6e2a1b' },
    g: { bg: '#1c100e', grad: 'linear-gradient(160deg,#1c100e 0%,#33191a 55%,#2a1730 100%)', surface: '#2a1a19', soft: '#3a2220', line: '#4a2c29', band: '#6b3a34', accent: '#ff9a76', on: '#2b0e08', a: '#e6a36a', b: '#9a4a3c', c: '#4a1f27', tree: '#2a1013' } },
  { id: 'lavender', nama: 'Lavender',
    t: { bg: '#f3eefe', grad: 'linear-gradient(135deg,#f5f0ff 0%,#e4dafb 50%,#f9e8f6 100%)', surface: '#fcfaff', soft: '#e8def9', line: '#dacdf2', band: '#b9a2e8', accent: '#5b3bb0', on: '#ffffff', a: '#f3dcff', b: '#a98ae6', c: '#4b2f96', tree: '#2f1d63' },
    g: { bg: '#110c1d', grad: 'linear-gradient(160deg,#110c1d 0%,#221637 55%,#2a1330 100%)', surface: '#1b1530', soft: '#2b2142', line: '#3a2e57', band: '#4b3a7a', accent: '#b69cff', on: '#170c33', a: '#9a7be0', b: '#5a3fa0', c: '#2a1b55', tree: '#150d33' } },
  { id: 'madu', nama: 'Madu Emas',
    t: { bg: '#fdf6e3', grad: 'linear-gradient(135deg,#fef8e8 0%,#f8e8bf 50%,#fbeed3 100%)', surface: '#fffcf3', soft: '#f6e7c0', line: '#ead9a8', band: '#e0bb62', accent: '#8a5a00', on: '#ffffff', a: '#fff0b8', b: '#e8b84e', c: '#8a5a00', tree: '#5a3a00' },
    g: { bg: '#17120a', grad: 'linear-gradient(160deg,#17120a 0%,#2a2010 55%,#241a0c 100%)', surface: '#241c10', soft: '#33281a', line: '#44361f', band: '#6b5226', accent: '#f0c15a', on: '#261a00', a: '#d9a93e', b: '#8a6420', c: '#3d2c0f', tree: '#21170a' } },
  { id: 'mawar', nama: 'Mawar',
    t: { bg: '#fff0f3', grad: 'linear-gradient(135deg,#fff1f4 0%,#fddde5 50%,#f8e6f2 100%)', surface: '#fffafb', soft: '#fbdbe4', line: '#f2c8d4', band: '#ee9ab3', accent: '#b01e4f', on: '#ffffff', a: '#ffe0ea', b: '#e87a9f', c: '#9a1b45', tree: '#5f1030' },
    g: { bg: '#1b0d13', grad: 'linear-gradient(160deg,#1b0d13 0%,#34162a 55%,#2a1020 100%)', surface: '#2a1520', soft: '#3a1d2b', line: '#4d2a3c', band: '#7a3454', accent: '#ff8fb0', on: '#2e0615', a: '#d9708f', b: '#8a2f55', c: '#3d1630', tree: '#250c1c' } },
  { id: 'mint', nama: 'Mint Segar',
    t: { bg: '#e9fbf4', grad: 'linear-gradient(135deg,#ebfcf5 0%,#d0f3e4 50%,#e2f6ee 100%)', surface: '#f8fffc', soft: '#d2f1e3', line: '#bfe6d3', band: '#7fd1b0', accent: '#0b7a5a', on: '#ffffff', a: '#d9fff0', b: '#5fcaa4', c: '#0b6a4d', tree: '#064a35' },
    g: { bg: '#08181a', grad: 'linear-gradient(160deg,#08181a 0%,#0c2a2a 55%,#0a2420 100%)', surface: '#0f2a29', soft: '#123432', line: '#1c4a45', band: '#1f6a5c', accent: '#5ee0b6', on: '#03231a', a: '#3fb98f', b: '#17705b', c: '#0b3a35', tree: '#062722' } },
  { id: 'arang', nama: 'Arang',
    t: { bg: '#f1f3f6', grad: 'linear-gradient(135deg,#f4f6f9 0%,#e0e5ec 50%,#eceef3 100%)', surface: '#fbfcfd', soft: '#e2e6ee', line: '#d3d9e3', band: '#9aa7bd', accent: '#2f3b52', on: '#ffffff', a: '#e5ebf5', b: '#8a9bb8', c: '#2f3b52', tree: '#1c2538' },
    g: { bg: '#0b0e14', grad: 'linear-gradient(160deg,#0b0e14 0%,#151b27 55%,#10131c 100%)', surface: '#131925', soft: '#1c2434', line: '#2a3347', band: '#3a4866', accent: '#9db4ff', on: '#0a1330', a: '#6f86c9', b: '#34426b', c: '#182036', tree: '#0d1322' } }
];
const BGVARS = { '--bg': 'bg', '--bg-grad': 'grad', '--surface': 'surface', '--soft': 'soft', '--line': 'line', '--band': 'band', '--accent': 'accent', '--on-accent': 'on', '--hero-a': 'a', '--hero-b': 'b', '--hero-c': 'c', '--tree': 'tree' };
const effTheme = () => document.documentElement.getAttribute('data-theme') || (window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
function readBgId() { try { return localStorage.getItem('tokoku-bg') || 'hutan'; } catch (e) { return 'hutan'; } }
function applyBg() {
  const r = document.documentElement, p = PRESETS.filter(x => x.id === readBgId())[0] || PRESETS[0];
  const d = effTheme() === 'dark' ? p.g : p.t;
  Object.keys(BGVARS).forEach(k => r.style.setProperty(k, d[BGVARS[k]]));
  const m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute('content', d.accent);
}
function toggleTheme() {
  const r = document.documentElement;
  const nx = effTheme() === 'dark' ? 'light' : 'dark';
  r.setAttribute('data-theme', nx);
  try { localStorage.setItem('tokoku-theme', nx); } catch (e) { /* penyimpanan tidak tersedia */ }
  applyBg(); refreshBgCard();
}
try { const th = localStorage.getItem('tokoku-theme'); if (th) document.documentElement.setAttribute('data-theme', th); } catch (e) { /* abaikan */ }
applyBg();
if (window.matchMedia) { try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { applyBg(); refreshBgCard(); }); } catch (e) { /* abaikan */ } }
function setBg(id) {
  try { localStorage.setItem('tokoku-bg', id); } catch (e) { /* abaikan */ }
  applyBg(); refreshBgCard();
  const p = PRESETS.filter(x => x.id === id)[0]; if (p) toast('Latar "' + p.nama + '" dipakai.');
}
function refreshBgCard() { const c = readBgId(); document.querySelectorAll('.bgp').forEach(b => { const on = b.dataset.id === c; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }); }
function bgCard() {
  const c = readBgId();
  return '<div class="card" style="grid-column:1/-1"><h3>' + ico('palet') + ' Latar &amp; warna</h3><p style="color:var(--muted);margin:4px 0 12px">Pilih gaya warna favorit. Setiap gaya punya versi terang dan gelap, dan mengikuti tombol tema di pojok atas. Pilihan tersimpan di perangkat ini.</p>' +
    '<div class="bgps">' + PRESETS.map(p => '<button type="button" class="bgp' + (p.id === c ? ' on' : '') + '" data-id="' + p.id + '" aria-pressed="' + (p.id === c) + '" onclick="setBg(\'' + p.id + '\')">' +
      '<span class="pv"><i style="background:' + p.t.grad + '"></i><i style="background:' + p.g.grad + '"></i><u style="background:' + p.t.accent + '"></u></span><b>' + p.nama + '</b></button>').join('') + '</div></div>';
}

// ── Modal sederhana (tanpa alert/confirm bawaan browser) ──
function openModal(html, wide) {
  $('#overlay').innerHTML = '<div class="modal" onclick="if(event.target===this)closeModal()"><div class="sheet' + (wide ? ' wide' : '') + '" role="dialog" aria-modal="true">' + html + '</div></div>';
}
function closeModal() { $('#overlay').innerHTML = ''; }
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
function confirmBox(msg, onYes) {
  window.__yes = onYes;
  openModal('<h3>Konfirmasi</h3><p>' + esc(msg) + '</p><div class="row"><button class="btn alt" onclick="closeModal()">Batal</button><button class="btn" onclick="closeModal();window.__yes()">Ya, lanjutkan</button></div>');
}
function showPhoto(url) {
  openModal('<h3>Pratinjau foto</h3><img class="big" src="' + esc(url) + '" alt="Foto"><div class="row" style="margin-top:14px"><button class="btn alt" onclick="closeModal()">Tutup</button><a class="btn" style="text-align:center;text-decoration:none" href="' + esc(url) + '" target="_blank" rel="noopener">Unduh</a></div>');
}
const thumb = u => u ? '<button class="thumb" data-u="' + esc(u) + '" onclick="showPhoto(this.dataset.u)" aria-label="Lihat foto"><img src="' + esc(u) + '" alt=""></button>' : '-';

// ── Barcode: gambar (EAN-13 atau Code 128) dan pemilih barang lewat scan atau nama ──
function ean13ok(c) {
  if (!/^\d{13}$/.test(c)) return false;
  let s = 0; for (let i = 0; i < 12; i++) s += +c[i] * (i % 2 ? 3 : 1);
  return (10 - s % 10) % 10 === +c[12];
}
function drawBarcode(svg, code) {
  if (typeof JsBarcode !== 'function') return false;
  try {
    JsBarcode(svg, code, { format: ean13ok(code) ? 'EAN13' : 'CODE128', height: 70, width: 2, fontSize: 14, margin: 10, displayValue: true, background: '#ffffff', lineColor: '#000000' });
    return true;
  } catch (e) { return false; }
}
function showBarcode(id) {
  const b = bid(id);
  openModal('<h3>Barcode barang</h3><div style="background:#fff;border-radius:14px;padding:10px;text-align:center;color:#000" id="bcBox"><div style="font-weight:700">' + esc(b.nama) + '</div><svg id="bcSvg" style="max-width:100%"></svg><div>' + rp(b.harga_normal) + '</div></div>' +
    '<p id="bcNote" style="color:var(--muted);font-size:12px;margin:8px 0 0"></p><div class="row" style="margin-top:12px"><button class="btn alt" onclick="closeModal()">Tutup</button><button class="btn" onclick="printLabel()">Cetak label</button></div>');
  if (!drawBarcode($('#bcSvg'), b.kode)) { $('#bcSvg').outerHTML = '<div style="font:700 22px monospace;letter-spacing:2px;padding:14px">' + esc(b.kode) + '</div>'; $('#bcNote').textContent = 'Gambar garis barcode tidak dapat dimuat, kode tetap bisa diketik atau di-scan dari kemasan.'; }
  else $('#bcNote').textContent = (ean13ok(b.kode) ? 'Format EAN-13' : 'Format Code 128') + '. Bisa dibaca scanner USB atau Bluetooth.';
}
function printLabel() {
  const html = $('#bcBox').outerHTML;
  const f = document.createElement('iframe');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(f);
  const d = f.contentWindow.document;
  d.open(); d.write('<html><head><title>Label</title><style>body{font-family:sans-serif;margin:8px}</style></head><body>' + html + '</body></html>'); d.close();
  setTimeout(() => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { toast('Cetak belum tersedia di tampilan ini.', 'bad'); } setTimeout(() => f.remove(), 3000); }, 300);
}

/** Pemilih barang: ketik nama, ketik/scan barcode, lalu Enter. Dipakai di semua menu yang memilih barang. */
const PK = {};
function pickerHtml(id, cb, only) {
  PK[id] = { val: '', cb: cb || null, only: only || null, hi: 0 };
  return '<div class="pick"><input class="in" id="pk_' + id + '" placeholder="Scan barcode atau ketik nama barang" autocomplete="off" inputmode="search" oninput="pickSearch(\'' + id + '\')" onfocus="pickSearch(\'' + id + '\')" onkeydown="pickKey(event,\'' + id + '\')" aria-label="Cari barang"><div class="pl" id="pl_' + id + '" hidden></div><div class="pi" id="pi_' + id + '">Belum ada barang dipilih</div></div>';
}
function pickMatches(id) {
  const q = $('#pk_' + id).value.trim().toLowerCase(), o = PK[id];
  return S.barang.filter(b => b.aktif && (!o.only || o.only(b)) && (!q || b.nama.toLowerCase().includes(q) || b.kode.toLowerCase().includes(q))).slice(0, 8);
}
function pickInfo(id) {
  const b = PK[id].val ? bid(PK[id].val) : null, el = $('#pi_' + id);
  if (el) el.textContent = b ? 'Barcode ' + b.kode + ' · stok ' + b.stok + ' ' + b.satuan + ' · ' + rp(b.harga_jual) : 'Belum ada barang dipilih';
}
function pickSearch(id) {
  const o = PK[id]; o.val = ''; o.hi = 0; pickInfo(id);
  const m = pickMatches(id), l = $('#pl_' + id);
  l.innerHTML = m.length ? m.map((b, i) => '<button type="button" class="' + (i === 0 ? 'on' : '') + '" onclick="pickChoose(\'' + id + '\',\'' + b.id + '\')"><span>' + esc(b.nama) + '</span><small>' + esc(b.kode) + '</small></button>').join('') : '<div class="pi" style="padding:10px 14px">Barang tidak ditemukan</div>';
  l.hidden = false;
}
function pickChoose(id, bidv) {
  const b = bid(bidv), o = PK[id];
  o.val = bidv; $('#pk_' + id).value = b.nama + ' · ' + b.kode; $('#pl_' + id).hidden = true; pickInfo(id);
  if (o.cb) o.cb(bidv);
}
function pickKey(e, id) {
  const l = $('#pl_' + id), btns = [...l.querySelectorAll('button')], o = PK[id];
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault(); if (l.hidden) { pickSearch(id); return; }
    o.hi = (o.hi + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % Math.max(1, btns.length);
    btns.forEach((x, i) => x.classList.toggle('on', i === o.hi));
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const q = e.target.value.trim(), exact = S.barang.filter(b => b.aktif && b.kode === q && (!o.only || o.only(b)))[0];
    if (exact) { pickChoose(id, exact.id); return; }
    const m = pickMatches(id);
    if (m.length) pickChoose(id, m[Math.min(o.hi, m.length - 1)].id); else toast('Barang tidak ditemukan.', 'bad');
  } else if (e.key === 'Escape') l.hidden = true;
}
function pickVal(id) { const v = PK[id] && PK[id].val; if (!v) toast('Pilih barang dulu: scan barcode atau ketik nama.', 'bad'); return v || ''; }
document.addEventListener('click', e => { if (!e.target.closest || !e.target.closest('.pick')) document.querySelectorAll('.pl').forEach(l => { l.hidden = true; }); });

// ── Foto opsional: diperkecil di perangkat sebelum diunggah ──
function readImage(file) {
  return new Promise((resolve, reject) => {
    if (!/^image\//.test(file.type)) { reject(new Error('Pilih file gambar.')); return; }
    const fr = new FileReader();
    fr.onerror = () => reject(new Error('Gagal membaca file.'));
    fr.onload = () => {
      const img = new Image();
      img.onload = () => {
        const sc = Math.min(1, 1000 / Math.max(img.width, img.height));
        const c = document.createElement('canvas'); c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        const d = c.toDataURL('image/jpeg', 0.82);
        resolve({ base64: d.split(',')[1], name: file.name.replace(/\.\w+$/, '') + '.jpg', mime: 'image/jpeg' });
      };
      img.onerror = () => reject(new Error('File gambar tidak valid.'));
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}
async function uploadFrom(inputId, kind) {
  const el = $('#' + inputId);
  const f = el && el.files && el.files[0];
  if (!f) return '';
  const im = await readImage(f);
  const r = await call('apiUpload', im.base64, im.name, im.mime, kind);
  return r.url;
}

// ════════════════════════════════════════════════════════
// BAGIAN 2: SESI, MASUK, KELUAR
// ════════════════════════════════════════════════════════
function getToken() { try { return sessionStorage.getItem('tokoku-token'); } catch (e) { return null; } }
function saveToken(t) { try { if (t) sessionStorage.setItem('tokoku-token', t); else sessionStorage.removeItem('tokoku-token'); } catch (e) { /* abaikan */ } }

function setBrand(name, logo) {
  S.settings.appName = name || 'TOKOKU';
  document.title = S.settings.appName;
  ['#brandName', '#loginName'].forEach(s => { $(s).textContent = S.settings.appName; });
  [['#brandLogo'], ['#loginLogo']].forEach(a => { const el = $(a[0]); if (logo) { el.src = logo; el.hidden = false; } else el.hidden = true; });
}

function storeBoot(d) { try { sessionStorage.setItem('tokoku-boot', JSON.stringify(d)); } catch (e) { /* abaikan */ } }
function readBoot() { try { return JSON.parse(sessionStorage.getItem('tokoku-boot') || 'null'); } catch (e) { return null; } }
function cacheBrand(name, logo) { try { localStorage.setItem('tokoku-brand', JSON.stringify({ n: name, l: logo || '' })); } catch (e) { /* abaikan */ } }
function readBrand() { try { return JSON.parse(localStorage.getItem('tokoku-brand') || 'null'); } catch (e) { return null; } }

async function loadBootstrap() { applyBoot(await call('apiBootstrap')); }
function applyBoot(d) {
  storeBoot(d); cacheBrand(d.settings.appName, d.settings.logoUrl);
  S.user = d.user; S.perms = d.perms; S.isAdmin = d.isAdmin; S.settings = d.settings; S.barang = d.barang; S.suplier = d.suplier;
  S.today = d.today; S.maxDiskon = d.maxDiskon; S.stokMinus = d.stokMinus;
  S.headers = {}; d.headers.forEach(h => { S.headers[h.kode] = h; });
  S.lap.from = S.lap.from || addDays(S.today, -6); S.lap.to = S.lap.to || S.today;
  S.hppRange.from = S.hppRange.from || addDays(S.today, -6); S.hppRange.to = S.hppRange.to || S.today;
  S.recv.tanggal = S.recv.tanggal || S.today; S.recv.sup = S.recv.sup || (S.suplier[0] ? S.suplier[0].id : '');
  setBrand(S.settings.appName, S.settings.logoUrl);
}

const PERAN = { super: 'Super Admin', admin: 'Admin', staff: 'Staff' };
function showApp() {
  $('#login').hidden = true; $('#app').hidden = false; $('#boot').hidden = true;
  $('#userChip').textContent = S.user.nama + ' · ' + PERAN[S.user.peran];
  const first = ['dashboard', 'kasir', 'terima', 'retur', 'rusak', 'inventori', 'pengaturan'].filter(allowed)[0];
  S.view = allowed(S.view) ? S.view : first;
  buildNav(); render(); schedulePrime(800);
}
function showLogin() {
  $('#app').hidden = true; $('#login').hidden = false; $('#boot').hidden = true; $('#overlay').innerHTML = '';
  $('#lp').value = '';
}
/** Bersihkan data milik pengguna sebelumnya agar tidak bocor ke akun berikutnya di perangkat yang sama */
function resetState() {
  S.cart = []; S.discVal = ''; S.pay = ''; S.metode = 'tunai'; S.q = ''; S.editId = ''; S.users = []; S.promos = [];
  S.log = { retur: [], rusak: [] }; S.recv = { sup: '', nota: '', tanggal: '', rows: [] };
  S.lap = { tab: 'jual', from: '', to: '', q: '', kasir: '', data: null }; S.hppRange = { from: '', to: '' }; S.invQ = ''; S.invF = ''; S.dbQ = ''; S.dbF = 'act';
}
function endSession(msg) {
  S.token = null; saveToken(null); resetState(); showLogin();
  if (msg) { const e = $('#loginErr'); e.textContent = msg; e.hidden = false; }
}

const doLogin = e => {
  e.preventDefault();
  safe(async () => {
    const btn = $('#loginBtn'); btn.disabled = true; btn.textContent = 'Memeriksa…'; $('#loginErr').hidden = true;
    try {
      const r = await call('apiLogin', $('#lu').value, $('#lp').value);
      S.token = r.token; saveToken(r.token);
      if (r.boot) applyBoot(r.boot); else await loadBootstrap();
      showApp();
    } catch (err) {
      const m = err && err.res && err.res.message; if (m) { const el = $('#loginErr'); el.textContent = m; el.hidden = false; }
      throw err;
    } finally { btn.disabled = false; btn.textContent = 'Masuk'; }
  })();
  return false;
};
/** Keluar seketika di layar; sesi di server dihapus di latar belakang tanpa ditunggu */
function doLogout() {
  const t = S.token;
  S.token = null; saveToken(null); try { sessionStorage.removeItem('tokoku-boot'); } catch (e) { /* abaikan */ }
  resetState(); closeModal && closeModal(); showLogin();
  if (t) rpc('apiLogout', [t], 10000).catch(() => {});
}

/** Tunggu janji paling lama ms milidetik; lewat dari itu dianggap gagal agar layar tidak menggantung */
function withTimeout(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej({ timeout: true }), ms))]);
}
function bootProblem(msg) {
  const el = $('#loginErr'); if (!el) return;
  el.textContent = msg; el.hidden = false;
}
async function boot() {
  // 1) Tampilkan merek tersimpan seketika (tanpa menunggu server)
  const br = readBrand(); if (br) setBrand(br.n, br.l);
  const t = getToken();
  const cached = t ? readBoot() : null;
  if (t && cached) {
    // 2) Muat ulang halaman: tampilkan aplikasi dari data tersimpan, lalu segarkan di latar belakang
    S.token = t; applyBootLocal(cached); showApp();
    refreshInBackground();
    return;
  }
  // 3) Belum login: layar masuk langsung muncul; info nama aplikasi menyusul bila belum ada
  showLogin();
  if (!br) call('apiPublicInfo').then(info => { setBrand(info.appName, info.logoUrl); cacheBrand(info.appName, info.logoUrl); }).catch(() => {});
  if (t) { // token ada tetapi data tersimpan tidak ada: pulihkan sesi diam-diam
    S.token = t;
    withTimeout(loadBootstrap(), 20000).then(() => showApp()).catch(() => { S.token = null; saveToken(null); });
  }
}
function applyBootLocal(d) {
  S.user = d.user; S.perms = d.perms; S.isAdmin = d.isAdmin; S.settings = d.settings; S.barang = d.barang; S.suplier = d.suplier;
  S.today = d.today; S.maxDiskon = d.maxDiskon; S.stokMinus = d.stokMinus;
  S.headers = {}; d.headers.forEach(h => { S.headers[h.kode] = h; });
  S.lap.from = S.lap.from || addDays(S.today, -6); S.lap.to = S.lap.to || S.today;
  S.hppRange.from = S.hppRange.from || addDays(S.today, -6); S.hppRange.to = S.hppRange.to || S.today;
  S.recv.tanggal = S.recv.tanggal || S.today; S.recv.sup = S.recv.sup || (S.suplier[0] ? S.suplier[0].id : '');
  setBrand(S.settings.appName, S.settings.logoUrl);
}
/** Segarkan data barang/pengaturan tanpa mengganggu pekerjaan yang sedang berjalan (keranjang tetap aman) */
let lastRefresh = 0, refreshing = false;
async function refreshInBackground(force) {
  if (!S.token || refreshing || (!force && Date.now() - lastRefresh < 20000)) return;
  refreshing = true;
  try {
    const d = await call('apiBootstrap');
    if (!S.token) return;
    storeBoot(d); cacheBrand(d.settings.appName, d.settings.logoUrl);
    const roleChanged = S.user && (d.user.peran !== S.user.peran || JSON.stringify(d.perms) !== JSON.stringify(S.perms));
    applyBootLocal(d);
    lastRefresh = Date.now();
    const ae = document.activeElement, typing = ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName);
    if (roleChanged) showApp();
    else if (!typing && !$('#overlay').innerHTML.trim() && /^(dashboard|inventori|kasir|promo)$/.test(S.view)) render();
  } catch (e) { /* sesi berakhir sudah ditangani oleh call() */ }
  finally { refreshing = false; }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshInBackground(); });
setInterval(() => { if (!document.hidden && S.token) refreshInBackground(true); }, 45000);   // juga mendeteksi bila akun dipakai di perangkat lain
// Galat tak terduga saat memuat: tampilkan layar masuk beserta pesannya, bukan layar memuat selamanya
window.addEventListener('error', ev => {
  const b = document.getElementById('boot');
  if (b && !b.hidden) { try { showLogin(); bootProblem('Terjadi galat saat memuat: ' + (ev.message || 'tidak diketahui')); } catch (e) { /* abaikan */ } }
});

// ════════════════════════════════════════════════════════
// BAGIAN 3: NAVIGASI SPA
// ════════════════════════════════════════════════════════
// ── Ikon (SVG garis, gaya seragam) ──
const ICONS = {
  dashboard: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
  kasir: '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
  terima: '<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
  retur: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  rusak: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  inventori: '<path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
  database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/>',
  promo: '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/>',
  laporan: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
  hpp: '<rect width="16" height="20" x="4" y="2" rx="2"/><line x1="8" x2="16" y1="6" y2="6"/><path d="M16 10h.01M12 10h.01M8 10h.01M12 14h.01M8 14h.01M12 18h.01M8 18h.01"/><line x1="16" x2="16" y1="14" y2="18"/>',
  pengaturan: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  pensil: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  hapus: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>',
  aktif: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="m9 12 2 2 4-4"/>',
  barcode: '<path d="M3 5v14M8 5v14M12 5v14M17 5v14M21 5v14"/>',
  tambah: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  cari: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  palet: '<circle cx="13.5" cy="6.5" r=".6" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".6" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".6" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".6" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/>'
};
const ico = (k, cls) => '<svg class="ic' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" aria-hidden="true">' + (ICONS[k] || '') + '</svg>';

const NAV = [['dashboard', 'Dashboard', 'D'], ['kasir', 'Kasir', 'K'], ['terima', 'Terima', 'T'], ['retur', 'Retur', 'R'], ['rusak', 'Rusak', 'X'],
  ['inventori', 'Inventori', 'I'], ['database', 'Database', 'B'], ['promo', 'Promo', 'P'], ['laporan', 'Laporan', 'L'], ['hpp', 'HPP', 'H'], ['pengaturan', 'Atur', 'A']];

function allowed(k) {
  if (k === 'kasir') return S.perms.kasir;
  if (k === 'terima') return S.perms.terima_barang;
  if (k === 'retur') return S.perms.retur;
  if (k === 'rusak') return S.perms.rusak;
  if (k === 'inventori') return S.isAdmin || S.perms.lihat_stok;
  if (k === 'pengaturan') return true;
  return S.isAdmin;
}
function buildNav() {
  $('#nav').innerHTML = NAV.filter(n => allowed(n[0])).map(n =>
    '<button class="' + (S.view === n[0] ? 'on' : '') + '" onclick="go(\'' + n[0] + '\')" aria-label="' + n[1] + '"><i>' + ico(n[0]) + '</i><span>' + n[1] + '</span></button>').join('');
}
function go(v) { if (!allowed(v)) return; S.view = v; buildNav(); render(); window.scrollTo({ top: 0 }); }

function head(k) {
  const h = S.headers[k] || { judul: k, subjudul: '' };
  return '<div class="pagehead"><span class="phi">' + ico(k) + '</span><div><h2>' + esc(h.judul) + '</h2><p>' + esc(h.subjudul) + '</p></div></div>';
}

let renderId = 0;
async function render(soft) {
  const my = ++renderId, main = $('#main');
  // Skeleton hanya muncul bila data belum siap setelah 120 md; menu berdata lokal/cache tampil tanpa kedip
  const sk = setTimeout(() => { if (my === renderId) main.innerHTML = '<div class="skel"><i></i><i></i><i></i></div>'; }, 120);
  try {
    const html = await VIEWS[S.view]();
    clearTimeout(sk);
    if (my !== renderId) return;
    const y = soft ? window.scrollY : 0;
    main.innerHTML = html;
    if (soft) window.scrollTo({ top: y }); else { main.classList.remove('fx'); void main.offsetWidth; main.classList.add('fx'); }
    if (AFTER[S.view]) AFTER[S.view]();
  } catch (e) {
    clearTimeout(sk);
    if (my !== renderId) return;
    if (!(e && e.handled)) console.error(e);
    $('#main').innerHTML = '<div class="card empty">Data belum bisa dimuat.<br><br><button class="btn" onclick="render()">Coba lagi</button></div>';
  }
}

const bid = id => S.barang.filter(b => b.id === id)[0];
const optBarang = (sel, only) => S.barang.filter(b => b.aktif && (!only || only(b))).map(b => '<option value="' + b.id + '"' + (b.id === sel ? ' selected' : '') + '>' + esc(b.nama) + '</option>').join('');
const stokPill = b => b.stok <= 0 ? '<span class="pill out">Habis</span>' : b.stok <= b.stok_min ? '<span class="pill low">Menipis</span>' : '<span class="pill ok">Aman</span>';
const VIEWS = {}, AFTER = {};

// ════════════════════════════════════════════════════════
// BAGIAN 4: DASHBOARD
// ════════════════════════════════════════════════════════
const TREES = '<svg viewBox="0 0 800 84" preserveAspectRatio="none" aria-hidden="true"><path d="M0 84V58l30-34 28 36 26-44 30 46 32-30 34 40 30-52 28 50 36-34 30 44 34-48 30 54 30-40 30 36 36-52 30 54 30-34 30 40 28-46 30 48 30-30 36 38V84z" fill="var(--tree)"/><path d="M0 84V70l60-14 80 14 90-12 100 14 110-10 120 12 100-12 140 10V84z" fill="var(--surface)"/></svg>';

function chartOmzet(seri) {
  const mx = Math.max.apply(null, seri.map(x => Math.max(x.omzet, x.laba, 0)));
  const step = 200000, top = Math.max(step, Math.ceil(mx / step) * step);
  const W = 560, H = 230, L = 52, B = 28, pw = W - L - 8, ph = H - B - 10, bw = pw / seri.length;
  let g = '';
  for (let i = 0; i <= 4; i++) {
    const y = 10 + ph - ph * i / 4;
    g += '<line x1="' + L + '" x2="' + (W - 8) + '" y1="' + y + '" y2="' + y + '" stroke="var(--line)"/><text x="' + (L - 6) + '" y="' + (y + 4) + '" text-anchor="end">' + Math.round(top * i / 4 / 1000) + 'rb</text>';
  }
  seri.forEach((x, i) => {
    const h = Math.max(0, ph * x.omzet / top), lh = Math.max(0, ph * x.laba / top), cx = L + i * bw + bw / 2;
    g += '<rect x="' + (cx - bw * .32) + '" y="' + (10 + ph - h) + '" width="' + (bw * .64) + '" height="' + h + '" rx="8" fill="var(--accent)"/>' +
      '<rect x="' + (cx - bw * .32) + '" y="' + (10 + ph - lh) + '" width="' + (bw * .64) + '" height="' + lh + '" rx="8" fill="var(--band)"/>' +
      '<text x="' + cx + '" y="' + (H - 8) + '" text-anchor="middle">' + x.tanggal.slice(8) + '/' + x.tanggal.slice(5, 7) + '</text>';
  });
  return '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Grafik omzet dan laba 7 hari terakhir">' + g + '</svg>';
}

VIEWS.dashboard = async () => {
  const d = await callC('apiDashboard');
  const m2 = d.terlaris[0] ? d.terlaris[0].qty : 1;
  return '<section class="hero"><h1>Warung tercatat rapi, laba terpantau</h1><p>Semua penjualan, barang masuk, retur, dan barang rusak masuk ke satu tempat.</p>' + TREES + '</section>' +
    '<form class="search float" onsubmit="return dashSearch(event)"><input id="gs" placeholder="Cari barang, lalu buka di Kasir…" aria-label="Cari barang"><button class="btn" type="submit">Cari</button></form>' +
    head('dashboard') +
    '<div class="grid g5"><div class="card kpi"><small>Omzet hari ini</small><b>' + rp(d.hari.omzet_bersih) + '</b></div>' +
    '<div class="card kpi"><small>Transaksi</small><b>' + d.hari.transaksi + '</b></div>' +
    '<div class="card kpi"><small>Laba kotor hari ini</small><b>' + rp(d.hari.laba_kotor) + '</b></div>' +
    '<div class="card kpi warnk"><small>Stok menipis atau habis</small><b>' + d.menipis.length + '</b></div>' +
    '<div class="card kpi warnk"><small>Kerugian barang rusak bulan ini</small><b>' + rp(d.rusak_bulan) + '</b></div></div>' +
    '<div class="grid g2" style="margin-top:14px"><div class="card"><h3>Omzet dan laba 7 hari</h3>' + chartOmzet(d.seri) +
    '<div style="display:flex;gap:14px;font-size:12px;color:var(--muted)"><span><b style="color:var(--accent)">&#9632;</b> Omzet</span><span><b style="color:var(--band)">&#9632;</b> Laba kotor</span></div></div>' +
    '<div class="card"><h3>Barang terlaris 30 hari</h3>' + (d.terlaris.map(x => '<div class="bar"><span>' + esc(x.nama) + '</span><span><i style="width:' + (x.qty / m2 * 100) + '%"></i></span><span>' + x.qty + '</span></div>').join('') || '<div class="empty">Belum ada penjualan</div>') + '</div></div>' +
    '<div class="insight" style="margin-top:14px"><h3>Analisis otomatis</h3><ul>' + (d.insights.map(i => '<li>' + esc(i) + '</li>').join('') || '<li>Belum cukup data untuk dianalisis.</li>') + '</ul></div>' +
    '<div class="grid g2" style="margin-top:14px"><div class="card"><h3>Perlu dipesan</h3>' +
    (d.menipis.length ? d.menipis.map(i => '<div class="sw"><span>' + esc(i.nama) + '</span><span>' + i.stok + ' ' + esc(i.satuan) + ' ' + (i.stok <= 0 ? '<span class="pill out">Habis</span>' : '<span class="pill low">Menipis</span>') + '</span></div>').join('') : '<div class="empty">Semua stok aman</div>') + '</div>' +
    '<div class="card"><h3>Transaksi terakhir</h3>' + (d.terakhir.map(s => '<div class="sw"><span>' + esc(s.no) + ' <small style="color:var(--muted)">' + esc(s.waktu.slice(11, 16)) + ' · ' + esc(s.kasir) + '</small></span><b>' + rp(s.total) + '</b></div>').join('') || '<div class="empty">Belum ada transaksi</div>') + '</div></div>';
};
function dashSearch(e) { e.preventDefault(); S.q = ($('#gs').value || '').trim(); go(allowed('kasir') ? 'kasir' : 'inventori'); if (!allowed('kasir')) S.invQ = S.q; return false; }

// ════════════════════════════════════════════════════════
// BAGIAN 5: KASIR
// ════════════════════════════════════════════════════════
/** Hasil pencarian: daftar produk TIDAK ditampilkan sampai kasir mengetik nama atau scan barcode. */
function prodCards() {
  const q = S.q.trim().toLowerCase();
  if (!q) return '';
  const list = S.barang.filter(b => b.aktif && (b.nama.toLowerCase().includes(q) || b.kode.toLowerCase().includes(q)));
  if (!list.length) return '<div class="empty" style="padding:10px 0">Barang tidak ditemukan</div>';
  return list.slice(0, 10).map(b => {
    const stokTxt = (S.isAdmin || S.perms.lihat_stok) ? 'Stok ' + b.stok + ' ' + esc(b.satuan) : (b.stok > 0 ? 'Tersedia' : 'Habis');
    const off = b.stok <= 0 && !S.stokMinus;
    return '<button class="rrow" onclick="pickProd(\'' + b.id + '\')" ' + (off ? 'disabled' : '') + '><span class="ph">' + (b.foto_url ? '<img src="' + esc(b.foto_url) + '" alt="">' : esc(b.nama.charAt(0))) + '</span>' +
      '<span class="bd"><b>' + esc(b.nama) + '</b><small>' + esc(b.kode) + ' · ' + stokTxt + '</small></span>' +
      '<span class="pr">' + (b.promo ? '<s>' + rp(b.harga_normal) + '</s> ' : '') + rp(b.harga_jual) + (b.promo ? ' <span class="pill promo">Promo</span>' : '') + '</span>' +
      '<span class="add" aria-hidden="true">' + ico('tambah') + '</span></button>';
  }).join('') + (list.length > 10 ? '<div class="empty" style="padding:8px 0;font-size:12.5px">+' + (list.length - 10) + ' barang lain — ketik lebih spesifik</div>' : '');
}
function showRes() { const el = $('#prods'); if (!el) return; const h = prodCards(); el.innerHTML = h; el.hidden = !h; }
function pickProd(id) { addCart(id); S.q = ''; const k = $('#ks'); if (k) { k.value = ''; k.focus(); } showRes(); }

function cartCalc() {
  let sub = 0, ld = 0;
  S.cart.forEach(l => { const b = bid(l.id); sub += b.harga_jual * l.qty; ld += Math.min(Number(l.disc) || 0, b.harga_jual * l.qty); });
  const base = sub - ld, dv = Number(S.discVal) || 0;
  let d = S.discType === 'pct' ? Math.round(base * Math.min(dv, 100) / 100) : Math.min(dv, base);
  if (!S.perms.beri_diskon) d = 0;
  const over = S.perms.beri_diskon && S.discType === 'pct' && dv > S.maxDiskon;
  return { sub: sub, lineDisc: ld, disc: d, total: base - d, over: over };
}

/** Daftar belanja customer (fokus utama layar kasir) */
function linesHtml() {
  const rows = S.cart.map(l => {
    const b = bid(l.id), canD = !!S.perms.beri_diskon;
    return '<div class="cartline"><div><b>' + esc(b.nama) + '</b><br><small style="color:var(--muted)">' + rp(b.harga_jual) + ' x ' + l.qty + '</small></div><b id="lt_' + l.id + '">' + rp(b.harga_jual * l.qty - (Number(l.disc) || 0)) + '</b>' +
      '<div class="qty"><button onclick="qtyCart(\'' + l.id + '\',-1)" aria-label="Kurangi">-</button><span>' + l.qty + '</span><button onclick="qtyCart(\'' + l.id + '\',1)" aria-label="Tambah">+</button>' +
      (canD ? '<input class="in s" type="number" min="0" placeholder="Potongan Rp" value="' + (l.disc || '') + '" style="width:110px" oninput="lineDisc(\'' + l.id + '\',this.value)" aria-label="Potongan ' + esc(b.nama) + '">' : '') +
      '</div><div style="text-align:right"><button class="btn bad sm ibn" title="Hapus dari daftar" onclick="qtyCart(\'' + l.id + '\',-9999)">' + ico('hapus') + '<span class="sr">Hapus</span></button></div></div>';
  }).join('');
  const n = S.cart.reduce((a, l) => a + l.qty, 0);
  return '<h3>' + ico('kasir') + ' Daftar belanja' + (n ? ' <span class="pill ok" style="vertical-align:2px">' + n + ' item</span>' : '') + '</h3>' +
    (rows || '<div class="kempty">' + ico('cari') + '<b>Belum ada barang</b><span>Ketik nama atau scan barcode di kotak pencarian untuk menambah belanjaan.</span></div>');
}
const overNote = c => c.over ? '<div class="note" style="margin-top:8px">Diskon maksimal ' + S.maxDiskon + '% untuk akun Anda.</div>' : '';
/** Saat mengetik nominal/diskon: ubah angka-angka saja, kolom isian TIDAK dibuat ulang sehingga kursor tidak loncat */
function updSum() {
  const c = cartCalc(), tunai = S.metode === 'tunai', pay = tunai ? Number(S.pay) || 0 : c.total, set = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
  set('s_sub', rp(c.sub)); set('s_ld', '- ' + rp(c.lineDisc)); set('s_disc', '- ' + rp(c.disc)); set('s_tot', rp(c.total));
  set('s_kem', pay >= c.total && c.total > 0 ? rp(pay - c.total) : '-');
  const o = document.getElementById('s_over'); if (o) o.innerHTML = overNote(c);
  const b = document.getElementById('s_btn'); if (b) b.disabled = !(c.total > 0 && pay >= c.total && !c.over);
}
function sumHtml() {
  const c = cartCalc(), canD = !!S.perms.beri_diskon, tunai = S.metode === 'tunai';
  const pay = tunai ? Number(S.pay) || 0 : c.total;
  return '<h3>' + ico('hpp') + ' Pembayaran</h3><div class="row" style="margin-top:10px"><label class="f">Diskon customer<select class="sel" onchange="S.discType=this.value;upd()" ' + (canD ? '' : 'disabled') + '><option value="pct"' + (S.discType === 'pct' ? ' selected' : '') + '>Persen (%)</option><option value="nom"' + (S.discType === 'nom' ? ' selected' : '') + '>Nominal (Rp)</option></select></label>' +
    '<label class="f">Jumlah<input class="in" id="dv" type="number" min="0" value="' + esc(S.discVal) + '" oninput="S.discVal=this.value;updSum()" ' + (canD ? '' : 'disabled') + '></label></div>' +
    (canD ? '' : '<div class="note" style="margin-top:8px">Diskon dinonaktifkan oleh Super Admin untuk akun ini.</div>') +
    '<div id="s_over">' + overNote(c) + '</div>' +
    '<div class="sum"><div><span>Subtotal</span><span id="s_sub">' + rp(c.sub) + '</span></div><div><span>Potongan item</span><span id="s_ld">- ' + rp(c.lineDisc) + '</span></div><div><span>Diskon</span><span id="s_disc">- ' + rp(c.disc) + '</span></div><div class="tot"><span>Total</span><span id="s_tot">' + rp(c.total) + '</span></div></div>' +
    '<div class="row" style="margin-top:10px"><label class="f">Pembayaran<select class="sel" onchange="S.metode=this.value;upd()"><option value="tunai"' + (tunai ? ' selected' : '') + '>Tunai</option><option value="qris"' + (S.metode === 'qris' ? ' selected' : '') + '>QRIS</option><option value="transfer"' + (S.metode === 'transfer' ? ' selected' : '') + '>Transfer</option></select></label>' +
    '<label class="f">Uang diterima<input class="in" id="py" type="number" min="0" value="' + (tunai ? esc(S.pay) : c.total) + '" ' + (tunai ? '' : 'disabled') + ' placeholder="0" oninput="S.pay=this.value;updSum()"></label></div>' +
    '<div class="sum"><div><span>Kembalian</span><b id="s_kem">' + (pay >= c.total && c.total > 0 ? rp(pay - c.total) : '-') + '</b></div></div>' +
    '<div class="row" style="margin-top:12px"><button class="btn alt" onclick="clearCart()">Kosongkan</button><button class="btn" id="s_btn" onclick="checkout()" ' + (c.total > 0 && pay >= c.total && !c.over ? '' : 'disabled') + '>Bayar &amp; Struk</button></div>';
}
VIEWS.kasir = () => head('kasir') + '<div class="search" style="margin-bottom:10px"><input id="ks" value="' + esc(S.q) + '" placeholder="Ketik nama barang atau scan barcode, lalu Enter" aria-label="Cari barang" autocomplete="off" oninput="S.q=this.value;showRes()" onkeydown="kasirKey(event)"></div>' +
  '<div class="card res" id="prods"' + (S.q.trim() ? '' : ' hidden') + '>' + prodCards() + '</div>' +
  '<div class="pos"><section class="card" id="lines">' + linesHtml() + '</section><aside class="card" id="cart">' + sumHtml() + '</aside></div>';

/** Scanner barcode bekerja seperti keyboard: kode diketik lalu Enter. Cocok persis dengan barcode, barang langsung masuk keranjang. */
function kasirKey(e) {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const q = S.q.trim(); if (!q) return;
  const ql = q.toLowerCase(), act = S.barang.filter(b => b.aktif);
  const exact = act.filter(b => b.kode === q)[0], found = act.filter(b => b.nama.toLowerCase().includes(ql) || b.kode.toLowerCase().includes(ql));
  const b = exact || (found.length === 1 ? found[0] : null);
  if (!b) { toast(found.length ? 'Ada ' + found.length + ' barang cocok, pilih dari daftar.' : 'Barcode atau nama tidak ditemukan.', 'bad'); return; }
  addCart(b.id); S.q = ''; e.target.value = ''; showRes(); e.target.focus();
}
AFTER.kasir = () => { if (window.matchMedia && matchMedia('(pointer:fine)').matches && $('#ks')) $('#ks').focus(); };

function upd() {
  const L = $('#lines'); if (L) L.innerHTML = linesHtml();
  const ae = document.activeElement, keep = ae && (ae.id === 'py' || ae.id === 'dv') ? ae.id : '';
  if (keep) { updSum(); return; }   // sedang mengetik di kolom ringkasan: jangan ganti kolomnya
  $('#cart').innerHTML = sumHtml();
}
function addCart(id) {
  const b = bid(id), l = S.cart.filter(x => x.id === id)[0];
  if (l) { if (!S.stokMinus && l.qty >= b.stok) { toast('Stok ' + b.nama + ' hanya ' + b.stok, 'bad'); return; } l.qty++; }
  else S.cart.push({ id: id, qty: 1, disc: 0 });
  upd();
}
function qtyCart(id, d) {
  const l = S.cart.filter(x => x.id === id)[0], b = bid(id);
  l.qty += d;
  if (!S.stokMinus && l.qty > b.stok) { l.qty = b.stok; toast('Stok ' + b.nama + ' hanya ' + b.stok, 'bad'); }
  if (l.qty <= 0) S.cart = S.cart.filter(x => x.id !== id);
  upd();
}
function lineDisc(id, v) {
  const l = S.cart.filter(x => x.id === id)[0]; l.disc = v;
  const t = document.getElementById('lt_' + id), b = bid(id); if (t) t.textContent = rp(b.harga_jual * l.qty - (Number(v) || 0));
  updSum();   // hanya angka ringkasan; kolom isian tidak dirender ulang agar fokus ketik tetap
}
function clearCart() { S.cart = []; S.discVal = ''; S.pay = ''; S.metode = 'tunai'; render(); }

const checkout = safe(async () => {
  const c = cartCalc();
  const r = await call('apiCheckout', S.cart.map(l => ({ id: l.id, qty: l.qty, diskon: Number(l.disc) || 0 })),
    { diskonTipe: S.discType, diskonNilai: Number(S.discVal) || 0, bayar: S.metode === 'tunai' ? Number(S.pay) : c.total, metode: S.metode });
  S.barang = r.barang; S.cart = []; S.discVal = ''; S.pay = ''; S.metode = 'tunai';
  if (r.warn && r.warn.length) toast('Perhatian: harga jual di bawah HPP untuk ' + r.warn.join(', '));
  render(); showStruk(r.sale, r.lines);
});

function strukInner(s, lines) {
  return '<div style="text-align:center"><b style="font:800 18px var(--font-d)">' + esc(S.settings.appName) + '</b><br>' + esc(S.settings.alamat || '') + '<br>' + esc(s.waktu) + ' | ' + esc(s.no) + '<br>Kasir: ' + esc(s.kasir) + '</div><hr>' +
    lines.map(l => '<div>' + esc(l.nama) + '</div><div class="l"><span>' + l.qty + ' x ' + rp(l.harga) + '</span><span>' + rp(l.qty * l.harga) + '</span></div>' + (l.diskon ? '<div class="l"><span>Potongan</span><span>-' + rp(l.diskon) + '</span></div>' : '')).join('') +
    '<hr><div class="l"><span>Diskon total</span><span>-' + rp(s.diskon) + '</span></div><div class="l"><b>Total</b><b>' + rp(s.total) + '</b></div><div class="l"><span>Bayar (' + esc(s.metode) + ')</span><span>' + rp(s.bayar) + '</span></div><div class="l"><span>Kembali</span><span>' + rp(s.kembali) + '</span></div><hr><div style="text-align:center">' + esc(S.settings.footer || '') + '</div>';
}
function showStruk(s, lines) {
  window.__sale = s;
  openModal('<div class="struk" id="strukBox">' + strukInner(s, lines) + '</div><div class="row" style="margin-top:14px"><button class="btn alt" onclick="printStruk()">Cetak</button><button class="btn alt" id="pdfBtn" onclick="strukPdf()">PDF</button><button class="btn" onclick="closeModal()">Selesai</button></div>' +
    '<div id="pdfOut"></div><p style="color:var(--muted);font-size:12px;margin:10px 0 0">Struk bersifat opsional. Boleh ditutup tanpa dicetak.</p>');
}
function printStruk() {
  const html = $('#strukBox').outerHTML;
  const f = document.createElement('iframe');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(f);
  const d = f.contentWindow.document;
  d.open(); d.write('<html><head><title>Struk</title><style>body{font-family:monospace;font-size:12px;width:280px;margin:0}.l{display:flex;justify-content:space-between;gap:8px}hr{border:0;border-top:1px dashed #000}</style></head><body>' + html + '</body></html>'); d.close();
  setTimeout(() => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { toast('Cetak belum tersedia di tampilan ini.', 'bad'); } setTimeout(() => f.remove(), 3000); }, 300);
}
const strukPdf = safe(async () => {
  const r = await call('apiStrukPdf', window.__sale.id);
  $('#pdfOut').innerHTML = '<p><a href="' + esc(r.url) + '" target="_blank" rel="noopener">Buka ' + esc(r.nama) + '</a></p>';
});

// ════════════════════════════════════════════════════════
// BAGIAN 6: TERIMA BARANG SUPLIER
// ════════════════════════════════════════════════════════
VIEWS.terima = async () => {
  const R = S.recv;
  const tot = R.rows.reduce((a, r) => a + r.qty * r.cost, 0);
  let hist = '';
  if (S.isAdmin) {
    const h = await callC('apiReport', 'terima', addDays(S.today, -30), S.today);
    hist = '<div class="card" style="margin-top:14px"><h3>Penerimaan 30 hari terakhir</h3>' +
      tableHtml([['tanggal', 'Tanggal', 'd'], ['suplier', 'Suplier'], ['no_nota', 'Nota'], ['total', 'Total', 'rp'], ['foto_url', 'Foto', 'img']], h.rows.slice(0, 8), false, 'terima') + '</div>';
  }
  return head('terima') + '<div class="card"><div class="row"><label class="f">Suplier<select class="sel" onchange="S.recv.sup=this.value">' + S.suplier.map(s => '<option value="' + s.id + '"' + (R.sup === s.id ? ' selected' : '') + '>' + esc(s.nama) + '</option>').join('') + '</select></label>' +
    '<label class="f">No. nota<input class="in" value="' + esc(R.nota) + '" placeholder="mis. SR-2301" oninput="S.recv.nota=this.value"></label>' +
    '<label class="f">Tanggal<input class="in" type="date" value="' + R.tanggal + '" onchange="S.recv.tanggal=this.value"></label>' +
    '<label class="f">Foto nota (opsional)<input class="in" id="rf" type="file" accept="image/*"></label></div>' +
    '<h3 style="margin-top:16px">Barang diterima</h3><div class="row"><label class="f">Barang (scan barcode atau nama)' + pickerHtml('ri', () => { const q = $('#rq'); if (q) { q.focus(); q.select(); } }) + '</label><label class="f">Jumlah<input class="in" id="rq" type="number" min="1" value="10"></label><label class="f">Harga beli (Rp)<input class="in" id="rc" type="number" min="0" placeholder="0"></label><button class="btn fit" onclick="addRecv()">Tambah</button></div>' +
    '<div class="tw" style="margin-top:12px"><table><thead><tr><th>Barang</th><th class="r">Jumlah</th><th class="r">Harga beli</th><th class="r">Subtotal</th><th></th></tr></thead><tbody>' +
    (R.rows.length ? R.rows.map((r, i) => '<tr><td>' + esc(bid(r.id).nama) + '</td><td class="r">' + r.qty + '</td><td class="r">' + rp(r.cost) + '</td><td class="r">' + rp(r.qty * r.cost) + '</td><td><button class="btn bad sm" onclick="S.recv.rows.splice(' + i + ',1);render()">Hapus</button></td></tr>').join('') : '<tr><td colspan="5" class="empty">Belum ada barang</td></tr>') +
    '</tbody><tfoot><tr><td colspan="3">Total</td><td class="r">' + rp(tot) + '</td><td></td></tr></tfoot></table></div>' +
    '<div class="row" style="margin-top:12px"><div style="flex:1 1 200px;color:var(--muted)">HPP dihitung ulang dengan rata-rata tertimbang saat disimpan.</div><button class="btn fit" onclick="saveRecv()" ' + (R.rows.length ? '' : 'disabled') + '>Simpan penerimaan</button></div></div>' + hist;
};
function addRecv() {
  const id = pickVal('ri'); if (!id) return;
  const q = +$('#rq').value, c = +$('#rc').value;
  if (!(q > 0) || !(c > 0)) { toast('Isi jumlah dan harga beli.', 'bad'); return; }
  S.recv.rows.push({ id: id, qty: q, cost: c });
  render().then(() => { const el = $('#pk_ri'); if (el) el.focus(); });
}
const saveRecv = safe(async () => {
  const R = S.recv, foto = await uploadFrom('rf', 'nota');
  const r = await call('apiReceive', { id_suplier: R.sup, no_nota: R.nota, tanggal: R.tanggal, foto_url: foto, items: R.rows });
  S.barang = r.barang; S.recv = { sup: R.sup, nota: '', tanggal: S.today, rows: [] };
  toast('Penerimaan tersimpan: ' + rp(r.total) + '. Stok dan HPP diperbarui.'); render();
});

// ════════════════════════════════════════════════════════
// BAGIAN 7: RETUR & BARANG RUSAK
// ════════════════════════════════════════════════════════
async function histBlock(tab, cols) {
  if (S.isAdmin) {
    const h = await callC('apiReport', tab, addDays(S.today, -30), S.today);
    return tableHtml(cols, h.rows, false, tab);
  }
  const rows = S.log[tab];
  return rows.length ? tableHtml(cols, rows, false) : '<div class="empty">Catatan yang Anda buat sesi ini akan tampil di sini.</div>';
}
VIEWS.retur = async () => head('retur') + '<div class="card"><div class="row"><label class="f">Jenis retur<select class="sel" id="tj" onchange="$(\'#tl\').hidden=this.value!==\'customer\'"><option value="suplier">Retur ke suplier</option><option value="customer">Retur dari customer</option></select></label>' +
  '<label class="f">Barang (scan barcode atau nama)' + pickerHtml('ti', () => { const q = $('#tq'); if (q) { q.focus(); q.select(); } }) + '</label><label class="f">Jumlah<input class="in" id="tq" type="number" min="1" value="1"></label><label class="f">Alasan<input class="in" id="ta" placeholder="mis. kemasan rusak"></label>' +
  '<label class="f">Foto bukti (opsional)<input class="in" id="tf" type="file" accept="image/*"></label></div>' +
  '<label class="sw" id="tl" hidden><span>Barang layak dijual lagi (stok bertambah)</span><input type="checkbox" id="tk" checked></label>' +
  '<p style="color:var(--muted);margin:10px 0">Retur ke suplier mengurangi stok. Retur dari customer menambah stok bila barang layak jual.</p><button class="btn" onclick="saveRetur()">Simpan retur</button></div>' +
  '<div class="card" style="margin-top:14px"><h3>' + (S.isAdmin ? 'Riwayat retur 30 hari' : 'Retur sesi ini') + '</h3>' + await histBlock('retur', COLS.retur) + '</div>';
const saveRetur = safe(async () => {
  const id = pickVal('ti'); if (!id) return;
  const foto = await uploadFrom('tf', 'retur'), j = $('#tj').value, q = +$('#tq').value, a = $('#ta').value;
  const r = await call('apiRetur', { jenis: j, id: id, qty: q, alasan: a, layak: $('#tk').checked, foto_url: foto });
  S.barang = r.barang;
  S.log.retur.unshift({ tanggal: S.today, jenis: j === 'suplier' ? 'Retur ke suplier' : 'Retur dari customer', nama: bid(id).nama, qty: q, nilai: r.nilai, alasan: a, foto_url: foto });
  toast('Retur tersimpan.'); render();
});

function rusakPreview() {
  const b = PK.xi && PK.xi.val ? bid(PK.xi.val) : null, q = +$('#xq').value || 0;
  if (!b) { $('#xp').textContent = 'Scan barcode atau ketik nama barang untuk melihat stok dan perkiraan kerugian.'; return; }
  const loss = (b.hpp || 0) * q;
  $('#xp').innerHTML = 'Stok sekarang <b>' + b.stok + ' ' + esc(b.satuan) + '</b>, sesudah dicatat <b>' + Math.max(0, b.stok - q) + '</b>.' +
    (S.isAdmin ? ' Perkiraan kerugian (HPP ' + rp(b.hpp) + ' x ' + q + ') <b>' + rp(loss) + '</b>' : '') + (q > b.stok ? ' <span class="pill out">Melebihi stok</span>' : '');
}
VIEWS.rusak = async () => head('rusak') + '<div class="card"><div class="row"><label class="f">Barang (scan barcode atau nama)' + pickerHtml('xi', () => { rusakPreview(); const q = $('#xq'); if (q) { q.focus(); q.select(); } }) + '</label>' +
  '<label class="f">Jumlah<input class="in" id="xq" type="number" min="1" value="1" oninput="rusakPreview()"></label>' +
  '<label class="f">Penyebab<select class="sel" id="xc"><option>Rusak</option><option>Pecah</option><option>Kedaluwarsa</option><option>Hilang</option></select></label>' +
  '<label class="f">Catatan<input class="in" id="xn" placeholder="mis. kemasan bocor"></label><label class="f">Foto bukti (opsional)<input class="in" id="xf" type="file" accept="image/*"></label></div>' +
  '<div class="note soft" id="xp" style="margin:12px 0 0"></div><div class="row" style="margin-top:12px"><button class="btn fit" onclick="saveRusak()">Catat barang rusak</button></div></div>' +
  '<div class="card" style="margin-top:14px"><h3>' + (S.isAdmin ? 'Riwayat barang rusak 30 hari' : 'Catatan sesi ini') + '</h3>' + await histBlock('rusak', S.isAdmin ? COLS.rusak : COLS.rusak.filter(c => c[0] !== 'kerugian')) + '</div>';
AFTER.rusak = rusakPreview;
const saveRusak = safe(async () => {
  const id = pickVal('xi'); if (!id) return;
  const foto = await uploadFrom('xf', 'rusak'), q = +$('#xq').value, cause = $('#xc').value, note = $('#xn').value;
  const r = await call('apiRusak', { id: id, qty: q, penyebab: cause, catatan: note, foto_url: foto });
  S.barang = r.barang;
  S.log.rusak.unshift({ tanggal: S.today, nama: bid(id).nama, penyebab: cause, qty: q, kerugian: r.kerugian, catatan: note, foto_url: foto, oleh: S.user.nama });
  toast('Tercatat. Stok berkurang' + (S.isAdmin ? ', kerugian ' + rp(r.kerugian) : '') + '.'); render();
});

// ════════════════════════════════════════════════════════
// BAGIAN 8: INVENTORI & DATABASE BARANG
// ════════════════════════════════════════════════════════
function invRows() {
  const q = S.invQ.toLowerCase(), f = S.invF;
  return S.barang.filter(b => b.aktif && (!q || b.nama.toLowerCase().includes(q) || b.kode.toLowerCase().includes(q)) && (!f || (f === 'low' && b.stok > 0 && b.stok <= b.stok_min) || (f === 'out' && b.stok <= 0) || (f === 'ok' && b.stok > b.stok_min)))
    .map(b => '<tr><td>' + esc(b.nama) + '</td><td>' + esc(b.kode) + '</td><td>' + esc(b.kategori) + '</td><td class="r">' + b.stok + ' ' + esc(b.satuan) + '</td><td class="r">' + b.stok_min + '</td><td>' + stokPill(b) + '</td>' +
      (S.isAdmin ? '<td><input class="in s" type="number" min="0" value="' + b.stok + '" style="width:90px" onchange="adjStock(\'' + b.id + '\',this.value)" aria-label="Koreksi stok ' + esc(b.nama) + '"></td>' +
        '<td><button class="btn bad sm" onclick="askDelete(\'' + b.id + '\')" aria-label="Hapus ' + esc(b.nama) + '">' + ico('hapus') + 'Hapus</button></td>' : '') + '</tr>').join('') ||
    '<tr><td colspan="8" class="empty">Tidak ada barang</td></tr>';
}
VIEWS.inventori = () => head('inventori') + '<div class="card"><div class="row"><label class="f">Cari<input class="in" value="' + esc(S.invQ) + '" placeholder="Scan barcode atau ketik nama" oninput="S.invQ=this.value;$(\'#ib\').innerHTML=invRows()"></label>' +
  '<label class="f">Status stok<select class="sel" onchange="S.invF=this.value;$(\'#ib\').innerHTML=invRows()"><option value="">Semua</option><option value="ok"' + (S.invF === 'ok' ? ' selected' : '') + '>Aman</option><option value="low"' + (S.invF === 'low' ? ' selected' : '') + '>Menipis</option><option value="out"' + (S.invF === 'out' ? ' selected' : '') + '>Habis</option></select></label></div>' +
  (S.isAdmin ? '' : '<div class="note" style="margin-top:10px">Akun staff hanya dapat melihat stok.</div>') +
  '<div class="tw" style="margin-top:12px"><table><thead><tr><th>Barang</th><th>Barcode</th><th>Kategori</th><th class="r">Stok</th><th class="r">Minimum</th><th>Status</th>' + (S.isAdmin ? '<th>Koreksi stok</th><th></th>' : '') + '</tr></thead><tbody id="ib">' + invRows() + '</tbody></table></div></div>';
const adjStock = safe(async (id, v) => {
  const r = await call('apiAdjustStock', id, v, 'Stok opname');
  S.barang = r.barang; toast('Stok dikoreksi dan tercatat di mutasi.'); $('#ib').innerHTML = invRows();
});

function askDelete(id) {
  const b = bid(id); if (!b) return;
  openModal('<h3>' + ico('hapus') + ' Hapus barang</h3><p><b>' + esc(b.nama) + '</b> (stok ' + b.stok + ' ' + esc(b.satuan) + ') akan disembunyikan dari inventori, kasir, dan semua menu.' +
    ' Riwayat transaksinya tetap utuh. ' + (S.user.peran === 'super' ? 'Anda dapat mengaktifkannya lagi dari menu Database.' : 'Hanya Super Admin yang dapat mengaktifkannya kembali.') + '</p>' +
    '<label class="f">Alasan (opsional)<input class="in" id="dxa" maxlength="120" placeholder="Mis. produk tidak dijual lagi"></label>' +
    '<div class="row" style="margin-top:14px"><button class="btn alt" onclick="closeModal()">Batal</button><button class="btn bad" onclick="doDelete(\'' + id + '\')">' + ico('hapus') + 'Ya, hapus</button></div>');
}
const doDelete = safe(async id => {
  const alasan = $('#dxa').value, b = bid(id);
  b.aktif = false; closeModal(); render(); toast('Menghapus barang…');   // tampilan langsung berubah, server menyusul
  try { const r = await call('apiDeleteBarang', id, alasan); S.barang = r.barang; toast('Barang dihapus. Tercatat di laporan Hapus & aktivasi.'); render(); }
  catch (e) { b.aktif = true; render(); throw e; }
});
function askActivate(id) {
  const b = bid(id); if (!b) return;
  openModal('<h3>' + ico('aktif') + ' Aktifkan kembali</h3><p><b>' + esc(b.nama) + '</b> akan muncul lagi di inventori dan kasir.</p>' +
    '<label class="f">Alasan (opsional)<input class="in" id="dxa" maxlength="120" placeholder="Mis. produk dijual kembali"></label>' +
    '<div class="row" style="margin-top:14px"><button class="btn alt" onclick="closeModal()">Batal</button><button class="btn" onclick="doActivate(\'' + id + '\')">' + ico('aktif') + 'Aktifkan</button></div>');
}
const doActivate = safe(async id => {
  const alasan = $('#dxa').value, b = bid(id);
  b.aktif = true; closeModal(); render(); toast('Mengaktifkan barang…');
  try { const r = await call('apiActivateBarang', id, alasan); S.barang = r.barang; toast('Barang diaktifkan kembali.'); render(); }
  catch (e) { b.aktif = false; render(); throw e; }
});

function dbRows() {
  const q = S.dbQ.toLowerCase(), f = S.dbF;
  return S.barang.filter(b => (!q || b.nama.toLowerCase().includes(q) || b.kode.includes(q)) && (f === 'all' || (f === 'del' ? !b.aktif : b.aktif))).map(b =>
    '<tr' + (b.aktif ? '' : ' class="dim"') + '><td>' + esc(b.kode) + '</td><td>' + esc(b.nama) + '</td><td>' + esc(b.kategori) + '</td><td>' + esc(b.satuan) + '</td><td class="r">' + rp(b.harga_normal) + '</td><td class="r">' + b.stok_min + '</td><td>' + (b.aktif ? '<span class="pill ok">Aktif</span>' : '<span class="pill out">Dihapus</span>') + '</td>' +
    '<td class="acts"><button class="btn alt sm ibn" title="Ubah" onclick="openBarangForm(\'' + b.id + '\')">' + ico('pensil') + '<span class="sr">Ubah</span></button> <button class="btn alt sm ibn" title="Barcode" onclick="showBarcode(\'' + b.id + '\')">' + ico('barcode') + '<span class="sr">Barcode</span></button> ' +
    (b.aktif ? '<button class="btn bad sm ibn" title="Hapus" onclick="askDelete(\'' + b.id + '\')">' + ico('hapus') + '<span class="sr">Hapus</span></button>'
      : (S.user.peran === 'super' ? '<button class="btn sm ibn" title="Aktifkan kembali" onclick="askActivate(\'' + b.id + '\')">' + ico('aktif') + '<span class="sr">Aktifkan</span></button>' : '<small style="color:var(--muted)">Menunggu owner</small>')) + '</td></tr>').join('') ||
    '<tr><td colspan="8" class="empty">Tidak ada barang</td></tr>';
}
const uniq = k => [...new Set(S.barang.map(b => String(b[k] || '').trim()).filter(Boolean))].sort((x, y) => x.localeCompare(y, 'id'));
/** Formulir tambah / ubah produk (jendela) — kategori & satuan otomatis menyarankan yang sudah pernah dipakai */
function openBarangForm(id) {
  S.editId = id || '';
  const b = id ? bid(id) : null, v = k => esc(b ? b[k] : '');
  const kats = uniq('kategori'), sats = uniq('satuan');
  openModal('<h3>' + ico(b ? 'pensil' : 'tambah') + (b ? ' Ubah produk' : ' Tambah produk baru') + '</h3><div class="row">' +
    '<label class="f">Nama produk<input class="in" id="dn" value="' + v('nama') + '" autocomplete="off"></label>' +
    '<label class="f">Barcode (kosong = dibuat otomatis)<input class="in" id="dk" value="' + v('kode') + '" placeholder="Scan dari kemasan" autocomplete="off" onkeydown="if(event.key===\'Enter\'){event.preventDefault();$(\'#dc\').focus()}"></label>' +
    '<label class="f" style="grid-column:1/-1">Kategori<input class="in" id="dc" list="dlKat" value="' + v('kategori') + '" placeholder="Pilih atau ketik kategori baru" autocomplete="off">' +
      '<datalist id="dlKat">' + kats.map(k => '<option value="' + esc(k) + '"></option>').join('') + '</datalist>' +
      (kats.length ? '<span class="chips">' + kats.map(k => '<button type="button" class="chipb" onclick="$(\'#dc\').value=this.textContent">' + esc(k) + '</button>').join('') + '</span>' : '') + '</label>' +
    '<label class="f">Satuan<input class="in" id="du" list="dlSat" value="' + (b ? v('satuan') : 'pcs') + '" autocomplete="off"><datalist id="dlSat">' + sats.map(k => '<option value="' + esc(k) + '"></option>').join('') + '</datalist></label>' +
    '<label class="f">Harga normal<input class="in" id="dp" type="number" min="1" value="' + v('harga_normal') + '"></label>' +
    '<label class="f">Stok minimum<input class="in" id="dm" type="number" min="0" value="' + (b ? b.stok_min : 5) + '"></label>' +
    (b ? '' : '<label class="f">HPP awal<input class="in" id="dh" type="number" min="0" placeholder="0"></label><label class="f">Stok awal<input class="in" id="ds" type="number" min="0" placeholder="0"></label>') +
    '<label class="f">Foto (opsional)<input class="in" id="df" type="file" accept="image/*"></label></div>' +
    '<div class="row" style="margin-top:14px"><button class="btn alt" onclick="closeModal()">Batal</button><button class="btn" onclick="saveBarang()">' + ico(b ? 'pensil' : 'tambah') + (b ? 'Simpan perubahan' : 'Tambah produk') + '</button></div>', true);
  if (!b) setTimeout(() => { const el = $('#dn'); if (el) el.focus(); }, 50);
}
VIEWS.database = () => {
  return head('database') + '<div class="card"><div class="row"><label class="f">Cari nama atau barcode<input class="in" value="' + esc(S.dbQ) + '" oninput="S.dbQ=this.value;$(\'#db\').innerHTML=dbRows()"></label>' +
    '<label class="f">Tampilkan<select class="sel" onchange="S.dbF=this.value;$(\'#db\').innerHTML=dbRows()"><option value="act"' + (S.dbF === 'act' ? ' selected' : '') + '>Produk aktif</option><option value="del"' + (S.dbF === 'del' ? ' selected' : '') + '>Produk dihapus</option><option value="all"' + (S.dbF === 'all' ? ' selected' : '') + '>Semua</option></select></label>' +
    '<button class="btn fit" onclick="openBarangForm()">' + ico('pensil') + 'Tambah produk</button></div>' +
    '<p style="color:var(--muted);margin:10px 0 0">Produk yang dihapus disembunyikan dari semua menu dan hanya dapat diaktifkan kembali oleh Super Admin. Riwayat transaksi tidak pernah hilang.</p>' +
    '<div class="tw" style="margin-top:12px"><table><thead><tr><th>Barcode</th><th>Nama</th><th>Kategori</th><th>Satuan</th><th class="r">Harga normal</th><th class="r">Min</th><th>Status</th><th></th></tr></thead><tbody id="db">' + dbRows() + '</tbody></table></div></div>' +
    '<div class="grid g2" style="margin-top:14px"><div class="card"><h3>Impor massal</h3><p style="color:var(--muted);margin-top:0">Tempel dari Google Sheets atau CSV. Urutan kolom: kode, nama, kategori, satuan, harga normal, HPP, stok, stok minimum. Baris judul boleh disertakan.</p><textarea class="in" id="imp" placeholder="899012345\tGula Merah\tSembako\tkg\t18000\t15000\t10\t5"></textarea><div class="row" style="margin-top:10px"><button class="btn fit" onclick="importBarang()">Impor</button></div></div>' +
    '<div class="card"><h3>Suplier</h3>' + S.suplier.map(s => '<div class="sw"><span>' + esc(s.nama) + '<br><small style="color:var(--muted)">' + esc(s.kontak) + '</small></span></div>').join('') +
    '<div class="row" style="margin-top:10px"><label class="f">Nama suplier<input class="in" id="sn"></label><label class="f">Kontak<input class="in" id="sk"></label><button class="btn fit" onclick="saveSuplier()">Tambah</button></div></div></div>';
};
const saveBarang = safe(async () => {
  const foto = await uploadFrom('df', 'barang');
  const d = { id: S.editId || undefined, nama: $('#dn').value, kode: $('#dk').value, kategori: $('#dc').value, satuan: $('#du').value, harga_normal: $('#dp').value, stok_min: $('#dm').value };
  if (!S.editId) { d.hpp = $('#dh').value; d.stok = $('#ds').value; }
  if (foto) d.foto_url = foto;
  if (S.editId && bid(S.editId)) {   // ubah produk: tampilan langsung diperbarui, server menyusul
    const old = Object.assign({}, bid(S.editId)), cur = bid(S.editId);
    Object.assign(cur, { nama: d.nama, kode: d.kode || cur.kode, kategori: d.kategori, satuan: d.satuan, harga_jual: cur.promo ? cur.harga_jual : (Number(d.harga_normal) || cur.harga_jual), harga_normal: Number(d.harga_normal) || cur.harga_normal, stok_min: Number(d.stok_min) || 0 });
    if (foto) cur.foto_url = foto;
    closeModal(); render(); toast('Menyimpan…');
    try { const r = await call('apiSaveBarang', d); S.barang = r.barang; S.editId = ''; toast('Data produk tersimpan.'); render(); }
    catch (e) { Object.assign(cur, old); render(); throw e; }
    return;
  }
  const r = await call('apiSaveBarang', d);
  S.barang = r.barang; S.editId = ''; closeModal(); toast('Data produk tersimpan.'); render();
});
const importBarang = safe(async () => {
  const txt = $('#imp').value.trim();
  if (!txt) { toast('Tempel data terlebih dahulu.', 'bad'); return; }
  const rows = txt.split(/\r?\n/).map(l => l.split(/\t|;|,(?=\S)/).map(x => x.trim())).filter(c => c.length >= 5)
    .filter((c, i) => !(i === 0 && isNaN(Number(c[4]))))
    .map(c => ({ kode: c[0], nama: c[1], kategori: c[2], satuan: c[3], harga_normal: c[4], hpp: c[5], stok: c[6], stok_min: c[7] }));
  const r = await call('apiImportBarang', rows);
  S.barang = r.barang; toast(r.berhasil + ' barang diimpor' + (r.dilewati.length ? ', ' + r.dilewati.length + ' dilewati (' + r.dilewati[0] + ')' : '') + '.'); render();
});
const saveSuplier = safe(async () => {
  const r = await call('apiSaveSuplier', { nama: $('#sn').value, kontak: $('#sk').value });
  S.suplier = r.suplier; if (!S.recv.sup && S.suplier[0]) S.recv.sup = S.suplier[0].id; toast('Suplier ditambahkan.'); render();
});

// ════════════════════════════════════════════════════════
// BAGIAN 9: PROMO & DISKON
// ════════════════════════════════════════════════════════
VIEWS.promo = async () => {
  S.promos = await callC('apiPromoList');
  const pm = {}; S.promos.forEach(p => { pm[p.id_barang] = p; });
  const rows = S.barang.filter(b => b.aktif).map(b => {
    const p = pm[b.id], rugi = p && p.harga_promo < b.hpp, aktif = p && p.mulai <= S.today && p.selesai >= S.today;
    return '<tr data-s="' + esc((b.nama + ' ' + b.kode).toLowerCase()) + '"><td>' + esc(b.nama) + '<br><small style="color:var(--muted)">' + esc(b.kode) + '</small></td><td class="r">' + rp(b.harga_normal) + '</td><td class="r">' + rp(b.hpp) + '</td>' +
      '<td><select class="sel s" id="pt' + b.id + '" style="min-width:110px"><option value="harga"' + (p && p.tipe === 'harga' ? ' selected' : '') + '>Harga (Rp)</option><option value="persen"' + (p && p.tipe === 'persen' ? ' selected' : '') + '>Persen (%)</option><option value="nominal"' + (p && p.tipe === 'nominal' ? ' selected' : '') + '>Potongan (Rp)</option></select></td>' +
      '<td><input class="in s" type="number" min="0" id="pn' + b.id + '" value="' + (p ? p.nilai : '') + '" style="width:100px"></td>' +
      '<td><input class="in s" type="date" id="pe' + b.id + '" value="' + (p ? p.selesai : addDays(S.today, 7)) + '"></td>' +
      '<td>' + (p ? (aktif ? '<span class="pill promo">Aktif ' + rp(p.harga_promo) + '</span>' : '<span class="pill out">Berakhir</span>') : '<span class="pill ok">Normal</span>') + (rugi ? ' <span class="pill out">Di bawah HPP</span>' : '') + '</td>' +
      '<td><button class="btn sm" onclick="setPromo(\'' + b.id + '\')">Terapkan</button> ' + (p ? '<button class="btn alt sm" onclick="clearPromo(\'' + b.id + '\')">Hapus</button>' : '') + '</td></tr>';
  }).join('');
  return head('promo') + '<div class="card"><div class="row"><label class="f">Cari barang<input class="in" placeholder="Scan barcode atau ketik nama" oninput="filterPromo(this.value)"></label></div><div class="tw" style="margin-top:12px"><table><thead><tr><th>Barang</th><th class="r">Harga normal</th><th class="r">HPP</th><th>Tipe</th><th>Nilai</th><th>Sampai</th><th>Status</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div></div>' +
    '<p style="color:var(--muted);margin:10px 4px">Setelah tanggal berakhir, harga kembali ke normal otomatis. Diskon langsung ke customer diberikan di menu Kasir dan dibatasi sesuai otoritas akun.</p>';
};
function filterPromo(v) { const q = v.trim().toLowerCase(); document.querySelectorAll('#main tbody tr[data-s]').forEach(tr => { tr.hidden = !!q && !tr.dataset.s.includes(q); }); }
const setPromo = safe(async id => {
  const r = await call('apiSetPromo', { id_barang: id, tipe: $('#pt' + id).value, nilai: $('#pn' + id).value, selesai: $('#pe' + id).value });
  S.barang = r.barang; toast(r.rugi ? 'Promo diterapkan, tetapi harga di bawah HPP.' : 'Promo diterapkan.', r.rugi ? 'bad' : ''); render();
});
const clearPromo = safe(async id => { const r = await call('apiClearPromo', id); S.barang = r.barang; toast('Promo dihapus.'); render(); });

// ════════════════════════════════════════════════════════
// BAGIAN 10: LAPORAN
// ════════════════════════════════════════════════════════
const COLS = {
  jual: [['no', 'No'], ['waktu', 'Waktu'], ['kasir', 'Kasir'], ['metode', 'Metode'], ['item', 'Item', 'n', 1], ['diskon', 'Diskon', 'rp', 1], ['total', 'Total', 'rp', 1], ['laba', 'Laba', 'rp', 1]],
  terjual: [['nama', 'Barang'], ['qty', 'Qty', 'n', 1], ['nilai', 'Nilai', 'rp', 1], ['laba', 'Laba', 'rp', 1]],
  terima: [['tanggal', 'Tanggal', 'd'], ['suplier', 'Suplier'], ['no_nota', 'Nota'], ['total', 'Total', 'rp', 1], ['foto_url', 'Foto', 'img'], ['oleh', 'Oleh']],
  retur: [['tanggal', 'Tanggal', 'd'], ['jenis', 'Jenis'], ['nama', 'Barang'], ['qty', 'Qty', 'n', 1], ['nilai', 'Nilai', 'rp', 1], ['alasan', 'Alasan'], ['foto_url', 'Foto', 'img']],
  rusak: [['tanggal', 'Tanggal', 'd'], ['nama', 'Barang'], ['penyebab', 'Penyebab'], ['qty', 'Qty', 'n', 1], ['kerugian', 'Kerugian', 'rp', 1], ['catatan', 'Catatan'], ['foto_url', 'Foto', 'img'], ['oleh', 'Oleh']],
  stok: [['nama', 'Barang'], ['kode', 'Barcode'], ['kategori', 'Kategori'], ['stok', 'Stok', 'n', 1], ['satuan', 'Satuan'], ['hpp', 'HPP', 'rp'], ['nilai', 'Nilai stok', 'rp', 1]],
  barangLog: [['waktu', 'Waktu'], ['aksi', 'Aksi', 'pill'], ['nama', 'Barang'], ['kode', 'Barcode'], ['stok', 'Stok saat itu', 'n'], ['alasan', 'Alasan'], ['oleh', 'Oleh']],
  mutasi: [['waktu', 'Waktu'], ['nama', 'Barang'], ['jenis', 'Jenis'], ['qty', 'Qty', 'n'], ['stok_sesudah', 'Stok sesudah', 'n'], ['referensi', 'Referensi']]
};
function cell(c, v) {
  if (c[2] === 'rp') return '<td class="r">' + rp(v) + '</td>';
  if (c[2] === 'n') return '<td class="r">' + num(v) + '</td>';
  if (c[2] === 'd') return '<td>' + fmtD(v) + '</td>';
  if (c[2] === 'pill') return '<td><span class="pill ' + (v === 'Dihapus' ? 'out' : 'ok') + '">' + esc(v) + '</span></td>';
  if (c[2] === 'img') return '<td>' + thumb(v) + '</td>';
  return '<td>' + esc(v) + '</td>';
}
const DELROWS = {};
const DELINFO = {
  jual: r => 'Penjualan ' + r.no + ' · ' + rp(r.total),
  terima: r => 'Penerimaan nota ' + (r.no_nota || '-') + ' · ' + r.suplier + ' · ' + rp(r.total),
  retur: r => 'Retur ' + r.nama + ' × ' + r.qty,
  rusak: r => 'Barang rusak ' + r.nama + ' × ' + r.qty,
  mutasi: r => 'Mutasi stok ' + r.nama + ' (' + r.jenis + ')',
  barangLog: r => 'Riwayat ' + r.aksi + ': ' + r.nama
};
const DELSTOK = {
  jual: 'Kembalikan stok barang yang terjual',
  terima: 'Kurangi stok sebesar jumlah yang diterima',
  retur: 'Sesuaikan stok seperti sebelum retur ini',
  rusak: 'Kembalikan stok barang yang dicatat rusak'
};
/** Tabel laporan/histori. del = jenis catatan: bila diisi dan pengguna Super Admin, tiap baris punya tombol hapus. */
function tableHtml(cols, rows, withFoot, del) {
  const canDel = !!del && !!S.user && S.user.peran === 'super';
  if (del) DELROWS[del] = rows;
  const foot = withFoot ? '<tfoot><tr>' + cols.map((c, i) => c[3] ? '<td class="r">' + (c[2] === 'rp' ? rp : num)(rows.reduce((a, r) => a + (Number(r[c[0]]) || 0), 0)) + '</td>' : (i === 0 ? '<td>' + rows.length + ' baris</td>' : '<td></td>')).join('') + (canDel ? '<td></td>' : '') + '</tr></tfoot>' : '';
  return '<div class="tw" style="max-height:520px;overflow:auto"><table><thead><tr>' + cols.map(c => '<th' + (c[2] === 'rp' || c[2] === 'n' ? ' class="r"' : '') + '>' + c[1] + '</th>').join('') + (canDel ? '<th></th>' : '') + '</tr></thead><tbody>' +
    (rows.length ? rows.map(r => '<tr>' + cols.map(c => cell(c, r[c[0]])).join('') + (canDel ? '<td class="acts"><button class="btn bad sm ibn" title="Hapus catatan" onclick="askDelRec(\'' + del + '\',\'' + r.id + '\')">' + ico('hapus') + '<span class="sr">Hapus</span></button></td>' : '') + '</tr>').join('') : '<tr><td colspan="' + (cols.length + (canDel ? 1 : 0)) + '" class="empty">Tidak ada data pada rentang ini</td></tr>') + '</tbody>' + foot + '</table></div>';
}
/** Konfirmasi hapus catatan (hanya Super Admin; server memeriksa ulang) */
function askDelRec(jenis, id) {
  const r = (DELROWS[jenis] || []).filter(x => x.id === id)[0]; if (!r) return;
  openModal('<h3>' + ico('hapus') + ' Hapus catatan</h3><p><b>' + esc(DELINFO[jenis](r)) + '</b></p>' +
    (DELSTOK[jenis] ? '<label class="sw" style="margin:10px 0"><span>' + DELSTOK[jenis] + '</span><input type="checkbox" id="dsk" checked></label>' : '') +
    '<div class="note">Penghapusan tidak dapat dibatalkan, tetapi tercatat di log aktivitas. Total laporan dan dasbor akan dihitung ulang.</div>' +
    '<div class="row" style="margin-top:14px"><button class="btn alt" onclick="closeModal()">Batal</button><button class="btn bad" onclick="doDelRec(\'' + jenis + '\',\'' + id + '\')">' + ico('hapus') + 'Ya, hapus</button></div>');
}
const doDelRec = safe(async (jenis, id) => {
  const c = $('#dsk'), sesuai = c ? c.checked : false;
  const L = S.lap, onLap = S.view === 'laporan' && L.data, before = onLap ? L.data : null;
  closeModal();
  let rowEl = null;
  if (onLap) { L.data = L.data.filter(x => x.id !== id); refreshLapTable(); }   // baris langsung hilang, server menyusul
  else { const bt = document.querySelector('#main button[onclick*="askDelRec(\'' + jenis + '\',\'' + id + '\')"]'); rowEl = bt && bt.closest('tr'); if (rowEl) rowEl.style.display = 'none'; }
  toast('Menghapus catatan…');
  try { const r = await call('apiDeleteRecord', jenis, id, sesuai); S.barang = r.barang; toast('Catatan dihapus.'); render(); }
  catch (e) { if (onLap) { L.data = before; refreshLapTable(); } else if (rowEl) rowEl.style.display = ''; throw e; }
});
function lapRows() {
  const L = S.lap, q = L.q.toLowerCase();
  return (L.data || []).filter(r => (!L.kasir || r.kasir === L.kasir) && (!q || Object.keys(r).some(k => k !== 'foto_url' && String(r[k]).toLowerCase().includes(q))));
}
function lapTable() { return tableHtml(COLS[S.lap.tab], lapRows(), true, ['jual', 'terima', 'retur', 'rusak', 'mutasi', 'barangLog'].indexOf(S.lap.tab) >= 0 ? S.lap.tab : ''); }
function refreshLapTable() { $('#lt').innerHTML = lapTable(); }
VIEWS.laporan = async () => {
  const L = S.lap, r = await callC('apiReport', L.tab, L.from, L.to);
  L.data = r.rows;
  const tabs = [['jual', 'Penjualan'], ['terjual', 'Barang terjual'], ['terima', 'Penerimaan'], ['retur', 'Retur'], ['rusak', 'Barang rusak'], ['stok', 'Posisi stok'], ['mutasi', 'Mutasi stok'], ['barangLog', 'Hapus & aktivasi']];
  const kasirs = [...new Set((L.data || []).map(x => x.kasir).filter(Boolean))];
  return head('laporan') + '<div class="card"><div class="row"><label class="f">Dari tanggal<input class="in" type="date" value="' + L.from + '" onchange="S.lap.from=this.value;render()"></label><label class="f">Sampai tanggal<input class="in" type="date" value="' + L.to + '" onchange="S.lap.to=this.value;render()"></label>' +
    '<label class="f">Cari<input class="in" value="' + esc(L.q) + '" placeholder="Kata kunci" oninput="S.lap.q=this.value;refreshLapTable()"></label>' +
    (L.tab === 'jual' ? '<label class="f">Kasir<select class="sel" onchange="S.lap.kasir=this.value;refreshLapTable()"><option value="">Semua</option>' + kasirs.map(k => '<option' + (L.kasir === k ? ' selected' : '') + '>' + esc(k) + '</option>').join('') + '</select></label>' : '') + '</div>' +
    '<div class="tabs" style="margin-top:12px">' + [['today', 'Hari ini'], ['yest', 'Kemarin'], ['7', '7 hari'], ['month', 'Bulan ini'], ['last', 'Bulan lalu']].map(p => '<button onclick="preset(\'' + p[0] + '\')">' + p[1] + '</button>').join('') + '</div>' +
    '<div class="tabs">' + tabs.map(t => '<button class="' + (L.tab === t[0] ? 'on' : '') + '" onclick="S.lap.tab=\'' + t[0] + '\';S.lap.kasir=\'\';render()">' + t[1] + '</button>').join('') + '</div>' +
    '<div id="lt">' + lapTable() + '</div><div class="row" style="margin-top:12px"><button class="btn alt fit" onclick="copyCsv()">Salin sebagai CSV</button></div></div>';
};
function preset(p) {
  const t = S.today, y = addDays(t, -1);
  const mo = t.slice(0, 8) + '01', pl = new Date(Date.UTC(+t.slice(0, 4), +t.slice(5, 7) - 2, 1)), pe = new Date(Date.UTC(+t.slice(0, 4), +t.slice(5, 7) - 1, 0));
  const m = { today: [t, t], yest: [y, y], '7': [addDays(t, -6), t], month: [mo, t], last: [pl.toISOString().slice(0, 10), pe.toISOString().slice(0, 10)] }[p];
  S.lap.from = m[0]; S.lap.to = m[1]; render();
}
function copyCsv() {
  const cols = COLS[S.lap.tab].filter(c => c[2] !== 'img'), rows = lapRows();
  const q = v => '"' + String(v === undefined ? '' : v).replace(/"/g, '""') + '"';
  const csv = [cols.map(c => q(c[1])).join(',')].concat(rows.map(r => cols.map(c => q(r[c[0]])).join(','))).join('\n');
  const done = () => toast('CSV disalin. Tempel ke Google Sheets.');
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(csv).then(done, () => fallbackCopy(csv, done)); else fallbackCopy(csv, done);
}
function fallbackCopy(text, done) {
  const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select();
  try { document.execCommand('copy'); done(); } catch (e) { toast('Salin otomatis tidak tersedia.', 'bad'); }
  t.remove();
}

VIEWS.hpp = async () => {
  const H = S.hppRange, d = await callC('apiHpp', H.from, H.to), r = d.ringkasan;
  const cols = [['nama', 'Barang'], ['hpp', 'HPP', 'rp'], ['harga_jual', 'Harga jual', 'rp'], ['margin', 'Margin', 'rp'], ['persen', 'Margin %'], ['qty', 'Qty terjual', 'n', 1], ['penjualan', 'Penjualan', 'rp', 1], ['laba', 'Laba kotor', 'rp', 1]];
  const rows = d.rows.map(x => Object.assign({}, x, { persen: x.persen.toFixed(1) + '%' }));
  return head('hpp') + '<div class="card"><div class="row"><label class="f">Dari<input class="in" type="date" value="' + H.from + '" onchange="S.hppRange.from=this.value;render()"></label><label class="f">Sampai<input class="in" type="date" value="' + H.to + '" onchange="S.hppRange.to=this.value;render()"></label></div></div>' +
    '<div class="grid g5" style="margin-top:14px"><div class="card kpi"><small>Omzet bersih</small><b>' + rp(r.omzet_bersih) + '</b></div><div class="card kpi"><small>HPP terjual</small><b>' + rp(r.hpp_total) + '</b></div><div class="card kpi"><small>Laba kotor</small><b>' + rp(r.laba_kotor) + '</b></div><div class="card kpi warnk"><small>Kerugian barang rusak</small><b>- ' + rp(r.kerugian_rusak) + '</b></div><div class="card kpi"><small>Laba setelah kerugian</small><b>' + rp(r.laba_bersih) + '</b></div></div>' +
    '<div class="card" style="margin-top:14px">' + tableHtml(cols, rows, true) + '<p style="color:var(--muted);margin:10px 0 0">Laba per barang dihitung sebelum diskon transaksi. Laba kotor di atas sudah memperhitungkan diskon transaksi dan retur customer.</p></div>';
};

// ════════════════════════════════════════════════════════
// BAGIAN 11: PENGATURAN, AKUN, OTORITAS
// ════════════════════════════════════════════════════════
const PERM_LABEL = { kasir: 'Kasir', terima_barang: 'Terima barang', retur: 'Retur', rusak: 'Barang rusak', lihat_stok: 'Lihat stok', beri_diskon: 'Beri diskon' };
VIEWS.pengaturan = async () => {
  const sup = S.user.peran === 'super';
  let html = head('pengaturan') + '<div class="grid g2">' + bgCard();
  if (S.isAdmin) {
    html += '<div class="card"><h3>Identitas aplikasi</h3><div class="grid" style="gap:10px"><label class="f">Nama aplikasi<input class="in" id="an" value="' + esc(S.settings.appName) + '"></label>' +
      '<label class="f">Alamat warung (tampil di struk)<input class="in" id="aa" value="' + esc(S.settings.alamat || '') + '"></label><label class="f">Teks bawah struk<input class="in" id="af" value="' + esc(S.settings.footer || '') + '"></label>' +
      '<label class="f">Alamat gambar logo (https, opsional)<input class="in" id="al" value="' + esc(S.settings.logoUrl || '') + '"></label>' +
      (sup ? '<label class="sw"><span>Izinkan stok minus saat menjual</span><input type="checkbox" id="asm" ' + (S.settings.stokMinus ? 'checked' : '') + '></label><label class="f">Batas diskon staff (%)<input class="in" id="amd" type="number" min="0" max="100" value="' + S.settings.maxDiskonStaff + '"></label>' : '') +
      '<button class="btn" onclick="saveSettings()">Simpan</button></div></div>';
  }
  html += '<div class="card"><h3>Ganti kata sandi</h3><div class="grid" style="gap:10px"><label class="f">Kata sandi lama<input class="in" id="po" type="password" autocomplete="current-password"></label><label class="f">Kata sandi baru (min. 6 karakter)<input class="in" id="pn" type="password" autocomplete="new-password"></label><button class="btn" onclick="changePwd()">Ubah kata sandi</button></div></div></div>';
  if (sup) {
    const [hd, users] = [Object.keys(S.headers).map(k => S.headers[k]), await callC('apiUsers')];
    S.users = users;
    html += '<div class="card" style="margin-top:14px"><h3>Header setiap menu</h3><div class="tw"><table><thead><tr><th>Menu</th><th>Judul</th><th>Subjudul</th></tr></thead><tbody>' +
      hd.map(h => '<tr><td>' + esc(h.kode) + '</td><td><input class="in s hj" data-k="' + h.kode + '" value="' + esc(h.judul) + '" style="min-width:180px"></td><td><input class="in s hs" data-k="' + h.kode + '" value="' + esc(h.subjudul) + '" style="min-width:260px"></td></tr>').join('') +
      '</tbody></table></div><div class="row" style="margin-top:12px"><button class="btn fit" onclick="saveHeaders()">Simpan header</button></div></div>';
    html += '<div class="card" style="margin-top:14px"><h3>Akun dan otoritas</h3><div class="tw"><table><thead><tr><th>Nama</th><th>Pengguna</th><th>Peran</th><th>Status</th><th>Otoritas</th><th></th></tr></thead><tbody>' +
      users.map(u => '<tr><td>' + esc(u.nama) + '</td><td>' + esc(u.username) + '</td><td>' + PERAN[u.peran] + '</td><td>' + (u.aktif ? '<span class="pill ok">Aktif</span>' : '<span class="pill out">Nonaktif</span>') + '</td><td style="white-space:normal;min-width:240px">' +
        (u.peran === 'staff' ? Object.keys(PERM_LABEL).map(k => '<label style="display:inline-flex;align-items:center;gap:4px;margin:2px 10px 2px 0"><input type="checkbox" ' + (u.perms[k] ? 'checked' : '') + ' onchange="setPerm(\'' + u.id + '\',\'' + k + '\',this.checked)" style="accent-color:var(--accent)">' + PERM_LABEL[k] + '</label>').join('') : 'Penuh') +
        '</td><td><button class="btn alt sm" onclick="editUser(\'' + u.id + '\')">Ubah</button></td></tr>').join('') +
      '</tbody></table></div><h3 style="margin-top:16px">Tambah akun</h3><div class="row"><label class="f">Nama<input class="in" id="un"></label><label class="f">Nama pengguna<input class="in" id="uu" autocapitalize="none"></label><label class="f">Peran<select class="sel" id="up"><option value="staff">Staff</option><option value="admin">Admin</option><option value="super">Super Admin</option></select></label><label class="f">Kata sandi<input class="in" id="uw" type="password" autocomplete="new-password"></label><button class="btn fit" onclick="addUser()">Tambah</button></div></div>';
  }
  return html;
};
const saveSettings = safe(async () => {
  const d = { appName: $('#an').value, alamat: $('#aa').value, footer: $('#af').value, logoUrl: $('#al').value };
  if ($('#asm')) { d.stokMinus = $('#asm').checked; d.maxDiskonStaff = $('#amd').value; }
  const s = await call('apiSaveSettings', d);
  S.settings = s; S.stokMinus = !!s.stokMinus; if (s.maxDiskonStaff !== undefined) S.maxDiskon = 100; setBrand(s.appName, s.logoUrl);
  toast('Pengaturan tersimpan.');
});
const changePwd = safe(async () => {
  await call('apiChangePassword', $('#po').value, $('#pn').value);
  $('#po').value = ''; $('#pn').value = ''; toast('Kata sandi diubah.');
});
const saveHeaders = safe(async () => {
  const list = [...document.querySelectorAll('.hj')].map(el => ({ kode: el.dataset.k, judul: el.value, subjudul: document.querySelector('.hs[data-k="' + el.dataset.k + '"]').value }));
  const r = await call('apiSaveHeaders', list);
  S.headers = {}; r.forEach(h => { S.headers[h.kode] = h; }); toast('Header menu tersimpan.'); render();
});
const setPerm = safe(async (id, k, v) => { const o = {}; o[k] = v; await call('apiSavePerms', id, o); toast('Otoritas diperbarui.'); });
const addUser = safe(async () => {
  await call('apiSaveUser', { nama: $('#un').value, username: $('#uu').value, peran: $('#up').value, password: $('#uw').value, aktif: true });
  toast('Akun ditambahkan.'); render();
});
function editUser(id) {
  const u = S.users.filter(x => x.id === id)[0];
  openModal('<h3>Ubah akun</h3><div class="grid" style="gap:10px"><label class="f">Nama<input class="in" id="en" value="' + esc(u.nama) + '"></label><label class="f">Peran<select class="sel" id="ep"><option value="staff"' + (u.peran === 'staff' ? ' selected' : '') + '>Staff</option><option value="admin"' + (u.peran === 'admin' ? ' selected' : '') + '>Admin</option><option value="super"' + (u.peran === 'super' ? ' selected' : '') + '>Super Admin</option></select></label>' +
    '<label class="f">Status<select class="sel" id="ea"><option value="1"' + (u.aktif ? ' selected' : '') + '>Aktif</option><option value="0"' + (!u.aktif ? ' selected' : '') + '>Nonaktif</option></select></label><label class="f">Kata sandi baru (kosongkan bila tidak diganti)<input class="in" id="ew" type="password" autocomplete="new-password"></label>' +
    '<div class="row"><button class="btn alt" onclick="closeModal()">Batal</button><button class="btn" onclick="saveUser(\'' + id + '\')">Simpan</button></div></div>');
}
const saveUser = safe(async id => {
  await call('apiSaveUser', { id: id, nama: $('#en').value, peran: $('#ep').value, aktif: $('#ea').value === '1', password: $('#ew').value });
  closeModal(); toast('Akun diperbarui.'); render();
});

// ── Mulai ──
let booted = false;
function bootOnce() { if (booted) return; booted = true; boot(); }
document.addEventListener('DOMContentLoaded', bootOnce);
if (document.readyState !== 'loading') bootOnce();

// ════════════════════════════════════════════════════════
// PWA: pasang ke layar utama (Android/Chrome) + service worker
// ════════════════════════════════════════════════════════
let tundaPasang = null;
const sudahTerpasang = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
function tampilTombolPasang() {
  const tampil = !sudahTerpasang();
  ['installBtn', 'installBtn2'].forEach(id => { const el = document.getElementById(id); if (el) el.hidden = !tampil; });
}
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); tundaPasang = e; tampilTombolPasang(); });
window.addEventListener('appinstalled', () => { tundaPasang = null; tampilTombolPasang(); toast('TOKOKU terpasang di layar utama.'); });
async function pasangAplikasi() {
  if (tundaPasang) {
    tundaPasang.prompt();
    try { await tundaPasang.userChoice; } catch (e) { /* abaikan */ }
    tundaPasang = null; return;
  }
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  openModal('<h3>Pasang di layar utama</h3>' + (ios
    ? '<ol class="langkah"><li>Buka alamat ini di <b>Safari</b>.</li><li>Ketuk tombol <b>Bagikan</b> (kotak dengan panah ke atas).</li><li>Pilih <b>Tambah ke Layar Utama</b>, lalu <b>Tambah</b>.</li></ol>'
    : '<ol class="langkah"><li>Buka alamat ini di <b>Chrome</b> (Android).</li><li>Ketuk menu <b>⋮</b> di pojok kanan atas.</li><li>Pilih <b>Pasang aplikasi</b> atau <b>Tambahkan ke layar utama</b>.</li></ol><p style="color:var(--muted)">Jika pilihannya tidak muncul, muat ulang halaman sekali lalu coba lagi.</p>') +
    '<div class="row" style="margin-top:14px"><button class="btn" onclick="closeModal()">Mengerti</button></div>');
}
tampilTombolPasang();
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => { /* PWA opsional */ }); });
}

// ── Menu bawah (HP): mengecil saat gulir ke bawah, membesar saat gulir ke atas; selalu tampil ──
(function () {
  let last = window.scrollY || 0, mini = false, tick = false;
  window.addEventListener('scroll', () => {
    if (tick) return; tick = true;
    requestAnimationFrame(() => {
      tick = false;
      const nav = document.getElementById('nav'); if (!nav) return;
      const y = Math.max(0, window.scrollY || 0), d = y - last;
      if (y < 24) { mini = false; last = y; }
      else if (d > 8) { mini = true; last = y; }
      else if (d < -8) { mini = false; last = y; }
      nav.classList.toggle('mini', mini);
    });
  }, { passive: true });
})();
