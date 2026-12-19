# Arsitektur CipherBounty

Satu program mempunyai satu escrow. Alamat escrow memisahkan sesi tampilan, kunci laporan, kebijakan, izin dekripsi, persetujuan reward, dan riwayat. Sesi SIWE mengautentikasi wallet pada origin aplikasi. Setiap rute memeriksa lagi peran dan keanggotaan pada program serta laporan yang dituju.

```mermaid
flowchart LR
  A[Researcher] --> B[Browser dan wallet]
  T[Triager] --> B
  S[Sponsor] --> B
  B -->|SIWE, kunci publik, pesan terenkripsi| API[Next.js API]
  API -->|SQL berparameter| DB[(PostgreSQL lokal)]
  API -->|Status dan receipt| RPC[RPC BSC Testnet 97]
  RPC -->|Log terkonfirmasi| I[Indexer]
  I -->|Event dan checkpoint| DB
  B -->|Transaksi bertanda tangan| V[ProgramEscrow V1 atau V2]
  B -->|Input dan izin dekripsi| Z[Zama SDK dan relayer]
  V -->|Operasi FHE dan ACL| F[FHEVM]
  V -->|Transfer rahasia| C[cUSDCMock]
  Z -->|Bukti hasil ke pemanggil| B
  B -->|Finalisasi dengan bukti| V
  API -->|Opsional, repo dan nomor PR| G[GitHub REST]
```

## Dari laporan sampai pembayaran

```mermaid
sequenceDiagram
  participant R as Researcher
  participant API as API lokal
  participant T as Triager
  participant S as Sponsor
  participant E as Escrow
  participant Z as Zama
  S->>E: Fund dengan input terenkripsi
  S->>Z: Minta bukti hasil
  S->>E: Finalize deposit
  T->>API: Kunci publik bertanda tangan
  S->>API: Setujui fingerprint dan penugasan
  R->>API: Laporan dan lampiran terenkripsi + consent EIP-712
  API->>T: Envelope untuk triager aktif
  T->>API: Review, keputusan, catatan terpisah
  T->>E: Authorize award dengan consent researcher
  S->>E: Reserve dengan input terenkripsi
  S->>Z: Minta bukti hasil
  S->>E: Finalize reservation
  R->>E: Claim
  R->>Z: Minta bukti hasil
  R->>E: Finalize claim
  opt Researcher memilih ikut
    R->>E: Catat satu payout terverifikasi
    R->>Z: Baca total privat dengan izin wallet
  end
  S->>E: Tutup intake
  Note over S,E: Tunggu sampai refundAfter
  S->>E: Refund saldo yang belum dicadangkan
  S->>Z: Minta bukti hasil
  S->>E: Finalize refund
```

## Keputusan dan dana

- Status laporan mengikuti `Submitted → In review → Accepted → Remediated → Closed`. Triager dapat memilih `Rejected` atau `Duplicate` dari `In review`. Sponsor mencatat perbaikan dan researcher mengonfirmasi penutupan. Transisi menyimpan revisi serta riwayat dalam satu pernyataan SQL. Saat data lama diimpor, riwayat dimulai dari status yang diketahui.
- Hak atas dana mengikuti `statusOf` di escrow. Keputusan Accepted belum menjamin reservasi. Perubahan status perbaikan, disclosure, dan reputasi tidak menyentuh hak klaim. Satu operasi dana aktif per escrow. Pemanggil boleh melanjutkan finalisasi menggunakan bukti KMS untuk handle dan nomor operasi yang sama.
- Saldo yang bergerak ditentukan oleh hasil transfer token. Hasil nol tidak mengurangi hak tagih. Pada V2, pembayaran parsial dihitung kumulatif. Klaim berikutnya hanya meminta selisih. Saldo tersedia tidak mencakup cadangan. Setelah `refundAfter`, reservasi baru berhenti dan cadangan lama masih bisa diklaim.
- V1 tetap dapat direproduksi untuk Sandbox dan Lab. V2 menyimpan triager awal pada komitmen kebijakan. Sponsor menominasikan pengganti dan pengganti menerima peran. Aplikasi mengecek identitas kontrak serta penugasan di blok terbaru dan blok yang sudah memiliki tiga konfirmasi. Jika berbeda, akses privat ditunda. Setiap pergantian menambah nomor penugasan dan membatalkan persetujuan kunci sebelumnya.
- Penulis memilih pembagian ulang per laporan. Browser membuka salinan milik penulis, memeriksa kunci baru dan menandatangani envelope baru. Triager lama tidak bisa mengambil laporan melalui API. File yang sudah diunduh dan hasil dekripsi sebelumnya tetap dapat berada di perangkat lama.
- Reputasi V2 adalah total privat per program dari pembayaran yang dipilih penerima. Kontrak hanya menerima status Paid satu kali per referensi, mengakumulasi unit dasar dalam `euint128` dan memberi izin dekripsi pengguna kepada penerima. Keikutsertaan dan identitas wallet terlihat di chain. Tidak ada papan peringkat.

