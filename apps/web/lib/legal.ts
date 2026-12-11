/** Facts shared by the legal pages (/privacy, /terms). */

/** Contact address shown on the legal pages; baked in at build time like SITE_URL. Empty = no address is shown. */
export const SUPPORT_EMAIL = process.env.SUPPORT_EMAIL?.trim() || null;

/** Date of the last change to the privacy policy or the terms. Update it with every change to either page. */
export const LEGAL_UPDATED = "9 Desember 2026";

/** Anchor of the data deletion instructions on /privacy (Meta's "Data deletion instructions URL"). */
export const DATA_DELETION_ANCHOR = "hapus-data";
