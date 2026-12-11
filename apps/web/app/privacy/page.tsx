import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, LegalSection, SupportEmail } from "@/components/LegalPage";
import { DATA_DELETION_ANCHOR } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Kebijakan Privasi",
  description: "Data apa yang dikumpulkan Klipin Studio, untuk apa dipakai, dengan siapa dibagikan, dan cara menghapusnya.",
  alternates: { canonical: "/privacy" },
};

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Kebijakan Privasi"
      intro={
        <p>
          Kebijakan ini menjelaskan data apa yang dikumpulkan Klipin Studio (&quot;Klipin&quot;, &quot;kami&quot;) saat kamu memakai
          aplikasi kami untuk memotong video, membuat clip dan serial video AI, serta mengunggahnya ke media sosial; untuk apa
          data itu dipakai; dan bagaimana kamu bisa menghapusnya. Dengan memakai Klipin, kamu menyetujui kebijakan ini.
        </p>
      }
    >
      <LegalSection title="1. Data yang kami kumpulkan">
        <ul>
          <li>
            <strong>Data akun:</strong> nama, alamat email, dan password yang disimpan dalam bentuk hash. Jika masuk dengan
            Google, kami menerima nama, email, dan foto profil dari Google.
          </li>
          <li>
            <strong>Konten kamu:</strong> video yang kamu unggah atau link video yang kamu tempel, transkrip, clip, desain,
            serial (tokoh, episode, shot, gambar dan video yang dibuat AI), aset brand (logo, gambar, audio), serta hasil render.
          </li>
          <li>
            <strong>Akun media sosial yang kamu hubungkan:</strong> nama dan ID kanal, halaman, atau akun; token akses OAuth;
            serta statistik postingan yang diunggah lewat Klipin (tayangan, suka, komentar, dibagikan).
          </li>
          <li>
            <strong>Pembayaran:</strong> paket yang dibeli, jumlah, dan status transaksi. Pembayaran diproses oleh Midtrans;
            kami tidak pernah menerima atau menyimpan nomor kartu, PIN, atau data rekening kamu.
          </li>
          <li>
            <strong>Data teknis:</strong> cookie sesi untuk menjaga kamu tetap masuk, alamat IP, dan log server untuk keamanan
            dan perbaikan masalah.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="2. Untuk apa data dipakai">
        <ul>
          <li>Menjalankan layanan: mentranskrip, menyarankan momen, merender clip, membuat gambar dan video serial, lalu mengunggahnya atas perintahmu.</li>
          <li>Menampilkan statistik postingan yang diunggah lewat Klipin.</li>
          <li>Mengelola langganan, kredit, dan pembayaran.</li>
          <li>Mengirim email penting seperti verifikasi akun, reset password, dan notifikasi review clip.</li>
          <li>Menjaga keamanan dan mencegah penyalahgunaan.</li>
        </ul>
        <p>
          Kami <strong>tidak menjual</strong> data kamu, tidak memakainya untuk iklan, dan tidak memakai kontenmu untuk melatih
          model AI kami sendiri.
        </p>
      </LegalSection>

      <LegalSection title="3. Data dari Facebook dan Instagram">
        <p>Saat kamu menghubungkan Facebook atau Instagram, Klipin meminta izin berikut dan hanya memakainya untuk tujuan ini:</p>
        <ul>
          <li>
            <strong>Daftar halaman dan akun Instagram profesional</strong> yang kamu kelola (<code>pages_show_list</code>,{" "}
            <code>business_management</code>, <code>instagram_basic</code>), agar kamu bisa memilih tujuan unggahan.
          </li>
          <li>
            <strong>Mengunggah Reels</strong> ke halaman atau akun yang kamu pilih (<code>pages_manage_posts</code>,{" "}
            <code>instagram_content_publish</code>), hanya saat kamu menekan unggah atau menjadwalkannya.
          </li>
          <li>
            <strong>Membaca statistik</strong> postingan yang diunggah lewat Klipin (<code>pages_read_engagement</code>,{" "}
            <code>read_insights</code>, <code>instagram_manage_insights</code>) untuk ditampilkan di menu Statistik.
          </li>
        </ul>
        <p>
          Kami tidak membaca pesan, postingan lain, atau data teman dan pengikutmu. Token akses disimpan terenkripsi dan bisa
          kamu cabut kapan saja (lihat bagian penghapusan data di bawah).
        </p>
      </LegalSection>

      <LegalSection title="4. Data dari YouTube dan Google">
        <p>
          Klipin memakai YouTube API Services untuk mengunggah clip ke kanalmu, membaca statistiknya, dan memantau kanal yang
          kamu daftarkan. Dengan menghubungkan YouTube, kamu juga terikat pada{" "}
          <a href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">
            Persyaratan Layanan YouTube
          </a>{" "}
          dan{" "}
          <a href="https://policies.google.com/privacy" target="_blank" rel="noreferrer">
            Kebijakan Privasi Google
          </a>
          . Kamu bisa mencabut akses Klipin kapan saja di{" "}
          <a href="https://myaccount.google.com/permissions" target="_blank" rel="noreferrer">
            pengaturan keamanan akun Google
          </a>
          .
        </p>
      </LegalSection>

      <LegalSection title="5. Pihak ketiga yang memproses data">
        <p>Kami hanya membagikan data seperlunya kepada penyedia layanan yang membantu Klipin berjalan:</p>
        <ul>
          <li>
            <strong>Penyedia AI</strong> (seperti Anthropic dan Google Gemini) menerima transkrip, teks episode, atau deskripsi dan
            gambar tokoh untuk menyarankan momen, judul, dan caption, menulis episode, serta membuat gambar dan video serial. Jika kamu memakai API key AI sendiri, teks dikirim ke penyedia
            yang kamu pilih.
          </li>
          <li>
            <strong>Platform media sosial</strong> (YouTube, TikTok, Facebook, Instagram) menerima video dan keterangan yang kamu
            unggah.
          </li>
          <li>
            <strong>Midtrans</strong> memproses pembayaran.
          </li>
          <li>
            <strong>Penyedia email</strong> mengirim email akun dan notifikasi.
          </li>
        </ul>
        <p>Kami juga dapat mengungkapkan data jika diwajibkan oleh hukum yang berlaku di Indonesia.</p>
      </LegalSection>

      <LegalSection title="6. Penyimpanan dan keamanan">
        <p>
          Data disimpan di server yang kami kelola. Token akses media sosial dienkripsi dengan AES-256, password disimpan dalam
          bentuk hash, dan koneksi memakai HTTPS. Data akun dan kontenmu kami simpan selama akunmu aktif, lalu dihapus sesuai
          bagian di bawah.
        </p>
      </LegalSection>

      <LegalSection id={DATA_DELETION_ANCHOR} title="7. Hak kamu dan cara menghapus data">
        <p>Kamu bisa melihat, mengubah, dan menghapus datamu kapan saja:</p>
        <ul>
          <li>
            <strong>Putuskan akun media sosial:</strong> buka <em>Pengaturan → Akun sosial media</em> di Klipin lalu klik{" "}
            <em>Putuskan</em>. Token akses dan jadwal posting akun itu langsung dihapus dari Klipin.
          </li>
          <li>
            <strong>Cabut akses dari Facebook:</strong> di Facebook buka{" "}
            <em>Pengaturan &amp; privasi → Pengaturan → Integrasi Bisnis</em> (Business Integrations), pilih Klipin Studio,
            lalu klik <em>Hapus</em>. Untuk Instagram: <em>Pengaturan → Aplikasi dan situs web</em>.
          </li>
          <li>
            <strong>Hapus konten:</strong> hapus proyek, clip, serial, episode, atau aset dari aplikasi; file sumber dan hasil render
            ikut terhapus dari server kami.
          </li>
          <li>
            <strong>Hapus seluruh akun:</strong> kirim permintaan dari email akunmu. Kami menghapus akun, workspace, konten,
            token, dan statistikmu dalam 30 hari, kecuali catatan transaksi yang wajib kami simpan menurut hukum.
          </li>
        </ul>
        <SupportEmail before="Permintaan penghapusan akun dan pertanyaan tentang datamu dapat dikirim ke" />
      </LegalSection>

      <LegalSection title="8. Pengguna di bawah umur">
        <p>
          Klipin ditujukan untuk pengguna berusia 18 tahun ke atas. Kami tidak dengan sengaja mengumpulkan data pribadi anak.
        </p>
      </LegalSection>

      <LegalSection title="9. Perubahan kebijakan">
        <p>
          Kami dapat memperbarui kebijakan ini. Tanggal di atas akan berubah, dan untuk perubahan penting kami akan
          memberitahumu lewat email atau di aplikasi. Lihat juga <Link href="/terms">Syarat &amp; Ketentuan</Link>.
        </p>
        <SupportEmail before="Pertanyaan tentang kebijakan ini dapat dikirim ke" />
      </LegalSection>
    </LegalPage>
  );
}
