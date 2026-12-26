import { CITY_CENTROIDS, type City } from "./types.ts";

const LOCALITIES: Array<{ city: City; names: string[]; lat: number; lng: number }> = [
  { city: "Mumbai", names: ["juhu"], lat: 19.1075, lng: 72.8263 },
  { city: "Mumbai", names: ["bandra"], lat: 19.0596, lng: 72.8295 },
  { city: "Mumbai", names: ["andheri"], lat: 19.1197, lng: 72.8468 },
  { city: "Mumbai", names: ["colaba"], lat: 18.9067, lng: 72.8147 },
  { city: "Mumbai", names: ["powai"], lat: 19.1176, lng: 72.906 },
  { city: "Mumbai", names: ["dadar"], lat: 19.0178, lng: 72.8478 },
  { city: "Mumbai", names: ["worli"], lat: 19.0176, lng: 72.817 },
  { city: "Mumbai", names: ["kurla"], lat: 19.0726, lng: 72.8845 },
  { city: "Delhi", names: ["karol bagh", "karolbagh"], lat: 28.6517, lng: 77.1907 },
  { city: "Delhi", names: ["connaught", "rajiv chowk"], lat: 28.6315, lng: 77.2167 },
  { city: "Delhi", names: ["saket"], lat: 28.5245, lng: 77.2066 },
  { city: "Delhi", names: ["dwarka"], lat: 28.5921, lng: 77.046 },
  { city: "Delhi", names: ["hauz khas"], lat: 28.5494, lng: 77.2001 },
  { city: "Delhi", names: ["lajpat"], lat: 28.5677, lng: 77.2433 },
  { city: "Bengaluru", names: ["mg road", "mahatma gandhi"], lat: 12.9756, lng: 77.6066 },
  { city: "Bengaluru", names: ["koramangala"], lat: 12.9352, lng: 77.6245 },
  { city: "Bengaluru", names: ["indiranagar"], lat: 12.9784, lng: 77.6408 },
  { city: "Bengaluru", names: ["whitefield"], lat: 12.9698, lng: 77.75 },
  { city: "Bengaluru", names: ["jayanagar"], lat: 12.9308, lng: 77.5838 },
  { city: "Bengaluru", names: ["hsr"], lat: 12.9116, lng: 77.6474 },
  { city: "Hyderabad", names: ["banjara"], lat: 17.4156, lng: 78.4347 },
  { city: "Hyderabad", names: ["hitech", "hitec", "madhapur"], lat: 17.4483, lng: 78.3915 },
  { city: "Hyderabad", names: ["gachibowli"], lat: 17.4401, lng: 78.3489 },
  { city: "Hyderabad", names: ["secunderabad"], lat: 17.4399, lng: 78.4983 },
  { city: "Hyderabad", names: ["jubilee"], lat: 17.4326, lng: 78.4071 },
  { city: "Chennai", names: ["t nagar", "thyagaraya"], lat: 13.0418, lng: 80.2341 },
  { city: "Chennai", names: ["adyar"], lat: 13.0067, lng: 80.257 },
  { city: "Chennai", names: ["anna nagar"], lat: 13.085, lng: 80.2101 },
  { city: "Chennai", names: ["velachery"], lat: 12.9815, lng: 80.218 },
  { city: "Chennai", names: ["nungambakkam"], lat: 13.0569, lng: 80.2425 },
  { city: "Pune", names: ["fc road", "fergusson"], lat: 18.5204, lng: 73.841 },
  { city: "Pune", names: ["koregaon"], lat: 18.5362, lng: 73.8939 },
  { city: "Pune", names: ["hinjewadi", "hinjawadi"], lat: 18.5912, lng: 73.7389 },
  { city: "Pune", names: ["kothrud"], lat: 18.5074, lng: 73.8077 },
  { city: "Pune", names: ["viman nagar"], lat: 18.5679, lng: 73.9143 },
];

export function lookupLocality(address: string, city: City): { lat: number; lng: number } | null {
  const hay = address.trim().toLowerCase();
  if (!hay) return null;
  for (const locality of LOCALITIES) {
    if (locality.city !== city) continue;
    if (locality.names.some((name) => hay.includes(name))) {
      return { lat: locality.lat, lng: locality.lng };
    }
  }
  return null;
}

async function nominatim(address: string, city: City): Promise<{ lat: number; lng: number } | null> {
  const query = address.toLowerCase().includes(city.toLowerCase()) ? address : `${address}, ${city}, India`;
  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("q", query);
  url.searchParams.set("format", "json");
  url.searchParams.set("limit", "1");
  try {
    const response = await fetch(url, {
      headers: { "User-Agent": "TwiggyGenie/1.0 (local ordering app)" },
      signal: AbortSignal.timeout(3500),
    });
    if (!response.ok) return null;
    const rows = (await response.json()) as Array<{ lat?: string; lon?: string }>;
    const lat = Number(rows[0]?.lat);
    const lng = Number(rows[0]?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return { lat, lng };
  } catch {
    return null;
  }
}

export async function geocodeAddress(
  address: string,
  city: City,
  explicit?: { lat?: number; lng?: number },
): Promise<{ lat: number; lng: number }> {
  if (typeof explicit?.lat === "number" && typeof explicit?.lng === "number") {
    return { lat: explicit.lat, lng: explicit.lng };
  }
  const local = lookupLocality(address, city);
  if (local) return local;
  const remote = await nominatim(address, city);
  if (remote) return remote;
  const centroid = CITY_CENTROIDS[city];
  return { lat: centroid.lat, lng: centroid.lng };
}
