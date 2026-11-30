/**
 * Offline-friendly lookup for genuine Tanzanian administrative locations.
 *
 * Data is vendored as static JSON under `public/data/tanzania` from the MIT
 * licensed `tz-locations` dataset (31 regions, 168 districts, 4,054 wards and
 * 75,061 streets). Streets are split per region so the browser only downloads
 * the small slice it actually needs.
 */

export interface TzRegion {
  name: string;
  slug: string;
}

export interface TzDistrict {
  name: string;
  slug: string;
  region_slug: string;
}

export interface TzWard {
  name: string;
  slug: string;
  district_slug: string;
  region_slug: string;
  postcode?: string;
}

export interface TzStreet {
  name: string;
  postcode: string;
  ward_slug: string;
  district_slug: string;
  region_slug: string;
}

export interface TanzaniaAddress {
  country: string;
  region: string;
  district: string;
  ward: string;
  street: string;
  postcode: string;
}

export const EMPTY_TANZANIA_ADDRESS: TanzaniaAddress = {
  country: 'Tanzania',
  region: '',
  district: '',
  ward: '',
  street: '',
  postcode: '',
};

const requestCache = new Map<string, Promise<unknown>>();

async function loadJson<T>(path: string): Promise<T> {
  const cached = requestCache.get(path);
  if (cached) return cached as Promise<T>;

  const pending = fetch(path).then(async (response) => {
    if (!response.ok) {
      throw new Error(`Failed to load Tanzania location data (${response.status})`);
    }
    return response.json();
  });

  requestCache.set(path, pending);
  return pending as Promise<T>;
}

const dataUrl = (path: string): string =>
  `${import.meta.env.BASE_URL || '/'}data/tanzania/${path}`;

let regionsPromise: Promise<TzRegion[]> | null = null;
let districtsPromise: Promise<TzDistrict[]> | null = null;
let wardsPromise: Promise<TzWard[]> | null = null;
const streetsByRegion = new Map<string, Promise<TzStreet[]>>();

export function getTanzaniaRegions(): Promise<TzRegion[]> {
  regionsPromise ??= loadJson<TzRegion[]>(dataUrl('regions.json'));
  return regionsPromise;
}

export function getTanzaniaDistricts(regionSlug: string): Promise<TzDistrict[]> {
  districtsPromise ??= loadJson<TzDistrict[]>(dataUrl('districts.json'));
  if (!regionSlug) return Promise.resolve([]);
  return districtsPromise.then((all) => all.filter((d) => d.region_slug === regionSlug));
}

export function getTanzaniaWards(
  regionSlug: string,
  districtSlug: string,
): Promise<TzWard[]> {
  wardsPromise ??= loadJson<TzWard[]>(dataUrl('wards.json'));
  if (!regionSlug || !districtSlug) return Promise.resolve([]);
  return wardsPromise.then((all) =>
    all.filter((w) => w.region_slug === regionSlug && w.district_slug === districtSlug),
  );
}

export function getTanzaniaStreets(
  regionSlug: string,
  districtSlug: string,
  wardSlug: string,
): Promise<TzStreet[]> {
  if (!regionSlug || !districtSlug || !wardSlug) return Promise.resolve([]);

  let regionPromise = streetsByRegion.get(regionSlug);
  if (!regionPromise) {
    regionPromise = loadJson<TzStreet[]>(dataUrl(`streets/${regionSlug}.json`));
    streetsByRegion.set(regionSlug, regionPromise);
  }

  return regionPromise.then((all) =>
    all.filter(
      (s) =>
        s.district_slug === districtSlug &&
        s.ward_slug === wardSlug,
    ),
  );
}

type TanzaniaGeoAnchor = {
  latitude: number;
  longitude: number;
  latRadiusKm: number;
  lngRadiusKm: number;
};

/**
 * Approximate administrative centres. Offsets are deterministic, so the same
 * region/district/ward/street selection always produces the same zone geometry
 * without needing a live geocoding service.
 */
