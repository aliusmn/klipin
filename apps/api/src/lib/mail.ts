import nodemailer, { type Transporter } from "nodemailer";
import { config } from "../config.js";

let transport: Transporter | null = null;

export const mailConfigured = () => Boolean(config.smtp.host);

function transporter() {
  if (!transport) {
    transport = nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
    });
  }
  return transport;
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

type Email = {
  title: string;
  intro: string;
  /** Optional bullet list under the intro (clip titles, error details). */
  items?: string[];
  cta: string;
  link: string;
  outro: string;
};

function layout(e: Email) {
  const list = e.items?.length
    ? `<ul style="margin:0 0 24px;padding-left:20px;line-height:1.6;color:#444">${e.items.map((i) => `<li>${escapeHtml(i)}</li>`).join("")}</ul>`
    : "";
  const html = `<!doctype html><html><body style="margin:0;background:#f4f4f6;font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#111">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table width="100%" style="max-width:480px;background:#fff;border-radius:16px;padding:32px" cellpadding="0" cellspacing="0"><tr><td>
<p style="margin:0 0 24px;font-weight:700;font-size:18px">Klipin Studio</p>
<h1 style="margin:0 0 12px;font-size:20px">${escapeHtml(e.title)}</h1>
<p style="margin:0 0 ${list ? 12 : 24}px;line-height:1.5;color:#444">${escapeHtml(e.intro)}</p>
${list}<a href="${escapeHtml(e.link)}" style="display:inline-block;background:#e11d48;color:#fff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:600">${escapeHtml(e.cta)}</a>
<p style="margin:24px 0 0;font-size:13px;line-height:1.5;color:#777">${escapeHtml(e.outro)}</p>
<p style="margin:16px 0 0;font-size:12px;color:#999;word-break:break-all">${escapeHtml(e.link)}</p>
</td></tr></table></td></tr></table></body></html>`;
  const text = [e.title, e.intro, ...(e.items ?? []).map((i) => `- ${i}`), `${e.cta}: ${e.link}`, e.outro].join("\n\n");
  return { html, text };
}

async function send(to: string, subject: string, e: Email) {
  if (!mailConfigured()) {
    // Development fallback: no SMTP configured, so print the link instead of sending.
    console.warn(`[mail] SMTP_HOST is not set: email "${subject}" to ${to} was not sent. Link: ${e.link}`);
    return;
  }
  const body = layout(e);
  await transporter().sendMail({ from: config.smtp.from, to, subject, html: body.html, text: body.text });
}

export function sendVerificationEmail(to: string, name: string, link: string) {
  return send(to, "Verifikasi email Klipin Studio", {
    title: `Halo ${name}, verifikasi email kamu`,
    intro: "Klik tombol di bawah untuk memastikan email ini milikmu.",
    cta: "Verifikasi email",
    link,
    outro: "Link berlaku 24 jam. Abaikan email ini jika kamu tidak membuat akun Klipin.",
  });
}

export function sendPasswordResetEmail(to: string, name: string, link: string) {
  return send(to, "Reset password Klipin Studio", {
    title: `Halo ${name}, atur ulang password`,
    intro: "Ada permintaan reset password untuk akun Klipin kamu. Klik tombol di bawah untuk membuat password baru.",
    cta: "Buat password baru",
    link,
    outro: "Link berlaku 1 jam dan hanya bisa dipakai sekali. Abaikan email ini jika kamu tidak memintanya — password kamu tidak berubah.",
  });
}

// ───────────── Product notifications (users can turn these off in Akun) ─────────────

const NOTIFY_OUTRO = "Kamu menerima email ini karena notifikasi email aktif. Matikan kapan saja di menu Akun.";

export function sendClipsReadyEmail(to: string, name: string, projectTitle: string, clipTitles: string[], link: string) {
  return send(to, `${clipTitles.length} clip siap: ${projectTitle}`, {
    title: `Halo ${name}, clip kamu sudah jadi`,
    intro: `${clipTitles.length} clip dari "${projectTitle}" selesai dirender dan siap diposting.`,
    items: clipTitles.slice(0, 10).concat(clipTitles.length > 10 ? [`…dan ${clipTitles.length - 10} lainnya`] : []),
    cta: "Buka project",
    link,
    outro: NOTIFY_OUTRO,
  });
}

