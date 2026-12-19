# Bukti uji BSC Testnet

Semua kontrak ini berjalan di chain 97. Setiap transaksi di tabel dapat diperiksa melalui BscScan. Perintah di bawah membaca RPC tanpa wallet. Verifikasi publik memeriksa receipt dan hasil yang diizinkan kontrak untuk dilihat umum. Nominal sintetis pada uji escrow dicatat dari dekripsi privat oleh wallet demo saat pengujian. Transaksi mint, approve dan wrap pada token dasar memperlihatkan jumlahnya.

```sh
npm run testnet:verify
npm run testnet:verify:web
npm run testnet:verify:lab
npm run testnet:verify:release
```

## CipherBounty Relay V2

[Manifest Relay](../packages/chain/deployments/bsc-release.json) memuat 22 transaksi, alamat, hash kebijakan, hash creation data, hash runtime, versi ABI dan [commit kontrak](https://github.com/Nant361/CipherBounty/commit/a944dd33c724069373f573f799f8280de8199d43). [Verifier](../scripts/verify-release.mjs) mencocokkan bytecode hasil build dan parameter constructor, memeriksa pengirim, target, urutan operasi, konfirmasi, hasil KMS, pencabutan operator, status akhir dan biaya. Jalankan `npm test` untuk membandingkan hasil kompilasi dengan bytecode di paket TypeScript.

| Tahap | Bukti BscScan | Hasil |
| --- | --- | --- |
| Buat program | [Blok 149428052](https://testnet.bscscan.com/tx/0x28d7c742b1fa2c0d1c3f961dd0595d8c496e5fa2809e2d420ecc3d3f290abcec) | [Escrow Relay](https://testnet.bscscan.com/address/0x95eac5E045B0131B9e2ae81D82e2EE1A04dA22AB) dengan batas 3 cUSDCMock per reward dan jendela demo 300 detik. |
| Persiapan | [Mint](https://testnet.bscscan.com/tx/0x5b109e62ea3b9ae1b9845294036130d9ea8d5ad557965050f3ae20cae4197822) · [Approve](https://testnet.bscscan.com/tx/0x555258b3ee3ef6359c0e72dd181c97d936f77fb163b35d4182418183b4d9d8c5) · [Wrap](https://testnet.bscscan.com/tx/0x65309944668454fb5229fb9132b7d848a934a991a729a3f218e028d2ee6c2983) | 5 USDCMock menjadi 5 cUSDCMock, sisa allowance nol. |
| Pendanaan | [Izin operator](https://testnet.bscscan.com/tx/0xfb61ab19f6f73ef219e76baf73aeb6a70c3f6c50e0ed4bdc6ed7056b216b7f90) · [Deposit](https://testnet.bscscan.com/tx/0x75fe5467145ad27d086ff1f946b24ff4c902632e357964b992569c8e128d01b6) · [Finalisasi](https://testnet.bscscan.com/tx/0x520074d5b51f155a02def67a268f157c1c7d4603ac86296ee3087d49c6dc3258) | Saldo tersedia 3. Intake terbuka. |
| Top-up | [Tambah dana](https://testnet.bscscan.com/tx/0xe9978ffd1f34058aec824eaf703072e7f83d8de13910e4cb6822ec1aa30dbcfb) · [Cabut izin](https://testnet.bscscan.com/tx/0x2361055136086e3b1276463642fed5efea48a292b3c2b430db43bde4d0e0679a) · [Finalisasi](https://testnet.bscscan.com/tx/0x38c2b0dae8c642ff957f3f6386be7063b9ec33385405ae8a19b463a2d1154983) | Saldo tersedia naik menjadi 5. Operator tidak lagi aktif. |
| Penggantian triager | [Gas akun uji](https://testnet.bscscan.com/tx/0xa3fa56e10d3442391564ed4a2eeb3e9a306fb900d58eda2a83809000ac5363fa) · [Nominasi](https://testnet.bscscan.com/tx/0x16ef40c4f9ae078ffe71200c4dc4af0b24a5035514f1eb01fe7ca893f7587659) · [Penerimaan](https://testnet.bscscan.com/tx/0x7fbefd78c06a4648cd1970043c2cb23566039d39615ee14d83ce6d3d8bf5b3d9) | Penugasan kedua aktif. Sponsor harus menyetujui fingerprint baru. |
| Reward | [Otorisasi](https://testnet.bscscan.com/tx/0x3d07b05df4271b44ce6b2e5bdf8e5ecb933dc8204fe7c2624f77736fedc206d3) · [Reservasi](https://testnet.bscscan.com/tx/0x45b7edf1fb46dd101bf9c93e8f83b9d879abc3aad572351e1868b8dfcfe6421b) · [Finalisasi](https://testnet.bscscan.com/tx/0x0c4c6ca1781ed41b092c7a0bd1ba5f4ab3ad7f5bf9c046e500bc6fa2d47425b9) | Reward 1 dicadangkan. Saldo tersedia turun ke 4. |
| Klaim | [Klaim](https://testnet.bscscan.com/tx/0x64318eea7a721982ac41dbd7e8e5738774d05ed54b6df6ffafdf62badc3e62c1) · [Finalisasi](https://testnet.bscscan.com/tx/0x9dfea40f706553dead27edc31ea50ad671660cf18c316f6cbc85f3f7c5ecc84c) | `Paid`. Transfer aktual dan kenaikan saldo wallet penerima sama-sama 1. |
| Reputasi | [Pilihan penerima](https://testnet.bscscan.com/tx/0x1bb0676ab797b10bfcdb0959dba8c2a1ec0e66a76d1ec7c5250ac2e61aaf3dd6) | Total privat untuk program ini terbaca 1 oleh pemilik. Keikutsertaan terlihat di chain. |
| Penutupan | [Tutup intake](https://testnet.bscscan.com/tx/0xb2ec81c7c74e74fa2c1e9d3557c7da58894ae70e45a87d76ecb00a85a47fc21e) · [Refund](https://testnet.bscscan.com/tx/0x1db4647ea7f3e5978d580bd5367aa75feb39f5055a2d84813ec3ec80cb9b2871) · [Finalisasi](https://testnet.bscscan.com/tx/0x6d340d3b9baa64709025b552a2913a6dbee8e82e8a20cdda12c0f8dd49226bd1) | Setelah jendela penyelesaian, saldo sponsor naik 4. Saldo tersedia 0, operasi pending 0, fase `Settled`. |

Biaya gas total **0,0010219077 tBNB**. Transfer dana gas ke akun triager pengganti sebesar **0,00012 tBNB** dicatat terpisah. Sandbox dan Lab tetap `Open`.

### Yang diperiksa di aplikasi lokal

1. Researcher mengirim laporan sintetis beserta satu lampiran terenkripsi 100.047 byte. Sponsor tidak bisa mengambil laporan teknis. Triager awal dapat membukanya.
2. Setelah rotasi, API menolak akses triager lama. Inbox baru kosong sampai sponsor menyetujui fingerprint dan penulis menyetujui pembagian ulang. Salinan hasil dekripsi dari akun baru identik dengan file awal.
3. Triager mengirim feedback kepada penulis dan rekomendasi kepada sponsor. Setiap penerima hanya melihat pesan untuk perannya. Setelah pembayaran, sponsor menandai perbaikan simulasi dan penulis menutup laporan.
4. Sponsor dan penulis menyetujui draf ringkas. Perubahan teks membatalkan kedua persetujuan. Setelah dua tanda tangan baru dan tindakan terbit, endpoint publik lokal hanya mengembalikan teks yang disetujui beserta waktu publikasi.
5. Verifikasi merge GitHub diuji terpisah menggunakan PR publik yang telah digabung. Laporan sintetis Relay tidak dikaitkan dengan perubahan kode pihak lain.

Status privat di atas tidak dapat dibangun ulang dari log blockchain. `npm run test:web:disclosure` menguji ulang alur persetujuan di tiga browser dengan data sintetis. `npm run test:web:bootstrap` membangun ulang katalog dan riwayat di database sementara dua kali. Hasil yang diharapkan adalah 8 event Sandbox, 4 Lab dan 10 Relay dengan 4 bukti pembayaran. Jumlah event aplikasi berbeda dari jumlah transaksi karena halaman riwayat hanya mencantumkan keputusan dan hasil akhir operasi escrow.

## CipherBounty Lab melalui Create program

Pada 19 Desember 2026, tiga sesi browser menggunakan akun demo yang sama dengan Sandbox. Sponsor membuat [CipherBounty Lab](http://127.0.0.1:3097/programs/0x9282869FBF95097F7821F6A2a4a1358B02C75580) dengan [escrow tersendiri](https://testnet.bscscan.com/address/0x9282869FBF95097F7821F6A2a4a1358B02C75580). Kontrak menyimpan hash kebijakan, batas 5 cUSDCMock per laporan dan masa penyelesaian dua hari setelah intake ditutup. Sponsor menyetujui fingerprint kunci triager khusus Lab. Laporan sintetis hanya dibuka dengan kunci milik researcher dan triager. Akses sponsor ke inbox menghasilkan HTTP 403.

| Tahap | Bukti BscScan | Hasil pengujian |
| --- | --- | --- |
| Create program | [Deploy di blok 149415275](https://testnet.bscscan.com/tx/0x06ce312ddc25f1cacce2dc23e9b629ee11503943fe6f2f987a8a200f494a73b6) | Aplikasi memeriksa transaksi deployment dan mencatat program dalam status `Draft`. |
| Pendanaan | [Wrap](https://testnet.bscscan.com/tx/0x2a3eaf45392da24885c6cde548cb6bde3a349240b0ff9d23665d09bfd05db2b5) · [Deposit](https://testnet.bscscan.com/tx/0xa7802da0ff8e5c0c4818fd73aaf364d3582aaaa4bbf505febe5f365a516c531e) · [Cabut izin](https://testnet.bscscan.com/tx/0x09415b602ddf56b059478b11e6649b974cea1e055e1026b3b5aa089fc4c1b3fb) · [Finalisasi](https://testnet.bscscan.com/tx/0xacd9a7dc8a5664b6b49764e0269d19bb370f8b3e05c326f643140be633743f2a) | Setelah persiapan token lewat skrip, sponsor mendanai program lewat browser. Saldo awal 5 cUSDCMock dan status `Open`. |
| Reward | [Otorisasi](https://testnet.bscscan.com/tx/0x41c904d215ff1c43361d1fe93ab8fad69bdaccab0c6ede437638fb5931e8ff35) · [Reservasi](https://testnet.bscscan.com/tx/0xe65863230773609315862b4d81ee7a2dd96d0815dfcf79be12db46af223972e6) · [Finalisasi](https://testnet.bscscan.com/tx/0x0432f6c56e8c3acb32bff5d289f3ac08cdeece40dbcd2b00ce9439b72ec40ced) | Triager mengesahkan wallet penulis. Sponsor mencadangkan 1 cUSDCMock. |
| Payout | [Claim](https://testnet.bscscan.com/tx/0xa314e937148060e6204519b4e4667bd439511d999b898bf727fe38015dfd70b7) · [Finalisasi di blok 149419092](https://testnet.bscscan.com/tx/0xf09dd9a2abb69a28aa19f3ab8b5b600f4e13fd51114b137f39f56ab48fcd237a) | Status `Paid`. Researcher memeriksa hasil transfer 1 cUSDCMock, sponsor memeriksa sisa 4. |

Biaya total [13 transaksi Lab](../packages/chain/deployments/bsc-lab.json) adalah **0,000696474 tBNB**. Jalankan `npm run testnet:verify:lab` untuk memeriksa deployment, urutan, pengirim, tujuan, event Zama dan escrow, biaya, status akhir serta penerima tanpa wallet. Nominal sintetis di tabel berasal dari verifikasi privat Zama saat demo. Pemeriksaan publik tidak mendekripsi nominal. Semua transaksi diarahkan ke kontrak baru atau token uji. Fase, referensi saldo tersedia dan operasi tertunda Sandbox tetap sama.

## Pembayaran kedua Sandbox melalui browser

Pada 19 Desember 2026, tiga sesi Chrome terpisah memakai wallet demo di chain 97. Researcher mengirim laporan sintetis bertanda tangan yang terenkripsi untuk dua penerima. Triager membukanya, memulai review, menerima laporan, dan mengotorisasi penerima. Sponsor hanya memperoleh metadata pembayaran. Percobaan sponsor membaca inbox triager menghasilkan HTTP 403.

| Tahap | Bukti BscScan | Hasil pengecekan |
| --- | --- | --- |
| Otorisasi | [Authorize](https://testnet.bscscan.com/tx/0xb14f69c89d9762845342404adc0775291360d7a8e60040c206a0c204a96e303d) | Reward kedua menjadi `Eligible`. |
| Anggaran kurang | [Reserve](https://testnet.bscscan.com/tx/0x19639e2e02835115c5d845d82537f12d6741e89bf7e06a6ac8f3425e50794cee) · [Finalisasi](https://testnet.bscscan.com/tx/0xa663bda9799b4b2abc9254ca5b8c6ae0117843c3ab6c989c20731511714a8d22) | Transaksi finalisasi berhasil. Setelah memverifikasi hasil Zama, escrow menolak reservasi 70 dan menetapkan `NeedsRevision`. Saldo tersedia tetap 60. |
| Revisi | [Reserve](https://testnet.bscscan.com/tx/0xd5440500c834ff315c51094cc2c6408818d5cdfd7c8d8bb44906f945912740bc) · [Finalisasi](https://testnet.bscscan.com/tx/0x74afd258da54026404822d390faa92f22cc161669c5025666ac59cc802d008ed) | Reward yang sama menjadi `Reserved`. Penerima membuka nominal 1. |
| Pembayaran | [Claim](https://testnet.bscscan.com/tx/0x5f527f153c4a69af7b4449c9e95c0b40748e1019ac103db0a67b5b8de8cdfc28) · [Finalisasi](https://testnet.bscscan.com/tx/0xb6ace56f92dbf0a724e493d2643a5951ac4d1f3d54736bb85cd2483f5188cb8a) | `Paid` di blok 149405302. Transfer aktual 1, saldo penerima 41, dan saldo tersedia 59 cUSDCMock. |

[Manifest web](../packages/chain/deployments/bsc-web.json) mencatat tujuh transaksi dengan gas total **0,000340755 tBNB**. Jalankan `npm run testnet:verify:web` untuk membaca receipt dari RPC BNB Chain, memeriksa pengirim, kontrak, pasangan event, hasil dan status publik. Pengujian memakai saldo dari deposit pertama. Tidak ada deposit, persetujuan token atau penutupan baru. Nominal demo sengaja diungkap setelah verifikasi privat melalui Zama. Event escrow memuat referensi dan hasil tanpa nominal reward. Aktivitas mint dan wrap token dasar dapat memperlihatkan dana awal.

## Deposit dan pembayaran pertama Sandbox melalui skrip

Pada 19 Desember 2026, [ProgramEscrow](https://testnet.bscscan.com/address/0xA2cefB955364b91a5dd725B53aD9d98bc0D02ceD) menjalankan satu payout dengan tiga wallet terpisah. [Manifest publik](../packages/chain/deployments/bsc-testnet.json) memuat alamat, ID reward acak, hash bytecode dan 15 hash transaksi. Total biaya gas dari seluruh receipt adalah 0,0007057134 tBNB.

| Langkah | Bukti BscScan | Hasil |
| --- | --- | --- |
| Deploy | [Blok 149399569](https://testnet.bscscan.com/tx/0x0aad34f086a538be4fa4034004cd36cdb6953da37175a2bffd68ba4db42e8717) | Owner, triager, cUSDCMock, batas 100 dan masa penyelesaian dua hari sesuai konfigurasi. |
| Deposit | [Fund](https://testnet.bscscan.com/tx/0x0816ee25edc66133499ea73c7740bcab3189323743b9245772e60835bc14b882) · [Finalisasi](https://testnet.bscscan.com/tx/0x6f54c745a3c769bf77c63e776f2e60cf99998f48033bae50a6b3fee1ac1ffb79) | Program terbuka. Sponsor memeriksa 100 cUSDCMock tersedia. Izin operator dicabut. |
| Otorisasi dan reservasi | [Otorisasi](https://testnet.bscscan.com/tx/0x8ae1db6ee166543c4d741fda7ed1c350047a2858bba5b34cbc36b5eb2a4e2b71) · [Reservasi](https://testnet.bscscan.com/tx/0xb47d3ea0e33e52effddd05b483cc01f1a1e934cb98570e2b83caf3574b90dfd0) · [Finalisasi](https://testnet.bscscan.com/tx/0x224980f61a516711a2629d901991c4df5e75bf0ede05a65ecb77f5b8988cc6b0) | Triager memproses persetujuan EIP-712. Penerima membuka nominal reward 40 cUSDCMock. |
| Klaim | [Claim](https://testnet.bscscan.com/tx/0x2ca3b4a50ff5d565d18891034f66d27b8bb3073e570751520981c505fbc084bd) · [Finalisasi di blok 149399928](https://testnet.bscscan.com/tx/0xb89a07ee2b1dea5f49e5dc7cf1821dfd4b15bda56faa12fb0052bacf4ff547b6) | Status `Paid`. Saldo token penerima naik dari 0 ke 40. Sponsor memeriksa sisa anggaran 60. Program tetap terbuka. |

Nominal di atas adalah nilai sintetis yang sengaja dicantumkan untuk demo. [Skrip alur](../scripts/demo-flow.ts) memeriksa nominal lewat dekripsi privat Zama untuk saldo escrow, reward, jumlah transfer aktual dan saldo token penerima. Izin untuk kontrak token terpisah dari izin untuk escrow. BscScan dan pemeriksaan publik hanya mengonfirmasi transaksi, identitas akun, event dan status. Verifikasi build dilakukan dengan membandingkan data pembuatan kontrak dengan transaksi deploy serta hash bytecode aktif dengan manifest.
