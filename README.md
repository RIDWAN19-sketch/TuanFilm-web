# TuanFilm Streaming

Aplikasi web streaming film, serial TV/drama, trailer resmi, dan siaran TV langsung (IPTV) berbasis **Express 5**, **TMDB API**, dan **Vanilla JS (PWA-ready)**.

## Menjalankan Secara Lokal

1. Salin `.env.example` menjadi `.env`, lalu isi `TMDB_KEY`, `AUTH_USERS`, dan `AUTH_SECRET`:
   ```bash
   cp .env.example .env
   ```
2. Install dependensi:
   ```bash
   npm install
   ```
3. Jalankan server:
   ```bash
   npm run dev
   ```
   Buka `http://localhost:3000`.

## Environment Variables

| Variabel | Wajib | Keterangan |
| :--- | :---: | :--- |
| `TMDB_KEY` | Ya | API key dari [TMDB](https://www.themoviedb.org/settings/api). Tanpa ini endpoint katalog mengembalikan HTTP 503. |
| `AUTH_USERS` | Ya (produksi) | Daftar akun format `user:pass[:active\|vip\|YYYY-MM-DD]`, dipisah koma. Di produksi login dinonaktifkan jika kosong. |
| `AUTH_SECRET` | Ya (produksi) | String acak minimal 32 karakter untuk menandatangani cookie sesi JWT. |
| `ADMIN_WHATSAPP` | Tidak | Nomor WhatsApp admin (`628...`) untuk konfirmasi QRIS, bantuan login, dan laporan server error. |
| `SUBSCRIPTION_LOCK` | Tidak | Isi `false` untuk membuka kunci langganan bagi semua akun. |
| `ALLOWED_ORIGINS` | Tidak | Daftar origin tambahan yang diizinkan CORS, dipisah koma. |
| `ENABLE_DOCS` | Tidak | Isi `true` jika ingin membuka `/docs` di produksi. |
| `CUSTOM_MOVIES_JSON` | Tidak | Mapping server pribadi khusus **film** (format JSON `TMDB ID -> sumber`), meng-override `data/custom-movies.json`. |
| `CUSTOM_FRAME_ORIGINS` | Tidak | Daftar origin `https://` tambahan untuk `frame-src` CSP jika memakai server pribadi bertipe `embed`. |

### Menambahkan Server Pribadi (Khusus Film)

Tambahkan mapping `TMDB Movie ID` ke URL file film Anda (MP4, WebM, HLS `.m3u8`, atau embed `<iframe>`) di [`data/custom-movies.json`](data/custom-movies.json):

```json
{
  "123456": [
    {
      "label": "Server Pribadi (Cloud)",
      "url": "https://cdn.domain-anda.com/dan-bandung-2026.mp4",
      "type": "direct",
      "subtitle": "https://cdn.domain-anda.com/dan-bandung-2026.vtt"
    }
  ]
}
```

- `type` bersifat opsional (otomatis terdeteksi `direct` untuk `.mp4/.webm/.ogg/.mov/.m4v/.m3u8`, atau `embed` untuk selain itu).
- Untuk uji coba lokal, file dapat diletakkan di `public/videos/nama-film.mp4` dengan URL `"/videos/nama-film.mp4"`.
- Fitur ini hanya berlaku untuk **film** (tidak memengaruhi serial TV). Server pribadi yang tersedia akan otomatis diprioritaskan oleh player.

### Membuat Password Hash (`scrypt`)

Untuk menghindari password plaintext di `AUTH_USERS`, buat hash lalu tempel ke kolom password:

```bash
npm run hash-password -- "passwordKuat123"
```

## Skrip Berguna

- `npm start` — Jalankan server produksi
- `npm run dev` — Jalankan server dengan auto-reload
- `npm run check` — Cek sintaks seluruh file JS
- `npm test` — Jalankan pengujian otomatis (`node:test`)

## Fitur Utama

- Autentikasi cookie `HttpOnly` + JWT HS256, rate-limiting login, dan manajemen status langganan QRIS
- Caching in-memory TTL untuk respons TMDB & playlist IPTV
- Pencarian multi (film & serial) dengan live suggestions, debounce, dan shortcut `/`
- Filter lanjutan Discover (Negara, Genre, Urutkan, Tahun, Rating minimum) + infinite scroll
- Hero Billboard dengan trailer & tambah ke Daftar Saya langsung
- Halaman detail lengkap dengan foto pemeran (klik untuk filmografi), tombol bagikan, dan penanda episode sudah ditonton
- Player dengan loading overlay, memori server pilihan terakhir, navigasi lintas season, dan tombol lapor server error
- Live TV seluruh negara dengan favorit saluran, Picture-in-Picture, dan tombol retry
- PWA-ready (`manifest.json`, `sw.js`, `icons/icon.svg`, `robots.txt`)
- Endpoint health check di `GET /api/health`
