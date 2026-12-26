/**
 * Delivery ETA = dish prep_minutes + travel time from restaurant coordinates
 * to the user's saved address coordinates.
 *
 * Travel formula:
 *   1. Haversine great-circle distance in kilometres.
 *   2. City travel speed = 22 km/h.
 *   3. travel_minutes = max(8, ceil(distance_km / 22 * 60))
 *   4. eta_minutes = prep_minutes + travel_minutes
 *
 * The 8-minute floor covers pickup and last-mile handover even for nearby kitchens.
 */
export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function travelMinutes(
  restLat: number,
  restLng: number,
  userLat: number,
  userLng: number,
): number {
  const km = haversineKm(restLat, restLng, userLat, userLng);
  return Math.max(8, Math.ceil((km / 22) * 60));
}

export function etaMinutes(
  prepMinutes: number,
  restLat: number,
  restLng: number,
  userLat: number,
  userLng: number,
): number {
  return prepMinutes + travelMinutes(restLat, restLng, userLat, userLng);
}