const TANZANIA_GEO_ANCHORS: Record<string, TanzaniaGeoAnchor> = {
  arusha: { latitude: -3.3869, longitude: 36.683, latRadiusKm: 70, lngRadiusKm: 80 },
  'dar-es-salaam': { latitude: -6.7924, longitude: 39.2083, latRadiusKm: 25, lngRadiusKm: 30 },
  dodoma: { latitude: -6.163, longitude: 35.7516, latRadiusKm: 110, lngRadiusKm: 120 },
  geita: { latitude: -2.8789, longitude: 32.376, latRadiusKm: 60, lngRadiusKm: 65 },
  iringa: { latitude: -7.7708, longitude: 35.5698, latRadiusKm: 90, lngRadiusKm: 95 },
  kagera: { latitude: -1.3547, longitude: 31.8167, latRadiusKm: 100, lngRadiusKm: 105 },
  katavi: { latitude: -6.9781, longitude: 31.0986, latRadiusKm: 120, lngRadiusKm: 130 },
  kigoma: { latitude: -4.8768, longitude: 29.6379, latRadiusKm: 100, lngRadiusKm: 115 },
  kilimanjaro: { latitude: -3.3598, longitude: 37.3394, latRadiusKm: 60, lngRadiusKm: 70 },
  lindi: { latitude: -9.7145, longitude: 39.7046, latRadiusKm: 120, lngRadiusKm: 125 },
  manyara: { latitude: -4.1833, longitude: 35.65, latRadiusKm: 90, lngRadiusKm: 100 },
  mara: { latitude: -1.51, longitude: 33.8, latRadiusKm: 90, lngRadiusKm: 95 },
  mbeya: { latitude: -8.9093, longitude: 33.4535, latRadiusKm: 90, lngRadiusKm: 100 },
  'mjini-magharibi': { latitude: -6.1659, longitude: 39.2026, latRadiusKm: 12, lngRadiusKm: 16 },
  morogoro: { latitude: -6.8233, longitude: 37.6208, latRadiusKm: 110, lngRadiusKm: 120 },
  mtwara: { latitude: -10.2691, longitude: 40.1828, latRadiusKm: 90, lngRadiusKm: 100 },
  mwanza: { latitude: -2.5167, longitude: 32.9167, latRadiusKm: 70, lngRadiusKm: 80 },
  njombe: { latitude: -9.3269, longitude: 34.7503, latRadiusKm: 100, lngRadiusKm: 105 },
  'pemba-north': { latitude: -5.1306, longitude: 39.8175, latRadiusKm: 18, lngRadiusKm: 28 },
  'pemba-south': { latitude: -5.2547, longitude: 39.7794, latRadiusKm: 18, lngRadiusKm: 28 },
  pwani: { latitude: -6.7667, longitude: 38.9833, latRadiusKm: 100, lngRadiusKm: 110 },
  rukwa: { latitude: -7.9639, longitude: 31.6083, latRadiusKm: 110, lngRadiusKm: 120 },
  ruvuma: { latitude: -10.678, longitude: 35.6549, latRadiusKm: 120, lngRadiusKm: 125 },
  shinyanga: { latitude: -3.6619, longitude: 34.2392, latRadiusKm: 80, lngRadiusKm: 90 },
  simiyu: { latitude: -2.7328, longitude: 34.0194, latRadiusKm: 80, lngRadiusKm: 90 },
  singida: { latitude: -4.8144, longitude: 34.7475, latRadiusKm: 100, lngRadiusKm: 105 },
  songwe: { latitude: -8.9833, longitude: 32.55, latRadiusKm: 80, lngRadiusKm: 85 },
  tabora: { latitude: -5.1027, longitude: 32.8075, latRadiusKm: 120, lngRadiusKm: 130 },
  tanga: { latitude: -5.0681, longitude: 39.1026, latRadiusKm: 100, lngRadiusKm: 105 },
  'unguja-north': { latitude: -6.1833, longitude: 39.2833, latRadiusKm: 20, lngRadiusKm: 28 },
  'unguja-south': { latitude: -6.4833, longitude: 39.5333, latRadiusKm: 18, lngRadiusKm: 26 },
};

const FALLBACK_GEO_ANCHOR: TanzaniaGeoAnchor = {
  latitude: -6.4,
  longitude: 35.2,
  latRadiusKm: 250,
  lngRadiusKm: 280,
};

const WARD_OFFSET_KM = 6;
const STREET_OFFSET_KM = 1;
const ZONE_BUFFER_KM = 3;
const KM_PER_LAT_DEGREE = 111.32;

function hashToUnit(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 4294967295;
}

function signedHash(value: string): number {
  return hashToUnit(value) * 2 - 1;
}

function shiftByKm(
  point: { latitude: number; longitude: number },
  latitudeKm: number,
  longitudeKm: number,
): { latitude: number; longitude: number } {
  const longitudeDegreesPerKm =
    KM_PER_LAT_DEGREE * Math.cos((point.latitude * Math.PI) / 180);
  return {
    latitude: point.latitude + latitudeKm / KM_PER_LAT_DEGREE,
    longitude: point.longitude + longitudeKm / longitudeDegreesPerKm,
  };
}

