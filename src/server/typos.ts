import { catalogueDishBases } from "./catalogueQuery.ts";
import { getDb } from "./db.ts";

const STOP_WORDS = new Set([
  "about",
  "after",
  "again",
  "all",
  "also",
  "and",
  "any",
  "are",
  "available",
  "basket",
  "breakfast",
  "bring",
  "budget",
  "can",
  "cancel",
  "cart",
  "cheap",
  "check",
  "clear",
  "closed",
  "could",
  "current",
  "delivery",
  "dessert",
  "dinner",
  "does",
  "empty",
  "fast",
  "fastest",
  "fee",
  "find",
  "food",
  "for",
  "from",
  "get",
  "gluten",
  "good",
  "have",
  "help",
  "history",
  "hours",
  "hungry",
  "indian",
  "into",
  "jain",
  "just",
  "list",
  "looking",
  "lunch",
  "make",
  "menu",
  "minutes",
  "need",
  "nice",
  "open",
  "order",
  "please",
  "preview",
  "price",
  "recommend",
  "restaurant",
  "restaurants",
  "show",
  "some",
  "something",
  "spicy",
  "suggest",
  "sweet",
  "tell",
  "that",
  "the",
  "this",
  "track",
  "under",
  "veg",
  "vegetarian",
  "want",
  "what",
  "whatever",
  "where",
  "which",
  "with",
  "would",
]);

const CUISINE_WORDS = [
  "biryani",
  "chinese",
  "dessert",
  "desserts",
  "healthy",
  "north",
  "seafood",
  "south",
  "street",
];

const NEEDLES = [
  "biryani",
  "butter",
  "chicken",
  "curry",
  "dosa",
  "fried",
  "idli",
  "khichdi",
  "masala",
  "mutton",
  "noodles",
  "paneer",
  "paratha",
  "poha",
  "rice",
  "thali",
];

function editDistance(left: string, right: string): number {
  const rows = left.length + 1;
  const cols = right.length + 1;
  const dp = Array.from({ length: rows }, () => Array<number>(cols).fill(0));
  for (let i = 0; i < rows; i++) dp[i][0] = i;
  for (let j = 0; j < cols; j++) dp[0][j] = j;
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && left[i - 1] === right[j - 2] && left[i - 2] === right[j - 1]) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + 1);
      }
    }
  }
  return dp[left.length][right.length];
}

function maxDistance(word: string): number {
  if (word.length <= 5) return 1;
  return 2;
}

function vocabulary(): string[] {
  const words = new Set<string>([...CUISINE_WORDS, ...NEEDLES]);
  try {
    for (const base of catalogueDishBases()) {
      for (const token of base.split(/\s+/)) {
        if (token.length >= 4) words.add(token);
      }
    }
  } catch {
    // Catalogue may not be ready during early imports.
  }
  return [...words];
}

function restaurantNameWords(): string[] {
  try {
    const rows = getDb().prepare("SELECT DISTINCT name FROM restaurants").all() as Array<{ name: string }>;
    const words = new Set<string>();
    for (const row of rows) {
      for (const token of row.name.toLowerCase().split(/\s+/)) {
        if (/^[a-z]{4,}$/.test(token)) words.add(token);
      }
    }
    return [...words];
  } catch {
    return [];
  }
}

function closestWord(word: string, vocab: string[]): string | undefined {
  const limit = maxDistance(word);
  let best: string | undefined;
  let bestDistance = limit + 1;
  let ties = 0;
  for (const candidate of vocab) {
    if (Math.abs(candidate.length - word.length) > limit) continue;
    if (candidate[0] !== word[0] && word.length <= 5) continue;
    const distance = editDistance(word, candidate);
    if (distance === 0 || distance > limit) continue;
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
      ties = 1;
    } else if (distance === bestDistance) {
      ties += 1;
    }
  }
  return ties === 1 ? best : undefined;
}

export function correctCatalogueTypos(text: string): string {
  const vocab = vocabulary();
  const known = new Set([...vocab, ...restaurantNameWords()]);
  return text.replace(/\b[A-Za-z]{4,}\b/g, (word) => {
    const lower = word.toLowerCase();
    if (STOP_WORDS.has(lower) || known.has(lower)) return word;
    return closestWord(lower, vocab) ?? word;
  });
}
