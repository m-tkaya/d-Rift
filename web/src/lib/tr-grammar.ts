/**
 * Deterministic Turkish vowel-harmony suffix helpers for pro player, team, and champion proper nouns.
 * Uses last written vowel by default with a compact phonetic map for well-known English silent-e
 * LoL champion & player names (e.g., Ryze -> Ryze'ı, Nocturne -> Nocturne'ü, Isles -> Isles'ın).
 */

type VowelClass = "a_i" | "e_i" | "o_u" | "oe_ue";

interface PhoneticProfile {
  vClass: VowelClass;
  endsWithVowel: boolean;
}

const PHONETIC_OVERRIDES: Record<string, PhoneticProfile> = {
  ryze: { vClass: "a_i", endsWithVowel: false },
  nocturne: { vClass: "oe_ue", endsWithVowel: false },
  isles: { vClass: "a_i", endsWithVowel: false },
  blaber: { vClass: "a_i", endsWithVowel: false },
  rumble: { vClass: "a_i", endsWithVowel: false },
  vayne: { vClass: "e_i", endsWithVowel: false },
  ashe: { vClass: "e_i", endsWithVowel: false },
  graves: { vClass: "e_i", endsWithVowel: false },
  jayce: { vClass: "e_i", endsWithVowel: false },
  lee: { vClass: "e_i", endsWithVowel: true },
  lyon: { vClass: "o_u", endsWithVowel: false },
  "cloud9 kia": { vClass: "a_i", endsWithVowel: true },
  cloud9: { vClass: "a_i", endsWithVowel: false },
  t1: { vClass: "e_i", endsWithVowel: false },
  "g2 esports": { vClass: "o_u", endsWithVowel: false },
  "k'sante": { vClass: "e_i", endsWithVowel: true },
  zoe: { vClass: "e_i", endsWithVowel: true },
  seraphine: { vClass: "e_i", endsWithVowel: false },
  caitlyn: { vClass: "a_i", endsWithVowel: false },
  aphelios: { vClass: "o_u", endsWithVowel: false },
  thanatos: { vClass: "o_u", endsWithVowel: false },
  nautilus: { vClass: "o_u", endsWithVowel: false },
};

const TR_VOWELS = new Set(["a", "ı", "o", "u", "e", "i", "ö", "ü"]);

function classifyLastVowel(raw: string): PhoneticProfile {
  const trimmed = raw.trim();
  const key = trimmed.toLowerCase();
  if (PHONETIC_OVERRIDES[key]) {
    return PHONETIC_OVERRIDES[key];
  }

  // Normalize dotted/dotless I carefully for Turkish lowercase
  const lower = trimmed.replace(/I/g, "i").toLowerCase();
  const letters = lower.replace(/[^a-zçğıöşü]/g, "");
  const lastChar = letters[letters.length - 1] ?? "";
  const endsWithVowel = TR_VOWELS.has(lastChar);

  let lastVowel = "e";
  for (let i = letters.length - 1; i >= 0; i--) {
    const ch = letters[i];
    if (TR_VOWELS.has(ch)) {
      lastVowel = ch;
      break;
    }
  }

  let vClass: VowelClass = "e_i";
  if (lastVowel === "a" || lastVowel === "ı") vClass = "a_i";
  else if (lastVowel === "e" || lastVowel === "i") vClass = "e_i";
  else if (lastVowel === "o" || lastVowel === "u") vClass = "o_u";
  else if (lastVowel === "ö" || lastVowel === "ü") vClass = "oe_ue";

  return { vClass, endsWithVowel };
}

function highVowel(vClass: VowelClass): string {
  switch (vClass) {
    case "a_i":
      return "ı";
    case "e_i":
      return "i";
    case "o_u":
      return "u";
    case "oe_ue":
      return "ü";
  }
}

function lowVowel(vClass: VowelClass): string {
  return vClass === "a_i" || vClass === "o_u" ? "a" : "e";
}

/** Genitive / possessive owner suffix: Dhokla -> Dhokla'nın, Thanatos -> Thanatos'un, Saint -> Saint'in */
export function trGenitive(name: string): string {
  const { vClass, endsWithVowel } = classifyLastVowel(name);
  const v = highVowel(vClass);
  return `${name}'${endsWithVowel ? "n" : ""}${v}n`;
}

/** 3rd-person possessed suffix: Ryze -> Ryze'ı, Nautilus -> Nautilus'u, Nocturne -> Nocturne'ü, Orianna -> Orianna'sı */
export function trPossessed(name: string): string {
  const { vClass, endsWithVowel } = classifyLastVowel(name);
  const v = highVowel(vClass);
  return `${name}'${endsWithVowel ? "s" : ""}${v}`;
}

/** Accusative definite object suffix: Ryze -> Ryze'ı, LYON -> LYON'u, Dhokla -> Dhokla'yı */
export function trAccusative(name: string): string {
  const { vClass, endsWithVowel } = classifyLastVowel(name);
  const v = highVowel(vClass);
  return `${name}'${endsWithVowel ? "y" : ""}${v}`;
}

/** Dative direction suffix: LYON -> LYON'a, Saint -> Saint'e, Dhokla -> Dhokla'ya */
export function trDative(name: string): string {
  const { vClass, endsWithVowel } = classifyLastVowel(name);
  const v = lowVowel(vClass);
  return `${name}'${endsWithVowel ? "y" : ""}${v}`;
}
