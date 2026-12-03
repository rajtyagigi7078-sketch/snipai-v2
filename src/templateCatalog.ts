export type TemplatePage = "colors" | "backgrounds" | "social";

export type BackgroundPreset = {
  id: string;
  name: string;
  css: string;
};

export type SocialTemplate = {
  id: string;
  name: string;
  css: string;
  accent: string;
  textColor: string;
};

export const BACKGROUND_COLORS: BackgroundPreset[] = [
  { id: "black", name: "Midnight", css: "#05070d" },
  { id: "slate", name: "Slate", css: "#172033" },
  { id: "cream", name: "Cream", css: "#f5efe3" },
  { id: "coral", name: "Coral", css: "#ef7657" },
  { id: "violet", name: "Violet", css: "#35215e" },
  { id: "mint", name: "Mint", css: "#bfe9dd" },
  { id: "sun", name: "Sun", css: "#f8bb27" },
  { id: "sky", name: "Sky", css: "#75c7e8" },
];

// CSS presets keep the library local and fast; no network asset is required.
const imagePresets = [
  ["sunset", "Sunset", "linear-gradient(135deg,#ff7b54 0%,#ffbd59 45%,#6a4c93 100%)"],
  ["ocean", "Ocean", "linear-gradient(135deg,#08203e,#557c93 50%,#b9d6e8)"],
  ["aurora", "Aurora", "linear-gradient(135deg,#0f2027,#203a43 45%,#2c7744)"],
  ["berry", "Berry", "linear-gradient(135deg,#3a1c71,#d76d77,#ffaf7b)"],
  ["citrus", "Citrus", "linear-gradient(135deg,#f7971e,#ffd200)"],
  ["lavender", "Lavender", "linear-gradient(135deg,#eecda3,#ef629f)"],
  ["forest", "Forest", "linear-gradient(135deg,#134e5e,#71b280)"],
  ["ink", "Ink grid", "linear-gradient(135deg,#161616 25%,#252525 25%,#252525 50%,#161616 50%,#161616 75%,#252525 75%) 0 0/42px 42px"],
  ["paper", "Paper grid", "linear-gradient(#ddd 1px,transparent 1px),linear-gradient(90deg,#ddd 1px,transparent 1px),#fafafa 0 0/28px 28px"],
  ["blueprint", "Blueprint", "linear-gradient(#326a91 1px,transparent 1px),linear-gradient(90deg,#326a91 1px,transparent 1px),#0d2940 0 0/32px 32px"],
  ["rose", "Rose glass", "radial-gradient(circle at 20% 20%,#ffcad4,transparent 45%),linear-gradient(135deg,#6d214f,#201333)"],
  ["lime", "Lime glow", "radial-gradient(circle at 75% 20%,#d8ff3e,transparent 30%),#183b2a"],
  ["ember", "Ember", "radial-gradient(circle at 50% 100%,#ff6b35,transparent 55%),#1b1425"],
  ["ice", "Ice", "linear-gradient(120deg,#dff6ff,#8ed1fc 45%,#4e7ca1)"],
  ["sand", "Sand", "linear-gradient(135deg,#ead7b7,#b88b5a)"],
  ["plum", "Plum", "linear-gradient(135deg,#22172a,#6b3b69)"],
  ["teal", "Teal", "linear-gradient(135deg,#0f2027,#2c5364)"],
  ["candy", "Candy", "linear-gradient(135deg,#ff9a9e,#fad0c4,#fad0c4)"],
  ["night-sky", "Night sky", "radial-gradient(circle at 20% 20%,#5472ff 0 1px,transparent 2px),radial-gradient(circle at 75% 35%,#fff 0 1px,transparent 2px),#090b24 0 0/90px 90px"],
  ["mono", "Mono lines", "repeating-linear-gradient(135deg,#101010 0 10px,#232323 10px 20px)"],
  ["aqua", "Aqua bloom", "radial-gradient(circle at 30% 30%,#a8ffea,transparent 38%),#0b596e"],
  ["gold", "Gold foil", "linear-gradient(115deg,#5b3b13,#ffd86f 45%,#8d5e18 70%,#f7e7a1)"],
  ["denim", "Denim", "repeating-linear-gradient(0deg,#1d4362 0 3px,#204b6d 3px 6px)"],
  ["lavender-grid", "Lavender grid", "linear-gradient(#b59bd2 1px,transparent 1px),linear-gradient(90deg,#b59bd2 1px,transparent 1px),#342649 0 0/34px 34px"],
  ["marble", "Marble", "linear-gradient(120deg,#fff,#cfd4dc 48%,#fff 50%,#b8bec8 52%,#fff)"],
  ["tropical", "Tropical", "linear-gradient(135deg,#00695c,#26a69a 50%,#ffca28)"],
  ["electric", "Electric", "linear-gradient(135deg,#130f40,#302b63 45%,#00d4ff)"],
  ["peach", "Peach", "linear-gradient(135deg,#edc0bf,#e7d9aa)"],
  ["charcoal", "Charcoal", "radial-gradient(circle at 20% 20%,#444,transparent 35%),#161616"],
  ["fresh", "Fresh paper", "linear-gradient(135deg,#e8f5e9,#b2dfdb)"],
] as const;

export const BACKGROUND_IMAGES: BackgroundPreset[] = imagePresets.map(([id, name, css]) => ({ id, name, css }));

export const SOCIAL_TEMPLATES: SocialTemplate[] = [
  { id: "x-clean", name: "X Clean", css: "#fff", accent: "#1d9bf0", textColor: "#111" },
  { id: "x-dark", name: "X Dark", css: "#0f1419", accent: "#1d9bf0", textColor: "#f5f5f5" },
  { id: "x-news", name: "Breaking News", css: "linear-gradient(135deg,#111827,#3b0d0d)", accent: "#ef4444", textColor: "#fff" },
  { id: "x-neon", name: "Neon Signal", css: "#101020", accent: "#a855f7", textColor: "#fff" },
  { id: "x-paper", name: "Paper Note", css: "#f2efe8", accent: "#111", textColor: "#171717" },
  { id: "x-cobalt", name: "Cobalt", css: "#153b7a", accent: "#facc15", textColor: "#fff" },
  { id: "x-coral", name: "Coral Card", css: "#ff8066", accent: "#fff", textColor: "#241414" },
  { id: "x-mint", name: "Mint Post", css: "#b7f3d0", accent: "#0b5d4b", textColor: "#0b2b24" },
  { id: "x-lavender", name: "Lavender Post", css: "#e8ddff", accent: "#7541d8", textColor: "#22153d" },
  { id: "x-sun", name: "Sun Post", css: "#ffd34e", accent: "#111827", textColor: "#1f1600" },
];
