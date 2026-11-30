import { Prisma } from '@prisma/client';

type ZoneDb = { deliveryZone: Prisma.TransactionClient['deliveryZone'] };

export type ResolvedZone = {
  id: string;
  code: string;
  name: string;
  radiusKm: number;
  distanceKm: number;
  matchedBy: 'WARD' | 'PROXIMITY';
};

/** Haversine distance in kilometres. Used when a zone has no PostGIS point. */
export function haversineKm(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/**
 * Resolves a coordinate (and optional ward/landmark) to the nearest active
 * Super Admin delivery zone. Ward match wins; otherwise the closest zone whose
 * service radius covers the point is selected.
 */
export async function resolveDeliveryZone(
  db: ZoneDb,
  input: { latitude: number; longitude: number; ward?: string | null },
): Promise<ResolvedZone | null> {
  const zones = await db.deliveryZone.findMany({ where: { isActive: true } });
  if (zones.length === 0) return null;
  const point = { latitude: input.latitude, longitude: input.longitude };
  const ward = input.ward?.trim().toLowerCase();

  if (ward) {
    const wardMatch = zones.find(
      (zone) =>
        zone.name.toLowerCase() === ward ||
        zone.coveredWards.some((covered) => covered.trim().toLowerCase() === ward),
    );
    if (wardMatch) {
      return {
        id: wardMatch.id,
        code: wardMatch.code,
        name: wardMatch.name,
        radiusKm: wardMatch.radiusKm,
        distanceKm: haversineKm(point, {
          latitude: wardMatch.centerLatitude,
          longitude: wardMatch.centerLongitude,
        }),
        matchedBy: 'WARD',
      };
    }
  }

  let best: ResolvedZone | null = null;
  for (const zone of zones) {
    const distanceKm = haversineKm(point, {
      latitude: zone.centerLatitude,
      longitude: zone.centerLongitude,
    });
    if (distanceKm > zone.radiusKm) continue;
    if (!best || distanceKm < best.distanceKm) {
      best = {
        id: zone.id,
        code: zone.code,
        name: zone.name,
        radiusKm: zone.radiusKm,
        distanceKm,
        matchedBy: 'PROXIMITY',
      };
    }
  }
  return best;
}
