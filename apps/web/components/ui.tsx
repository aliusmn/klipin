"use client";

import clsx from "clsx";
import { Loader2, Moon, Sun, X } from "lucide-react";
import { forwardRef, useEffect, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from "react";
import { create } from "zustand";

export const cn = clsx;

// ───────────── Button
type Variant = "primary" | "secondary" | "ghost" | "ai" | "danger" | "outline";
const variants: Record<Variant, string> = {
  primary: "bg-accent text-white hover:brightness-110 shadow-[0_1px_0_rgb(255_255_255/0.2)_inset]",
  secondary: "bg-panel-3 text-fg hover:bg-line",
  ghost: "text-muted hover:text-fg hover:bg-panel-3",
  ai: "bg-ai text-white hover:brightness-110",
  danger: "bg-bad/10 text-bad hover:bg-bad/20",
  outline: "border border-line text-fg hover:bg-panel-2",
};

export const Button = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "xs" | "sm" | "md"; loading?: boolean; icon?: ReactNode }
>(function Button({ variant = "secondary", size = "md", loading, icon, className, children, disabled, ...rest }, ref) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(
        "inline-flex shrink-0 select-none items-center whitespace-nowrap justify-center gap-1.5 rounded-lg font-medium transition disabled:cursor-not-allowed disabled:opacity-50",
        size === "xs" && "h-6 px-2 text-[11px]",
        size === "sm" && "h-7 px-2.5 text-xs",
        size === "md" && "h-9 px-3.5 text-sm",
        variants[variant],
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 className="size-3.5 animate-spin" /> : icon}
      {children}
    </button>
  );
});

export function IconButton({ className, active, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }) {
  return (
    <button
      className={cn(
        "inline-flex size-8 items-center justify-center rounded-lg text-muted transition hover:bg-panel-3 hover:text-fg disabled:opacity-40",
        active && "bg-panel-3 text-fg",
        className,
      )}
      {...rest}
    />
  );
}

// ───────────── Inputs
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return (
    <input
      ref={ref}
      className={cn(
        "h-9 w-full rounded-lg border border-line bg-panel-2 px-3 text-sm text-fg outline-none transition placeholder:text-muted/70 focus:border-accent/60 focus:ring-2 focus:ring-accent/20",
        className,
      )}
      {...rest}
    />
  );
});

export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        "w-full resize-none rounded-lg border border-line bg-panel-2 px-3 py-2 text-sm text-fg outline-none transition placeholder:text-muted/70 focus:border-accent/60 focus:ring-2 focus:ring-accent/20",
        className,
      )}
      {...rest}
    />
  );
}

export function Select<T extends string>({
  value,
  onChange,
  options,
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  className?: string;
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value as T)}
      className={cn("h-8 w-full rounded-lg border border-line bg-panel-2 px-2 text-xs text-fg outline-none focus:border-accent/60", className)}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cn("block space-y-1.5", className)}>
      <span className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-muted">
        {label}
        {hint && <span className="normal-case tracking-normal">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

export function Slider({
  label,
  value,
  min,
  max,
  step = 0.01,
  onChange,
  format,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px]">
        <span className="font-medium uppercase tracking-wider text-muted">{label}</span>
        <span className="tc text-fg/80">{format ? format(value) : value.toFixed(2)}</span>
      </div>
      <input className="slider w-full" type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}

export function Toggle({ checked, onChange, label, desc }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; desc?: ReactNode }) {
  return (
    <button type="button" onClick={() => onChange(!checked)} className={cn("flex items-center justify-between gap-3 text-left", (label || desc) && "w-full")}>
      {(label || desc) && (
        <span className="min-w-0">
          {label && <span className="block text-sm font-medium">{label}</span>}
          {desc && <span className="block text-xs text-muted">{desc}</span>}
        </span>
      )}
      <span className={cn("relative h-5 w-9 shrink-0 rounded-full transition", checked ? "bg-accent" : "bg-panel-3")}>
        <span className={cn("absolute top-0.5 size-4 rounded-full bg-white shadow transition-all", checked ? "left-[18px]" : "left-0.5")} />
      </span>
    </button>
  );
}

