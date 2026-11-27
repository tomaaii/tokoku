# PANDUAN INSTALASI — TOKOKU (Backend GAS + Frontend GitHub Pages)

Alur: **Backend dulu** (Google Apps Script) → salin URL `/exec` → isi ke frontend → **push ke GitHub** → aktifkan Pages.

---

## BAGIAN 1 — BACKEND (Google Apps Script)

### Jika Anda SUDAH punya proyek TOKOKU sebelumnya (data tetap aman)
1. Buka proyek Apps Script lama.
2. Ganti isi `Kode.gs` dengan `Kode.gs` yang baru. Ganti isi `appsscript.json` (Pengaturan proyek → centang "Tampilkan file manifes appsscript.json").
3. **Hapus** berkas `Index`, `Stylesheet`, `JavaScript` (tidak dipakai lagi).
4. **JANGAN** jalankan `setupAppEnvironment` lagi — database lama sudah ada dan datanya tetap.
5. Deploy → **Kelola deployment** → ikon pensil → Versi: **Versi baru** → Deploy. URL `/exec` tetap sama.

### Jika instalasi BARU
1. https://script.google.com → Proyek baru. Ganti nama `Code.gs` menjadi `Kode`, tempel seluruh `Kode.gs`.
2. Buka manifes `appsscript.json`, tempel isinya.
3. Pilih fungsi `setupAppEnvironment` → ▶ Jalankan (hanya SEKALI) → izinkan akses Drive & Sheets.
4. (Opsional, data contoh) jalankan `isiDataContoh`.
5. Deploy → Deployment baru → jenis **Aplikasi web** → Jalankan sebagai: **Saya** → Yang memiliki akses: **Siapa saja** → Deploy → **salin URL berakhiran `/exec`**.

### Uji backend
Tempel URL `/exec` + `?action=ping` di browser. Harus tampil: `{"success":true,"data":{"ok":true,...}}`.

---

## BAGIAN 2 — FRONTEND

### 2.1 Isi alamat backend
Ekstrak ZIP. Buka `js/config.js` dengan Notepad, ganti alamatnya:
```js
const GAS_URL = 'https://script.google.com/macros/s/XXXXXXXX/exec';
```
Simpan.

### 2.2 Upload ke GitHub (lewat terminal, bukan "Upload files" di web)
**Folder kerja = folder hasil ekstrak ZIP itu sendiri** (yang langsung berisi `index.html`, `css`, `js`). Jangan masuk lebih dalam dan jangan naik satu level.

1. Pasang Git (https://git-scm.com), buat akun GitHub, buat repository **Public** baru (jangan centang README).
2. Buka PowerShell di folder tersebut, lalu pastikan `dir` menampilkan `index.html`, `css`, `js`.
3. Jalankan satu per satu:
```
git init
git add .
git commit -m "Upload pertama"
git branch -M main
git remote add origin https://github.com/USERNAME/NAMA-REPO.git
git push -u origin main
```
Saat diminta password, tempel **Personal Access Token** (github.com/settings/tokens → classic → centang `repo`). Layar tidak menampilkan apa-apa saat menempel — itu normal.

### 2.3 Aktifkan Pages
Repo → Settings → Pages → Source: *Deploy from a branch* → Branch `main` / `(root)` → Save. Tunggu 1–2 menit: situs ada di `https://USERNAME.github.io/NAMA-REPO/`.

### 2.4 Update di kemudian hari
```
git add .
git commit -m "Perubahan"
git push
```
Tekan Ctrl+Shift+R di browser bila masih tampil versi lama.

---

## BAGIAN 3 — UJI
1. Buka alamat GitHub Pages → layar masuk muncul.
2. Masuk dengan akun Anda (data contoh: `owner` / `owner123` — **segera ganti kata sandi**).
3. Cek DevTools (F12) → Network: tidak ada galat CORS.

## Masalah umum
| Gejala | Penyebab | Solusi |
|---|---|---|
| Pesan "Gagal terhubung ke server" | `GAS_URL` salah/belum diisi, atau deployment belum "Siapa saja" | Periksa `js/config.js`; buka `…/exec?action=ping` di browser |
| Perubahan backend tidak terasa | Belum membuat **Versi baru** pada deployment | Deploy → Kelola deployment → Versi baru |
| Tampil tanpa gaya / 404 css | `git init` dijalankan di folder yang salah | Pastikan `index.html` ada di root repo di GitHub |
| "Database belum dibuat" | `setupAppEnvironment` belum dijalankan | Jalankan sekali di editor Apps Script |
| Halaman kosong di GitHub (404) | Pages belum aktif / `index.html` tidak di root | Cek Settings → Pages |
