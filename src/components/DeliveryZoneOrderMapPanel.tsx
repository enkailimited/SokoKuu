import { useEffect, useMemo, useState } from 'react';
import L from 'leaflet';
import {
  Circle,
  CircleMarker,
  MapContainer,
  Popup,
  TileLayer,
  Tooltip,
  useMap,
} from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { MapPin, Navigation, Store, Users } from 'lucide-react';
import type { Locale } from '../data/i18n';
import { SokoApiClient } from '../services/sokoApiClient';
import { growthCard, growthError } from './growth-shared';

export type ZoneOrderOption = {
  id: string;
  code: string;
  name: string;
  region: string;
  district: string | null;
  centerLatitude: number;
  centerLongitude: number;
  radiusKm: number;
  coveredWards: string[];
  coveredStreets: string[];
  isActive: boolean;
};

type ZoneOrderMatchReason =
  | 'ASSIGNED'
  | 'SAVED_LOCATION'
  | 'WARD'
  | 'PROXIMITY'
  | 'SELLER_WARD'
  | 'SELLER_PROXIMITY';

type ZoneOrderMerchant = {
  businessProfileId: string;
  businessName: string;
  smsShortCode: string;
  tier: string;
  ownerFullName: string;
  ward: string;
  district: string;
  latitude: number;
  longitude: number;
  orderCount: number;
};

type ZoneOrder = {
  id: string;
  orderRef: string;
  status: string;
  placedAt: string;
  expectedTotalTzs: string;
  deliveryFeeTzs: string;
  buyer: { userId: string; fullName: string; phoneE164: string | null };
  merchant: Omit<ZoneOrderMerchant, 'orderCount'>;
  driver: { userId: string; fullName: string } | null;
  pin: { latitude: number; longitude: number; source: 'CUSTOMER' | 'MERCHANT' } | null;
  destination: {
    savedLocationId: string;
    label: string;
    zoneWard: string;
    mainRoadName: string;
    latitude: number;
    longitude: number;
  } | null;
  matchReason: ZoneOrderMatchReason;
  distanceKm: number | null;
};

type ZoneOrderMapData = {
  zone: ZoneOrderOption;
  summary: { orderCount: number; merchantCount: number; gpsPinnedCount: number };
  merchants: ZoneOrderMerchant[];
  orders: ZoneOrder[];
  groups: Array<{ merchant: ZoneOrderMerchant; orders: ZoneOrder[] }>;
};

type MapPoint = { latitude: number; longitude: number };

function FitZoneBounds({
  zone,
  points,
}: {
  zone: ZoneOrderOption;
  points: MapPoint[];
}) {
  const map = useMap();
  useEffect(() => {
    const bounds = L.circle([zone.centerLatitude, zone.centerLongitude], {
      radius: Math.max(zone.radiusKm, 0.1) * 1000,
    }).getBounds();
    for (const point of points) {
      if (Number.isFinite(point.latitude) && Number.isFinite(point.longitude)) {
        bounds.extend([point.latitude, point.longitude]);
      }
    }
    map.fitBounds(bounds.pad(0.15), { padding: [30, 30], maxZoom: 16 });
  }, [map, zone.centerLatitude, zone.centerLongitude, zone.radiusKm, points]);
  return null;
}

const formatTzs = (value: string): string => {
  const amount = Number(value);
  return Number.isFinite(amount) ? `TZS ${Math.round(amount).toLocaleString('en-TZ')}` : value;
};

const formatKm = (value: number | null): string =>
  value === null ? '—' : `${value.toFixed(2)} km`;

export interface DeliveryZoneOrderMapPanelProps {
  locale?: Locale;
  zones?: ZoneOrderOption[];
  initialZoneId?: string;
  apiBase?: 'admin' | 'shared';
}