/** "#rrggbb" from typed text: 6 or 3 hex digits, with or without "#"; null when it is not a colour (yet). */
function parseHex(text: string, shorthand: boolean): string | null {
  const digits = text.trim().replace(/^#/, "");
  if (/^[0-9a-f]{6}$/i.test(digits)) return `#${digits.toLowerCase()}`;
  if (shorthand && /^[0-9a-f]{3}$/i.test(digits)) return `#${[...digits.toLowerCase()].map((c) => c + c).join("")}`;
  return null;
}

/**
 * A colour as a picker plus a hex field. The field keeps what is being typed and passes each complete 6-digit colour
 * on; leaving it (or Enter) also accepts 3-digit shorthand and puts back the current colour when the text is not one.
 */
export function ColorInput({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = (text: string) => {
    const hex = parseHex(text, true);
    if (hex && hex !== value.toLowerCase()) onChange(hex);
    setDraft(null);
  };
  return (
    <div className="space-y-1.5">
      <span className="text-[11px] font-medium uppercase tracking-wider text-muted">{label}</span>
      <div className="flex h-8 items-center gap-2 rounded-lg border border-line bg-panel-2 px-1.5">
        <input type="color" value={value} onChange={(e) => onChange(e.target.value)} className="size-5 cursor-pointer rounded border-0 bg-transparent p-0" />
        <input
          value={draft ?? value}
          maxLength={7}
          spellCheck={false}
          aria-label={`${label} (hex)`}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            setDraft(e.target.value);
            const hex = parseHex(e.target.value, false);
            if (hex) onChange(hex);
          }}
          onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          className="tc w-full bg-transparent text-xs uppercase outline-none"
        />
      </div>
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode }[];
  className?: string;
}) {
  return (
    <div className={cn("flex rounded-lg bg-panel-3 p-0.5", className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={cn(
            "flex-1 rounded-md px-2 py-1 text-xs font-medium transition",
            value === o.value ? "bg-panel text-fg shadow-sm" : "text-muted hover:text-fg",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Badge({ children, tone = "neutral", className }: { children: ReactNode; tone?: "neutral" | "ok" | "warn" | "bad" | "ai" | "accent"; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
        tone === "neutral" && "bg-panel-3 text-muted",
        tone === "ok" && "bg-ok/15 text-ok",
        tone === "warn" && "bg-warn/15 text-warn",
        tone === "bad" && "bg-bad/15 text-bad",
        tone === "ai" && "bg-ai-soft text-ai",
        tone === "accent" && "bg-accent-soft text-accent",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn("size-4 animate-spin text-muted", className)} />;
}

export function Progress({ value, className, tone = "accent" }: { value: number; className?: string; tone?: "accent" | "ai" }) {
  return (
    <div className={cn("h-1 w-full overflow-hidden rounded-full bg-panel-3", className)}>
      <div className={cn("h-full rounded-full transition-all", tone === "ai" ? "bg-ai" : "bg-accent")} style={{ width: `${Math.max(2, Math.min(100, value))}%` }} />
    </div>
  );
}

export function Modal({ open, onClose, title, children, width = "max-w-lg" }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; width?: string }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm" onMouseDown={onClose}>
      <div className={cn("flex max-h-full w-full flex-col rounded-2xl border border-line bg-panel shadow-panel", width)} onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex shrink-0 items-center justify-between border-b border-line px-5 py-3.5">
          <h2 className="text-sm font-semibold">{title}</h2>
          <IconButton onClick={onClose} aria-label="Tutup">
            <X className="size-4" />
          </IconButton>
        </div>
        <div className="min-h-0 overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}

// ───────────── Toasts
type Toast = { id: number; msg: string; tone: "ok" | "bad" | "info" };
const useToasts = create<{ items: Toast[]; push: (t: Omit<Toast, "id">) => void; remove: (id: number) => void }>((set) => ({
  items: [],
  push: (t) => {
    const id = Date.now() + Math.random();
    set((s) => ({ items: [...s.items, { ...t, id }] }));
    setTimeout(() => set((s) => ({ items: s.items.filter((x) => x.id !== id) })), 4500);
  },
  remove: (id) => set((s) => ({ items: s.items.filter((x) => x.id !== id) })),
}));

export const toast = {
  ok: (msg: string) => useToasts.getState().push({ msg, tone: "ok" }),
  error: (msg: unknown) => useToasts.getState().push({ msg: msg instanceof Error ? msg.message : String(msg), tone: "bad" }),
  info: (msg: string) => useToasts.getState().push({ msg, tone: "info" }),
};

export function Toaster() {
  const { items, remove } = useToasts();
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-80 flex-col gap-2">
      {items.map((t) => (
        <div
          key={t.id}
          onClick={() => remove(t.id)}
          className={cn(
            "pointer-events-auto cursor-pointer rounded-xl border bg-panel px-4 py-3 text-sm shadow-panel animate-pop",
            t.tone === "ok" && "border-ok/40",
            t.tone === "bad" && "border-bad/40 text-bad",
            t.tone === "info" && "border-line",
          )}
        >
          {t.msg}
        </div>
      ))}
    </div>
  );
}

// ───────────── Theme
export function ThemeToggle({ className }: { className?: string }) {
  const [dark, setDark] = useState(true);
  useEffect(() => setDark(document.documentElement.classList.contains("dark")), []);
  return (
    <IconButton
      className={className}
      title={dark ? "Tema terang" : "Tema gelap"}
      onClick={() => {
        const next = !dark;
        setDark(next);
        document.documentElement.classList.toggle("dark", next);
        try {
          localStorage.setItem("klipin-theme", next ? "dark" : "light");
        } catch {
          /* ignore */
        }
      }}
    >
      {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
    </IconButton>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 font-semibold tracking-tight", className)}>
      <span className="relative flex size-7 items-center justify-center rounded-lg bg-accent text-white">
        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
          <path d="M7 4v16M7 12l9-8M7 12l9 8" />
        </svg>
      </span>
      <span>
        Klipin<span className="text-muted font-normal"> Studio</span>
      </span>
    </span>
  );
}

export function Empty({ icon, title, desc, action }: { icon: ReactNode; title: string; desc?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      <div className="mb-1 flex size-11 items-center justify-center rounded-xl bg-panel-3 text-muted">{icon}</div>
      <p className="text-sm font-medium">{title}</p>
      {desc && <p className="max-w-xs text-xs text-muted">{desc}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
