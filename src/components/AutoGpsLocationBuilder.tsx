import { useCallback, useEffect, useMemo, useState } from 'react';
import L, { type LeafletEvent, type LeafletMouseEvent } from 'leaflet';
import {
  CircleMarker,
  MapContainer,
  Marker,
  Polyline,
  TileLayer,
  Tooltip,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import type { Locale } from '../data/i18n';

export interface RoutePinPointForm {
  step: number;
  title: string;
  instruction: string;
  latitude: number;
  longitude: number;
  capturedAt: string;
}

export interface AutoGpsLocationValue {
  label: string;
  zoneWard: string;
  mainRoadName: string;
  latitude: number | null;
  longitude: number | null;
  accuracyMeters?: number | null;
  capturedAt?: string;
  routePinPoints: RoutePinPointForm[];
}

export const EMPTY_AUTO_GPS_LOCATION: AutoGpsLocationValue = {
  label: '',
  zoneWard: '',
  mainRoadName: '',
  latitude: null,
  longitude: null,
  accuracyMeters: null,
  capturedAt: undefined,
  routePinPoints: [],
};

function FitCapturedPin({ latitude, longitude }: { latitude: number; longitude: number }) {
  const map = useMap();
  useEffect(() => {
    map.flyTo([latitude, longitude], 16, { duration: 0.6 });
  }, [latitude, longitude, map]);
  return null;
}

function MapTapToAdjust({ onPick }: { onPick: (latitude: number, longitude: number) => void }) {
  useMapEvents({
    click(event: LeafletMouseEvent) {
      onPick(event.latlng.lat, event.latlng.lng);
    },
  });
  return null;
}

export function AutoGpsLocationBuilder({
  locale,
  value,
  onChange,
  idPrefix = 'auto-gps',
  showLabel = true,
  compact = false,
}: {
  locale: Locale;
  value: AutoGpsLocationValue;
  onChange: (next: AutoGpsLocationValue) => void;
  idPrefix?: string;
  showLabel?: boolean;
  compact?: boolean;
}) {
  const isSw = locale === 'sw';
  const [capturing, setCapturing] = useState(false);
  const [capturingRoutePin, setCapturingRoutePin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const pinIcon = useMemo(
    () =>
      L.divIcon({
        className: 'sk-auto-gps-marker',
        html: '<div style="width:34px;height:34px;border-radius:9999px;background:#15AC49;color:#fff;display:flex;align-items:center;justify-content:center;font-size:18px;border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.3)">📍</div>',
        iconSize: [34, 34],
        iconAnchor: [17, 32],
      }),
    [],
  );

  const hasDestinationPin =
    typeof value.latitude === 'number' &&
    Number.isFinite(value.latitude) &&
    typeof value.longitude === 'number' &&
    Number.isFinite(value.longitude);

  const patch = useCallback(
    (partial: Partial<AutoGpsLocationValue>) => onChange({ ...value, ...partial }),
    [onChange, value],
  );

  const captureDestination = () => {
    setError(null);
    setNotice(null);
    if (!('geolocation' in navigator)) {
      setError(isSw ? 'Kifaa hiki hakina GPS. Tumia ramani kurekebisha pini.' : 'This device has no GPS. You can still fine-tune the pin on the map.');
      return;
    }
    setCapturing(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        patch({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracyMeters: position.coords.accuracy,
          capturedAt: new Date().toISOString(),
        });
        setNotice(isSw ? 'GPS Imenaswa ✓' : 'GPS captured ✓');
        setCapturing(false);
      },
      () => {
        setError(
          isSw
            ? 'GPS haikupatikana. Ruhusu eneo kwenye kifaa kisha jaribu tena.'
            : 'GPS was unavailable. Allow location permission and try again.',
        );
        setCapturing(false);
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 },
    );
  };

  const captureRoutePinPoint = () => {
    setError(null);
    setNotice(null);
    if (!('geolocation' in navigator)) {
      setError(isSw ? 'Kifaa hiki hakina GPS.' : 'This device has no GPS.');
      return;
    }
    setCapturingRoutePin(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const nextPoint: RoutePinPointForm = {
          step: value.routePinPoints.length + 1,
          title: isSw ? 'Alama ya njia' : 'Route pin-point',
          instruction: '',
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          capturedAt: new Date().toISOString(),
        };
        patch({ routePinPoints: [...value.routePinPoints, nextPoint] });
        setNotice(isSw ? 'Alama ya njia imenaswa ✓' : 'Route pin-point captured ✓');
        setCapturingRoutePin(false);
      },
      () => {
        setError(
          isSw
            ? 'Imeshindikana kunasa alama ya njia. Jaribu tena ukiwa kwenye sehemu husika.'
            : 'Could not capture the route pin-point. Try again at the landmark.',
        );
        setCapturingRoutePin(false);
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 },
    );
  };

  const updateRoutePinPoint = (index: number, partial: Partial<RoutePinPointForm>) => {
    patch({
      routePinPoints: value.routePinPoints.map((point, currentIndex) =>
        currentIndex === index ? { ...point, ...partial } : point,
      ),
    });
  };

  const removeRoutePinPoint = (index: number) => {
    patch({
      routePinPoints: value.routePinPoints
        .filter((_, currentIndex) => currentIndex !== index)
        .map((point, currentIndex) => ({ ...point, step: currentIndex + 1 })),
    });
  };

  const mapCenter: [number, number] = hasDestinationPin
    ? [value.latitude as number, value.longitude as number]
    : [-6.7924, 39.2083];
  const routeLine: Array<[number, number]> = hasDestinationPin
    ? [
        [value.latitude as number, value.longitude as number],
        ...value.routePinPoints.map(
          (point) => [point.latitude, point.longitude] as [number, number],
        ),
      ]
    : [];

  return (
    <div className={`space-y-4 ${compact ? '' : 'rounded-xl border border-slate-200 bg-slate-50/60 p-4'}`}>
      {!compact && (
        <div className="space-y-1">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <MapPinIcon />
            <span>{isSw ? 'Weka Alama ya Duka / Nyumbani' : 'Place Your Shop / Home Pin'}</span>
          </h3>
          <p className="text-xs text-slate-600">
            {isSw
              ? 'Bofya mara moja tu. GPS itanasa mahali ulipo; hakuna kutunga namba za latitudo au longitudo.'
              : 'One tap only. GPS captures where you are — no latitude or longitude typing.'}
          </p>
        </div>
      )}

      <button
        type="button"
        onClick={captureDestination}
        disabled={capturing}
        className="w-full min-h-[48px] px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
      >
        {capturing ? (
          <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" aria-hidden="true" />
        ) : (
          <span aria-hidden="true">📍</span>
        )}
        <span>{isSw ? 'Nasa Location Yangu Sasa (Auto-GPS)' : 'Capture My Location Now (Auto-GPS)'}</span>
      </button>

      <div className="flex flex-wrap items-center gap-2" role="status">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold ${
            hasDestinationPin
              ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
              : 'bg-slate-100 text-slate-700 border border-slate-200'
          }`}
        >
          {hasDestinationPin ? 'GPS Imenaswa ✓' : isSw ? 'GPS Bado · Subiri' : 'GPS pending'}
          {hasDestinationPin && value.zoneWard ? ` • ${value.zoneWard}` : ''}
        </span>
        {hasDestinationPin && (
          <span className="text-[11px] text-slate-500">
            {isSw ? 'Unaweza kurekebisha pini kwa kugonga au kuburuta ramani.' : 'Fine-tune the pin by tapping or dragging the map.'}
          </span>
        )}
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-900">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {showLabel && (
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-slate-700">
              {isSw ? 'Jina la Eneo (Label)' : 'Location Label'}
            </span>
            <input
              id={`${idPrefix}-label`}
              type="text"
              value={value.label}
              onChange={(event) => patch({ label: event.target.value })}
              placeholder={isSw ? 'Mfano: Duka Kuu - Kivule' : 'e.g. Main Shop - Kivule'}
              maxLength={140}
              className="w-full min-h-[40px] px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900"
              required
            />
          </label>
        )}
        <label className="block space-y-1">
          <span className="text-xs font-semibold text-slate-700">
            {isSw ? 'Kanda / Kata (Zone / Ward)' : 'Zone / Ward'}
          </span>
          <input
            id={`${idPrefix}-zone`}
            type="text"
            value={value.zoneWard}
            onChange={(event) => patch({ zoneWard: event.target.value })}
            placeholder={isSw ? 'Mfano: Kivule' : 'e.g. Kivule'}
            maxLength={140}
            className="w-full min-h-[40px] px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900"
            required
          />
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-semibold text-slate-700">
            {isSw ? 'Barabara Kuu / Kituo Kinachojulikana' : 'Main Road / Known Bus Stop'}
          </span>
          <input
            id={`${idPrefix}-road`}
            type="text"
            value={value.mainRoadName}
            onChange={(event) => patch({ mainRoadName: event.target.value })}
            placeholder={isSw ? 'Mfano: Barabara ya Pugu - Kituo cha Kivule' : 'e.g. Pugu Road - Kivule bus stop'}
            maxLength={240}
            className="w-full min-h-[40px] px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900"
          />
        </label>
      </div>

      <div className={`overflow-hidden rounded-lg border border-slate-200 ${compact ? 'h-[240px]' : 'h-[280px]'}`}>
        <MapContainer center={mapCenter} zoom={hasDestinationPin ? 16 : 13} style={{ height: '100%', width: '100%' }} scrollWheelZoom={false}>
          <TileLayer attribution="&copy; OpenStreetMap" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
          <MapTapToAdjust
            onPick={(latitude, longitude) => {
              patch({ latitude, longitude });
              setNotice(isSw ? 'Pini imesahihishwa ✓' : 'Pin adjusted ✓');
            }}
          />
          {hasDestinationPin && (
            <>
              <FitCapturedPin latitude={value.latitude as number} longitude={value.longitude as number} />
              <Marker
                position={[value.latitude as number, value.longitude as number]}
                icon={pinIcon}
                draggable
                eventHandlers={{
                  dragend: (event: LeafletEvent) => {
                    const marker = event.target as L.Marker;
                    const latLng = marker.getLatLng();
                    patch({ latitude: latLng.lat, longitude: latLng.lng });
                    setNotice(isSw ? 'Pini imesahihishwa ✓' : 'Pin adjusted ✓');
                  },
                }}
              >
                <Tooltip permanent direction="top">
                  {isSw ? 'Duka / Nyumbani' : 'Shop / Home'}
                </Tooltip>
              </Marker>
            </>
          )}
          {routeLine.length > 1 && <Polyline positions={routeLine} pathOptions={{ color: '#0054A6', weight: 4 }} />}
          {value.routePinPoints.map((point, index) => (
            <CircleMarker
              key={`${idPrefix}-route-map-${index}`}
              center={[point.latitude, point.longitude]}
              radius={9}
              pathOptions={{ color: '#0054A6', fillColor: '#0054A6', fillOpacity: 0.9 }}
            >
              <Tooltip permanent direction="top">{String(index + 1)}</Tooltip>
            </CircleMarker>
          ))}
        </MapContainer>
      </div>

      <div className="space-y-3 rounded-lg border border-[#0054A6]/20 bg-white p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-slate-900">
              {isSw ? 'Alama za Njia Kutokea Barabarani' : 'Main-Road-to-Doorstep Pin-Points'}
            </h4>
            <p className="text-[11px] text-slate-600">
              {isSw
                ? 'Simama kwenye kona muhimu ubofye kunasa GPS, kisha andika alama fupi tu.'
                : 'Stand at each key turn, capture GPS, then write only a short landmark note.'}
            </p>
          </div>
          <button
            type="button"
            onClick={captureRoutePinPoint}
            disabled={capturingRoutePin}
            className="min-h-[40px] px-3 py-2 rounded-lg border border-[#0054A6]/30 bg-[#0054A6]/5 text-[#0054A6] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            {capturingRoutePin ? (
              <span className="w-3.5 h-3.5 border-2 border-[#0054A6]/25 border-t-[#0054A6] rounded-full animate-spin" aria-hidden="true" />
            ) : (
              <span aria-hidden="true">＋</span>
            )}
            <span>{isSw ? 'Nasa Pin-Point ya Njia Hapa' : 'Capture Route Pin-Point Here'}</span>
          </button>
        </div>

        {value.routePinPoints.length === 0 ? (
          <p className="text-xs text-slate-500">
            {isSw ? 'Hakuna alama za njia bado.' : 'No route pin-points captured yet.'}
          </p>
        ) : (
          <ol className="space-y-2">
            {value.routePinPoints.map((point, index) => (
              <li key={`${idPrefix}-route-${index}`} className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-[#0054A6] text-white text-xs font-bold">
                    {index + 1}
                  </span>
                  <span className="inline-flex items-center rounded-full bg-emerald-100 border border-emerald-300 px-2.5 py-1 text-[11px] font-bold text-emerald-900">
                    GPS Imenaswa ✓
                  </span>
                  <button
                    type="button"
                    onClick={() => removeRoutePinPoint(index)}
                    className="text-xs font-semibold text-red-700 hover:text-red-900 cursor-pointer"
                  >
                    {isSw ? 'Ondoa' : 'Remove'}
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="block space-y-1">
                    <span className="text-[11px] font-semibold text-slate-700">
                      {isSw ? 'Alama / Mahali (Landmark)' : 'Landmark'}
                    </span>
                    <input
                      type="text"
                      value={point.title}
                      onChange={(event) => updateRoutePinPoint(index, { title: event.target.value })}
                      placeholder={isSw ? 'Mfano: Kona ya kwanza kulia baada ya Msikiti' : 'e.g. First right after the mosque'}
                      maxLength={240}
                      className="w-full min-h-[38px] px-3 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                      required
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-semibold text-slate-700">
                      {isSw ? 'Maelekezo Mafupi (Optional)' : 'Short Instruction (Optional)'}
                    </span>
                    <input
                      type="text"
                      value={point.instruction}
                      onChange={(event) => updateRoutePinPoint(index, { instruction: event.target.value })}
                      placeholder={isSw ? 'Mfano: Kibanda cha M-Pesa, kisha enda mita 40' : 'e.g. M-Pesa kiosk, then 40 metres'}
                      maxLength={500}
                      className="w-full min-h-[38px] px-3 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                    />
                  </label>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

function MapPinIcon() {
  return <span aria-hidden="true">📍</span>;
}
