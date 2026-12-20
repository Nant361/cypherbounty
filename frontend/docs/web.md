# Menjalankan CipherBounty untuk demo

## Lihat hasil tanpa wallet

1. Ikuti [setup lokal](../../README.id.md#coba-dari-komputer-sendiri). [Beranda](http://127.0.0.1:3097/), [guided demo](http://127.0.0.1:3097/demo), [playground](http://127.0.0.1:3097/demo/playground) dan katalog contoh bisa digunakan tanpa PostgreSQL. Untuk registry aktif dan workspace, jalankan `npm run web:db`. PostgreSQL memakai Unix socket privat di `~/.local/share/cipherbounty/web-db` pada port 5497. Skrip menerapkan [migrasi](../../backend/db/migrations) berurutan dan dapat dijalankan ulang.
2. Pilih [Explore bounties](http://127.0.0.1:3097/programs) di kanan atas atau langsung dari beranda ponsel. Cari program berdasarkan nama, alamat atau scope. Saat registry aktif, pilih **Version** untuk menyaring V1 atau V2 dan **Sort by → Highest reward** untuk membandingkan batas per reward dalam cUSDCMock. Katalog memeriksa hingga delapan escrow per halaman. **My programs** menampilkan program yang dikelola wallet aktif.
3. Buka **CipherBounty Relay** setelah `npm run web:seed:release`. **Overview** menunjukkan customer dan perubahan triager. **Rules** memuat komitmen kebijakan. **Onchain activity** menghubungkan hasil operasi dengan BscScan. Periksa dua deposit, pergantian triager, klaim berstatus **Paid** dan refund.
4. Seed hanya memulihkan metadata publik. Laporan dan persetujuan offchain milik instalasi lain tetap berada di instalasi tersebut. Untuk melihat alur review secara otomatis tanpa membeli token, jalankan `npm run test:web:disclosure` setelah build produksi. Tes memakai tiga browser, server lokal sementara di 3098, identitas sintetis, PostgreSQL terpisah dan status escrow simulasi.

**Open** berarti program siap menerima laporan. Jika customer belum mendanai escrow, triager belum mendaftarkan kunci, atau customer belum menyetujui kunci, halaman program menjelaskan siapa yang perlu bertindak. Pilih **Check again** untuk memuat status terbaru. Sandbox lama hanya memerlukan pendanaan dan kunci triager.

Pilih **Open only** untuk mengecek kesiapan seluruh katalog, termasuk program di halaman berikutnya. Jika sebagian pengecekan gagal, pilih **Retry** sebelum menyimpulkan bahwa program sudah ditutup. Pencarian, versi, urutan, halaman dan tab detail tersimpan di URL. Hindari mengetik informasi privat pada pencarian publik.

## Masuk sesuai peran

1. Di beranda, pilih **Log in** atau buka [**Log in as**](http://127.0.0.1:3097/login).
2. Pilih **Researcher**, **Customer** atau **Triager**. Daftar wallet baru muncul setelah kamu memilih peran.
3. Pilih wallet di BSC Testnet lalu klik **Sign in** untuk menandatangani pesan login tanpa gas. Hak pengelolaan program mengikuti alamat wallet yang terdaftar di escrow.

Jika masuk dari formulir atau tautan laporan, klik **Choose role** dan pilih peran yang sesuai untuk melanjutkan di halaman itu. Kamu bisa memilih **Choose another role** sebelum menghubungkan wallet. Tab yang sama dapat memulihkan koneksi setelah muat ulang. **Disconnect** menghapus pilihan tersimpan.

| Peran dan tautan login | Dashboard | Tugas |
| --- | --- | --- |
| [Researcher](http://127.0.0.1:3097/login/researcher) | [`/dashboard`](http://127.0.0.1:3097/dashboard) | Lanjutkan draf, pantau laporan lintas program dan klaim reward. |
| [Customer](http://127.0.0.1:3097/login/customer) | [`/customer`](http://127.0.0.1:3097/customer) untuk Sandbox atau `/programs/{vault}/customer` | Buat program, danai escrow, setujui kunci triager dan tentukan reward. |
| [Triager](http://127.0.0.1:3097/login/triager) | [`/triage`](http://127.0.0.1:3097/triage) untuk Sandbox atau `/programs/{vault}/triage` | Buka **Report inbox**, tinjau laporan dan otorisasi penerima reward. |

Ganti `{vault}` dengan alamat escrow. **Customer** adalah pemilik program (`owner`) yang disebut sponsor di [komentar kontrak](../../backend/contracts/src/ProgramEscrowV2.sol#L11). Pesan persetujuan kunci triager dan publikasi yang baru menggunakan nama Customer. Aplikasi tetap memverifikasi persetujuan lama yang sudah tersimpan dengan nama Sponsor.

Setelah membuat program, pilih **Open customer dashboard** untuk melihat langkah pendanaan dan penyiapan kunci. **Copy workspace link** tetap membuka tautan undangan sesuai penugasan wallet penerima.

Menu **My work** dan [`/work`](http://127.0.0.1:3097/work) mengikuti peran aktif. Researcher langsung masuk ke dashboard laporan. Customer melihat program miliknya. Triager melihat penugasan dan undangannya. Jika hanya ada satu program yang cocok, aplikasi langsung membukanya.

Untuk berganti peran dengan wallet yang sama, pilih **My work** → **Choose another role**. Selama sesi masih berlaku, kamu cukup memilih peran baru tanpa tanda tangan kedua. Tautan ke halaman peran lain meminta konfirmasi sebelum menampilkan isinya. Jika peran berubah di tab lain, periksa kembali peran aktif sebelum melanjutkan.

Tautan [`/workspace`](http://127.0.0.1:3097/workspace) dan `/programs/{vault}/workspace` tetap berlaku untuk undangan triager dan tautan lama. Hanya Triager yang bisa menerima undangan dari wallet tujuan. Pilihan peran di aplikasi tidak mengubah penugasan di escrow. Periksa nama dan alamat pendek program sebelum melanjutkan.

Di dashboard researcher, pilih ID laporan untuk membuka detail, **Renew consent** untuk memperbarui izin atau **Claim reward** untuk meninjau klaim. Dari halaman laporan atau reward satu program, pilih **All my programs** untuk kembali.

Untuk menguji pilihan peran, menu **My work** dan ketiga dashboard dengan wallet simulasi, jalankan `npm run test:web:roles` saat aplikasi berjalan di port 3097.

### Jika login terkendala

Jika browser ponsel tidak mendeteksi wallet, pilih **Copy page link** dan tempel tautannya di browser bawaan aplikasi wallet. Tautan hanya memuat alamat halaman. Draf, sesi, ID laporan di fragmen URL dan file kunci tidak ikut pindah. Alamat lokal `127.0.0.1` hanya dapat dibuka di perangkat yang menjalankan aplikasi.

Cocokkan alamat situs lengkap, termasuk `http://` dan port, dengan tab yang sedang dibuka. Pesan login berlaku lima menit dan tidak memerlukan gas. Jika ada permintaan yang masih menunggu, selesaikan atau batalkan di wallet sebelum mencoba lagi. Jika sesi tidak tersimpan, periksa izin cookie untuk alamat itu. Gunakan alamat yang sama selama pengujian karena `localhost` dan `127.0.0.1` memiliki sesi masing-masing.

Jika **No programs yet** muncul, pilih **Create program** atau hubungkan wallet pemilik program. Jika **No triage assignments** muncul, periksa wallet tujuan undangan lalu pilih **Check assignments**. Jika muncul **No assignment for this wallet**, buka **My work** untuk memilih program lain atau hubungkan wallet yang ditugaskan.

## Buat program sendiri

Jika isian tamu dan wallet berbeda, pilih versi di **Choose a draft**. Keduanya disimpan terpisah di tab ini. **Review program** menandai semua kolom bermasalah dan memindahkan fokus ke kolom pertama yang perlu diperbaiki. Jika registry tidak tersedia, lanjutkan mengisi draf dan tunggu koneksi pulih sebelum deploy. Gunakan **Check gas balance** untuk memeriksa tBNB pada chain 97. Saldo cUSDCMock tidak dapat membayar gas.

Siapkan **tiga wallet testnet terpisah** untuk customer, triager dan researcher. Gunakan profil browser terpisah supaya cookie tidak saling menggantikan. Sediakan tBNB untuk gas transaksi masing-masing. Gunakan origin `http://127.0.0.1:3097` secara konsisten. SIWE, persetujuan kunci, persetujuan reward, tanda tangan disclosure dan izin dekripsi tidak memerlukan gas.

1. **Customer** membuka [Create program](http://127.0.0.1:3097/programs/new) dan memasukkan nama, deskripsi, maksimal 12 item scope, aturan, wallet triager dan batas per reward dengan maksimal enam desimal. Semua kolom ini publik. Pilih 1–365 hari atau **Use a five-minute window for a test run**. Saat opsi uji dimatikan, jumlah hari sebelumnya kembali. Hitungan dimulai saat intake ditutup.
2. Hubungkan wallet, pilih **Sign in** lalu **Review program**. Periksa chain 97, alamat, batas dan biaya gas perkiraan. **Deploy program** membuat escrow V2 baru dalam fase `Draft`. API menunggu tiga konfirmasi dan memeriksa transaksi CREATE, kode, token, peran dan [komitmen kebijakan](../../backend/shared/policy.ts). Simpan teks kebijakan di database karena yang dicatat kontrak hanya hash.
3. **Customer** memilih **Copy workspace link** untuk dibagikan ke triager. **Triager** membuka tautan, masuk, membuat kunci laporan di **Encryption** dengan passphrase tersendiri dan memilih **Save backup**. Pilih **Copy fingerprint** dan sampaikan fingerprint lengkap kepada customer lewat jalur tepercaya. Simpan file cadangan dan passphrase secara terpisah.
4. **Customer** mencocokkan alamat dan fingerprint lengkap di **Review key** → **Approve key**. Pada V2, persetujuan ini berlaku untuk escrow dan penugasan aktif. Kunci customer bersifat opsional untuk membuka program. Di **Funding**, pilih **Set up recommendation key** untuk menerima rekomendasi privat dan menyetujui disclosure.
5. **Customer** mendanai program di **Funding**. Intake memerlukan deposit positif dan persetujuan kunci sebelum form siap digunakan. Di dashboard program, **My reports** dan **Rewards**, cek pemilih **Program** agar alamat escrow sesuai.

## Deposit, top-up dan refund

Di **Funding** → **Prepare test tokens**, masukkan jumlah USDCMock, misalnya `5`. **Mint test tokens** hanya menambah kekurangan saldo. Jika sudah punya 2 token, kamu perlu mencetak 3 lagi. Pilih **Approve wrap**, lalu **Wrap tokens**. Setiap langkah menggunakan konfirmasi terpisah. Batas UI 10 token per transaksi. Jika allowance lama berbeda, pilih **Clear allowance** atau gunakan jumlah yang sudah disetujui. Jumlah pada tiga langkah ini publik. Pilih **Use wrapped amount** untuk menyalin jumlah ke isian deposit. Jika sudah punya cUSDCMock, langsung ke tahap otorisasi.

Pilih **Authorize** untuk memberi escrow izin operator cUSDCMock selama 30 menit. Masukkan `3`, lalu **Review deposit** → **Deposit funds**. Tunggu konfirmasi dan selesaikan **Finalize deposit** dengan bukti Zama. Cek **Available balance** → **Reveal**. Ulangi dengan `2` untuk top-up dan cabut izin operator lewat **Revoke** setelah selesai. Transfer langsung ke escrow tidak masuk saldo tersedia.

Di **Settings** → **Review closure**, periksa nama program, durasi penyelesaian dan jumlah laporan yang diterima tanpa reservasi terkonfirmasi. **Review rewards** membuka alokasi. Jika jumlah belum diketahui, periksa lagi sebelum melanjutkan. **Close intake** menghentikan deposit dan laporan baru secara permanen.

Tenggat tampil bersama zona waktu dan hitung mundur. Waktu blok menentukan kapan reservasi ditutup dan **Review refund** bisa digunakan. Setelah tenggat, **Accept without reward** hanya mencatat keputusan triager. Setelah refund difinalisasi, saldo tersedia kembali ke customer. Reward yang sudah dicadangkan masih dapat diklaim.

## Laporkan dan bayar

**My reports** → **Resume draft** menunjukkan draf lokal beserta waktu simpan dan kedaluwarsa. Setelah intake ditutup, pemilik tetap bisa membuka kunci, memeriksa lampiran, mengunduhnya atau menghapus draf. Pengiriman baru terkunci.

Di **Reviews**, buka rekomendasi triager dan pilih **Use suggested amount** untuk menyalin nominal ke reservasi laporan itu. **Available balance** dapat dibuka dari **Rewards**. Pilihan dan nominal sementara bertahan di memori saat berpindah tab di dashboard customer. Mengunci kunci laporan, mengubah wallet, keluar dari program atau memuat ulang halaman akan menghapus nominal sementara. Periksa penerima di **Review reservation**.

Sebelum tanda tangan, periksa batas reward dan jendela reservasi. Consent mengizinkan triager menunjuk wallet untuk satu award. Customer menentukan nominal. Status **Eligible** berarti penerima sudah diotorisasi, **Reserved** berarti escrow telah memisahkan dananya, dan **Paid** berarti transfer sudah dikonfirmasi. Laporan yang diterima belum menjamin pembayaran.

Pantau lima langkah pembayaran di halaman reward. Saat ada operasi tertunda, aplikasi mengecek proof untuk hasil publik tanpa menandatangani transaksi. Pilih **Finalize** setelah proof tersedia. Wallet yang melakukan finalisasi membayar gas. Jika operasi lain menghalangi klaim, tunggu pemiliknya menyelesaikan operasi lalu pilih **Refresh**. Waktu di layar dihitung sejak tab mengamati operasi itu. Angka pembanding Relay berasal dari satu pembayaran. Setelah reload, periksa receipt yang tertunda sebelum mengirim tindakan lain.

Form laporan menyimpan draf terenkripsi beserta lampiran di browser ini, terpisah per program dan wallet. Tunggu **Draft saved** sebelum menutup tab. Draf kedaluwarsa 24 jam sejak penyimpanan terakhir dan dibersihkan ketika aplikasi atau draf dibuka kembali. File cadangan kunci tidak memindahkan draf ke perangkat lain. Untuk melanjutkan setelah **Lock** atau sesi berakhir, gunakan wallet yang sama dan pilih **Unlock key**. Jika triager berubah, periksa kembali penerima dan setujui perubahan sebelum mengirim.

Pilih **Remove evidence** untuk melepas lampiran yang bermasalah atau **Discard draft** → **Delete draft** untuk menghapus draf. Setelah pengiriman berhasil, pilih **View my reports** pada tanda terima. Cocokkan ID pendek dan buka kunci untuk langsung membaca laporan tersebut. Label **Needs action** menandai persetujuan yang perlu diperbarui atau pergantian triager.

| Pelaku | Aksi | Yang perlu diperiksa |
| --- | --- | --- |
| Researcher | **Submit report** → **Sign in** → buat dan cadangkan kunci → isi laporan sintetis → **Encrypt & submit** | Wallet menandatangani consent EIP-712 untuk satu penerima dan satu award selama 30 hari. Simpan kunci dan passphrase secara terpisah. |
| Researcher | **My reports** → **Unlock key** → buka laporan | Isi dan nama file hanya didekripsi di browser. **Lock** menutup tampilan dan melepas kunci dari komponen. |
| Triager | **Report inbox** → buka laporan → **Start review** → **Write feedback** | Feedback hanya untuk penulis dan triager pengirim. **Confirm rejection** atau **Confirm duplicate** mengakhiri review tanpa reward. Periksa laporan atau pilih **Cancel** sebelum keputusan final. |
| Triager | **Accept report** → **Confirm acceptance** → **Recommend a reward** → **Authorize reward** | Rekomendasi terenkripsi untuk customer terpisah dari feedback. Periksa penerima sebelum mengesahkannya di chain. |
| Customer | **Reviews** → **Read note** → **Review reward** → isi nominal → **Review reservation** → **Reserve reward** → **Finalize reservation** | Periksa program, ID laporan, nominal dan alamat penerima lengkap sebelum menandatangani. Jika status menjadi **Needs revision**, perbaiki jumlah untuk award yang sama. **Show all rewards** kembali ke daftar lengkap. |
| Researcher | **Rewards** → **Reveal** pada reserved reward → **Claim reward** → **Finalize claim** | Tunggu **Paid**. Periksa transfer aktual dan saldo token dengan izin dekripsi masing-masing. |
| Researcher | **Add to private reputation** → **Include payout** | Hanya V2. Pilihan ini permanen dan terlihat publik. **Private earnings** menjumlahkan payout terpilih dalam escrow ini. Hanya wallet penerima bisa membuka totalnya. |

Contoh data aman untuk demo berupa laporan tentang label konfirmasi sintetis yang belum berubah setelah halaman dimuat ulang. Lampirkan maksimal tiga file nonkosong dengan ukuran gabungan 2 MiB. Format yang diterima adalah PNG, JPEG, TXT, PDF, WebM dan MP4. Nama dan isi file ada di dalam pesan terenkripsi. Jangan membuka hasil unduhan yang tidak dipercaya.

## Ganti triager V2

Customer memilih **Triager**, memasukkan wallet baru dan mengonfirmasi **Review nomination** → **Nominate triager**. Sebelum diterima, customer bisa membatalkan nominasi. Wallet baru membuka **My work** → **Triager invitation** → **Accept triager role**. Setelah tiga konfirmasi, penugasan lama berakhir.

Triager baru menyiapkan kunci dan customer mengulangi persetujuan fingerprint. Untuk setiap laporan lama yang boleh dialihkan, penulis membuka **My reports** → **Share with new triager**. Periksa alamat pengganti dan pilih **Re-encrypt and share**. Akses lama ke API ditutup. Salinan yang sudah diunduh tidak bisa ditarik kembali. V1 memakai triager tetap.

## Konfirmasi perbaikan dan publikasi

Feedback, rekomendasi dan ringkasan yang sedang diedit disimpan terenkripsi di tab ini hingga 24 jam. Simpan ke server atau kirim sebelum menutup tab. Bila pihak lain menyimpan versi baru, pilih **Read latest revision** untuk membandingkan isi. **Keep my text** mempertahankan tulisan lokal untuk diedit. **Use latest revision** meminta konfirmasi sebelum membuang edit lokal. Menyimpan versi baru membutuhkan persetujuan ulang.

1. Dari **Reviews**, customer dapat menyertakan URL PR publik berbentuk `https://github.com/owner/repository/pull/123` saat memilih **Mark remediated**. Server mengecek status merge, repo, nomor, waktu dan commit melalui GitHub. Tautan bersifat opsional dan disimpan sebagai metadata. Penulis perlu memeriksa hasil perbaikan sendiri.
2. Penulis membuka laporan, memeriksa perbaikan lalu memilih **Confirm fix and close**. Status perbaikan dan status reward terpisah.
3. Setelah `Remediated` atau `Closed`, penulis atau customer dapat memilih **Draft summary**. Tulis ringkasan 20–3.000 karakter. Hapus informasi pribadi, detail teknis, nominal dan tautan privat. Periksa **Public preview**, lalu **Save encrypted draft**.
4. Setiap pihak membuka **Read encrypted draft** dan memilih **Sign approval** pada revisi yang sama. **Edit summary** lalu menyimpan revisi baru menghapus kedua persetujuan. **Withdraw approval** tersedia sebelum publikasi. Gunakan **Sync review** untuk mengambil perubahan terbaru.
5. Setelah dua tanda tangan, salah satu pihak memilih **Review publication** → **Publish summary**. Hanya teks ringkas dan waktu terbit yang ditampilkan pada overview lokal. Aplikasi tidak memposting apa pun ke media sosial.

## Pemulihan

| Situasi | Tindakan |
| --- | --- |
| Deployment sudah terkirim | Gunakan **Check deployment** dari wallet dan origin yang sama. Jika perlu masukkan hash transaksi asli. Jangan deploy ulang hanya karena konfirmasi lambat. |
| Transaksi belum muncul | Periksa hash di BscScan dan pilih **Check receipt**. Jika transaksi dipercepat atau dibatalkan, pilih **Sped up or cancelled?** dan masukkan hash pengganti yang terkonfirmasi. Aplikasi memeriksa pengirim dan nonce. Bila kedua penyedia tidak bisa memverifikasi nonce hash lama, tindakan tetap terkunci untuk mencegah pengiriman ganda. **Retry saving link** hanya mengulang pencatatan receipt. |
| Consent kedaluwarsa | Sebelum otorisasi, gunakan **Renew consent in My reports** dari Rewards. Customer tidak menerima tenggat pribadi, nonce atau tanda tangan penulis lewat daftar reward. |
| Bukti Zama terlambat | Periksa nomor operasi. Lanjutkan **Finalize** untuk ID yang sama setelah relayer siap. Siapa pun bisa membawa bukti valid. Jika sudah difinalisasi pihak lain, refresh status. |
| Transfer klaim nol atau parsial | Nilai nol mengembalikan `Reserved`. Dalam `Reconcile`, V2 menyediakan **Claim remaining reward** untuk sisa. V1 perlu rekonsiliasi manual. |
| Consent kedaluwarsa | Pilih **Renew expired consent** di **My reports** selama jendela review masih terbuka dan award belum diotorisasi. |
| Koneksi terputus saat submit | Buka **My reports** → **Resume draft** dengan wallet dan browser yang sama. Buka kunci agar aplikasi memeriksa ID kiriman. Bila sudah diterima, tanda terima akan muncul. Jika belum, gunakan **Retry submission** dengan ID dan persetujuan yang sama selama masih berlaku. Hindari menghapus draf sebelum status kiriman diketahui. |
| Registrasi kunci terputus | Masukkan passphrase yang sama dan pilih **Sign and register key**. **Start over** memeriksa registrasi dan draf lokal sebelum menawarkan penghapusan kunci yang belum terdaftar. |
| Kunci lokal hilang | Pilih **Use backup** atau **Restore key**. Periksa wallet dan program, lalu pilih file `.asc` dan masukkan passphrase laporan. Server tidak memegang kunci pemulihan. |
| Riwayat parsial | Pilih **Refresh** atau jalankan `npm run web:index`. Gunakan RPC dengan riwayat log lengkap melalui `CIPHERBOUNTY_LOG_RPC` bila perlu. Program yang belum terkonfirmasi tetap mengunci workspace privat. |

## API aplikasi

Rute program memakai awalan `/api/programs/{vault}`. Sandbox juga melayani awalan pendek `/api`. Sesi privat memerlukan cookie HttpOnly, `x-cb-account` yang sesuai dan origin yang valid untuk POST. JSON biasa dibatasi 75.000 byte. Submit dan handoff terautentikasi dengan `x-cb-envelope: large` menerima hingga 4.400.000 byte dan ciphertext maksimum 4.200.000 karakter ASCII.

| Rute | Fungsi |
| --- | --- |
| `POST /api/auth/nonce`, `POST /api/auth/verify`, `GET /api/auth/session`, `POST /api/auth/logout` | Kirim `signature` dan `role` saat verifikasi SIWE. Sesi satu jam menyimpan wallet dan peran aktif. Sesi lama tanpa peran memerlukan login ulang setelah migrasi 005. |
| `POST /api/auth/role` | Kirim `role` berupa `researcher`, `customer` atau `triager`. Perpindahan peran mempertahankan masa berlaku sesi. |
| `GET /api/programs`, `POST /api/programs` | Katalog publik dan pendaftaran deployment oleh customer |
| `GET /api/dashboard` | Ringkasan laporan penulis lintas program setelah login, tanpa isi, nominal, kunci atau tanda tangan. Referensi reward hanya dikirim setelah laporan diterima. |
| `GET /api/programs/{vault}` | Snapshot escrow dan peran terkonfirmasi |
| `GET /activity?page=0`, `POST /receipts` | Maksimal 20 event per halaman, header `X-CB-Activity-More` atau `X-CB-Activity-Partial`, verifikasi pointer transaksi |
| `GET /keys`, `POST /keys`, `POST /keys/approve` | Kunci publik dan persetujuan fingerprint. Researcher memakai `GET /keys?view=own` untuk memulihkan draf lokal setelah menerima penugasan baru. Hanya kunci publik milik wallet itu yang dikirim. |
| `POST /reports`, `GET /reports?view=mine` | Pengiriman dan metadata milik penulis |
| `GET /reports?view=inbox`, `GET /reports/{id}?view=inbox` | Metadata triager aktif dan ciphertext satu laporan. Penulis memakai `view=mine` untuk detailnya. |
| `GET /reports?view=funding`, `GET /reports?view=rewards` | Metadata laporan eligible untuk customer dan researcher. UI membaca status reward dari kontrak. |
| `GET /reports/{id}/context` | Riwayat, catatan untuk pemanggil, bukti merge dan draf sesuai hak akses |
| `POST /reports/{id}/decision`, `/consent`, `/handoff`, `/note` | Keputusan, consent baru, pembagian ulang dan catatan |
| `POST /reports/{id}/remediate`, `/close`, `/disclosure` | Penanganan perbaikan dan revisi disclosure |
| `GET /disclosures` | Ringkasan program yang sudah disetujui dan diterbitkan |
