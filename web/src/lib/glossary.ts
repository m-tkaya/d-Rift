import type { Locale } from "./types";

export type GlossaryTermId =
  | "gd14"
  | "xpd14"
  | "fp"
  | "sp"
  | "p1"
  | "p2"
  | "wilson90"
  | "fearless"
  | "elo"
  | "logloss"
  | "delta2"
  | "presence"
  | "kp"
  | "h2h"
  | "blind_counter";

export interface GlossaryEntry {
  shortEn: string;
  shortTr: string;
  descEn: string;
  descTr: string;
}

export const GLOSSARY: Record<GlossaryTermId, GlossaryEntry> = {
  gd14: {
    shortEn: "Gold Diff @ 14m",
    shortTr: "14. Dk Altın Farkı",
    descEn: "Average gold lead or deficit compared to the lane opponent at 14:00 (end of turret plates).",
    descTr: "14. dakikada (kule plakaları biterken) koridor rakibine göre ortalama altın farkı.",
  },
  xpd14: {
    shortEn: "XP Diff @ 14m",
    shortTr: "14. Dk Deneyim Farkı",
    descEn: "Average experience lead or deficit vs. the lane opponent at 14:00.",
    descTr: "14. dakikada koridor rakibine göre ortalama deneyim (XP) farkı.",
  },
  fp: {
    shortEn: "1st Pick (FP)",
    shortTr: "1. Seçim (FP)",
    descEn: "First Pick order — drafts first in Phase 1 (independent of Blue/Red map side under 2026 rules).",
    descTr: "1. Seçim sırası — 1. Faz'da ilk şampiyonu alır (2026 kurallarında Mavi/Kırmızı taraftan bağımsızdır).",
  },
  sp: {
    shortEn: "2nd Pick (SP)",
    shortTr: "2. Seçim (SP)",
    descEn: "Second Pick order — responds with double picks and gets the final counter-pick slot (SP5).",
    descTr: "2. Seçim sırası — ikili seçimle karşılık verir ve draftın son counter seçimini (SP5) alır.",
  },
  p1: {
    shortEn: "Phase 1 (B1–B3 / P1–P3)",
    shortTr: "1. Faz (B1–B3 / P1–P3)",
    descEn: "Opening half of draft: first 6 bans and first 6 champion picks.",
    descTr: "Draftın açılış yarısı: ilk 6 yasaklama ve ilk 6 şampiyon seçimi.",
  },
  p2: {
    shortEn: "Phase 2 (B4–B5 / P4–P5)",
    shortTr: "2. Faz (B4–B5 / P4–P5)",
    descEn: "Closing half of draft: 4 targeted role-pinch bans and final 4 counter picks.",
    descTr: "Draftın kapanış yarısı: 4 rol sıkıştırma banı ve son 4 counter seçimi.",
  },
  wilson90: {
    shortEn: "90% Wilson CI",
    shortTr: "%90 Wilson Güven Aralığı",
    descEn: "Honest statistical range showing where the true win rate likely sits given the sample size.",
    descTr: "Örneklem büyüklüğünü hesaba katarak gerçek oranın hangi aralıkta olabileceğini gösteren istatistiksel güven bandı.",
  },
  fearless: {
    shortEn: "Hard Fearless Draft",
    shortTr: "Hard Fearless Kuralı",
    descEn: "Every champion picked in earlier games of a Bo3/Bo5 series is locked out for both teams in remaining games (bans do not carry over).",
    descTr: "Bo3/Bo5 serisinde önceki maçlarda seçilen tüm şampiyonlar kalan maçlarda iki takım için de kilitlenir (banlar taşınmaz).",
  },
  elo: {
    shortEn: "Team Elo",
    shortTr: "Takım Elo Puanı",
    descEn: "Chronological team strength rating updated strictly match-by-match with zero future leakage (1500 = average).",
    descTr: "Gelecek sızıntısı olmadan maç bazlı güncellenen takım güç puanı (1500 = lig ortalaması).",
  },
  logloss: {
    shortEn: "Log-Loss",
    shortTr: "Log-Loss Hatası",
    descEn: "Probability calibration error on held-out matches (lower is better; 0.6931 equals a 50/50 coin flip).",
    descTr: "Test maçlarındaki olasılık tahmin hatası (düşük olması daha iyidir; 0.6931 yazı-tura tabanıdır).",
  },
  delta2: {
    shortEn: "Pure Matchup Edge (Δ₂)",
    shortTr: "Saf Eşleşme Etkisi (Δ₂)",
    descEn: "Lane counter or 2v2 synergy lift measured after removing team Elo and baseline champion strength.",
    descTr: "Takım gücü ve şampiyon taban kazanma oranı çıkarıldıktan sonra ölçülen saf koridor/ikili sinerji etkisi.",
  },
  presence: {
    shortEn: "Patch Presence (P+B)",
    shortTr: "Yama Varlığı (Seçim + Ban)",
    descEn: "Percentage of pro games on the active patch window where this champion was either picked or banned.",
    descTr: "Aktif yama penceresindeki pro maçlarda bu şampiyonun seçilme veya yasaklanma yüzdesi.",
  },
  kp: {
    shortEn: "Kill Participation",
    shortTr: "Skor Katılımı (KP%)",
    descEn: "Percentage of team kills in which the player earned a kill or assist.",
    descTr: "Takımın toplam skorlarında oyuncunun skor veya asist katkısı yüzdesi.",
  },
  h2h: {
    shortEn: "Head-to-Head",
    shortTr: "Kafa Kafaya (H2H)",
    descEn: "Direct historical series and game record between these two teams in the official GRID corpus.",
    descTr: "İki takımın resmi GRID arşivindeki doğrudan seri ve maç geçmişi.",
  },
  blind_counter: {
    shortEn: "Blind vs. Counter Picks",
    shortTr: "Kör Seçim vs Counter",
    descEn: "How many times the champion was picked blind in Phase 1 versus held as a counter pick in Phase 2.",
    descTr: "Şampiyonun 1. Faz'da kör (rakibi görmeden) kaç kez, 2. Faz'da counter olarak kaç kez seçildiği.",
  },
};

export function getGlossaryEntry(id: GlossaryTermId): GlossaryEntry {
  return GLOSSARY[id];
}

export function getGlossaryDescription(id: GlossaryTermId, locale: Locale): string {
  const entry = GLOSSARY[id];
  return locale === "tr" ? entry.descTr : entry.descEn;
}
