import { useCallback, useEffect, useMemo, useState } from 'react';
import L from 'leaflet';
import { CircleMarker, MapContainer, Marker, Polyline, TileLayer, Tooltip, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Map,
  Navigation,
  Route,
  Truck,
  UserCheck,
} from 'lucide-react';
import type { Locale } from '../data/i18n';
import {
  SokoApiClient,
  SokoHttpError,
  isSokoNetworkError,
} from '../services/sokoApiClient';
import type { RoutePinPointForm } from './AutoGpsLocationBuilder';

interface RouteDestination {
  locationId: string;
  label: string;
  zoneWard: string;
  mainRoadName: string;
  latitude: number;
  longitude: number;
  routePinPoints: RoutePinPointForm[];
}

interface ZoneStop {
  orderId: string;
  orderRef: string;
  status: string;
  buyerName: string | null;
  buyerPhoneE164: string | null;
  expectedTotalTzs: number;
  destination: RouteDestination | null;
  hasGpsPin: boolean;
  routePinPointCount: number;
  scheduledDeliveryDate: string | null;
}

interface ZoneGroup {
  zoneWard: string;
  orderCount: number;
  totalTzs: number;
  packages: number;
  gpsPinnedOrders: number;
  stops: ZoneStop[];
}

interface ZoneBatchesResponse {
  date: string;
  sellerBusinessId: string;
  sellerName: string | null;
  origin: { latitude: number; longitude: number; zoneWard: string | null } | null;
  zoneCount: number;
  totalOrders: number;
  zones: ZoneGroup[];
}

interface RouteMapStop {
  orderId: string;
  orderRef: string;
  stopNumber: number;
  buyerName: string | null;
  buyerPhoneE164: string | null;
  destination: RouteDestination | null;
  hasGpsPin: boolean;
  routePinPoints: RoutePinPointForm[];
  routeBatchId: string | null;
}

interface RouteMapResponse {
  batchId: string | null;
  orderId: string | null;
  sellerBusinessId: string;
  origin: { label: string; zoneWard: string | null; latitude: number; longitude: number };
  merchantRouteWaypoints: RoutePinPointForm[];
  stops: RouteMapStop[];
  routePolyline: Array<{ latitude: number; longitude: number }>;
  totalStops: number;
  gpsPinnedStops: number;
}

interface DriverOption {
  driverUserId: string;
  driverName: string;
  phoneE164: string;
}

function todayInTanzania(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Dar_es_Salaam' });
}

function formatTzs(value: number): string {
  return `TZS ${new Intl.NumberFormat('en-TZ').format(Math.round(value || 0))}`;
}

function describeError(err: unknown, isSw: boolean): string {
  if (err instanceof SokoHttpError) return `HTTP ${err.status}: ${err.message}`;
  if (isSokoNetworkError(err)) {
    return isSw
      ? 'Hakuna muunganisho na SokoKuu API; hakuna data ya mfano inayotumika.'
      : 'SokoKuu API is unreachable; no demo data is being substituted.';
  }
  return err instanceof Error ? err.message : isSw ? 'Imeshindikana.' : 'Failed.';
}

function FitRouteBounds({ route }: { route: RouteMapResponse }) {
  const map = useMap();
  useEffect(() => {
    const points = route.routePolyline
      .filter((point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude))
      .map((point) => [point.latitude, point.longitude] as [number, number]);
    if (points.length > 0) {
      map.fitBounds(L.latLngBounds(points), { padding: [40, 40], maxZoom: 16 });
    }
  }, [map, route]);
  return null;
}

