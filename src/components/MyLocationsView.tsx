import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Home,
  Loader2,
  MapPinned,
  Pencil,
  Plus,
  Star,
  Trash2,
  Warehouse,
} from 'lucide-react';
import type { Locale } from '../data/i18n';
import {
  SokoApiClient,
  SokoHttpError,
  isSokoNetworkError,
} from '../services/sokoApiClient';
import type { UserProfile } from '../types/auth';
import {
  AutoGpsLocationBuilder,
  EMPTY_AUTO_GPS_LOCATION,
  type AutoGpsLocationValue,
  type RoutePinPointForm,
} from './AutoGpsLocationBuilder';

type SavedLocationType = 'SHOP' | 'WAREHOUSE' | 'HOME';

interface SavedLocationRecord {
  locationId: string;
  label: string;
  locationType: SavedLocationType;
  zoneWard: string;
  mainRoadName: string;
  latitude: number;
  longitude: number;
  routePinPoints: RoutePinPointForm[];
  isDefault: boolean;
  routePinPointCount: number;
  createdAtEat: string | null;
}

const TYPE_LABELS: Record<SavedLocationType, { sw: string; en: string; icon: 'shop' | 'warehouse' | 'home' }> = {
  SHOP: { sw: 'Duka', en: 'Shop', icon: 'shop' },
  WAREHOUSE: { sw: 'Ghala', en: 'Warehouse', icon: 'warehouse' },
  HOME: { sw: 'Nyumbani', en: 'Home', icon: 'home' },
};

function describeError(err: unknown, isSw: boolean): string {
  if (err instanceof SokoHttpError) return `HTTP ${err.status}: ${err.message}`;
  if (isSokoNetworkError(err)) {
    return isSw
      ? 'Hakuna muunganisho na SokoKuu API; hakuna data ya mfano inayotumika.'
      : 'SokoKuu API is unreachable; no demo data is being substituted.';
  }
  return err instanceof Error ? err.message : isSw ? 'Imeshindikana.' : 'Failed.';
}

function emptyDraft(profile: UserProfile): AutoGpsLocationValue {
  const merchant = profile.role !== 'CONSUMER';
  return {
    ...EMPTY_AUTO_GPS_LOCATION,
    label: merchant ? 'Duka Kuu' : 'Nyumbani',
  };
}

function normalizePoint(point: any, index: number): RoutePinPointForm {
  return {
    step: Number(point?.step ?? index + 1),
    title: String(point?.title ?? point?.label ?? ''),
    instruction: String(point?.instruction ?? point?.hint ?? ''),
    latitude: Number(point?.latitude ?? point?.lat),
    longitude: Number(point?.longitude ?? point?.lng),
    capturedAt: String(point?.capturedAt ?? new Date().toISOString()),
  };
}

