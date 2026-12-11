import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, LegalSection, SupportEmail } from "@/components/LegalPage";
import { DATA_DELETION_ANCHOR } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Syarat & Ketentuan",
  description: "Aturan pemakaian Klipin Studio: akun, kredit dan pembayaran, konten, integrasi media sosial, dan tanggung jawab.",
  alternates: { canonical: "/terms" },
};

export default function TermsPage() {
  return (
    <LegalPage
      title="Syarat & Ketentuan"
      intro={
        <p>
          Syarat ini mengatur pemakaian Klipin Studio (&quot;Klipin&quot;, &quot;kami&quot;), aplikasi untuk memotong video panjang
          menjadi clip pendek, membuat serial video AI, dan mengunggahnya ke media sosial. Dengan membuat akun atau memakai
          Klipin, kamu menyetujui syarat ini dan <Link href="/privacy">Kebijakan Privasi</Link> kami.
        </p>
      }
    >
      <LegalSection title="1. Akun">
        <ul>
          <li>Kamu harus berusia minimal 18 tahun dan memberikan data yang benar saat mendaftar.</li>
          <li>Kamu bertanggung jawab menjaga kerahasiaan password dan semua aktivitas di akun serta workspace-mu.</li>
          <li>Pemilik workspace bertanggung jawab atas anggota yang ia undang.</li>
        </ul>
      </LegalSection>

      <LegalSection title="2. Kredit, paket, dan pembayaran">
        <ul>
          <li>
            Fitur seperti impor, transkrip, saran AI, dan render memakai kredit sesuai tarif yang tertera di menu{" "}
            <em>Langganan &amp; Kredit</em>. Kredit dipotong saat proses dimulai dan dikembalikan otomatis jika proses gagal.
          </li>
          <li>
            Kredit bulanan direset setiap periode dan tidak diakumulasi. Paket berbayar berlaku sampai tanggal yang tertera dan
            kembali ke paket Gratis jika tidak diperpanjang.
          </li>
          <li>
            Harga sudah termasuk PPN. Pembayaran diproses oleh Midtrans. Pembayaran yang sudah berhasil tidak dapat dikembalikan,
            kecuali jika diwajibkan oleh hukum atau terjadi kesalahan tagihan dari pihak kami.
          </li>
          <li>Kami dapat mengubah harga atau tarif kredit dengan pemberitahuan sebelumnya; perubahan tidak berlaku surut.</li>
        </ul>
      </LegalSection>

      <LegalSection title="3. Kontenmu">
        <ul>
          <li>
            Konten yang kamu unggah dan hasilkan tetap milikmu. Kamu memberi kami izin terbatas untuk menyimpan, memproses, dan
            mengunggahnya semata-mata untuk menjalankan layanan bagimu.
          </li>
          <li>
            Kamu menjamin punya hak atas video sumber, musik, dan aset yang kamu pakai, termasuk izin dari pemilik konten saat
            memotong video milik orang lain. Kamu bertanggung jawab penuh atas apa yang kamu unggah.
          </li>
          <li>
            Hasil AI (momen, judul, caption, episode, gambar, dan video) dibuat otomatis dan bisa keliru. Periksa hasilnya sebelum
            dipublikasikan.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="4. Larangan">
        <p>Kamu dilarang memakai Klipin untuk:</p>
        <ul>
          <li>melanggar hak cipta, merek, atau privasi orang lain;</li>
          <li>membuat atau menyebarkan konten yang melanggar hukum, menipu, mengandung kekerasan, ujaran kebencian, atau pornografi;</li>
          <li>membuat konten anak yang tidak pantas atau menyesatkan;</li>
          <li>membuat gambar atau video AI yang meniru orang sungguhan tanpa izin, atau tokoh dan merek milik pihak lain;</li>
          <li>spam, manipulasi interaksi, atau melanggar aturan platform tujuan;</li>
          <li>mengganggu, membebani, atau mencoba membobol sistem Klipin.</li>
        </ul>
        <p>Kami dapat menghapus konten atau menangguhkan akun yang melanggar larangan ini.</p>
      </LegalSection>

      <LegalSection title="5. Integrasi media sosial">
        <p>
          Saat menghubungkan YouTube, TikTok, Facebook, atau Instagram, kamu juga terikat pada ketentuan masing-masing platform,
          termasuk{" "}
          <a href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">
            Persyaratan Layanan YouTube
          </a>
          ,{" "}
          <a href="https://www.tiktok.com/legal/terms-of-service" target="_blank" rel="noreferrer">
            Ketentuan Layanan TikTok
          </a>
          , dan{" "}
          <a href="https://www.facebook.com/terms" target="_blank" rel="noreferrer">
            Ketentuan Meta
          </a>
          . Klipin hanya mengunggah atas perintah atau jadwal yang kamu buat. Kami tidak bertanggung jawab atas keputusan
          platform, misalnya penolakan video, pembatasan jangkauan, atau penangguhan akun.
        </p>
      </LegalSection>

      <LegalSection title="6. Ketersediaan layanan">
        <p>
          Kami berusaha menjaga Klipin tetap berjalan, tetapi layanan disediakan &quot;sebagaimana adanya&quot; tanpa jaminan
          bebas gangguan. Fitur dapat berubah, dan layanan pihak ketiga (AI, platform media sosial, pembayaran) dapat memengaruhi
          ketersediaannya. Simpan salinan konten pentingmu sendiri.
        </p>
      </LegalSection>

      <LegalSection title="7. Batasan tanggung jawab">
        <p>
          Sejauh diizinkan hukum, Klipin tidak bertanggung jawab atas kerugian tidak langsung, kehilangan pendapatan, atau
          kehilangan data. Total tanggung jawab kami terbatas pada jumlah yang kamu bayarkan kepada kami dalam 3 bulan terakhir.
        </p>
      </LegalSection>

      <LegalSection title="8. Penghentian">
        <p>
          Kamu bisa berhenti memakai Klipin dan meminta penghapusan akun kapan saja (lihat{" "}
          <Link href={`/privacy#${DATA_DELETION_ANCHOR}`}>cara menghapus data</Link>). Kami dapat menangguhkan atau menutup akun yang melanggar
          syarat ini.
        </p>
      </LegalSection>

      <LegalSection title="9. Hukum yang berlaku dan perubahan">
        <p>
          Syarat ini tunduk pada hukum Republik Indonesia. Kami dapat memperbarui syarat ini; tanggal di atas akan berubah, dan
          dengan tetap memakai Klipin setelah perubahan, kamu menyetujui versi terbaru.
        </p>
        <SupportEmail before="Pertanyaan tentang syarat ini dapat dikirim ke" />
      </LegalSection>
    </LegalPage>
  );
}
