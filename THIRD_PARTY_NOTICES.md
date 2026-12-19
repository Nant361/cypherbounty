# Asal komponen CipherBounty

## WeAreLazyDev

Referensi struktur frontend berasal dari [wearelazydev-frontend pada revisi b540766](https://github.com/wearelazydev/wearelazydev-frontend/tree/b540766b8e34fd705f3e512c97c418e6316ae174). Clone yang diperiksa tidak memiliki file lisensi khusus frontend di root. CipherBounty mengadaptasi pola penggunaan pustaka dan alur, dengan implementasi komponen sendiri. Tidak ada berkas sumber, aset merek, konfigurasi akun, respons API, alamat deployment atau ABI lama yang disalin dari clone.

| Rujukan di clone | Penerapan di CipherBounty |
| --- | --- |
| `src/app/layout.tsx` dan `src/lib/WagmiProviderWrapper.tsx` | [Shell Next.js](frontend/src/components/app-shell.tsx) menyusun provider wagmi dan TanStack Query. Cache privat terpisah untuk setiap wallet dan chain. |
| `src/lib/hooks/use-wallet.tsx` dan `src/components/ui/WalletConnect.tsx` | [Hook wallet](frontend/src/lib/use-wallet.ts) dan [dialog koneksi](frontend/src/components/wallet.tsx) memakai konektor wallet browser, chain 97 dan login SIWE. |
| `src/app/issues/page.tsx` dan `src/app/issues/create/page.tsx` | Pola daftar dan formulir di [My reports](frontend/src/components/reports.tsx) serta [Submit report](frontend/src/components/submit.tsx). Isi laporan dienkripsi di browser. |
| `src/lib/hooks/use-claim-rewards.tsx` | [Rewards](frontend/src/components/rewards.tsx) dan [status transaksi](frontend/src/components/transactions.tsx) memakai ABI ProgramEscrow, konfirmasi receipt dan hasil Zama. |
| `eslint.config.mjs` | [Lint aplikasi](frontend/eslint.config.mjs) mengaktifkan aturan Next.js Core Web Vitals, React Hooks dan TypeScript. |

## Desain dan distribusi

- [Vercel di Design Systems Surf](https://designsystems.surf/design-systems/vercel) dan [Geist](https://vercel.com/geist) menjadi acuan tipografi, kontras, garis pemisah dan hierarki. Logo C dan ilustrasi escrow dibuat untuk CipherBounty. Simbol jaringan dan token menjadi penanda aset uji. Tidak ada afiliasi yang tersirat.
- Geist Sans dan Geist Mono berasal dari `@fontsource-variable/geist` dan `@fontsource-variable/geist-mono`, keduanya OFL-1.1. Ikon tindakan memakai `lucide-react`, ISC.
- [OpenPGP.js](https://github.com/openpgpjs/openpgpjs) menyediakan enkripsi laporan, LGPL-3.0+. [viem](https://github.com/wevm/viem) menyediakan klien EVM, MIT. `@zama-fhe/sdk` menyediakan enkripsi FHE dan relayer, BSD-3-Clause-Clear. [Skrip aset](frontend/web-assets.mjs) menyalin worker dari paket terpasang tanpa memodifikasinya sebelum dev dan build.
- Lihat [lockfile](package-lock.json) untuk versi dan metadata dependensi. Pertahankan pemberitahuan lisensi dari paket yang didistribusikan.
