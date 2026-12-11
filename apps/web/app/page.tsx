import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  BadgeCheck,
  Brain,
  Building2,
  CalendarClock,
  Captions,
  Check,
  ChevronDown,
  Clapperboard,
  Crop,
  GraduationCap,
  KeyRound,
  Link2,
  Mic,
  Palette,
  Send,
  ShieldCheck,
  Sparkles,
  Store,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { Logo } from "@/components/ui";
import { HeroDemo } from "@/components/landing/HeroDemo";
import { NavAuth } from "@/components/landing/NavAuth";
import { Pricing } from "@/components/landing/Pricing";
import { PUBLIC_PLANS, SITE_URL } from "@/lib/plans";
import { PLATFORM_LABEL, PLATFORMS } from "@/lib/api";

const TITLE = "Klipin Studio: AI Video Clipper, Ubah Video Panjang Jadi Shorts, TikTok & Reels";
const DESCRIPTION =
  "Potong podcast, webinar, dan video YouTube jadi puluhan clip vertikal siap viral dengan AI. Caption otomatis bahasa Indonesia, crop 9:16, dan upload langsung ke YouTube Shorts, TikTok, Instagram Reels, dan Facebook Reels. Mulai gratis.";

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  keywords: [
    "AI video clipper",
    "potong video otomatis",
    "video ke shorts",
    "clip podcast",
    "auto caption bahasa indonesia",
    "aplikasi edit video tiktok",
    "repurpose video",
    "youtube shorts generator",
  ],
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    locale: "id_ID",
    url: "/",
    siteName: "Klipin Studio",
    title: "Ubah 1 video panjang jadi puluhan clip viral, otomatis",
    description: DESCRIPTION,
  },
  twitter: {
    card: "summary_large_image",
    title: "Klipin Studio: AI Video Clipper untuk kreator Indonesia",
    description: DESCRIPTION,
  },
};

const FAQ: { q: string; a: string }[] = [
  {
    q: "Apa itu Klipin Studio?",
    a: "Klipin Studio adalah AI video clipper. Kamu memasukkan video panjang seperti podcast, webinar, live stream, atau video YouTube, lalu AI mencari momen paling menarik dan mengubahnya jadi clip vertikal 9:16 lengkap dengan caption otomatis, siap diunggah ke YouTube Shorts, TikTok, Instagram Reels, dan Facebook Reels.",
  },
  {
    q: "Apakah benar-benar gratis untuk dicoba?",
    a: "Ya. Plan Gratis memberi 60 kredit setiap bulan tanpa kartu kredit. Cukup untuk memotong video 20 menit menjadi beberapa clip dan melihat sendiri hasilnya. Clip di plan Gratis memakai watermark kecil.",
  },
  {
    q: "Bagaimana sistem kreditnya?",
    a: "Setiap plan mendapat jatah kredit bulanan. Import video memakai 1 kredit per menit (2 kredit per menit jika perlu transkrip whisper), saran AI Standar mulai 2 kredit per video, dan render memakai 1 kredit per 30 detik clip. Voice-over, publish, dan penjadwalan gratis. Kredit dikembalikan otomatis jika proses gagal.",
  },
  {
    q: "Apakah langganan diperpanjang otomatis?",
    a: "Tidak. Semua plan bersifat prabayar. Kamu membayar untuk 1 bulan atau 1 tahun, dan memperpanjang sendiri saat dibutuhkan. Tidak ada tagihan kejutan.",
  },
  {
    q: "Metode pembayaran apa saja yang tersedia?",
    a: "Pembayaran diproses oleh Midtrans: QRIS, GoPay, ShopeePay, transfer virtual account bank, dan kartu kredit/debit. Harga sudah termasuk PPN.",
  },
  {
    q: "Bahasa apa saja yang didukung?",
    a: "Transkrip dan caption mendukung Bahasa Indonesia dan Inggris, serta deteksi bahasa otomatis. Caption bisa diedit kata per kata sebelum dirender.",
  },
  {
    q: "Bisa pakai API key AI sendiri?",
    a: "Bisa, mulai plan Kreator. Hubungkan API key Anthropic, OpenAI, OpenRouter, Groq, Gemini, atau DeepSeek, dan saran AI tidak memotong kredit. Key disimpan terenkripsi dan dicek ke provider sebelum disimpan.",
  },
  {
    q: "Bisakah saya bekerja bersama tim atau klien?",
    a: "Bisa. Klipin berbasis workspace: undang editor atau klien ke workspace, bagikan preset gaya dan akun sosial media, dan atur batas kredit tiap anggota. Agensi bisa membuat workspace terpisah untuk setiap klien.",
  },
  {
    q: "Berapa lama video saya disimpan?",
    a: "Video sumber disimpan 7 hingga 90 hari dan clip hasil render 14 hingga 180 hari, tergantung plan. Setelah itu file dihapus otomatis, sementara transkrip dan pengaturan clip tetap ada.",
  },
];

const jsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${SITE_URL}/#org`,
      name: "Klipin Studio",
      url: SITE_URL,
      logo: `${SITE_URL}/icon.svg`,
    },
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      url: SITE_URL,
      name: "Klipin Studio",
      inLanguage: "id-ID",
      publisher: { "@id": `${SITE_URL}/#org` },
    },
    {
      "@type": "SoftwareApplication",
      name: "Klipin Studio",
      applicationCategory: "MultimediaApplication",
      operatingSystem: "Web",
      inLanguage: "id-ID",
      description: DESCRIPTION,
      url: SITE_URL,
      offers: PUBLIC_PLANS.map((p) => ({
        "@type": "Offer",
        name: p.name,
        price: p.priceMonthly,
        priceCurrency: "IDR",
        url: `${SITE_URL}/#harga`,
      })),
    },
    {
      "@type": "FAQPage",
      mainEntity: FAQ.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
    },
  ],
};

const NAV = [
  ["Fitur", "#fitur"],
  ["Cara kerja", "#cara-kerja"],
  ["Harga", "#harga"],
  ["FAQ", "#faq"],
] as const;

export default function Landing() {
  return (
    <div className="min-h-screen overflow-x-clip">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />

      {/* ── Nav */}
      <header className="sticky top-0 z-40 border-b border-line/60 bg-bg/80 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-6 px-5">
          <Link href="/" aria-label="Klipin Studio, beranda">
            <Logo />
          </Link>
          <nav aria-label="Navigasi utama" className="hidden items-center gap-1 text-sm md:flex">
            {NAV.map(([label, href]) => (
              <a key={href} href={href} className="rounded-lg px-3 py-1.5 text-muted transition hover:text-fg">
                {label}
              </a>
            ))}
          </nav>
          <div className="ml-auto">
            <NavAuth />
          </div>
        </div>
      </header>

      <main>
        {/* ── Hero */}
        <section className="relative px-5 pb-20 pt-16 md:pt-24">
          <div className="grain pointer-events-none absolute inset-0 -z-10 opacity-40 [mask-image:radial-gradient(70%_60%_at_50%_0%,black,transparent)]" />
          <div className="mx-auto max-w-4xl text-center">
            <p className="mx-auto inline-flex items-center gap-2 rounded-full border border-line bg-panel px-3 py-1 text-xs font-medium">
              <span className="rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-bold text-white">BARU</span>
              AI video clipper buatan Indonesia, untuk kreator Indonesia
            </p>
            <h1 className="mt-6 text-balance text-4xl font-extrabold leading-[1.05] tracking-tight sm:text-6xl md:text-7xl">
              Ubah 1 video panjang jadi{" "}
              <span className="relative whitespace-nowrap text-accent">
                puluhan clip viral
                <svg viewBox="0 0 300 12" className="absolute -bottom-2 left-0 w-full text-accent/60" aria-hidden preserveAspectRatio="none">
                  <path d="M2 9c60-6 140-8 296-4" stroke="currentColor" strokeWidth="4" fill="none" strokeLinecap="round" />
                </svg>
              </span>
              , otomatis.
            </h1>
            <p className="mx-auto mt-6 max-w-2xl text-pretty text-lg text-muted">
              Tempel link YouTube atau upload video. AI Klipin menemukan momen paling menarik, menambahkan caption animasi berbahasa Indonesia, memotong ke
              format 9:16, lalu mengunggahnya ke <b className="text-fg">YouTube Shorts</b>, <b className="text-fg">TikTok</b>,{" "}
              <b className="text-fg">Instagram Reels</b>, dan <b className="text-fg">Facebook Reels</b>.
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Link
                href="/register"
                className="group inline-flex h-13 items-center gap-2 rounded-2xl bg-accent px-7 text-base font-semibold text-white shadow-[0_16px_40px_-12px_var(--accent)] transition hover:brightness-110"
              >
                Coba gratis sekarang
                <ArrowRight className="size-4 transition group-hover:translate-x-0.5" />
              </Link>
              <a href="#cara-kerja" className="inline-flex h-13 items-center rounded-2xl border border-line bg-panel px-6 text-base font-medium transition hover:bg-panel-2">
                Lihat cara kerjanya
              </a>
            </div>
            <ul className="mt-5 flex flex-wrap justify-center gap-x-5 gap-y-1 text-sm text-muted">
              {["60 kredit gratis tiap bulan", "Tanpa kartu kredit", "Bayar pakai QRIS & e-wallet"].map((t) => (
                <li key={t} className="inline-flex items-center gap-1.5">
                  <Check className="size-4 text-ok" /> {t}
                </li>
              ))}
            </ul>
          </div>
          <HeroDemo />
        </section>

        {/* ── Platforms */}
        <section aria-label="Platform tujuan" className="border-y border-line bg-panel/60 px-5 py-8">
          <div className="mx-auto flex max-w-5xl flex-col items-center gap-4 text-center md:flex-row md:justify-between md:text-left">
            <p className="text-sm text-muted">Satu kali edit, tayang di semua platform video pendek:</p>
            <ul className="flex flex-wrap justify-center gap-x-8 gap-y-2 text-lg font-bold tracking-tight">
              {PLATFORMS.map((p) => (
                <li key={p}>{PLATFORM_LABEL[p]}</li>
              ))}
              <li className="text-muted">+ download MP4</li>
            </ul>
          </div>
        </section>

        {/* ── Problem / solution */}
        <section className="px-5 py-24">
          <div className="mx-auto max-w-6xl">
            <SectionHead
              eyebrow="Kenapa Klipin"
              title="Video panjangmu menyimpan puluhan konten. Sayang kalau cuma ditonton sekali."
              desc="Algoritma sekarang mendorong video pendek. Masalahnya, memotong satu podcast jadi belasan clip secara manual bisa menghabiskan seharian. Klipin mengerjakan bagian yang membosankan, kamu tinggal memilih dan memoles."
            />
            <div className="mt-14 grid gap-4 md:grid-cols-2">
              <div className="rounded-3xl border border-line bg-panel p-7">
                <p className="text-sm font-semibold uppercase tracking-widest text-muted">Cara lama</p>
                <ul className="mt-5 space-y-3.5">
                  {[
                    "Menonton ulang video berjam-jam demi mencari bagian yang menarik",
                    "Mengetik caption satu per satu, menyamakan timing kata demi kata",
                    "Mengatur crop vertikal dan template manual di aplikasi edit",
                    "Export, pindahkan file, lalu upload satu per satu ke tiap platform",
                  ].map((t) => (
                    <li key={t} className="flex gap-3 text-muted">
                      <X className="mt-0.5 size-5 shrink-0 text-bad" /> {t}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="relative overflow-hidden rounded-3xl border border-accent/40 bg-panel p-7">
                <div className="pointer-events-none absolute -right-20 -top-20 size-64 rounded-full bg-accent/15 blur-3xl" />
                <p className="text-sm font-semibold uppercase tracking-widest text-accent">Dengan Klipin</p>
                <ul className="mt-5 space-y-3.5">
                  {[
                    "AI membaca seluruh transkrip dan memberi skor pada momen yang paling layak jadi clip",
                    "Caption bertimestamp dibuat otomatis, dengan animasi kata yang sedang diucapkan",
                    "Crop 9:16, hook pembuka, dan preset gaya diterapkan sekali klik",
                    "Render sekaligus, lalu upload atau jadwalkan ke semua akun dari satu tempat",
                  ].map((t) => (
                    <li key={t} className="flex gap-3">
                      <Check className="mt-0.5 size-5 shrink-0 text-ok" /> {t}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* ── How it works */}
        <section id="cara-kerja" className="scroll-mt-20 bg-panel/50 px-5 py-24">
          <div className="mx-auto max-w-6xl">
            <SectionHead eyebrow="Cara kerja" title="Dari video panjang ke clip siap posting, dalam 3 langkah" />
            <ol className="mt-14 grid gap-4 md:grid-cols-3">
              {[
                {
                  icon: Link2,
                  title: "Tempel link atau upload",
                  desc: "Link YouTube atau file video dari laptopmu, sampai 3 jam. Klipin memakai caption YouTube jika ada, atau mentranskrip sendiri dengan whisper.",
                },
                {
                  icon: Brain,
                  title: "AI pilih momen terbaik",
                  desc: "Tulis maunya kamu, misalnya \"cari bagian lucu\" atau \"tips praktis\". AI menyarankan clip lengkap dengan judul, skor, dan alasan kenapa momen itu menarik.",
                },
                {
                  icon: Send,
                  title: "Poles, render, posting",
                  desc: "Atur caption, crop, dan hook di editor. Render sekaligus, lalu unggah langsung atau jadwalkan ke YouTube Shorts, TikTok, Instagram Reels, dan Facebook Reels.",
                },
              ].map((s, i) => (
                <li key={s.title} className="relative rounded-3xl border border-line bg-panel p-7">
                  <span className="absolute right-6 top-5 font-[Anton] text-6xl text-line">{i + 1}</span>
                  <span className="flex size-12 items-center justify-center rounded-2xl bg-accent-soft text-accent">
                    <s.icon className="size-5" />
                  </span>
                  <h3 className="mt-5 text-lg font-semibold">{s.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted">{s.desc}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ── Features */}
        <section id="fitur" className="scroll-mt-20 px-5 py-24">
          <div className="mx-auto max-w-6xl">
            <SectionHead
              eyebrow="Fitur"
              title="Semua yang kamu butuhkan untuk konten video pendek"
              desc="Bukan sekadar pemotong video. Klipin adalah studio lengkap: dari mencari momen, mendesain clip, sampai mempublikasikannya."
            />
            <div className="mt-14 grid gap-4 md:grid-cols-6">
              <Feature
                className="md:col-span-4"
                icon={Sparkles}
                tone="ai"
                title="AI yang mengerti konten Indonesia"
                desc="AI membaca seluruh percakapan, bukan cuma potongan acak. Setiap saran dilengkapi skor viral, judul yang menggoda, dan alasan kenapa momen itu layak dipotong. Pilih AI Standar yang hemat atau AI Premium untuk hasil paling tajam."
              >
                <div className="mt-5 space-y-2">
                  {[
                    ["94", "Kesalahan terbesar saat mulai bisnis", "Hook kuat di 3 detik pertama, cerita lengkap, dan ending yang bikin penasaran."],
                    ["88", "Kenapa konsisten lebih penting dari viral", "Opini kontroversial yang memancing komentar."],
                  ].map(([s, t, r]) => (
                    <div key={t} className="flex gap-3 rounded-2xl bg-panel-2 p-3">
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-ai text-sm font-bold text-white">{s}</span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{t}</p>
                        <p className="text-xs text-muted">{r}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </Feature>
              <Feature
                className="md:col-span-2"
                icon={Captions}
                title="Caption animasi otomatis"
                desc="Caption bertimestamp per kata dengan highlight karaoke. Banyak preset gaya dan font tebal yang biasa dipakai kreator, bisa diedit kata per kata."
              >
                <p className="mt-5 rounded-2xl bg-[#111218] px-4 py-6 text-center font-[Montserrat] text-lg font-black uppercase leading-tight text-white">
                  ini yang <span className="text-[#ffe14d]">bikin</span> beda
                </p>
              </Feature>
              <Feature className="md:col-span-2" icon={Crop} title="Auto-reframe & potong jeda" desc="Crop 9:16 mengikuti wajah yang sedang bicara, jeda diam dan kata pengisi seperti “eh”, “emm” dipotong otomatis. Layout dan background tetap bisa diatur sendiri." />
              <Feature className="md:col-span-2" icon={Mic} title="Hook pembuka + voice-over" desc="Tambahkan judul hook, kartu pembuka, atau intro video, lengkap dengan voice-over suara natural. Gratis, tanpa kredit." />
              <Feature className="md:col-span-2" icon={Palette} title="Preset gaya" desc="Simpan banyak gaya bernama: layout, caption, watermark, dan opening. Terapkan ke clip mana pun sekali klik, dan seluruh tim memakai gaya yang sama." />
              <Feature className="md:col-span-3" icon={CalendarClock} title="Upload, jadwal & statistik" desc="Hubungkan akun YouTube, TikTok, Instagram, dan Facebook. Unggah langsung, jadwalkan di jam terbaik, lalu pantau tayangan dan like tiap postingan." />
              <Feature className="md:col-span-3" icon={Users} title="Workspace untuk tim & klien" desc="Undang editor dan klien, bagi peran admin dan anggota, dan batasi kredit tiap anggota. Agensi bisa membuat workspace terpisah per klien." />
            </div>
          </div>
        </section>

        {/* ── Use cases */}
        <section className="bg-panel/50 px-5 py-24">
          <div className="mx-auto max-w-6xl">
            <SectionHead eyebrow="Untuk siapa" title="Dibuat untuk siapa pun yang punya video panjang" />
            <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { icon: Mic, title: "Podcaster", desc: "Satu episode 1 jam jadi stok konten harian untuk seminggu penuh." },
                { icon: GraduationCap, title: "Edukator & coach", desc: "Potong kelas, webinar, dan live jadi tips singkat yang mudah dibagikan." },
                { icon: Store, title: "Brand & UMKM", desc: "Ubah live jualan dan video produk jadi iklan pendek tanpa sewa editor." },
                { icon: Building2, title: "Agensi & editor", desc: "Pegang lebih banyak klien dengan tim yang sama, lewat workspace terpisah." },
              ].map((u) => (
                <div key={u.title} className="rounded-3xl border border-line bg-panel p-6">
                  <u.icon className="size-6 text-accent" />
                  <h3 className="mt-4 font-semibold">{u.title}</h3>
                  <p className="mt-1.5 text-sm text-muted">{u.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ── Local advantages */}
        <section className="px-5 py-24">
          <div className="mx-auto grid max-w-6xl items-center gap-12 lg:grid-cols-2">
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-accent">Lokal dan transparan</p>
              <h2 className="mt-3 text-balance text-3xl font-bold tracking-tight md:text-4xl">Bayar pakai Rupiah. Tanpa kartu kredit, tanpa tagihan kejutan.</h2>
              <p className="mt-4 text-muted">
                Kebanyakan tools sejenis menagih dalam dolar lewat kartu kredit dan memperpanjang otomatis. Klipin berbeda: harga Rupiah sudah termasuk PPN, bayar
                lewat metode yang kamu pakai sehari-hari, dan kamu yang memutuskan kapan memperpanjang.
              </p>
            </div>
            <ul className="grid gap-3 sm:grid-cols-2">
              {[
                { icon: Wallet, title: "QRIS, e-wallet, VA", desc: "GoPay, ShopeePay, transfer bank, atau kartu, diproses Midtrans." },
                { icon: BadgeCheck, title: "Prabayar", desc: "Tidak ada perpanjangan otomatis. Bayar bulanan atau tahunan." },
                { icon: ShieldCheck, title: "Kredit dijamin", desc: "Proses gagal? Kredit kembali otomatis ke saldo workspace." },
                { icon: KeyRound, title: "API key sendiri", desc: "Sudah punya akun AI? Pakai key-mu, saran AI tanpa kredit." },
              ].map((f) => (
                <li key={f.title} className="rounded-2xl border border-line bg-panel p-5">
                  <f.icon className="size-5 text-accent" />
                  <p className="mt-3 font-semibold">{f.title}</p>
                  <p className="mt-1 text-sm text-muted">{f.desc}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* ── Pricing */}
        <section id="harga" className="scroll-mt-20 bg-panel/50 px-5 py-24">
          <div className="mx-auto max-w-7xl">
            <SectionHead
              eyebrow="Harga"
              title="Mulai gratis. Upgrade saat kontenmu berkembang."
              desc="Harga per workspace, sudah termasuk PPN. Semua plan berbayar bebas watermark dan bisa memakai AI Premium."
            />
            <div className="mt-10">
              <Pricing />
            </div>
          </div>
        </section>

        {/* ── FAQ */}
        <section id="faq" className="scroll-mt-20 px-5 py-24">
          <div className="mx-auto max-w-3xl">
            <SectionHead eyebrow="FAQ" title="Pertanyaan yang sering ditanyakan" />
            <div className="mt-12 divide-y divide-line rounded-3xl border border-line bg-panel">
              {FAQ.map((f) => (
                <details key={f.q} className="group px-6 py-5 [&_summary::-webkit-details-marker]:hidden">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold">
                    <h3>{f.q}</h3>
                    <ChevronDown className="size-5 shrink-0 text-muted transition group-open:rotate-180" />
                  </summary>
                  <p className="mt-3 text-sm leading-relaxed text-muted">{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* ── Final CTA */}
        <section className="px-5 pb-24">
          <div className="relative mx-auto max-w-6xl overflow-hidden rounded-[2rem] bg-[#111218] px-6 py-16 text-center text-white md:px-16">
            <div className="pointer-events-none absolute -left-24 -top-24 size-80 rounded-full bg-accent/40 blur-3xl" />
            <div className="pointer-events-none absolute -bottom-24 -right-24 size-80 rounded-full bg-[#8f75ff]/40 blur-3xl" />
            <Clapperboard className="relative mx-auto size-10 text-accent" />
            <h2 className="relative mx-auto mt-5 max-w-2xl text-balance text-3xl font-bold tracking-tight md:text-5xl">
              Video berikutnya yang kamu upload bisa jadi 10 konten baru.
            </h2>
            <p className="relative mx-auto mt-4 max-w-xl text-white/70">Daftar dalam 30 detik. 60 kredit gratis setiap bulan, tanpa kartu kredit.</p>
            <Link
              href="/register"
              className="group relative mt-8 inline-flex h-13 items-center gap-2 rounded-2xl bg-accent px-8 text-base font-semibold text-white transition hover:brightness-110"
            >
              Buat clip pertamamu gratis
              <ArrowRight className="size-4 transition group-hover:translate-x-0.5" />
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-line px-5 py-10">
        <div className="mx-auto flex max-w-7xl flex-col gap-6 text-sm text-muted md:flex-row md:items-center md:justify-between">
          <div>
            <Logo />
            <p className="mt-2 max-w-sm">AI video clipper untuk kreator, brand, dan agensi Indonesia.</p>
          </div>
          <nav aria-label="Navigasi footer" className="flex flex-wrap gap-x-6 gap-y-2">
            {NAV.map(([label, href]) => (
              <a key={href} href={href} className="hover:text-fg">
                {label}
              </a>
            ))}
            <Link href="/login" className="hover:text-fg">
              Masuk
            </Link>
            <Link href="/register" className="hover:text-fg">
              Daftar
            </Link>
            <Link href="/privacy" className="hover:text-fg">
              Kebijakan Privasi
            </Link>
            <Link href="/terms" className="hover:text-fg">
              Syarat & Ketentuan
            </Link>
          </nav>
          <p>© {new Date().getFullYear()} Klipin Studio</p>
        </div>
      </footer>
    </div>
  );
}

function SectionHead({ eyebrow, title, desc }: { eyebrow: string; title: string; desc?: string }) {
  return (
    <div className="mx-auto max-w-3xl text-center">
      <p className="text-xs font-semibold uppercase tracking-widest text-accent">{eyebrow}</p>
      <h2 className="mt-3 text-balance text-3xl font-bold tracking-tight md:text-5xl">{title}</h2>
      {desc && <p className="mt-4 text-pretty text-lg text-muted">{desc}</p>}
    </div>
  );
}

function Feature({
  icon: Icon,
  title,
  desc,
  className,
  tone = "accent",
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  desc: string;
  className?: string;
  tone?: "accent" | "ai";
  children?: React.ReactNode;
}) {
  return (
    <div className={`rounded-3xl border border-line bg-panel p-7 ${className ?? ""}`}>
      <span className={`flex size-11 items-center justify-center rounded-2xl ${tone === "ai" ? "bg-ai-soft text-ai" : "bg-accent-soft text-accent"}`}>
        <Icon className="size-5" />
      </span>
      <h3 className="mt-5 text-lg font-semibold">{title}</h3>
      <p className="mt-2 text-sm leading-relaxed text-muted">{desc}</p>
      {children}
    </div>
  );
}
