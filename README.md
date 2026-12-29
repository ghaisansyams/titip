# Titip

Chat ke diri sendiri lewat Wi-Fi yang sama, pengganti kirim teks lewat Gmail.

```
npm start
```

Terminal menampilkan alamat `http://IP-LOKAL:3939` dan PIN. Buka alamat itu di laptop lain, masukkan PIN.

- Kirim teks: Enter (Shift+Enter untuk baris baru)
- Kirim screenshot: Ctrl+V / Cmd+V langsung di halaman
- Kirim file: tombol File atau seret ke halaman (maks 25 MB)
- Tombol Salin di tiap pesan

Data tersimpan di `data/` (tidak ikut git). PIN ada di `data/pin.txt`.

## Keamanan

Titip dibuat untuk jaringan rumah (LAN) saja. Koneksinya tanpa HTTPS dan hanya dilindungi PIN sederhana, jadi jangan dibuka ke internet dan jangan simpan password atau token di dalamnya.
