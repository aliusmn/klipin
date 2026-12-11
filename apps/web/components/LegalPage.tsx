import Link from "next/link";
import { Logo } from "@/components/ui";
import { LEGAL_UPDATED, SUPPORT_EMAIL } from "@/lib/legal";

/** Layout of the public legal pages: header, title, numbered sections and a footer linking both pages. */
export function LegalPage({ title, intro, children }: { title: string; intro: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="min-h-screen">
      <header className="border-b border-line/60">
        <div className="mx-auto flex h-16 max-w-3xl items-center px-5">
          <Link href="/" aria-label="Klipin Studio, beranda">
            <Logo />
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-5 py-12">
        <h1 className="text-3xl font-bold tracking-tight md:text-4xl">{title}</h1>
        <p className="mt-2 text-sm text-muted">Terakhir diperbarui: {LEGAL_UPDATED}</p>
        <div className="mt-6 leading-relaxed text-muted">{intro}</div>
        <div className="mt-10 space-y-10">{children}</div>
      </main>
      <footer className="border-t border-line px-5 py-8">
        <nav aria-label="Dokumen legal" className="mx-auto flex max-w-3xl flex-wrap gap-x-6 gap-y-2 text-sm text-muted">
          <Link href="/" className="hover:text-fg">
            Beranda
          </Link>
          <Link href="/privacy" className="hover:text-fg">
            Kebijakan Privasi
          </Link>
          <Link href="/terms" className="hover:text-fg">
            Syarat & Ketentuan
          </Link>
        </nav>
      </footer>
    </div>
  );
}

export function LegalSection({ id, title, children }: { id?: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-6">
      <h2 className="text-xl font-semibold">{title}</h2>
      <div className="mt-3 space-y-3 leading-relaxed text-muted [&_a]:text-accent [&_a]:underline [&_li]:ml-5 [&_li]:list-disc [&_strong]:text-fg [&_ul]:space-y-1.5">
        {children}
      </div>
    </section>
  );
}

/** The support address as a mailto link, or nothing when SUPPORT_EMAIL is not configured. */
export function SupportEmail({ before }: { before: string }) {
  if (!SUPPORT_EMAIL) return null;
  return (
    <p>
      {before} <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
    </p>
  );
}
