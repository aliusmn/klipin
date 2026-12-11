import { ImageResponse } from "next/og";

export const alt = "Klipin Studio: ubah 1 video panjang jadi puluhan clip viral";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** Social share card for the landing page (WhatsApp, X, Facebook, LinkedIn). */
export default function OpengraphImage() {
  const phones = ["#ff6a33", "#8f75ff", "#16a34a"];
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", background: "#0b0c0f", color: "#ececf1", padding: 72, fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", width: 700 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16, fontSize: 34, fontWeight: 700 }}>
            <div style={{ width: 56, height: 56, borderRadius: 14, background: "#ff6a33", display: "flex", alignItems: "center", justifyContent: "center", color: "white", fontSize: 34 }}>K</div>
            Klipin Studio
          </div>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ fontSize: 68, fontWeight: 800, lineHeight: 1.05, letterSpacing: -2 }}>Ubah 1 video panjang jadi</div>
            <div style={{ fontSize: 68, fontWeight: 800, lineHeight: 1.05, letterSpacing: -2, color: "#ff6a33" }}>puluhan clip viral.</div>
            <div style={{ fontSize: 28, color: "#8c8e9a", marginTop: 24 }}>AI clipper · caption otomatis · upload ke Shorts, TikTok & Reels</div>
          </div>
          <div style={{ display: "flex", fontSize: 26, color: "#2fc46d" }}>Mulai gratis, tanpa kartu kredit</div>
        </div>
        <div style={{ display: "flex", gap: 18, alignItems: "center", marginLeft: 20 }}>
          {phones.map((c, i) => (
            <div
              key={c}
              style={{
                width: 120,
                height: 213,
                borderRadius: 20,
                border: "5px solid #23252d",
                background: `linear-gradient(180deg, ${c}, #111218)`,
                marginTop: i === 1 ? -60 : 40,
                display: "flex",
                alignItems: "flex-end",
                justifyContent: "center",
                paddingBottom: 26,
                color: "white",
                fontSize: 15,
                fontWeight: 800,
              }}
            >
              CLIP {i + 1}
            </div>
          ))}
        </div>
      </div>
    ),
    size,
  );
}
