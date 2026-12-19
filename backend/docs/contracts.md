# Kontrak dan klien Zama

Tes kontrak memerlukan [Foundry](https://getfoundry.sh/introduction/installation/). Versi yang diuji adalah Node.js 22.23.5, Forge 1.7.1 dan Solidity 0.8.30 dengan EVM Cancun. Build pertama memerlukan jaringan untuk mengunduh dependensi dan compiler bila belum tersedia. Jalankan perintah npm dari root repo. Jika memanggil `forge` secara langsung, jalankan `npm run forge:setup` setelah instalasi, lalu masuk ke folder `backend/`.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test
npm run testnet:verify
npm run testnet:verify:web
npm run testnet:verify:lab
npm run testnet:verify:release
```

`npm test` mengompilasi kontrak, memeriksa kesesuaian ABI dan bytecode, tipe TypeScript dan format Solidity, lalu menjalankan tes lokal. Setelah mengubah kontrak, jalankan `npm run abi` dan periksa [ABI](../packages/chain/src/abi.ts) dan [bytecode deployment](../packages/chain/src/bytecode.ts). Keempat perintah verifikasi membutuhkan jaringan dan berjalan tanpa wallet. Perintah tersebut memeriksa receipt, pasangan event operasi, peran dan status reward. [Pembaca receipt](../packages/chain/src/history.ts) mencoba RPC kedua saat receipt lama tidak tersedia di RPC pertama.

| Perintah | Yang diperiksa |
| --- | --- |
| `npm run test:contracts` | [Skenario Foundry](../contracts/test/ProgramEscrow.t.sol) dengan simulasi FHEVM dan tanda tangan KMS lokal, termasuk pengujian acak atas dua reward dan refund. |
| `npm run test:client` | Konversi nominal, persetujuan EIP-712, pergantian wallet, ACL, dan pemulihan operasi tertunda dengan respons SDK dan RPC simulasi. |
| `npm run test:fork` | [Alur token sponsor](../contracts/fork/BscToken.t.sol) di fork lokal BSC Testnet. Menggunakan kontrak token dari chain 97 dan simulasi FHEVM serta KMS dari Zama Foundry. |
| `npm run test:relayer` | [Skrip Node](../scripts/check-zama.ts) membuat akun sementara, mengenkripsi 1,25 lewat SDK dengan relayer testnet, lalu menguji calldata dan digest EIP-712 pada [fork dengan verifier asli](../contracts/relayer/InputProof.t.sol). Uji berhenti saat deposit berstatus pending. |
| `npm run deploy:dry` | [Simulasi deploy](../contracts/script/Deploy.s.sol) dengan sponsor dan triager sintetis, batas 100 cUSDCMock dan masa penyelesaian dua hari. Alamat hasil simulasi tidak bisa dipakai sebagai alamat deployment publik. |

Tiga perintah terakhir memerlukan jaringan. Tidak ada perintah di atas yang menyiarkan transaksi atau membutuhkan private key pengguna. Jika RPC publik mengembalikan `missing trie node`, ulangi dengan fork baru atau ganti endpoint `bnb_smart_chain_testnet` di [foundry.toml](../foundry.toml) dengan RPC arsip chain 97. Jangan simpan URL berkredensial di Git.

## Mengulang alur V1 dengan akun demo lokal

Untuk program V2 gunakan [alur browser](../../frontend/docs/web.md). Skrip di bagian ini mempertahankan alur awal V1.

Setelah demo pertama selesai dan `run.json` menyimpan status verifikasi, pemanggilan ulang alur memeriksa receipt dan nominal transfer reward pertama. Saldo wallet dan anggaran bisa berubah karena transaksi aplikasi berikutnya. Gunakan perintah `verify` di atas untuk pemeriksaan publik tanpa akses ke wallet.

Jalankan satu proses saja pada satu waktu. Perintah `prepare` membuat tiga akun uji jika belum tersedia, membaca konfigurasi token dan mengecek gas. Akun tersimpan lokal dalam berkas tanpa enkripsi di `~/.local/share/cipherbounty/bsc-testnet/` di luar Git. Direktori memakai mode 0700 dan berkas akun 0600. Jangan membagikan berkas akun, menggunakannya di mainnet atau mengirim aset bernilai ke alamat ini.

```sh
npm run testnet:prepare
```

Untuk demo baru, [isi gas tBNB](https://docs.bnbchain.org/bnb-smart-chain/developers/faucet/) pada alamat sponsor yang dicetak. Skrip memeriksa saldo awal minimal 0,005 tBNB sebelum deploy. **Tiga perintah berikut dapat menyiarkan transaksi ke chain 97** dan melanjutkan tahapan sebelumnya bila perlu.

```sh
npm run testnet:deploy
npm run testnet:fund
npm run testnet:claim
```

Perintah `claim` juga menyiapkan gas 0,0001 tBNB untuk triager dan 0,0005 tBNB untuk penerima dari akun sponsor. Script memakai satu escrow dan satu reward per sesi lokal. Hash tiap transaksi disimpan ke `run.json` di direktori akun sebelum broadcast. Eksekusi ulang memeriksa receipt yang sama. Jika hash belum ditemukan, periksa jaringan dan nonce sebelum mengambil tindakan. Jangan menghapus riwayat untuk mengulangi transfer. Jika relayer tertunda, jalankan kembali perintah yang terhenti untuk melanjutkan finalisasi. Manifest publik tetap mengacu pada demo awal.

## Alur dana di BSC Testnet

Konfigurasi [aset uji Zama](https://www.zama.org/post/zama-developer-program-mainnet-season-6-build-confidential-finance-on-bnb-chain) menggunakan [USDCMock](https://testnet.bscscan.com/address/0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC) dan [cUSDCMock](https://testnet.bscscan.com/address/0xbD875FBC6048461f703691793049Da082CeF9e78). Script memeriksa chain 97, antarmuka ERC-7984, simbol, enam desimal, aset dasar dan rasio 1 banding 1. Sponsor menjadi `owner` saat deploy. Alamat triager awal, batas per reward dalam unit terkecil, masa penyelesaian dalam detik dan hash kebijakan publik ditetapkan saat deploy.

1. **Pendanaan.** Sponsor memberi allowance USDCMock kepada wrapper lalu memanggil `wrap`. Pada token cUSDCMock, beri izin `setOperator(escrow, expiry)` berumur pendek. Gunakan `fund` dan finalisasi hasilnya. Transfer langsung ke alamat escrow tidak masuk pembukuan program. Deposit positif pertama membuka program. Hanya jumlah yang berpindah yang dicatat.
2. **Persetujuan.** Buat `awardId` acak 32 byte terpisah dari ID laporan. Penerima menandatangani `awardConsentTypedData` dengan ID, alamatnya, nonce sekali pakai, dan tenggat Unix dalam detik. Domain EIP-712 mengikat tanda tangan ke CipherBounty versi 1, chain 97 dan alamat escrow. Triager mengirim `authorizeAward`. Persetujuan ini mengikat penerima ke reward, sementara nominal ditetapkan sponsor.
3. **Reservasi.** Sponsor memanggil `reserve` dengan input terenkripsi. Kontrak memeriksa jumlah positif, batas reward dan saldo tersedia. Hasil yang gagal menjadi `NeedsRevision` tanpa mengurangi saldo. Setelah sukses, penerima memperoleh akses dekripsi nominal reward.
4. **Klaim.** Penerima memanggil `claim`. Periksa `Finalized` untuk operasi itu dan `statusOf(awardId)` sebelum menampilkan `Paid`. Transfer nol mengembalikan status ke `Reserved` sehingga klaim bisa dicoba lagi. Transfer sebagian masuk `Reconcile`. V1 menunggu rekonsiliasi manual. V2 mengakumulasi pembayaran aktual dan hanya mentransfer sisa saat penerima mengulang klaim.
5. **Penutupan.** Sponsor memanggil `closeIntake`. Triager dan sponsor masih dapat menyelesaikan otorisasi serta reservasi selama waktu blok kurang dari `refundAfter`. Sejak batas itu, sponsor bisa menarik saldo bebas lewat `refundAvailable`. Refund parsial menyisakan selisih untuk percobaan berikutnya. Reward yang sudah dicadangkan tetap bisa diklaim setelah `Settled`.

Skenario fork memulai dengan 100 token. Deposit 101 gagal, deposit 100 berhasil, lalu pembayaran 40 menyisakan 60. Reservasi kedua sebesar 70 ditolak. Sponsor merevisi award yang sama menjadi 1. Setelah klaim, penerima mendapatkan total 41 dan sponsor menarik kembali 59. Simulator memakai jumlah aset dasar publik sebagai batas atas suplai wrapper sebelum fork lewat `forkUnknown`. Tes ini tidak mengungkap suplai rahasia atau saldo historis pengguna.

## Menghubungkan klien

[Klien](../packages/chain/src/escrow.ts) menyiapkan calldata untuk aplikasi. Buat satu instance per wallet dan escrow dengan dua klien viem di chain 97. Di browser gunakan relayer bawaan. Di Node berikan `relayer: node()` dari `@zama-fhe/sdk/node` seperti pada [tes integrasi](../scripts/check-zama.ts). Contoh ini mengasumsikan wallet sponsor sudah tersambung dan sponsor telah menunjuk escrow sebagai operator pada cUSDCMock.

```ts
import { createEscrow } from "./backend/packages/chain/src/index.ts"

const client = createEscrow({ escrow, publicClient, walletClient })
const funding = await client.prepareFunding("100")
// Aplikasi memeriksa akun, meminta persetujuan wallet dan menunggu receipt.
// Setelah transaksi terkirim, gunakan ID dari event Requested milik transaksi itu.
```

- `parseAmount("1.25")` menghasilkan `1_250_000n`. Klien menolak lebih dari enam angka pecahan dan tidak membulatkan.
- `prepareReservation(awardId, "40")` menyiapkan reservasi. Fungsi lain seperti `authorizeAward`, `claim` dan `refundAvailable` tersedia melalui `programEscrowAbi`. Gunakan `programEscrowV2Abi` untuk `nominateTriager`, `acceptTriage`, `recordReputation` dan `reputation`.
- Untuk setiap `fund`, `reserve`, `claim` dan `refundAvailable`, simpan ID dari `Requested`. Cek `readPending()` dan cocokkan ID, jenis operasi, dan award. Panggil `prepareFinalization(id)` untuk memperoleh calldata `finalize` dengan bukti Zama. Siapa pun boleh mengirim finalisasi. Kontrak memeriksa tanda tangan terhadap handle hasil yang tersimpan.
- Jika relayer terlambat, lanjutkan finalisasi ID yang sama. Jika orang lain sudah memfinalisasi, baca event dan status terbaru. Jangan mengirim ulang transfer hanya karena halaman dimuat ulang. Satu escrow hanya memproses satu operasi dana pada satu waktu.
- `decryptAmount(handle)` menggunakan izin wallet. Sponsor dapat membuka saldo tersedia. Penerima dapat membuka nominal reward miliknya setelah reservasi berhasil. Hentikan klien dengan `client.dispose()` ketika akun atau jaringan berganti.

## Batas privasi dan kesiapan

- [Dekripsi publik](https://docs.zama.org/protocol/solidity-guides/confidential-smart-contracts/public-decryption.md) hanya membuka kode hasil operasi, yaitu 0 gagal, 1 sukses dan 2 parsial. Alamat, ID acak, waktu, batas reward, status dan aktivitas wrapping tetap dapat diamati. Jangan masukkan judul laporan, severity, URL atau data pribadi ke calldata atau event.
- Coprocessor testnet tidak memproses event fork lokal. Demo publik menguji deposit, reservasi dan klaim sampai finalisasi dan pembacaan privat. Relay juga memfinalisasi refund di testnet. Transfer parsial dan percobaan ulangnya diuji di simulasi Foundry. Operasi tertunda dapat menahan pergerakan dana bila bukti tidak tersedia. Penerima di V2 harus meminta klaim sisa secara eksplisit.
- [OpenZeppelin Confidential Contracts](https://docs.openzeppelin.com/confidential-contracts/token) 0.5.3 mendeklarasikan peer `@fhevm/solidity` 0.11.1. Proyek menggunakan override 0.14.9 agar konfigurasi BSC dan [Zama Foundry](https://docs.zama.org/protocol/solidity-guides/foundry/quickstart) konsisten. Uji ulang integrasi ketika mengganti versi. Forge memperingatkan penggunaan `block.timestamp` untuk tenggat persetujuan dan masa penyelesaian. Batas ini menggunakan waktu blok.
- Pola pemisahan tahap dan skenario uji terinspirasi [wearelazydev-smart-contract pada 72b618a](https://github.com/wearelazydev/wearelazydev-smart-contract/tree/72b618a). Kontrak dan klien CipherBounty ditulis baru. Kontrak ini ditujukan untuk pengujian dengan aset simulasi.
