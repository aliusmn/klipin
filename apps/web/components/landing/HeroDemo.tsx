import { Sparkles, Wand2 } from "lucide-react";

/** Product illustration built from HTML/CSS: no images to load, crisp at any size, and readable by crawlers. */

const BARS = Array.from({ length: 96 }, (_, i) => {
  const v = Math.abs(Math.sin(i * 0.61) * 0.55 + Math.sin(i * 0.17) * 0.35 + Math.sin(i * 1.9) * 0.15);
  return 18 + Math.round(v * 70);
});

const MOMENTS = [
  { left: 8, width: 9, score: 94 },
  { left: 31, width: 7, score: 88 },
  { left: 52, width: 10, score: 91 },
  { left: 78, width: 8, score: 86 },
];

const PHONES = [
  { hook: "3 KESALAHAN FATAL", sub: "saat mulai bisnis", words: ["yang", "bikin", "modal", "kamu", "HABIS"], hue: "from-[#ff6a33] via-[#b4233a] to-[#2b0f2f]" },
  { hook: "VIDEO KAMU SEPI?", sub: "ini penyebabnya", words: ["hook", "3", "detik", "pertama", "PENTING"], hue: "from-[#8f75ff] via-[#3b2a8f] to-[#0f1030]" },
  { hook: "UPLOAD TIAP HARI", sub: "tanpa burnout", words: ["rahasianya", "cuma", "satu", "hal", "INI"], hue: "from-[#16a34a] via-[#0f5d4a] to-[#0b1b1f]" },
];

function Person({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden>
      <circle cx="50" cy="38" r="17" fill="currentColor" />
      <path d="M14 100c2-24 17-36 36-36s34 12 36 36z" fill="currentColor" />
    </svg>
  );
}

export function HeroDemo() {
  return (
    <div className="relative mx-auto mt-16 max-w-6xl" aria-label="Ilustrasi: video panjang dipotong AI menjadi clip vertikal">
      <div className="pointer-events-none absolute -inset-x-20 -top-20 bottom-0 -z-10 bg-[radial-gradient(60%_50%_at_50%_40%,var(--ai-soft),transparent_70%)]" />
      <div className="grid items-center gap-6 lg:grid-cols-[1.35fr_auto_1fr]">
        {/* Source video + AI timeline */}
        <div className="rounded-3xl border border-line bg-panel p-3 shadow-panel">
          <div className="flex items-center gap-2 px-2 pb-3 pt-1 text-xs text-muted">
            <span className="size-2.5 rounded-full bg-bad/70" />
            <span className="size-2.5 rounded-full bg-warn/70" />
            <span className="size-2.5 rounded-full bg-ok/70" />
            <span className="ml-2 truncate">Podcast Episode 42 · Ngobrol Bisnis.mp4</span>
            <span className="tc ml-auto">1:12:08</span>
          </div>
          <div className="relative aspect-video overflow-hidden rounded-2xl bg-gradient-to-br from-[#2a2d3a] to-[#111218]">
            <Person className="absolute bottom-0 left-[14%] w-[30%] text-[#3a3e4f]" />
            <Person className="absolute bottom-0 right-[14%] w-[30%] text-[#454a5e]" />
            <div className="absolute left-[46%] top-[42%] h-[30%] w-[2.5%] rounded-full bg-[#5b6075]" />
            <div className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/60 to-transparent" />
            <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-ai px-2.5 py-1 text-[11px] font-semibold text-white">
              <Sparkles className="size-3" /> AI menemukan 8 momen terbaik
            </span>
          </div>
          <div className="relative mt-3 h-20 overflow-hidden rounded-xl bg-panel-2 px-2">
            <div className="absolute inset-x-2 inset-y-3 flex items-center gap-[2px]">
              {BARS.map((h, i) => (
                <span key={i} className="flex-1 rounded-full bg-muted/35" style={{ height: `${h}%` }} />
              ))}
            </div>
            {MOMENTS.map((m) => (
              <div
                key={m.left}
                className="absolute inset-y-1.5 rounded-lg border-2 border-accent bg-accent/20"
                style={{ left: `${m.left}%`, width: `${m.width}%` }}
              >
                <span className="absolute left-1/2 top-1 -translate-x-1/2 rounded-md bg-accent px-1.5 text-[10px] font-bold text-white">{m.score}</span>
              </div>
            ))}
            <div className="lp-scan absolute inset-y-0 w-0.5 bg-fg" />
          </div>
        </div>

        <div className="hidden flex-col items-center gap-2 text-ai lg:flex">
          <span className="flex size-12 items-center justify-center rounded-2xl bg-ai text-white shadow-[0_10px_40px_-8px_var(--ai)]">
            <Wand2 className="size-5" />
          </span>
          <span className="text-[11px] font-semibold uppercase tracking-widest">AI clip</span>
        </div>

        {/* Output: vertical clips */}
        <div className="flex justify-center gap-3">
          {PHONES.map((p, i) => (
            <div
              key={p.hook}
              className="lp-float relative aspect-[9/16] w-[31%] max-w-[150px] overflow-hidden rounded-[22px] border-4 border-[#0b0c0f] bg-gradient-to-b shadow-panel"
              style={{ animationDelay: `${i * 0.6}s` }}
            >
              <div className={`absolute inset-0 bg-gradient-to-b ${p.hue}`} />
              <Person className="absolute bottom-0 left-1/2 w-[85%] -translate-x-1/2 text-black/30" />
              <div className="absolute inset-x-2 top-5 text-center">
                <p className="font-[Anton] text-[15px] leading-[1.05] tracking-wide text-white drop-shadow">{p.hook}</p>
                <p className="mt-0.5 text-[9px] font-semibold uppercase text-white/80">{p.sub}</p>
              </div>
              <p className="absolute inset-x-1.5 bottom-[22%] flex flex-wrap justify-center gap-x-1.5 text-center font-[Montserrat] text-[11px] font-black uppercase leading-tight text-white">
                {p.words.map((w, j) => (
                  <span key={j} className="lp-word" style={{ animationDelay: `${j * 0.45 + i * 0.2}s` }}>
                    {w}
                  </span>
                ))}
              </p>
              <span className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-black/40 px-1.5 text-[8px] text-white/80">9:16 · 0:4{i + 2}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