## Pemisahan data

| Artefak | Pihak yang bisa membaca isi | Metadata dan batas |
| --- | --- | --- |
| Laporan dan lampiran | Researcher dan triager penerima | API mengetahui wallet, waktu, ukuran, ID acak dan status. Nama file ada dalam ciphertext. |
| Feedback | Triager pengirim dan researcher | Satu pesan per penugasan. |
| Rekomendasi | Triager pengirim dan sponsor | Severity, nominal saran, dan alasan terenkripsi. Saran tidak otomatis memindahkan dana. |
| Bukti GitHub | Pihak pada laporan | URL PR publik, SHA dan waktu merge disimpan sebagai metadata. Verifikasi merge tidak memastikan perbaikan benar. |
| Draf disclosure | Researcher dan sponsor | API menyimpan ciphertext, nomor versi, digest dengan salt acak di dalam pesan, dan persetujuan wallet. |
| Ringkasan terbit | Pengunjung program | Endpoint publik hanya mengirim teks dan waktu. Teks asli yang disetujui dikirim saat aksi terbit. |
| Saldo tersedia | Sponsor | Mint, approve dan wrap token biasa memperlihatkan jumlah. |
| Nominal yang dicadangkan | Sponsor dan penerima setelah reservasi berhasil | Batas per reward dan hasil reservasi bersifat publik. |
| Nominal yang ditransfer | Sponsor dan penerima | Kode hasil, aksi, alamat dan waktu bersifat publik. |
| Total privat per escrow | Researcher yang memilih untuk ikut | Transaksi opt-in bersifat publik. |

Aplikasi memeriksa binding pesan terhadap escrow, laporan, pengirim, penerima dan versi sebelum menampilkan isi. Setiap pihak menandatangani digest revisi yang sama untuk publikasi. Revisi menghapus persetujuan terdahulu. Saat publikasi, server mengunci baris, memeriksa kedua tanda tangan dan membandingkan digest dengan teks yang dikirim. Persetujuan dapat ditarik sebelum terbit.

## Riwayat terkonfirmasi

`npm run web:index` dapat dijalankan ulang. [Indexer](../server/indexer.ts) memproses maksimal 4.500 blok per rentang dan menyimpan posisi serta hash blok terakhir. Kunci event berupa chain, hash transaksi dan indeks log. Hanya event finalisasi klaim sukses yang menghasilkan referensi pembayaran. Bila hash checkpoint berganti, proyeksi publik untuk program tersebut dibangun ulang. Data laporan dan kunci tidak ditulis oleh indexer.

Aplikasi memproses satu rentang tambahan saat riwayat dibuka. Ketika RPC arsip tidak tersedia, halaman pertama menggabungkan hasil tersimpan dan receipt yang dapat diverifikasi lalu memberi tanda bahwa data belum lengkap. Gunakan [daftar RPC BNB Chain](https://docs.bnbchain.org/bnb-smart-chain/developers/json_rpc/json-rpc-endpoint/) untuk memilih endpoint yang menyimpan log historis. Status pembayaran di UI selalu diperiksa lewat kontrak.
