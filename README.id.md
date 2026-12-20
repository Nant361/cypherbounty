# CipherBounty

[English](README.md) · [Panduan juri](frontend/docs/judges.md) · [Kesiapan mainnet](backend/docs/readiness.md)

CipherBounty memisahkan isi laporan bug dari pembayaran reward. Researcher mengenkripsi laporan untuk dirinya dan triager. Customer menerima rekomendasi terpisah, lalu mencadangkan reward dengan Zama FHE. Researcher bisa memeriksa nominal yang diterima. Pengunjung bisa memeriksa status pembayaran di BSC Testnet.

**Demo khusus chain 97 dengan cUSDCMock dan laporan sintetis.** Frontend dan PostgreSQL dijalankan lokal. Kontrak belum diaudit independen. Jangan gunakan dana mainnet, kunci produksi atau laporan kerentanan nyata.

[Panduan tiga peran](frontend/docs/web.md) · [Arsitektur](backend/docs/architecture.md) · [Bukti testnet](backend/docs/testnet.md) · [Kontrak dan SDK](backend/docs/contracts.md) · [Operasional](backend/docs/operations.md) · [Asal komponen](THIRD_PARTY_NOTICES.md)

## Struktur proyek

- [frontend/](frontend/) berisi halaman Next.js, antarmuka wallet dan tes browser. Rute `/api/*` meneruskan permintaan ke [kode API di backend](backend/server/api.ts).
- [backend/](backend/) berisi API, modul bersama, klien Zama, kontrak Solidity dan migrasi PostgreSQL.

Pasang dependensi satu kali dan jalankan perintah npm dari root repo. Skrip kontrak menautkan dependensi ke `backend/` agar jalur sumber Solidity sama dengan yang dipakai saat deployment. Untuk menggunakan Forge secara langsung, jalankan `npm run forge:setup`, lalu `cd backend` untuk memakai [foundry.toml](backend/foundry.toml).

## Coba dari komputer sendiri

