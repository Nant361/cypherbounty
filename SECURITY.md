# Keamanan CipherBounty

Aplikasi ini untuk simulasi di BSC Testnet 97 dengan data sintetis dan cUSDCMock. Kontrak belum melalui audit independen. Jangan gunakan aset bernilai, kunci wallet utama atau temuan keamanan yang belum dipublikasikan.

## Melaporkan masalah

Hindari memasukkan detail sensitif ke issue publik, pull request, blockchain atau form demo. Jika tersedia, gunakan kanal pelaporan privat GitHub untuk repo ini. Jika tidak tersedia, minta kanal privat kepada maintainer dengan menyebutkan komponen dan versi saja. Gunakan kasus sintetis untuk menjelaskan perilaku yang diharapkan dan yang terlihat. Jangan mengirim seed phrase, private key, signature login, backup, cookie atau data pihak lain.

## Batas

Enkripsi laporan, otorisasi wallet dan komputasi reward memiliki batas akses yang berbeda. Metadata interaksi bisa terlihat pada server atau chain. Aplikasi tidak bisa menarik kembali salinan yang sudah didekripsi. [Arsitektur](backend/docs/architecture.md) menjelaskan siapa yang dapat membaca setiap artefak. [Panduan operasional](backend/docs/operations.md) menjelaskan pemulihan, retensi, sengketa dan respons insiden.