export function MerchantRouteBatchMapView({ locale }: { locale: Locale }) {
  const isSw = locale === 'sw';
  const [date, setDate] = useState<string>(todayInTanzania);
  const [zonesResponse, setZonesResponse] = useState<ZoneBatchesResponse | null>(null);
  const [drivers, setDrivers] = useState<DriverOption[]>([]);
  const [selectedDriverId, setSelectedDriverId] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyZone, setBusyZone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [routeMap, setRouteMap] = useState<RouteMapResponse | null>(null);
  const [mapTitle, setMapTitle] = useState<string>('');
  const [createdBatchCode, setCreatedBatchCode] = useState<string | null>(null);

  const originIcon = useMemo(
    () =>
      L.divIcon({
        className: '',
        html: '<div style="width:36px;height:36px;border-radius:9999px;background:#15AC49;color:#fff;display:flex;align-items:center;justify-content:center;font-size:17px;border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.3)">🏬</div>',
        iconSize: [36, 36],
        iconAnchor: [18, 34],
      }),
    [],
  );

  const loadZones = useCallback(
    async (requestedDate: string) => {
      setLoading(true);
      setError(null);
      try {
        const res = await SokoApiClient.get<ZoneBatchesResponse>(
          `/merchant/orders/zone-route-batches?date=${encodeURIComponent(requestedDate)}`,
        );
        setZonesResponse(res);
      } catch (err) {
        setZonesResponse(null);
        setError(describeError(err, isSw));
      } finally {
        setLoading(false);
      }
    },
    [isSw],
  );

  useEffect(() => {
    void loadZones(date);
  }, [date, loadZones]);

  useEffect(() => {
    let active = true;
    SokoApiClient.get<{ count: number; drivers: DriverOption[] }>('/dispatch/available-drivers')
      .then((res) => {
        if (active) setDrivers(res.drivers ?? []);
      })
      .catch(() => {
        if (active) setDrivers([]);
      });
    return () => {
      active = false;
    };
  }, []);

  const loadRouteMap = async (orderId: string, batchId?: string, title?: string) => {
    setError(null);
    try {
      const query = batchId ? `?batchId=${encodeURIComponent(batchId)}` : '';
      const res = await SokoApiClient.get<RouteMapResponse>(
        `/merchant/orders/${orderId}/route-map${query}`,
      );
      setRouteMap(res);
      setMapTitle(title ?? (isSw ? 'Ramani ya Oda' : 'Order Map'));
      setCreatedBatchCode(null);
    } catch (err) {
      setError(describeError(err, isSw));
    }
  };

  const createBatch = async (zone: ZoneGroup) => {
    const firstOrderId = zone.stops.find((stop) => stop.hasGpsPin)?.orderId ?? zone.stops[0]?.orderId;
    if (!firstOrderId) return;
    setBusyZone(zone.zoneWard);
    setError(null);
    setNotice(null);
    try {
      const res = await SokoApiClient.post<{
        created: boolean;
        batchId?: string;
        batchCode?: string;
        status?: string;
        message?: string;
        map?: RouteMapResponse;
      }>('/merchant/orders/route-batches', {
        date,
        deliveryZoneWard: zone.zoneWard,
        driverUserId: selectedDriverId || undefined,
        orderIds: zone.stops.map((stop) => stop.orderId),
      });
      if (!res.created || !res.batchId) {
        setNotice(res.message ?? (isSw ? 'Hakuna oda za kuweka kwenye batch.' : 'No orders to batch.'));
      } else {
        const nextTitle = isSw
          ? `Batch ya ${zone.zoneWard} — Oda ${zone.orderCount}`
          : `${zone.zoneWard} Route Batch — ${zone.orderCount} orders`;
        setCreatedBatchCode(res.batchCode ?? null);
        setRouteMap(res.map ?? null);
        setMapTitle(nextTitle);
        setNotice(
          selectedDriverId
            ? isSw
              ? `Batch ${res.batchCode} imetumwa kwa dereva ✓`
              : `Batch ${res.batchCode} assigned to driver ✓`
            : isSw
              ? `Batch ${res.batchCode} imehifadhiwa kama DRAFT ✓`
              : `Batch ${res.batchCode} saved as DRAFT ✓`,
        );
        void loadRouteMap(firstOrderId, res.batchId, nextTitle);
        await loadZones(date);
      }
    } catch (err) {
      setError(describeError(err, isSw));
    } finally {
      setBusyZone(null);
    }
  };

  const mapMarkers = useMemo(() => {
    if (!routeMap) return [];
    return routeMap.stops.map((stop) => {
      const destination = stop.destination;
      const icon = L.divIcon({
        className: '',
        html: `<div style="width:30px;height:30px;border-radius:9999px;background:#0054A6;color:#fff;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:800;border:3px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.35)">${stop.stopNumber}</div>`,
        iconSize: [30, 30],
        iconAnchor: [15, 28],
      });
      return { stop, destination, icon };
    });
  }, [routeMap]);

  return (
    <section className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Route className="w-5 h-5 text-emerald-700" aria-hidden="true" />
              <span>{isSw ? 'Ramani ya Oda & Route Batches' : 'Order Map & Route Batches'}</span>
            </h2>
            <p className="text-xs text-slate-600">
              {isSw
                ? 'Oda zilizopangwa kwa tarehe moja na kanda moja huunganishwa kuwa batch moja ya njia.'
                : 'Orders scheduled for the same date and zone are grouped into one dispatchable route batch.'}
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-700">
                {isSw ? 'Tarehe ya Utumaji' : 'Delivery Date'}
              </span>
              <input
                type="date"
                value={date}
                onChange={(event) => setDate(event.target.value)}
                className="min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-700">
                {isSw ? 'Dereva (Hiari)' : 'Driver (Optional)'}
              </span>
              <select
                value={selectedDriverId}
                onChange={(event) => setSelectedDriverId(event.target.value)}
                className="min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900"
              >
                <option value="">{isSw ? 'Bado · Batch ya DRAFT' : 'None · DRAFT batch'}</option>
                {drivers.map((driver) => (
                  <option key={driver.driverUserId} value={driver.driverUserId}>
                    {driver.driverName}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {error && (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-900 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
        {notice && (
          <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{notice}</span>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-5 space-y-3">
          {loading ? (
            <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600 inline-flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              {isSw ? 'Inapanga oda kwa kanda...' : 'Grouping orders by zone...'}
            </div>
          ) : !zonesResponse || zonesResponse.zoneCount === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-600">
              {isSw
                ? 'Hakuna oda zilizopangwa kwa tarehe hii. Chagua tarehe nyingine.'
                : 'No scheduled orders for this date. Choose another date.'}
            </div>
          ) : (
            zonesResponse.zones.map((zone) => (
              <article key={zone.zoneWard} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 shadow-sm">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      {isSw ? `Kanda ya ${zone.zoneWard}` : `${zone.zoneWard} Zone`}
                    </h3>
                    <p className="text-xs text-slate-600">
                      {isSw
                        ? `Oda ${zone.orderCount} • ${formatTzs(zone.totalTzs)}`
                        : `${zone.orderCount} orders • ${formatTzs(zone.totalTzs)}`}
                    </p>
                    <p className="text-[11px] font-semibold text-emerald-700">
                      {isSw
                        ? `GPS Imenaswa ✓ ${zone.gpsPinnedOrders}/${zone.orderCount} • Vifurushi ${zone.packages}`
                        : `GPS captured ✓ ${zone.gpsPinnedOrders}/${zone.orderCount} • ${zone.packages} packages`}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-lg bg-[#0054A6]/10 text-[#0054A6] px-2.5 py-1.5 text-xs font-bold">
                    {zone.zoneWard.slice(0, 2).toUpperCase()}
                  </span>
                </div>

                <ul className="max-h-32 overflow-y-auto divide-y divide-slate-100 rounded-lg border border-slate-100">
                  {zone.stops.map((stop) => (
                    <li key={stop.orderId} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                      <span className="font-mono font-bold text-slate-800">{stop.orderRef}</span>
                      <span className="truncate text-slate-600">{stop.buyerName ?? (isSw ? 'Mteja' : 'Customer')}</span>
                      <span className={stop.hasGpsPin ? 'text-emerald-700 font-bold' : 'text-slate-400'}>
                        {stop.hasGpsPin ? 'GPS Imenaswa ✓' : isSw ? 'Bado GPS' : 'No GPS'}
                      </span>
                    </li>
                  ))}
                </ul>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void loadRouteMap(
                        zone.stops.find((stop) => stop.hasGpsPin)?.orderId ?? zone.stops[0]?.orderId ?? '',
                        undefined,
                        isSw ? `Kanda ya ${zone.zoneWard}` : `${zone.zoneWard} zone`,
                      )
                    }
                    disabled={zone.stops.length === 0}
                    className="min-h-[38px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <Map className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{isSw ? 'Angalia Ramani' : 'View Map'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void createBatch(zone)}
                    disabled={busyZone === zone.zoneWard || zone.stops.length === 0}
                    className="min-h-[38px] px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    {busyZone === zone.zoneWard ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Truck className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>
                      {selectedDriverId
                        ? isSw
                          ? 'Tengeneza Batch & Tuma Dereva'
                          : 'Create Batch & Assign Driver'
                        : isSw
                          ? 'Tengeneza Batch ya Route'
                          : 'Create Route Batch'}
                    </span>
                  </button>
                </div>
              </article>
            ))
          )}
        </div>

        <div className="xl:col-span-7 space-y-3">
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Navigation className="w-4 h-4 text-[#0054A6]" aria-hidden="true" />
                <span>{mapTitle || (isSw ? 'Ramani ya Njia' : 'Route Map')}</span>
              </h3>
              {createdBatchCode && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 border border-emerald-300 px-3 py-1 text-xs font-bold text-emerald-900">
                  <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  {createdBatchCode}
                </span>
              )}
            </div>

            {!routeMap ? (
              <div className="h-[320px] rounded-lg border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center text-center px-6 text-xs text-slate-600">
                {isSw
                  ? 'Chagua kanda kisha bofya "Angalia Ramani" au tengeneza batch ili kuona njia.'
                  : 'Choose a zone and tap "View Map", or create a batch to see the route.'}
              </div>
            ) : (
              <>
                <div className="h-[420px] sm:h-[480px] overflow-hidden rounded-lg border border-slate-200">
                  <MapContainer
                    center={[routeMap.origin.latitude, routeMap.origin.longitude]}
                    zoom={14}
                    style={{ height: '100%', width: '100%' }}
                    scrollWheelZoom={false}
                  >
                    <TileLayer attribution="&copy; OpenStreetMap" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
                    <FitRouteBounds route={routeMap} />
                    <Marker position={[routeMap.origin.latitude, routeMap.origin.longitude]} icon={originIcon}>
                      <Tooltip permanent direction="top">{routeMap.origin.label}</Tooltip>
                    </Marker>
                    {routeMap.routePolyline.length > 1 && (
                      <Polyline
                        positions={routeMap.routePolyline.map(
                          (point) => [point.latitude, point.longitude] as [number, number],
                        )}
                        pathOptions={{ color: '#0054A6', weight: 4 }}
                      />
                    )}
                    {mapMarkers.map(({ stop, destination, icon }) =>
                      destination ? (
                        <Marker
                          key={`batch-stop-${stop.orderId}`}
                          position={[destination.latitude, destination.longitude]}
                          icon={icon}
                        >
                          <Tooltip direction="top">
                            {stop.orderRef} · {stop.buyerName ?? (isSw ? 'Mteja' : 'Customer')}
                          </Tooltip>
                        </Marker>
                      ) : null,
                    )}
                    {routeMap.stops.flatMap((stop) =>
                      stop.routePinPoints.map((point, pointIndex) => (
                        <CircleMarker
                          key={`batch-pin-${stop.orderId}-${pointIndex}`}
                          center={[point.latitude, point.longitude]}
                          radius={7}
                          pathOptions={{ color: '#FFFFFF', fillColor: '#15AC49', fillOpacity: 1 }}
                        >
                          <Tooltip direction="top" permanent>
                            {`R${stop.stopNumber}.${pointIndex + 1} ${point.title}`}
                          </Tooltip>
                        </CircleMarker>
                      )),
                    )}
                    {routeMap.merchantRouteWaypoints.map((point, index) => (
                      <CircleMarker
                        key={`merchant-waypoint-${index}`}
                        center={[point.latitude, point.longitude]}
                        radius={6}
                        pathOptions={{ color: '#0054A6', fillColor: '#FFFFFF', fillOpacity: 1 }}
                      >
                        <Tooltip direction="top">{`${index + 1}. ${point.title}`}</Tooltip>
                      </CircleMarker>
                    ))}
                  </MapContainer>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                    <span className="block text-[10px] uppercase text-slate-500">
                      {isSw ? 'Vituo vyote' : 'Total stops'}
                    </span>
                    <strong className="text-slate-900">{routeMap.totalStops}</strong>
                  </div>
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2">
                    <span className="block text-[10px] uppercase text-emerald-700">
                      {isSw ? 'GPS Imenaswa ✓' : 'GPS captured ✓'}
                    </span>
                    <strong className="text-emerald-900">{routeMap.gpsPinnedStops}</strong>
                  </div>
                  <div className="rounded-lg border border-[#0054A6]/20 bg-[#0054A6]/5 px-3 py-2">
                    <span className="block text-[10px] uppercase text-[#0054A6]">
                      {isSw ? 'Alama za Njia' : 'Route pin-points'}
                    </span>
                    <strong className="text-[#0054A6]">
                      {routeMap.stops.reduce((sum, stop) => sum + stop.routePinPoints.length, 0)}
                    </strong>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
