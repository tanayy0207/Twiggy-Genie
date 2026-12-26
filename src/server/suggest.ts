import { CITY_CENTROIDS, type User } from "./types.ts";

export interface MealSuggestionContext {
  slot: string;
  raining: boolean;
  summary: string;
}

export async function mealSuggestionContext(user: User): Promise<MealSuggestionContext> {
  const hour = new Date().getHours();
  const slot =
    hour < 11 ? "breakfast" : hour < 16 ? "lunch" : hour < 21 ? "dinner" : "late dinner";
  const centroid = CITY_CENTROIDS[user.city];
  let raining = false;
  let weather = "the weather could not be checked";
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    const response = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${centroid.lat}&longitude=${centroid.lng}&current=precipitation,temperature_2m`,
      { signal: controller.signal },
    );
    clearTimeout(timer);
    if (response.ok) {
      const data = await response.json();
      const rain = Number(data.current?.precipitation ?? 0);
      const temp = Number(data.current?.temperature_2m ?? 0);
      raining = rain > 0;
      weather = raining
        ? `it is ${temp}°C and raining (${rain} mm)`
        : `it is ${temp}°C and dry`;
    }
  } catch {
    weather = "the weather could not be checked";
  }
  return {
    slot,
    raining,
    summary: `It's ${slot} in ${user.city}, and ${weather}`,
  };
}

export function suggestionQuery(context: MealSuggestionContext): { query: string; cuisine?: string } {
  return suggestionQueries(context)[0];
}

export function suggestionQueries(context: MealSuggestionContext): Array<{ query: string; cuisine?: string }> {
  if (context.raining) {
    return [{ query: "khichdi" }, { query: "idli" }, { query: "dosa", cuisine: "South Indian" }, { query: "poha" }];
  }
  if (/breakfast/i.test(context.slot)) {
    return [{ query: "dosa", cuisine: "South Indian" }, { query: "idli" }, { query: "poha" }, { query: "paratha" }];
  }
  if (/lunch/i.test(context.slot)) {
    return [{ query: "thali" }, { query: "masala dosa" }, { query: "idli" }, { query: "poha" }, { query: "paneer" }];
  }
  if (/late dinner/i.test(context.slot)) {
    return [{ query: "idli" }, { query: "dosa", cuisine: "South Indian" }, { query: "khichdi" }, { query: "paratha" }];
  }
  return [{ query: "biryani" }, { query: "thali" }, { query: "paneer" }, { query: "dosa", cuisine: "South Indian" }];
}
