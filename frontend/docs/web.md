# Menjalankan CipherBounty untuk demo

## Lihat hasil tanpa wallet

1. Ikuti [setup lokal](../../README.id.md#coba-dari-komputer-sendiri). [Beranda](http://127.0.0.1:3097/), [guided demo](http://127.0.0.1:3097/demo), [playground](http://127.0.0.1:3097/demo/playground) dan katalog contoh bisa digunakan tanpa PostgreSQL. Untuk registry aktif dan workspace, jalankan `npm run web:db`. PostgreSQL memakai Unix socket privat di `~/.local/share/cipherbounty/web-db` pada port 5497. Skrip menerapkan [migrasi](../../backend/db/migrations) berurutan dan dapat dijalankan ulang.
2. Pilih [Explore bounties](http://127.0.0.1:3097/programs) di kanan atas atau di dalam **Menu** pada ponsel. Cari program berdasarkan nama, alamat atau scope. Saat registry aktif, pilih **Version** untuk menyaring V1 atau V2 dan **Sort by → Highest reward** untuk membandingkan batas maksimum per reward. Saldo dan nominal pembayaran tetap privat. Katalog memeriksa status hingga delapan escrow per halaman. **My programs** memfilter program berdasarkan peran wallet.
3. Buka **CipherBounty Relay** setelah `npm run web:seed:release`. **Overview** menunjukkan sponsor dan perubahan triager. **Rules** memuat komitmen kebijakan. **Onchain activity** menghubungkan hasil operasi dengan BscScan. Periksa dua deposit, pergantian triager, klaim berstatus **Paid** dan refund.
4. Seed hanya memulihkan metadata publik. Laporan dan persetujuan offchain milik instalasi lain tetap berada di instalasi tersebut. Untuk melihat alur review secara otomatis tanpa membeli token, jalankan `npm run test:web:disclosure` setelah build produksi. Tes memakai tiga browser, server lokal sementara di 3098, identitas sintetis, PostgreSQL terpisah dan status escrow simulasi.

Di halaman program, **Researchers** membuka **My reports** dan **Rewards** untuk escrow yang sedang dilihat. **Projects** memuat **Workspace** dan tautan untuk membuat program baru. Pilih **Resources → Guided demo** untuk mengikuti simulasi pembayaran.

## Masuk ke Workspace

Hubungkan wallet uji di BSC Testnet, buka [Workspace](http://127.0.0.1:3097/workspace), lalu pilih **Sign in**. Cocokkan alamat situs lengkap, termasuk `http://` dan port, dengan tab yang sedang dibuka. Pesan login berlaku lima menit dan tidak memerlukan gas. Jika ada permintaan yang masih menunggu, selesaikan atau batalkan di wallet sebelum mencoba lagi. Jika sesi tidak tersimpan, periksa izin cookie untuk alamat itu. Gunakan alamat yang sama selama pengujian karena `localhost` dan `127.0.0.1` memiliki sesi masing-masing.

**Researcher wallet** berarti login berhasil dan akun itu tidak mengelola program yang dipilih. Buka **View my reports** atau pilih program yang kamu kelola.

## Buat program sendiri

Siapkan **tiga wallet testnet terpisah** untuk sponsor, triager dan researcher. Gunakan profil browser terpisah supaya cookie tidak saling menggantikan. Sediakan tBNB untuk gas transaksi masing-masing. Gunakan origin `http://127.0.0.1:3097` secara konsisten. SIWE, persetujuan kunci, persetujuan reward, tanda tangan disclosure dan izin dekripsi tidak memerlukan gas.

1. **Sponsor** membuka [Create program](http://127.0.0.1:3097/programs/new) dan memasukkan nama, deskripsi, maksimal 12 item scope, aturan, wallet triager dan batas per reward dengan maksimal enam desimal. Semua kolom ini publik. Pilih 1–365 hari atau **Use a five-minute window for a test run**. Hitungan dimulai saat intake ditutup.
2. Hubungkan wallet, pilih **Sign in** lalu **Review program**. Periksa chain 97, alamat, batas dan biaya gas perkiraan. **Deploy program** membuat escrow V2 baru dalam fase `Draft`. API menunggu tiga konfirmasi dan memeriksa transaksi CREATE, kode, token, peran dan [komitmen kebijakan](../../backend/shared/policy.ts). Simpan teks kebijakan di database karena yang dicatat kontrak hanya hash.
3. **Triager** membuka tautan program, masuk ke **Workspace**, membuat kunci laporan dengan passphrase tersendiri dan memilih **Save backup**. Sampaikan fingerprint lengkap kepada sponsor melalui jalur tepercaya.
4. **Sponsor** mencocokkan alamat dan fingerprint lengkap di **Review key** → **Approve key**. Pada V2, persetujuan ini berlaku untuk escrow dan penugasan aktif. Di **Reviews**, buat juga kunci sponsor dan cadangkan untuk menerima rekomendasi privat serta menyetujui disclosure.
5. **Sponsor** mendanai program di **Funding**. Intake memerlukan deposit positif dan persetujuan kunci sebelum form siap digunakan. Dalam **Workspace**, **My reports** dan **Rewards**, cek pemilih **Program** agar alamat escrow sesuai.

## Deposit, top-up dan refund

Di **Funding** → **Prepare test tokens**, masukkan jumlah USDCMock, misalnya `5`. Gunakan **Mint test tokens** bila perlu, **Approve wrap**, lalu **Wrap tokens**. Setiap langkah menggunakan konfirmasi terpisah. Batas UI 10 token per transaksi. Jika allowance lama tidak sama dengan jumlah yang akan dibungkus, pilih **Clear allowance** terlebih dahulu. Jumlah pada tiga langkah ini publik.

Pilih **Authorize** untuk memberi escrow izin operator cUSDCMock selama 30 menit. Masukkan `3`, lalu **Review deposit** → **Deposit funds**. Tunggu konfirmasi dan selesaikan **Finalize deposit** dengan bukti Zama. Cek **Available balance** → **Reveal**. Ulangi dengan `2` untuk top-up dan cabut izin operator lewat **Revoke** setelah selesai. Transfer langsung ke escrow tidak masuk saldo tersedia.

Untuk menutup, pilih **Settings** → **Review closure** → **Close intake**. Ini permanen. Deposit dan laporan baru berhenti. Otorisasi penerima dan reservasi baru hanya mungkin sampai waktu blok mencapai `refundAfter`. Setelah itu pilih **Review refund**, konfirmasi pengembalian dan finalisasi bukti. Saldo tersedia yang tersisa dikembalikan ke sponsor. Reward yang telah dicadangkan masih dapat diklaim setelah `Settled`.

## Laporkan dan bayar

Sebelum tanda tangan, periksa batas reward dan jendela reservasi. Consent mengizinkan triager menunjuk wallet untuk satu award. Sponsor menentukan nominal. Status **Eligible** berarti penerima sudah diotorisasi, **Reserved** berarti escrow telah memisahkan dananya, dan **Paid** berarti transfer sudah dikonfirmasi. Laporan yang diterima belum menjamin pembayaran.

Pantau lima langkah pembayaran di halaman reward. Saat ada operasi tertunda, aplikasi mengecek proof untuk hasil publik tanpa menandatangani transaksi. Pilih **Finalize** setelah proof tersedia. Waktu di layar dihitung sejak tab mengamati operasi itu. Angka pembanding Relay berasal dari satu pembayaran. Setelah reload, periksa receipt yang tertunda sebelum mengirim tindakan lain.

| Pelaku | Aksi | Yang perlu diperiksa |
| --- | --- | --- |
| Researcher | **Submit report** → **Sign in** → buat dan cadangkan kunci → isi laporan sintetis → **Encrypt & submit** | Wallet menandatangani consent EIP-712 untuk satu penerima dan satu award selama 30 hari. Simpan kunci dan passphrase secara terpisah. |
| Researcher | **My reports** → **Unlock key** → buka laporan | Isi dan nama file hanya didekripsi di browser. **Lock** menutup tampilan dan melepas kunci dari komponen. |
| Triager | **Workspace** → buka laporan → **Start review** → **Write feedback** | Feedback hanya untuk penulis dan triager pengirim. **Reject** atau **Mark duplicate** mengakhiri review tanpa reward. |
| Triager | **Accept report** → **Recommend a reward** → **Authorize reward** | Rekomendasi terenkripsi untuk sponsor terpisah dari feedback. Periksa penerima sebelum mengesahkannya di chain. |
| Sponsor | **Reviews** → **Read note**, lalu **Rewards** → **Reserve reward** → **Finalize reservation** | Jika saldo atau batas tidak cukup, status menjadi **Needs revision**. Perbaiki jumlah untuk award yang sama. |
| Researcher | **Rewards** → **Reveal** pada reserved reward → **Claim reward** → **Finalize claim** | Tunggu **Paid**. Periksa transfer aktual dan saldo token dengan izin dekripsi masing-masing. |
| Researcher | **Add to private reputation** → **Include payout** | Hanya V2. Pilihan ini permanen dan terlihat publik. **Private earnings** menjumlahkan payout terpilih dalam escrow ini. Hanya wallet penerima bisa membuka totalnya. |

Contoh data aman untuk demo berupa laporan tentang label konfirmasi sintetis yang belum berubah setelah halaman dimuat ulang. Lampirkan maksimal tiga file nonkosong dengan ukuran gabungan 2 MiB. Format yang diterima adalah PNG, JPEG, TXT, PDF, WebM dan MP4. Nama dan isi file ada di dalam pesan terenkripsi. Jangan membuka hasil unduhan yang tidak dipercaya.

## Ganti triager V2

Sponsor memilih **Settings**, memasukkan wallet baru dan mengonfirmasi **Review nomination** → **Nominate triager**. Sebelum diterima, sponsor bisa membatalkan nominasi. Wallet baru membuka **Workspace** → **Accept triager role**. Setelah tiga konfirmasi, penugasan lama berakhir.

Triager baru menyiapkan kunci dan sponsor mengulangi persetujuan fingerprint. Untuk setiap laporan lama yang boleh dialihkan, penulis membuka **My reports** → **Share with new triager**. Periksa alamat pengganti dan pilih **Re-encrypt and share**. Akses lama ke API ditutup. Salinan yang sudah diunduh tidak bisa ditarik kembali. V1 memakai triager tetap.

## Konfirmasi perbaikan dan publikasi

1. Dari **Reviews**, sponsor dapat menyertakan URL PR publik berbentuk `https://github.com/owner/repository/pull/123` saat memilih **Mark remediated**. Server mengecek status merge, repo, nomor, waktu dan commit melalui GitHub. Tautan bersifat opsional dan disimpan sebagai metadata. Penulis perlu memeriksa hasil perbaikan sendiri.
2. Penulis membuka laporan, memeriksa perbaikan lalu memilih **Confirm fix and close**. Status perbaikan dan status reward terpisah.
3. Setelah `Remediated` atau `Closed`, penulis atau sponsor dapat memilih **Draft summary**. Tulis ringkasan 20–3.000 karakter. Hapus informasi pribadi, detail teknis, nominal dan tautan privat. Periksa **Public preview**, lalu **Save encrypted draft**.
4. Setiap pihak membuka **Read encrypted draft** dan memilih **Sign approval** pada revisi yang sama. **Edit summary** lalu menyimpan revisi baru menghapus kedua persetujuan. **Withdraw approval** tersedia sebelum publikasi. Gunakan **Sync review** untuk mengambil perubahan terbaru.
5. Setelah dua tanda tangan, salah satu pihak memilih **Review publication** → **Publish summary**. Hanya teks ringkas dan waktu terbit yang ditampilkan pada overview lokal. Aplikasi tidak memposting apa pun ke media sosial.

## Pemulihan

| Situasi | Tindakan |
| --- | --- |
| Deployment sudah terkirim | Gunakan **Check deployment** dari wallet dan origin yang sama. Jika perlu masukkan hash transaksi asli. Jangan deploy ulang hanya karena konfirmasi lambat. |
| Transaksi belum muncul | Periksa hash di BscScan dan pilih **Check receipt**. **Retry saving link** hanya mengulang pencatatan receipt. Jika gagal, tautan berpindah ke belakang antrean agar receipt lain bisa disimpan. |
| Consent kedaluwarsa | Sebelum otorisasi, gunakan **Renew consent in My reports** dari Rewards. Sponsor tidak menerima tenggat pribadi, nonce atau tanda tangan penulis lewat daftar reward. |
| Bukti Zama terlambat | Periksa nomor operasi. Lanjutkan **Finalize** untuk ID yang sama setelah relayer siap. Siapa pun bisa membawa bukti valid. Jika sudah difinalisasi pihak lain, refresh status. |
| Transfer klaim nol atau parsial | Nilai nol mengembalikan `Reserved`. Dalam `Reconcile`, V2 menyediakan **Claim remaining reward** untuk sisa. V1 perlu rekonsiliasi manual. |
| Consent kedaluwarsa | Pilih **Renew expired consent** di **My reports** selama jendela review masih terbuka dan award belum diotorisasi. |
| Koneksi terputus saat submit | Coba ulang tanpa mengubah form di tab yang sama. Setelah reload, periksa **My reports** terlebih dahulu. |
| Kunci lokal hilang | Pilih **Use backup** atau **Restore key**. Periksa wallet dan program, lalu pilih file `.asc` dan masukkan passphrase laporan. Server tidak memegang kunci pemulihan. |
| Riwayat parsial | Pilih **Refresh** atau jalankan `npm run web:index`. Gunakan RPC dengan riwayat log lengkap melalui `CIPHERBOUNTY_LOG_RPC` bila perlu. Program yang belum terkonfirmasi tetap mengunci workspace privat. |

## API aplikasi

Rute program memakai awalan `/api/programs/{vault}`. Sandbox juga melayani awalan pendek `/api`. Sesi privat memerlukan cookie HttpOnly, `x-cb-account` yang sesuai dan origin yang valid untuk POST. JSON biasa dibatasi 75.000 byte. Submit dan handoff terautentikasi dengan `x-cb-envelope: large` menerima hingga 4.400.000 byte dan ciphertext maksimum 4.200.000 karakter ASCII.

| Rute | Fungsi |
| --- | --- |
| `POST /api/auth/nonce`, `POST /api/auth/verify`, `GET /api/auth/session`, `POST /api/auth/logout` | SIWE sekali pakai, sesi satu jam, logout |
| `GET /api/programs`, `POST /api/programs` | Katalog publik dan pendaftaran deployment sponsor |
| `GET /api/programs/{vault}` | Snapshot escrow dan peran terkonfirmasi |
| `GET /activity?page=0`, `POST /receipts` | Maksimal 20 event per halaman, header `X-CB-Activity-More` atau `X-CB-Activity-Partial`, verifikasi pointer transaksi |
| `GET /keys`, `POST /keys`, `POST /keys/approve` | Kunci publik dan persetujuan fingerprint |
| `POST /reports`, `GET /reports?view=mine` | Pengiriman dan metadata milik penulis |
| `GET /reports?view=inbox`, `GET /reports/{id}?view=inbox` | Metadata triager aktif dan ciphertext satu laporan. Penulis memakai `view=mine` untuk detailnya. |
| `GET /reports?view=funding`, `GET /reports?view=rewards` | Metadata laporan eligible untuk sponsor dan researcher. UI membaca status reward dari kontrak. |
| `GET /reports/{id}/context` | Riwayat, catatan untuk pemanggil, bukti merge dan draf sesuai hak akses |
| `POST /reports/{id}/decision`, `/consent`, `/handoff`, `/note` | Keputusan, consent baru, pembagian ulang dan catatan |
| `POST /reports/{id}/remediate`, `/close`, `/disclosure` | Penanganan perbaikan dan revisi disclosure |
| `GET /disclosures` | Ringkasan program yang sudah disetujui dan diterbitkan |