function geoDistanceKm(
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

/** Exposed so the zone editor can label streets by estimated proximity. */
export const tanzaniaGeoDistanceKm = geoDistanceKm;

type TanzaniaPoint = { latitude: number; longitude: number };

function tanzaniaDistrictPoint(regionSlug: string, districtSlug: string): TanzaniaPoint {
  const anchor = TANZANIA_GEO_ANCHORS[regionSlug] ?? FALLBACK_GEO_ANCHOR;
  return shiftByKm(
    anchor,
    signedHash(`${districtSlug}:lat`) * anchor.latRadiusKm,
    signedHash(`${districtSlug}:lng`) * anchor.lngRadiusKm,
  );
}

/** Deterministic approximate centre of an official ward. */
export function estimateTanzaniaWardPoint(input: {
  regionSlug: string;
  districtSlug: string;
  ward: TzWard;
}): TanzaniaPoint {
  const districtPoint = tanzaniaDistrictPoint(input.regionSlug, input.districtSlug);
  return shiftByKm(
    districtPoint,
    signedHash(`${input.ward.slug}:lat`) * WARD_OFFSET_KM,
    signedHash(`${input.ward.slug}:lng`) * WARD_OFFSET_KM,
  );
}

/** Deterministic approximate point of an official street inside a ward. */
export function estimateTanzaniaStreetPoint(input: {
  regionSlug: string;
  districtSlug: string;
  ward: TzWard;
  street: TzStreet;
}): TanzaniaPoint {
  const wardPoint = estimateTanzaniaWardPoint(input);
  return shiftByKm(
    wardPoint,
    signedHash(`${input.street.postcode}:${input.street.name}:lat`) * STREET_OFFSET_KM,
    signedHash(`${input.street.postcode}:${input.street.name}:lng`) * STREET_OFFSET_KM,
  );
}

export interface TanzaniaZoneGeometryInput {
  regionSlug: string;
  districtSlug: string;
  wards: TzWard[];
  streets?: TzStreet[];
}

export interface TanzaniaZoneGeometryEstimate {
  latitude: number;
  longitude: number;
  radiusKm: number;
  sampleCount: number;
  basis: string;
}

/**
 * Deterministic geographic estimate used by Super Admin zone creation. It is
 * not a cadastral boundary: it centres the zone on the selected official wards
 * and sizes the delivery radius to cover their spread plus a routing buffer.
 */
export function estimateTanzaniaZoneGeometry(
  input: TanzaniaZoneGeometryInput,
): TanzaniaZoneGeometryEstimate | null {
  if (!input.regionSlug || !input.districtSlug || input.wards.length === 0) return null;

  const points = input.wards.flatMap((ward) => {
    const wardPoint = estimateTanzaniaWardPoint({
      regionSlug: input.regionSlug,
      districtSlug: input.districtSlug,
      ward,
    });
    const streetPoints = (input.streets ?? [])
      .filter((street) => street.ward_slug === ward.slug)
      .map((street) =>
        estimateTanzaniaStreetPoint({
          regionSlug: input.regionSlug,
          districtSlug: input.districtSlug,
          ward,
          street,
        }),
      );
    return streetPoints.length > 0 ? streetPoints : [wardPoint];
  });

  const centre = {
    latitude: points.reduce((sum, point) => sum + point.latitude, 0) / points.length,
    longitude: points.reduce((sum, point) => sum + point.longitude, 0) / points.length,
  };
  const spreadKm = Math.max(...points.map((point) => geoDistanceKm(point, centre)));
  const radiusKm = Math.min(
    40,
    Math.max(2, Math.ceil((spreadKm + ZONE_BUFFER_KM + points.length * 0.25) * 10) / 10),
  );

  return {
    latitude: Number(centre.latitude.toFixed(6)),
    longitude: Number(centre.longitude.toFixed(6)),
    radiusKm,
    sampleCount: points.length,
    basis: input.streets?.length
      ? `${input.wards.length} kata + ${input.streets.length} mtaa`
      : `${input.wards.length} kata`,
  };
}

/** Human-readable address line used in lead notes and confirmations. */
export function formatTanzaniaAddress(address: TanzaniaAddress): string {
  return [
    address.street,
    address.ward,
    address.district,
    address.region,
    'Tanzania',
  ]
    .filter(Boolean)
    .join(', ');
}