export function sendPublishFailedEmail(to: string, name: string, clipTitle: string, target: string, error: string, link: string) {
  return send(to, `Gagal posting ke ${target}: ${clipTitle}`, {
    title: `Halo ${name}, posting gagal`,
    intro: `Clip "${clipTitle}" gagal diposting ke ${target} setelah beberapa kali dicoba.`,
    items: [error.slice(0, 300)],
    cta: "Lihat dan coba lagi",
    link,
    outro: NOTIFY_OUTRO,
  });
}

export function sendLowCreditsEmail(to: string, name: string, workspaceName: string, balance: number, link: string) {
  return send(to, `Kredit ${workspaceName} hampir habis`, {
    title: `Halo ${name}, kredit hampir habis`,
    intro: `Sisa kredit workspace "${workspaceName}" tinggal ${balance}. Saat habis, import, AI dan render akan berhenti sampai kredit ditambah.`,
    cta: "Top-up atau upgrade",
    link,
    outro: NOTIFY_OUTRO,
  });
}

/** Billing notice controlled per workspace (Pengaturan workspace → Pengingat langganan), not by the Akun toggle. */
export function sendPlanExpiringEmail(to: string, name: string, workspaceName: string, planName: string, expiresAt: Date, link: string) {
  const daysLeft = Math.max(1, Math.ceil((expiresAt.getTime() - Date.now()) / 86_400_000));
  const when = expiresAt.toLocaleString("id-ID", { dateStyle: "long", timeStyle: "short", timeZone: "Asia/Jakarta" });
  return send(to, `Plan ${planName} ${workspaceName} berakhir dalam ${daysLeft} hari`, {
    title: `Halo ${name}, plan kamu segera berakhir`,
    intro: `Plan ${planName} workspace "${workspaceName}" aktif sampai ${when} WIB. Plan tidak diperpanjang otomatis; setelah itu workspace kembali ke plan Gratis di periode kredit berikutnya.`,
    cta: "Perpanjang plan",
    link,
    outro: "Atur waktu pengingat atau matikan di Pengaturan workspace → Pengingat langganan.",
  });
}

// ───────────── Channel watch (Pantau Channel) ─────────────

/** Sent whatever the Akun toggle says: the clips wait for this decision. */
export function sendChannelReviewEmail(
  to: string,
  name: string,
  v: { channel: string; videoTitle: string; clipTitles: string[]; link: string; expiresAt: Date },
) {
  const until = v.expiresAt.toLocaleString("id-ID", { dateStyle: "long", timeStyle: "short", timeZone: "Asia/Jakarta" });
  return send(to, `Review ${v.clipTitles.length} clip baru: ${v.videoTitle}`, {
    title: `Halo ${name}, ada clip baru untuk direview`,
    intro: `Video baru "${v.videoTitle}" dari ${v.channel} sudah jadi ${v.clipTitles.length} clip. Tonton, cek caption dan hashtag, lalu pilih publish atau tidak.`,
    items: v.clipTitles,
    cta: "Lihat clip",
    link: v.link,
    outro: `Jangan teruskan email ini: siapa pun yang memegang link-nya bisa mem-publish tanpa login. Link berlaku sampai ${until} WIB dan mati setelah kamu memutuskan.`,
  });
}

export function sendChannelPostedEmail(
  to: string,
  name: string,
  v: { channel: string; videoTitle: string; clipTitles: string[]; targets: string; link: string },
) {
  return send(to, `${v.clipTitles.length} clip dikirim ke ${v.targets}: ${v.videoTitle}`, {
    title: `Halo ${name}, clip baru sudah dikirim`,
    intro: `Video baru "${v.videoTitle}" dari ${v.channel} sudah jadi ${v.clipTitles.length} clip dan dikirim ke ${v.targets} (langsung atau lewat jadwal posting).`,
    items: v.clipTitles,
    cta: "Buka project",
    link: v.link,
    outro: NOTIFY_OUTRO,
  });
}