Untuk melihat [beranda](http://127.0.0.1:3097/) dan [guided demo](http://127.0.0.1:3097/demo), cukup jalankan instalasi npm, `npm run web:build` dan `npm run web:start`. Kedua halaman ini bisa dibuka tanpa wallet maupun PostgreSQL. Pilih peran untuk membandingkan akses, lalu coba reservasi 70 saat saldo tersisa 60. Simulasi kontrak V2 menolak permintaan awal dan membayar revisi 1. Tombol **Verify receipts** memeriksa tujuh transaksi publik yang terpisah di Relay V2 dan Sandbox V1.

Di [Privacy playground](http://127.0.0.1:3097/demo/playground), bandingkan hasil untuk 60 dan 60.000001. Empat tombol nominal memakai hasil pengujian kontrak lokal. Nominal lain dihitung di browser dengan presisi enam desimal. Ganti peran untuk melihat apa yang boleh dibaca tiap pihak. Tabel di bawahnya menampilkan hasil uji dekripsi terpisah.

Pilih **Resources → Guided demo** untuk mengikuti simulasi atau **Explore bounties** untuk melihat daftar program. Saat registry tidak tersedia, katalog tetap menampilkan aturan, scope, dan tautan pembayaran Sandbox, Lab, dan Relay dari salinan data publik. Untuk membandingkan batas reward, menyaring versi escrow dan mengirim laporan, jalankan aplikasi lengkap lalu pilih **Retry registry**.

Untuk aplikasi lengkap, siapkan Node.js 22.13+ seri 22 atau 24+, npm dan PostgreSQL lokal. Pastikan `initdb`, `pg_ctl`, `pg_dump` dan `pg_restore` tersedia di PATH. Jalankan sebagai pengguna biasa di macOS atau Linux.

```sh
git clone https://github.com/zakyirsyaad/cypherbounty.git
cd cypherbounty
npm ci --ignore-scripts --no-audit --no-fund
npm run web:db
npm run web:seed:lab
npm run web:seed:release
npm run web:index
npm run web:build
npm run web:start
```

Buka [Programs](http://127.0.0.1:3097/programs) dan pilih [Relay](http://127.0.0.1:3097/programs/0x95eac5E045B0131B9e2ae81D82e2EE1A04dA22AB) → **Onchain activity**. Alur ini hanya membaca testnet dan tidak memerlukan wallet. Perintah `seed` memeriksa deployment lalu memasukkan metadata dan bukti publik. Kunci pengguna, laporan dan ringkasan lokal tidak ikut tersalin.

Di beranda, pilih **Log in**, lalu [pilih peran](frontend/docs/web.md#masuk-sesuai-peran). **Researcher** mengirim laporan dan mengeklaim reward, **Customer** membuat dan mendanai program, dan **Triager** meninjau laporan yang ditugaskan kepadanya. Setelah memilih peran, hubungkan wallet dan konfirmasi pesan login.

Menu **My work** mengikuti peran aktif. Pilih **Choose another role** untuk berganti peran dengan wallet yang sama. Hanya sesi Customer yang dapat mendaftarkan program baru. Untuk mengelola program yang sudah ada, gunakan wallet yang terdaftar di escrow.

Untuk pengembangan cepat, jalankan `npm run web:dev` setelah `web:db`. Sandbox sudah tersedia dari manifest. Langkah `seed` dan `web:index` bersifat opsional untuk pengembangan. Untuk mencoba peran sendiri, buat [program baru](http://127.0.0.1:3097/programs/new) dengan wallet uji dan ikuti [panduan](frontend/docs/web.md). Perubahan kontrak memerlukan tBNB untuk gas.

## Bukti BSC Testnet

| Program | Versi | Hasil uji |
| --- | --- | --- |
| [Relay](https://testnet.bscscan.com/address/0x95eac5E045B0131B9e2ae81D82e2EE1A04dA22AB) | [V2](backend/contracts/src/ProgramEscrowV2.sol) | [Deposit 3](https://testnet.bscscan.com/tx/0x520074d5b51f155a02def67a268f157c1c7d4603ac86296ee3087d49c6dc3258) dan [top-up 2](https://testnet.bscscan.com/tx/0x38c2b0dae8c642ff957f3f6386be7063b9ec33385405ae8a19b463a2d1154983), [rotasi triager](https://testnet.bscscan.com/tx/0x7fbefd78c06a4648cd1970043c2cb23566039d39615ee14d83ce6d3d8bf5b3d9), [payout 1](https://testnet.bscscan.com/tx/0x9dfea40f706553dead27edc31ea50ad671660cf18c316f6cbc85f3f7c5ecc84c), [reputasi privat](https://testnet.bscscan.com/tx/0x1bb0676ab797b10bfcdb0959dba8c2a1ec0e66a76d1ec7c5250ac2e61aaf3dd6) dan [refund 4](https://testnet.bscscan.com/tx/0x6d340d3b9baa64709025b552a2913a6dbee8e82e8a20cdda12c0f8dd49226bd1). Saldo tersedia nol dan fase `Settled`. |
| [Lab](https://testnet.bscscan.com/address/0x9282869FBF95097F7821F6A2a4a1358B02C75580) | [V1](backend/contracts/src/ProgramEscrow.sol) | Pembuatan escrow terpisah lewat browser, deposit 5 dan payout 1. Tetap `Open`. |
| [Sandbox](https://testnet.bscscan.com/address/0xA2cefB955364b91a5dd725B53aD9d98bc0D02ceD) | V1 | Deposit 100, payout 40, [reservasi 70 ditolak](https://testnet.bscscan.com/tx/0xa663bda9799b4b2abc9254ca5b8c6ae0117843c3ab6c989c20731511714a8d22) saat tersedia 60, lalu payout 1. Tetap `Open`. |

Nominal sintetis itu sengaja dicantumkan dari hasil dekripsi oleh wallet yang berhak. Verifikasi publik Relay dapat diulang dengan `npm run testnet:verify:release`. [Manifest](backend/packages/chain/deployments/bsc-release.json) mencatat 22 transaksi dan gas total 0,0010219077 tBNB. [Rincian semua uji](backend/docs/testnet.md) mencakup keterbatasan verifikasi.

![Riwayat aktivitas publik Relay di BSC Testnet](frontend/docs/images/relay.png)

## Cara kerjanya

- **Satu escrow per program.** Aplikasi mencocokkan transaksi pembuatan, bytecode dan komitmen kebijakan sebelum mendaftarkan program. Program baru menggunakan V2. V1 tetap didukung tanpa mengubah kontrak yang sudah berjalan.
- **Laporan privat.** Browser memakai OpenPGP untuk judul, severity, catatan dan lampiran. Kunci triager diverifikasi terhadap wallet dan persetujuan customer. Setelah rotasi, penulis memilih laporan yang akan dibagikan ulang.
- **Pembayaran.** Triager mengotorisasi penerima berdasarkan persetujuan EIP-712. Kontrak memeriksa nominal positif, batas dan anggaran secara terenkripsi. Setiap perpindahan dana menunggu finalisasi dengan bukti Zama. Hanya transfer penuh yang menjadi `Paid`.
- **Setelah review.** Customer bisa mencatat PR GitHub yang sudah digabung. Researcher dapat mengonfirmasi perbaikan dan memilih untuk menghitung payout dalam total privat per program. Ringkasan publik perlu dua persetujuan untuk revisi yang sama dan langkah terbit tersendiri.

Alamat wallet, waktu, status, keikutsertaan reputasi, batas reward dan jumlah token saat wrapping tetap terlihat. API mengetahui metadata laporan. Mengganti triager tidak menghapus file lama di perangkat orang lain. [Diagram dan tabel akses](backend/docs/architecture.md) menjelaskan batas tiap lapisan.

## Verifikasi

Pasang [Foundry](https://getfoundry.sh/introduction/installation/) dan Chrome untuk rangkaian tes lengkap. Jalankan dari root setelah setup di atas. `npm test` membandingkan ABI dan bytecode kedua versi dengan build Solidity 0.8.30. [CI](.github/workflows/ci.yml) menggunakan Forge 1.7.1, Node 22, PostgreSQL dan browser dengan identitas sementara.

| Perintah | Pemeriksaan |
| --- | --- |
| `npm test` | Kontrak lokal, format, SDK, tipe, ABI dan bytecode |
| `npm run demo:v2` | Mencocokkan hasil simulasi kontrak dengan angka dan status pada guided demo |
| `npm run test:privacy` | Empat reservasi V2 dan 24 pemeriksaan akses FHEVM serta OpenPGP dengan kunci sementara |
| `npm run test:web:v2` | Satu award V2 dari persetujuan researcher hingga publikasi ringkasan bersama. Perlu PostgreSQL lokal, Forge, aset web dan port 3099. |
| `npm run test:web:offline` | Katalog saat PostgreSQL tidak tersedia, memakai build produksi dan port 3102 |
| `npm run test:web:payment` | Progres, persetujuan, penanganan proof yang terlambat dan pemulihan di port 3097 |
| `npm run benchmark` | Pengukuran klaim lokal, gangguan layanan simulasi dan pemulihan PostgreSQL. [Hasil benchmark](backend/docs/benchmarks.md) juga mencakup uji input proof melalui SDK. |
| `npm run test:web:guide` | Navigasi demo, perbandingan akses, keyboard, layout dan penanganan RPC. Tambahkan `CB_VERIFY_LIVE=1` untuk memeriksa receipt langsung. |
| `npm run test:web:roles` | Pilihan peran, tujuan setelah login, menu **My work** dan ketiga dashboard dengan wallet simulasi di port 3097 |
| `npm run test:recovery` | Pemulihan PostgreSQL sementara, gangguan relayer dan finalisasi klaim yang tertunda |
| `npm run web:types && npm run web:lint` | Tipe dan lint frontend serta API |
| `npm run test:web && npm run test:web:db` | Kebijakan, envelope, riwayat, hak akses dan perubahan bersamaan di database sementara |
| `npm run test:web:disclosure` | Tiga sesi browser, SIWE, catatan, perbaikan dan persetujuan ulang. Memerlukan build produksi dan port lokal 3098 yang kosong. |
| `npm run test:web:browser` | API, perubahan wallet, kesalahan RPC, navigasi dan layout di server lokal 3097 |
| `npm run test:web:lab && npm run test:web:release` | Navigasi lintas escrow dan status program terdaftar termasuk Relay saat RPC putus |
| `npm run test:web:bootstrap` | Dua putaran seed dan sinkronisasi riwayat dari testnet di database kosong |
| `npm run test:fork && npm run test:relayer` | Skenario token di fork lokal dan bukti input SDK pada verifier BSC |

Tes integrasi memerlukan jaringan. Semua perintah pada tabel berjalan tanpa private key pengguna dan tanpa mengirim transaksi testnet. Lihat [pedoman keamanan](SECURITY.md) untuk batas penggunaan dan pelaporan masalah.