export function MyLocationsView({
  locale,
  profile,
}: {
  locale: Locale;
  profile: UserProfile;
}) {
  const isSw = locale === 'sw';
  const isMerchant =
    profile.role === 'RETAILER' ||
    profile.role === 'WHOLESALER' ||
    profile.role === 'SUPPLIER' ||
    (profile.role as string) === 'MANUFACTURER_SUPPLIER';
  const isConsumer = profile.role === 'CONSUMER';
  const canManage = isMerchant || isConsumer;

  const [locations, setLocations] = useState<SavedLocationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [locationType, setLocationType] = useState<SavedLocationType>(isMerchant ? 'SHOP' : 'HOME');
  const [draft, setDraft] = useState<AutoGpsLocationValue>(() => emptyDraft(profile));

  const loadLocations = useCallback(async () => {
    if (!canManage || !SokoApiClient.hasAccessToken()) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await SokoApiClient.get<{ count: number; locations: SavedLocationRecord[] }>(
        '/account/locations',
      );
      setLocations(
        (res.locations ?? []).map((location) => ({
          ...location,
          routePinPoints: Array.isArray(location.routePinPoints)
            ? location.routePinPoints.map(normalizePoint)
            : [],
        })),
      );
    } catch (err) {
      setError(describeError(err, isSw));
    } finally {
      setLoading(false);
    }
  }, [canManage, isSw]);

  useEffect(() => {
    void loadLocations();
  }, [loadLocations]);

  const openCreate = () => {
    setError(null);
    setNotice(null);
    setEditingId(null);
    setLocationType(isMerchant ? 'SHOP' : 'HOME');
    setDraft(emptyDraft(profile));
    setFormOpen(true);
  };

  const openEdit = (location: SavedLocationRecord) => {
    setError(null);
    setNotice(null);
    setEditingId(location.locationId);
    setLocationType(location.locationType);
    setDraft({
      label: location.label,
      zoneWard: location.zoneWard,
      mainRoadName: location.mainRoadName,
      latitude: location.latitude,
      longitude: location.longitude,
      accuracyMeters: null,
      capturedAt: undefined,
      routePinPoints: location.routePinPoints,
    });
    setFormOpen(true);
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    if (
      typeof draft.latitude !== 'number' ||
      !Number.isFinite(draft.latitude) ||
      typeof draft.longitude !== 'number' ||
      !Number.isFinite(draft.longitude)
    ) {
      setError(
        isSw
          ? 'Bofya "Nasa Location Yangu Sasa (Auto-GPS)" kabla ya kuhifadhi.'
          : 'Tap "Capture My Location Now (Auto-GPS)" before saving.',
      );
      return;
    }
    if (!draft.label.trim() || !draft.zoneWard.trim()) {
      setError(
        isSw
          ? 'Jaza jina la eneo na Kanda / Kata.'
          : 'Enter the location label and Zone / Ward.',
      );
      return;
    }

    const payload = {
      label: draft.label.trim(),
      locationType,
      zoneWard: draft.zoneWard.trim(),
      mainRoadName: draft.mainRoadName.trim(),
      latitude: draft.latitude,
      longitude: draft.longitude,
      routePinPoints: draft.routePinPoints.map((point, index) => ({
        step: index + 1,
        title: point.title.trim() || (isSw ? 'Alama ya njia' : 'Route pin-point'),
        instruction: point.instruction.trim(),
        latitude: point.latitude,
        longitude: point.longitude,
        capturedAt: point.capturedAt || new Date().toISOString(),
      })),
      isDefault: editingId ? undefined : locations.length === 0,
      businessProfileId: isMerchant ? profile.businessId : undefined,
    };

    setSaving(true);
    try {
      if (editingId) {
        await SokoApiClient.patch(`/account/locations/${editingId}`, payload);
        setNotice(isSw ? 'Mahali pamesasishwa ✓' : 'Location updated ✓');
      } else {
        await SokoApiClient.post('/account/locations', payload);
        setNotice(isSw ? 'Mahali pamehifadhiwa ✓' : 'Location saved ✓');
      }
      setFormOpen(false);
      await loadLocations();
    } catch (err) {
      setError(describeError(err, isSw));
    } finally {
      setSaving(false);
    }
  };

  const setAsPrimary = async (locationId: string) => {
    setBusyId(locationId);
    setError(null);
    setNotice(null);
    try {
      await SokoApiClient.patch(`/account/locations/${locationId}`, { isDefault: true });
      setNotice(isSw ? 'Eneo kuu limewekwa ✓' : 'Primary location set ✓');
      await loadLocations();
    } catch (err) {
      setError(describeError(err, isSw));
    } finally {
      setBusyId(null);
    }
  };

  const deleteLocation = async (location: SavedLocationRecord) => {
    const confirmed = window.confirm(
      isSw
        ? `Futa eneo "${location.label}"? Alama za njia zitafutwa pia.`
        : `Delete "${location.label}"? Its route pin-points will be removed too.`,
    );
    if (!confirmed) return;
    setBusyId(location.locationId);
    setError(null);
    setNotice(null);
    try {
      await SokoApiClient.delete(`/account/locations/${location.locationId}`);
      setNotice(isSw ? 'Eneo limefutwa ✓' : 'Location deleted ✓');
      await loadLocations();
    } catch (err) {
      setError(describeError(err, isSw));
    } finally {
      setBusyId(null);
    }
  };

  if (!canManage) return null;

  return (
    <section className="bg-white border border-slate-200 rounded-xl shadow-sm p-5 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <MapPinned className="w-5 h-5 text-emerald-700" aria-hidden="true" />
            <span>{isSw ? 'Mahali Pangu (My Locations)' : 'My Locations (Mahali Pangu)'}</span>
          </h2>
          <p className="text-xs text-slate-600">
            {isSw
              ? 'Hifadhi eneo la Mfanyabiashara, ghala au nyumbani. Kila eneo lina pini ya GPS na alama za njia kutoka barabara kuu.'
              : 'Save a Merchant location, warehouse or home. Every location keeps a GPS pin and main-road route pin-points.'}
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="min-h-[40px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          <span>{isSw ? '+ Ongeza Mahali' : '+ Add Location'}</span>
        </button>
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

      {loading ? (
        <div className="py-8 text-center text-sm text-slate-600 inline-flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          {isSw ? 'Inapakia mahali pako...' : 'Loading your locations...'}
        </div>
      ) : locations.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center space-y-2">
          <p className="text-sm font-semibold text-slate-800">
            {isSw ? 'Hujahifadhi eneo bado.' : 'No saved locations yet.'}
          </p>
          <p className="text-xs text-slate-600">
            {isSw
              ? 'Bofya "Ongeza Mahali", kisha nasGPS ya duka au nyumbani kwa bofya moja.'
              : 'Tap "Add Location", then capture the shop or home GPS in one tap.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {locations.map((location) => {
            const type = TYPE_LABELS[location.locationType] ?? TYPE_LABELS.SHOP;
            const TypeIcon = type.icon === 'warehouse' ? Warehouse : type.icon === 'home' ? Home : MapPinned;
            return (
              <article key={location.locationId} className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <TypeIcon className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
                      <h3 className="text-sm font-bold text-slate-900 truncate">{location.label}</h3>
                      {location.isDefault && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 border border-emerald-300 px-2 py-0.5 text-[10px] font-bold text-emerald-900">
                          <Star className="w-3 h-3 fill-current" aria-hidden="true" />
                          {isSw ? 'Kuu' : 'Primary'}
                        </span>
                      )}
                    </div>
                    <span className="inline-flex items-center rounded-full bg-emerald-100 border border-emerald-300 px-2.5 py-1 text-[11px] font-bold text-emerald-900">
                      GPS Imenaswa ✓
                    </span>
                  </div>
                  <span className="shrink-0 rounded-md bg-white border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-700">
                    {isSw ? type.sw : type.en}
                  </span>
                </div>

                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <div className="rounded-md bg-white border border-slate-200 px-3 py-2">
                    <dt className="text-[10px] uppercase tracking-wide text-slate-500">
                      {isSw ? 'Kanda / Kata' : 'Zone / Ward'}
                    </dt>
                    <dd className="font-semibold text-slate-900">{location.zoneWard || '—'}</dd>
                  </div>
                  <div className="rounded-md bg-white border border-slate-200 px-3 py-2">
                    <dt className="text-[10px] uppercase tracking-wide text-slate-500">
                      {isSw ? 'Alama za Njia' : 'Route Pin-Points'}
                    </dt>
                    <dd className="font-semibold text-slate-900">
                      {location.routePinPointCount}{' '}
                      {isSw ? 'zimenaswa ✓' : 'captured ✓'}
                    </dd>
                  </div>
                </dl>
                {location.mainRoadName && (
                  <p className="text-xs text-slate-600">
                    <span className="font-semibold">{isSw ? 'Barabara kuu: ' : 'Main road: '}</span>
                    {location.mainRoadName}
                  </p>
                )}

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => openEdit(location)}
                    className="min-h-[36px] px-3 py-1.5 rounded-md border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{isSw ? 'Hariri Pini' : 'Edit Pin'}</span>
                  </button>
                  {!location.isDefault && (
                    <button
                      type="button"
                      onClick={() => void setAsPrimary(location.locationId)}
                      disabled={busyId === location.locationId}
                      className="min-h-[36px] px-3 py-1.5 rounded-md border border-emerald-200 bg-emerald-50 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{isSw ? 'Weka Kama Kuu' : 'Set as Primary'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void deleteLocation(location)}
                    disabled={busyId === location.locationId}
                    className="min-h-[36px] px-3 py-1.5 rounded-md border border-red-200 bg-red-50 text-xs font-semibold text-red-800 hover:bg-red-100 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{isSw ? 'Futa' : 'Delete'}</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {formOpen && (
        <form onSubmit={handleSave} className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900">
              {editingId
                ? isSw
                  ? 'Sasisha Mahali'
                  : 'Edit Location'
                : isSw
                  ? 'Ongeza Mahali Pangu'
                  : 'Add My Location'}
            </h3>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              {isSw ? 'Funga' : 'Close'}
            </button>
          </div>

          <label className="block space-y-1 max-w-xs">
            <span className="text-xs font-semibold text-slate-700">
              {isSw ? 'Aina ya Mahali' : 'Location Type'}
            </span>
            <select
              value={locationType}
              onChange={(event) => setLocationType(event.target.value as SavedLocationType)}
              className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900"
            >
              {(Object.keys(TYPE_LABELS) as SavedLocationType[])
                .filter((type) => (isMerchant ? true : type === 'HOME'))
                .map((type) => (
                  <option key={type} value={type}>
                    {isSw ? TYPE_LABELS[type].sw : TYPE_LABELS[type].en}
                  </option>
                ))}
            </select>
          </label>

          <AutoGpsLocationBuilder
            locale={locale}
            value={draft}
            onChange={setDraft}
            idPrefix="my-locations"
          />

          <button
            type="submit"
            disabled={saving}
            className="w-full min-h-[44px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
          >
            {saving ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <MapPinned className="w-4 h-4" aria-hidden="true" />
            )}
            <span>{isSw ? 'Hifadhi Mahali na Alama za Njia' : 'Save Location and Route Pin-Points'}</span>
          </button>
        </form>
      )}
    </section>
  );
}