export function DeliveryZoneOrderMapPanel({
  locale = 'sw',
  zones: providedZones,
  initialZoneId = '',
  apiBase = 'admin',
}: DeliveryZoneOrderMapPanelProps) {
  const sw = locale === 'sw';
  const [zones, setZones] = useState<ZoneOrderOption[]>(providedZones ?? []);
  const [zoneId, setZoneId] = useState(initialZoneId);
  const [data, setData] = useState<ZoneOrderMapData | null>(null);
  const [loadingZones, setLoadingZones] = useState(!providedZones);
  const [loadingMap, setLoadingMap] = useState(false);
  const [error, setError] = useState('');

  const base = apiBase === 'admin' ? '/admin/delivery-zones' : '/delivery-zones';

  useEffect(() => {
    if (providedZones) {
      setZones(providedZones);
      return;
    }
    let active = true;
    setLoadingZones(true);
    SokoApiClient.get<ZoneOrderOption[]>(base)
      .then((rows) => active && setZones(rows))
      .catch((err: unknown) => active && setError(growthError(err)))
      .finally(() => active && setLoadingZones(false));
    return () => {
      active = false;
    };
  }, [base, providedZones]);

  useEffect(() => {
    if (initialZoneId) setZoneId(initialZoneId);
  }, [initialZoneId]);

  useEffect(() => {
    if (!zoneId) {
      setData(null);
      return;
    }
    let active = true;
    setLoadingMap(true);
    setError('');
    SokoApiClient.get<ZoneOrderMapData>(`${base}/${zoneId}/order-map`)
      .then((response) => active && setData(response))
      .catch((err: unknown) => active && setError(growthError(err)))
      .finally(() => active && setLoadingMap(false));
    return () => {
      active = false;
    };
  }, [base, zoneId]);

  const selectedZone = zones.find((zone) => zone.id === zoneId) ?? data?.zone ?? null;
  const mapPoints = useMemo<MapPoint[]>(() => {
    if (!data) return [];
    return [
      ...data.merchants
        .filter((merchant) => merchant.latitude !== 0 || merchant.longitude !== 0)
        .map((merchant) => ({ latitude: merchant.latitude, longitude: merchant.longitude })),
      ...data.orders.flatMap((order) => (order.pin ? [order.pin] : [])),
    ];
  }, [data]);

  const matchLabel = (reason: ZoneOrderMatchReason): string => {
    const labels: Record<ZoneOrderMatchReason, { sw: string; en: string }> = {
      ASSIGNED: { sw: 'Imepangwa kwenye kanda', en: 'Assigned to zone' },
      SAVED_LOCATION: { sw: 'Mahali pa mteja', en: 'Saved customer location' },
      WARD: { sw: 'Kata', en: 'Ward' },
      PROXIMITY: { sw: 'Umbali wa kanda', en: 'Within radius' },
      SELLER_WARD: { sw: 'Kata ya duka', en: 'Merchant ward' },
      SELLER_PROXIMITY: { sw: 'Duka ndani ya kanda', en: 'Merchant within radius' },
    };
    return sw ? labels[reason].sw : labels[reason].en;
  };

  return (
    <section className={growthCard}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 font-bold">
          <MapPin className="h-4 w-4 text-emerald-600" aria-hidden="true" />
          {sw ? 'Ramani ya Oda za Kanda' : 'Zone Order Map'}
        </h3>
        <select
          className="min-h-[44px] rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900"
          value={zoneId}
          disabled={loadingZones}
          onChange={(event) => setZoneId(event.target.value)}
        >
          <option value="">
            {loadingZones
              ? sw ? 'Inapakia kanda...' : 'Loading zones...'
              : sw ? 'Chagua kanda' : 'Select a zone'}
          </option>
          {zones.map((zone) => (
            <option key={zone.id} value={zone.id}>
              {zone.name} · {zone.code}
            </option>
          ))}
        </select>
      </div>

      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}

      {!zoneId && (
        <p className="mt-3 text-sm text-slate-500">
          {sw
            ? 'Chagua kanda ili kuona radius, maduka na oda zote zilizopo kwenye kanda hiyo.'
            : 'Select a zone to see its radius, Merchants and every order in that zone.'}
        </p>
      )}

      {zoneId && loadingMap && !data && (
        <p className="mt-3 text-sm text-slate-500">
          {sw ? 'Inapakia ramani ya oda...' : 'Loading the order map...'}
        </p>
      )}

      {data && selectedZone && (
        <div className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs">
              <span className="block text-[10px] uppercase text-emerald-700">
                {sw ? 'Oda zote kwenye kanda' : 'All orders in zone'}
              </span>
              <strong className="text-emerald-950">{data.summary.orderCount}</strong>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
              <span className="block text-[10px] uppercase text-slate-500">
                {sw ? 'Maduka / Merchant' : 'Merchants'}
              </span>
              <strong className="text-slate-900">{data.summary.merchantCount}</strong>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
              <span className="block text-[10px] uppercase text-slate-500">
                {sw ? 'Zilizo na GPS' : 'GPS pinned'}
              </span>
              <strong className="text-slate-900">
                {data.summary.gpsPinnedCount}/{data.summary.orderCount}
              </strong>
            </div>
          </div>

          <div className="h-[420px] overflow-hidden rounded-lg border border-slate-200">
            <MapContainer
              center={[selectedZone.centerLatitude, selectedZone.centerLongitude]}
              zoom={13}
              style={{ height: '100%', width: '100%' }}
              scrollWheelZoom={false}
            >
              <TileLayer
                attribution="&copy; OpenStreetMap"
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              />
              <FitZoneBounds zone={selectedZone} points={mapPoints} />
              <Circle
                center={[selectedZone.centerLatitude, selectedZone.centerLongitude]}
                radius={Math.max(selectedZone.radiusKm, 0.1) * 1000}
                pathOptions={{ color: '#0F62FE', fillColor: '#0F62FE', fillOpacity: 0.06, dashArray: '6 6' }}
              >
                <Popup>
                  {selectedZone.name} · {selectedZone.radiusKm} km
                </Popup>
              </Circle>
              {data.merchants
                .filter((merchant) => merchant.latitude !== 0 || merchant.longitude !== 0)
                .map((merchant) => (
                  <CircleMarker
                    key={`merchant-${merchant.businessProfileId}`}
                    center={[merchant.latitude, merchant.longitude]}
                    radius={11}
                    pathOptions={{ color: '#FFFFFF', fillColor: '#0F62FE', fillOpacity: 1 }}
                  >
                    <Tooltip direction="top">{merchant.businessName}</Tooltip>
                    <Popup>
                      <strong>{merchant.businessName}</strong>
                      <br />
                      {merchant.smsShortCode} · {merchant.ownerFullName}
                      <br />
                      {merchant.ward}, {merchant.district}
                      <br />
                      {sw ? 'Oda' : 'Orders'}: {merchant.orderCount}
                    </Popup>
                  </CircleMarker>
                ))}
              {data.orders.flatMap((order) =>
                order.pin ? (
                  <CircleMarker
                    key={`order-${order.id}`}
                    center={[order.pin.latitude, order.pin.longitude]}
                    radius={8}
                    pathOptions={{
                      color: '#FFFFFF',
                      fillColor: order.pin.source === 'CUSTOMER' ? '#15AC49' : '#F59E0B',
                      fillOpacity: 1,
                    }}
                  >
                    <Tooltip direction="top">
                      {order.orderRef} · {order.buyer.fullName}
                    </Tooltip>
                    <Popup>
                      <strong>
                        {order.orderRef} · {order.status}
                      </strong>
                      <br />
                      {sw ? 'Duka / Merchant' : 'Merchant'}: {order.merchant.businessName}
                      <br />
                      {sw ? 'Mteja' : 'Buyer'}: {order.buyer.fullName}
                      {order.buyer.phoneE164 ? ` · ${order.buyer.phoneE164}` : ''}
                      <br />
                      {order.destination?.label ?? matchLabel(order.matchReason)} ·{' '}
                      {formatKm(order.distanceKm)}
                    </Popup>
                  </CircleMarker>
                ) : [],
              )}
            </MapContainer>
          </div>

          <div className="flex flex-wrap gap-3 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1">
              <Store className="h-3.5 w-3.5 text-[#0F62FE]" aria-hidden="true" />
              {sw ? 'Duka / Merchant' : 'Merchant shop'}
            </span>
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3.5 w-3.5 text-[#15AC49]" aria-hidden="true" />
              {sw ? 'Mahali pa mteja' : 'Customer location'}
            </span>
            <span className="inline-flex items-center gap-1">
              <Navigation className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
              {sw ? 'Oda bila GPS ya mteja (duka)' : 'Order without customer GPS (shop)'}
            </span>
          </div>

          <div className="space-y-3">
            <h4 className="flex items-center gap-2 text-sm font-bold">
              <Users className="h-4 w-4 text-emerald-600" aria-hidden="true" />
              {sw ? 'Oda zilizogawanywa kwa Duka / Merchant' : 'Orders grouped by Merchant'}
            </h4>
            {data.groups.length === 0 && (
              <p className="text-sm text-slate-500">
                {sw ? 'Hakuna oda kwenye kanda hii bado.' : 'No orders in this zone yet.'}
              </p>
            )}
            {data.groups.map((group) => (
              <article key={group.merchant.businessProfileId} className="rounded-lg border border-slate-200 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-slate-900">
                      {group.merchant.businessName}
                      <span className="ml-2 font-mono text-xs text-slate-500">
                        {group.merchant.smsShortCode}
                      </span>
                    </p>
                    <p className="text-xs text-slate-500">
                      {group.merchant.ownerFullName} · {group.merchant.ward},{' '}
                      {group.merchant.district}
                    </p>
                  </div>
                  <span className="rounded-full bg-emerald-100 px-2 py-1 text-xs font-bold text-emerald-900">
                    {group.orders.length} {sw ? 'oda' : 'orders'}
                  </span>
                </div>
                <div className="mt-2 overflow-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="text-slate-500">
                        <th>{sw ? 'Oda' : 'Order'}</th>
                        <th>{sw ? 'Mteja' : 'Buyer'}</th>
                        <th>{sw ? 'Mahali / Kata' : 'Location / Ward'}</th>
                        <th>{sw ? 'Umbali' : 'Distance'}</th>
                        <th>{sw ? 'Kiasi' : 'Amount'}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.orders.map((order) => (
                        <tr key={order.id} className="border-t border-slate-100">
                          <td className="py-1.5 font-mono">
                            {order.orderRef}
                            <p className="font-sans text-[10px] text-slate-500">{order.status}</p>
                          </td>
                          <td className="py-1.5">
                            {order.buyer.fullName}
                            {order.buyer.phoneE164 ? (
                              <p className="text-[10px] text-slate-500">{order.buyer.phoneE164}</p>
                            ) : null}
                          </td>
                          <td className="py-1.5">
                            {order.destination?.label ?? order.merchant.ward}
                            <p className="text-[10px] text-slate-500">
                              {matchLabel(order.matchReason)}
                            </p>
                          </td>
                          <td className="py-1.5">{formatKm(order.distanceKm)}</td>
                          <td className="py-1.5">{formatTzs(order.expectedTotalTzs)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
