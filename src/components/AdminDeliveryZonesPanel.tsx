import { useEffect, useMemo, useState } from 'react';
import type { Locale } from '../data/i18n';
import { SokoApiClient } from '../services/sokoApiClient';
import { DeliveryZoneOrderMapPanel } from './DeliveryZoneOrderMapPanel';
import {
  estimateTanzaniaStreetPoint,
  estimateTanzaniaWardPoint,
  estimateTanzaniaZoneGeometry,
  getTanzaniaDistricts,
  getTanzaniaRegions,
  getTanzaniaStreets,
  getTanzaniaWards,
  tanzaniaGeoDistanceKm,
  type TzDistrict,
  type TzRegion,
  type TzStreet,
  type TzWard,
} from '../services/tanzaniaLocations';
import {
  growthButton as button,
  growthCard as card,
  growthError,
  growthInput as input,
  type DeliveryZone,
} from './growth-shared';

type StreetOption = { street: TzStreet; distanceKm: number };

type ZoneDraft = {
  id?: string;
  code: string;
  name: string;
  country: 'Tanzania';
  region: string;
  regionSlug: string;
  district: string;
  districtSlug: string;
  wardNames: string[];
  wardSlugs: string[];
  streetNames: string[];
  centerLatitude: string;
  centerLongitude: string;
  radiusKm: string;
  geoEstimateSource: 'MANUAL' | 'TANZANIA_LOOKUP';
  isActive: boolean;
};

const EMPTY_DRAFT: ZoneDraft = {
  code: '',
  name: '',
  country: 'Tanzania',
  region: '',
  regionSlug: '',
  district: '',
  districtSlug: '',
  wardNames: [],
  wardSlugs: [],
  streetNames: [],
  centerLatitude: '-6.7924',
  centerLongitude: '39.2083',
  radiusKm: '5',
  geoEstimateSource: 'TANZANIA_LOOKUP',
  isActive: true,
};

const checkClass =
  'w-full min-h-[44px] px-3 text-sm bg-white border border-slate-300 rounded-md text-slate-900 focus:border-emerald-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500';

export function AdminDeliveryZonesPanel({ locale = 'sw' }: { locale?: Locale }) {
  const sw = locale === 'sw';
  const [zones, setZones] = useState<DeliveryZone[]>([]);
  const [draft, setDraft] = useState<ZoneDraft>(EMPTY_DRAFT);
  const [regions, setRegions] = useState<TzRegion[]>([]);
  const [districts, setDistricts] = useState<TzDistrict[]>([]);
  const [wards, setWards] = useState<TzWard[]>([]);
  const [streets, setStreets] = useState<TzStreet[]>([]);
  const [wardFilter, setWardFilter] = useState('');
  const [streetFilter, setStreetFilter] = useState('');
  const [locationLoading, setLocationLoading] = useState(true);
  const [resolveInput, setResolveInput] = useState({
    latitude: '',
    longitude: '',
    ward: '',
    district: '',
  });
  const [resolved, setResolved] = useState<unknown>(null);
  const [mapZoneId, setMapZoneId] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const primaryWardSlug = draft.wardSlugs[0] ?? '';
  const selectedWard = wards.find((ward) => ward.slug === primaryWardSlug) ?? null;
  const visibleWards = useMemo(() => {
    const needle = wardFilter.trim().toLowerCase();
    return needle ? wards.filter((ward) => ward.name.toLowerCase().includes(needle)) : wards;
  }, [wards, wardFilter]);

  const streetOptions = useMemo<StreetOption[]>(() => {
    if (!selectedWard || !draft.regionSlug || !draft.districtSlug) {
      return streets
        .map((street) => ({ street, distanceKm: Number.POSITIVE_INFINITY }))
        .sort((a, b) => a.street.name.localeCompare(b.street.name));
    }

    const estimateInput = {
      regionSlug: draft.regionSlug,
      districtSlug: draft.districtSlug,
      ward: selectedWard,
    };
    const points = streets.map((street) => ({
      street,
      point: estimateTanzaniaStreetPoint({ ...estimateInput, street }),
    }));
    const selectedPoints = points
      .filter(({ street }) => draft.streetNames.includes(street.name))
      .map(({ point }) => point);
    const referencePoint =
      selectedPoints.length > 0
        ? {
            latitude:
              selectedPoints.reduce((sum, point) => sum + point.latitude, 0) /
              selectedPoints.length,
            longitude:
              selectedPoints.reduce((sum, point) => sum + point.longitude, 0) /
              selectedPoints.length,
          }
        : estimateTanzaniaWardPoint(estimateInput);

    return points
      .map(({ street, point }) => ({
        street,
        distanceKm: tanzaniaGeoDistanceKm(point, referencePoint),
      }))
      .sort(
        (a, b) =>
          a.distanceKm - b.distanceKm || a.street.name.localeCompare(b.street.name),
      );
  }, [streets, selectedWard, draft.regionSlug, draft.districtSlug, draft.streetNames]);

  const visibleStreets = useMemo(() => {
    const needle = streetFilter.trim().toLowerCase();
    return needle
      ? streetOptions.filter(({ street }) => street.name.toLowerCase().includes(needle))
      : streetOptions;
  }, [streetOptions, streetFilter]);

  const nearbyStreets = useMemo(
    () =>
      streetOptions
        .filter(
          ({ street, distanceKm }) =>
            Number.isFinite(distanceKm) && !draft.streetNames.includes(street.name),
        )
        .slice(0, 8),
    [streetOptions, draft.streetNames],
  );

  async function load() {
    const list = await SokoApiClient.get<DeliveryZone[]>('/admin/delivery-zones');
    setZones(list);
  }

  useEffect(() => {
    void load().catch((error: unknown) => setNotice(growthError(error)));
    getTanzaniaRegions()
      .then(setRegions)
      .catch(() => setNotice(sw ? 'Orodha ya mikoa haipatikani.' : 'Region list unavailable.'))
      .finally(() => setLocationLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!draft.regionSlug) {
      setDistricts([]);
      return;
    }
    let active = true;
    getTanzaniaDistricts(draft.regionSlug)
      .then((rows) => active && setDistricts(rows))
      .catch(() => active && setNotice(sw ? 'Orodha ya wilaya haipatikani.' : 'District list unavailable.'));
    return () => {
      active = false;
    };
  }, [draft.regionSlug, sw]);

  useEffect(() => {
    if (!draft.regionSlug || !draft.districtSlug) {
      setWards([]);
      return;
    }
    let active = true;
    getTanzaniaWards(draft.regionSlug, draft.districtSlug)
      .then((rows) => active && setWards(rows))
      .catch(() => active && setNotice(sw ? 'Orodha ya kata haipatikani.' : 'Ward list unavailable.'));
    return () => {
      active = false;
    };
  }, [draft.regionSlug, draft.districtSlug, sw]);

  useEffect(() => {
    if (!draft.regionSlug || !draft.districtSlug || !primaryWardSlug) {
      setStreets([]);
      return;
    }
    let active = true;
    getTanzaniaStreets(draft.regionSlug, draft.districtSlug, primaryWardSlug)
      .then((rows) => active && setStreets(rows))
      .catch(() => active && setNotice(sw ? 'Orodha ya mitaa haipatikani.' : 'Street list unavailable.'));
    return () => {
      active = false;
    };
  }, [draft.regionSlug, draft.districtSlug, primaryWardSlug, sw]);

  useEffect(() => {
    if (draft.geoEstimateSource !== 'TANZANIA_LOOKUP') return;
    const selectedWards = draft.wardSlugs
      .map((slug) => wards.find((ward) => ward.slug === slug))
      .filter((ward): ward is TzWard => Boolean(ward));
    const selectedStreets = draft.streetNames
      .map((name) => streets.find((row) => row.name === name))
      .filter((street): street is TzStreet => Boolean(street));
    const estimate = estimateTanzaniaZoneGeometry({
      regionSlug: draft.regionSlug,
      districtSlug: draft.districtSlug,
      wards: selectedWards,
      streets: selectedStreets,
    });
    if (!estimate) return;
    setDraft((current) =>
      current.geoEstimateSource !== 'TANZANIA_LOOKUP'
        ? current
        : {
            ...current,
            centerLatitude: String(estimate.latitude),
            centerLongitude: String(estimate.longitude),
            radiusKm: String(estimate.radiusKm),
          },
    );
  }, [draft.regionSlug, draft.districtSlug, draft.wardSlugs, draft.streetNames, draft.geoEstimateSource, wards, streets]);

  async function run(task: () => Promise<unknown>, success?: string) {
    setBusy(true);
    setNotice('');
    try {
      await task();
      await load();
      setNotice(success ?? (sw ? 'Imehifadhiwa.' : 'Saved.'));
    } catch (error) {
      setNotice(growthError(error));
    } finally {
      setBusy(false);
    }
  }

  async function edit(zone: DeliveryZone) {
    const region = regions.find((row) => row.name === zone.region);
    const regionSlug = region?.slug ?? '';
    const districtRows = regionSlug ? await getTanzaniaDistricts(regionSlug) : [];
    const district = districtRows.find((row) => row.name === zone.district);
    const districtSlug = district?.slug ?? '';
    const wardRows =
      regionSlug && districtSlug ? await getTanzaniaWards(regionSlug, districtSlug) : [];
    const selectedWard = zone.coveredWards
      .map((name) => wardRows.find((row) => row.name === name))
      .find((ward): ward is TzWard => Boolean(ward));
    const streetRows = selectedWard
      ? await getTanzaniaStreets(regionSlug, districtSlug, selectedWard.slug)
      : [];
    const streetNames = zone.coveredStreets.filter((name) =>
      streetRows.some((row) => row.name === name),
    );

    setDraft({
      id: zone.id,
      code: zone.code,
      name: zone.name,
      country: 'Tanzania',
      region: zone.region,
      regionSlug,
      district: zone.district ?? '',
      districtSlug,
      wardNames: selectedWard ? [selectedWard.name] : [],
      wardSlugs: selectedWard ? [selectedWard.slug] : [],
      streetNames,
      centerLatitude: String(zone.centerLatitude),
      centerLongitude: String(zone.centerLongitude),
      radiusKm: String(zone.radiusKm),
      geoEstimateSource: zone.geoEstimateSource ?? 'MANUAL',
      isActive: zone.isActive,
    });
    setWardFilter('');
    setStreetFilter('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function payload() {
    return {
      ...(draft.id ? {} : { code: draft.code.trim().toUpperCase() }),
      name: draft.name.trim(),
      country: 'Tanzania',
      region: draft.region,
      district: draft.district || null,
      centerLatitude: Number(draft.centerLatitude),
      centerLongitude: Number(draft.centerLongitude),
      radiusKm: Number(draft.radiusKm),
      coveredWards: draft.wardNames,
      coveredStreets: draft.streetNames,
      geoEstimateSource: draft.geoEstimateSource,
      isActive: draft.isActive,
    };
  }

  function selectWard(ward: TzWard) {
    setDraft((current) => ({
      ...current,
      wardNames: [ward.name],
      wardSlugs: [ward.slug],
      streetNames: [],
      geoEstimateSource: 'TANZANIA_LOOKUP',
    }));
    setStreetFilter('');
  }

  function toggleStreet(street: TzStreet) {
    setDraft((current) => {
      const streetNames = current.streetNames.includes(street.name)
        ? current.streetNames.filter((name) => name !== street.name)
        : [...current.streetNames, street.name];
      return { ...current, streetNames, geoEstimateSource: 'TANZANIA_LOOKUP' };
    });
  }

  return (
    <div className="space-y-6">
      <h2 className="text-xl font-bold">
        {sw ? 'Kanda za Usafirishaji' : 'Delivery Zones'}
      </h2>
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}

      <form
        className={card}
        onSubmit={(event) => {
          event.preventDefault();
          const body = payload();
          void run(async () => {
            if (draft.id) {
              await SokoApiClient.patch(`/admin/delivery-zones/${draft.id}`, body);
            } else {
              await SokoApiClient.post('/admin/delivery-zones', body);
            }
            setDraft(EMPTY_DRAFT);
          });
        }}
      >
        <h3 className="font-bold">
          {draft.id
            ? sw ? 'Hariri Kanda' : 'Edit Zone'
            : sw ? 'Unda Kanda Mpya' : 'Create New Zone'}
        </h3>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            {sw ? 'Kodi (ZONE_…)' : 'Code (ZONE_…)'}
            <input
              className={input}
              required
              disabled={Boolean(draft.id)}
              pattern="ZONE_[A-Z0-9_]+"
              placeholder="ZONE_KIVULE"
              value={draft.code}
              onChange={(e) => setDraft({ ...draft, code: e.target.value.toUpperCase() })}
            />
          </label>
          <label className="block">
            {sw ? 'Jina la Kanda' : 'Zone name'}
            <input
              className={input}
              required
              maxLength={140}
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </label>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            {sw ? 'Nchi' : 'Country'}
            <input className={input} readOnly value="Tanzania" aria-label={sw ? 'Nchi' : 'Country'} />
          </label>
          <label className="block">
            {sw ? 'Mkoa' : 'Region'}
            <select
              className={checkClass}
              required
              disabled={locationLoading}
              value={draft.region}
              onChange={(e) => {
                const region = regions.find((row) => row.name === e.target.value);
                setDraft({
                  ...draft,
                  region: e.target.value,
                  regionSlug: region?.slug ?? '',
                  district: '',
                  districtSlug: '',
                  wardNames: [],
                  wardSlugs: [],
                  streetNames: [],
                  geoEstimateSource: 'TANZANIA_LOOKUP',
                });
                setStreetFilter('');
              }}
            >
              <option value="">
                {locationLoading
                  ? sw ? 'Inapakia mikoa...' : 'Loading regions...'
                  : sw ? 'Chagua mkoa' : 'Select region'}
              </option>
              {regions.map((region) => (
                <option key={region.slug} value={region.name}>
                  {region.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block sm:col-span-2">
            {sw ? 'Wilaya' : 'District'}
            <select
              className={checkClass}
              required
              disabled={!draft.regionSlug}
              value={draft.district}
              onChange={(e) => {
                const district = districts.find((row) => row.name === e.target.value);
                setDraft({
                  ...draft,
                  district: e.target.value,
                  districtSlug: district?.slug ?? '',
                  wardNames: [],
                  wardSlugs: [],
                  streetNames: [],
                  geoEstimateSource: 'TANZANIA_LOOKUP',
                });
                setStreetFilter('');
              }}
            >
              <option value="">
                {!draft.regionSlug
                  ? sw ? 'Chagua mkoa kwanza' : 'Select a region first'
                  : sw ? 'Chagua wilaya' : 'Select district'}
              </option>
              {districts.map((district) => (
                <option key={district.slug} value={district.name}>
                  {district.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-slate-700">
              {sw ? 'Kata / Ward (chagua moja)' : 'Ward (select one)'}
            </span>
            <input
              className={checkClass}
              placeholder={sw ? 'Tafuta kata...' : 'Search wards...'}
              value={wardFilter}
              disabled={!draft.districtSlug}
              onChange={(e) => setWardFilter(e.target.value)}
            />
          </div>
          <div className="max-h-56 overflow-y-auto rounded-md border border-slate-200 p-2">
            {!draft.districtSlug && (
              <p className="p-2 text-xs text-slate-500">
                {sw ? 'Chagua wilaya kwanza.' : 'Select a district first.'}
              </p>
            )}
            {draft.districtSlug && visibleWards.length === 0 && (
              <p className="p-2 text-xs text-slate-500">
                {sw ? 'Hakuna kata inayolingana.' : 'No matching wards.'}
              </p>
            )}
            {visibleWards.map((ward) => (
              <label
                key={ward.slug}
                className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-emerald-50"
              >
                <input
                  type="radio"
                  name="delivery-zone-ward"
                  checked={draft.wardSlugs.includes(ward.slug)}
                  onChange={() => selectWard(ward)}
                />
                <span>
                  {ward.name}
                  {ward.postcode ? (
                    <span className="ml-2 text-xs text-slate-500">{ward.postcode}</span>
                  ) : null}
                </span>
              </label>
            ))}
          </div>
          {draft.wardNames.length > 0 && (
            <p className="text-xs text-emerald-700">
              {sw ? 'Kata iliyochaguliwa' : 'Selected ward'}: {draft.wardNames.join(', ')}
            </p>
          )}
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-slate-700">
              {sw
                ? 'Mtaa / Street (chagua moja au zaidi, kutoka kata iliyochaguliwa)'
                : 'Streets (select one or more, from the selected ward)'}
            </span>
            <input
              className={checkClass}
              placeholder={sw ? 'Tafuta mtaa...' : 'Search streets...'}
              value={streetFilter}
              disabled={!primaryWardSlug}
              onChange={(e) => setStreetFilter(e.target.value)}
            />
          </div>
          <div className="max-h-56 overflow-y-auto rounded-md border border-slate-200 p-2">
            {!primaryWardSlug && (
              <p className="p-2 text-xs text-slate-500">
                {sw ? 'Chagua kata kwanza.' : 'Select a ward first.'}
              </p>
            )}
            {primaryWardSlug && visibleStreets.length === 0 && (
              <p className="p-2 text-xs text-slate-500">
                {sw ? 'Hakuna mtaa inayolingana.' : 'No matching streets.'}
              </p>
            )}
            {primaryWardSlug && (
              <p className="px-2 pb-1 text-xs text-slate-500">
                {sw
                  ? 'Imepangwa kwa umbali wa makadirio kutoka kitovu cha kata au mitaa iliyochaguliwa.'
                  : 'Ordered by estimated distance from the ward centre or selected streets.'}
              </p>
            )}
            {visibleStreets.map(({ street, distanceKm }) => (
              <label
                key={`${street.name}-${street.postcode}`}
                className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-emerald-50"
              >
                <input
                  type="checkbox"
                  checked={draft.streetNames.includes(street.name)}
                  onChange={() => toggleStreet(street)}
                />
                <span>
                  {street.name}
                  <span className="ml-2 text-xs text-slate-500">
                    {street.postcode}
                    {Number.isFinite(distanceKm) ? ` · ~${distanceKm.toFixed(1)} km` : ''}
                  </span>
                </span>
              </label>
            ))}
          </div>
          {draft.streetNames.length > 0 && (
            <>
              <p className="text-xs text-emerald-700">
                {sw ? 'Mitaa iliyochaguliwa' : 'Selected streets'}: {draft.streetNames.join(', ')}
              </p>
              <div className="rounded-md border border-emerald-200 bg-emerald-50 p-2">
                <p className="text-xs font-semibold text-emerald-800">
                  {sw
                    ? 'Mitaa inayokaribiana (bonyeza kuongeza)'
                    : 'Nearby streets (click to add)'}
                </p>
                {nearbyStreets.length === 0 ? (
                  <p className="mt-1 text-xs text-emerald-700">
                    {sw
                      ? 'Hakuna mtaa mwingine wa karibu katika kata hii.'
                      : 'No other nearby streets in this ward.'}
                  </p>
                ) : (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {nearbyStreets.map(({ street, distanceKm }) => (
                      <button
                        type="button"
                        key={`${street.name}-${street.postcode}`}
                        className="rounded-full border border-emerald-300 bg-white px-2 py-1 text-xs text-emerald-800 hover:bg-emerald-100"
                        onClick={() => toggleStreet(street)}
                      >
                        + {street.name} · ~{distanceKm.toFixed(1)} km
                      </button>
                    ))}
                  </div>
                )}
                <p className="mt-1 text-[11px] text-emerald-700">
                  {sw
                    ? 'Umbali ni makadirio ya kijiografia, si mipaka rasmi.'
                    : 'Distances are geographic estimates, not official boundaries.'}
                </p>
              </div>
            </>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block">
            {sw ? 'Kitovu · Latitude' : 'Center · Latitude'}
            <input
              className={input}
              type="number"
              required
              min={-90}
              max={90}
              step="0.000001"
              value={draft.centerLatitude}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  centerLatitude: e.target.value,
                  geoEstimateSource: 'MANUAL',
                })
              }
            />
          </label>
          <label className="block">
            {sw ? 'Kitovu · Longitude' : 'Center · Longitude'}
            <input
              className={input}
              type="number"
              required
              min={-180}
              max={180}
              step="0.000001"
              value={draft.centerLongitude}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  centerLongitude: e.target.value,
                  geoEstimateSource: 'MANUAL',
                })
              }
            />
          </label>
          <label className="block">
            {sw ? 'Kipenyo (km)' : 'Radius (km)'}
            <input
              className={input}
              type="number"
              required
              min={0.1}
              max={100}
              step="0.1"
              value={draft.radiusKm}
              onChange={(e) =>
                setDraft({ ...draft, radiusKm: e.target.value, geoEstimateSource: 'MANUAL' })
              }
            />
          </label>
        </div>

        {draft.geoEstimateSource === 'TANZANIA_LOOKUP' && (
          <p className="rounded-md bg-emerald-50 p-2 text-xs text-emerald-800">
            {sw
              ? 'Makadirio ya kijiografia kutoka kata na mtaa rasmi. Oda za mteja zitalinganishwa na kitovu hiki na kipenyo ili kuingia kwenye batch ya kanda.'
              : 'Geographic estimate from the official ward/street list. Customer coordinates are matched to this centre and radius when entering a zone batch.'}
          </p>
        )}

        <label className="flex gap-3">
          <input
            type="checkbox"
            role="switch"
            checked={draft.isActive}
            onChange={(e) => setDraft({ ...draft, isActive: e.target.checked })}
          />
          {sw ? 'Kanda inatumika' : 'Zone is active'}
        </label>

        <div className="flex gap-3">
          <button className={button} disabled={busy || draft.wardNames.length === 0}>
            {sw ? 'Hifadhi Kanda' : 'Save Zone'}
          </button>
          {draft.id && (
            <button
              type="button"
              className="text-xs text-slate-500"
              onClick={() => setDraft(EMPTY_DRAFT)}
            >
              {sw ? 'Ghairi' : 'Cancel'}
            </button>
          )}
        </div>
      </form>

      <div className={card}>
        <h3 className="font-bold">
          {sw ? 'Jaribu Kutatua Eneo' : 'Test Zone Resolution'}
        </h3>
        <div className="grid gap-3 sm:grid-cols-4">
          <label className="block">
            {sw ? 'Latitude' : 'Latitude'}
            <input
              className={input}
              type="number"
              step="0.000001"
              value={resolveInput.latitude}
              onChange={(e) => setResolveInput({ ...resolveInput, latitude: e.target.value })}
            />
          </label>
          <label className="block">
            {sw ? 'Longitude' : 'Longitude'}
            <input
              className={input}
              type="number"
              step="0.000001"
              value={resolveInput.longitude}
              onChange={(e) => setResolveInput({ ...resolveInput, longitude: e.target.value })}
            />
          </label>
          <label className="block">
            {sw ? 'Ward' : 'Ward'}
            <input
              className={input}
              value={resolveInput.ward}
              onChange={(e) => setResolveInput({ ...resolveInput, ward: e.target.value })}
            />
          </label>
          <label className="block">
            {sw ? 'Wilaya' : 'District'}
            <input
              className={input}
              value={resolveInput.district}
              onChange={(e) => setResolveInput({ ...resolveInput, district: e.target.value })}
            />
          </label>
        </div>
        <button
          className={button}
          onClick={() =>
            void run(async () => {
              const params = new URLSearchParams({
                latitude: resolveInput.latitude,
                longitude: resolveInput.longitude,
                ward: resolveInput.ward,
                district: resolveInput.district,
              });
              setResolved(
                await SokoApiClient.get(`/admin/delivery-zones/resolve?${params.toString()}`),
              );
            }, sw ? 'Eneo limetatuliwa.' : 'Zone resolved.')
          }
        >
          {sw ? 'Tatua' : 'Resolve'}
        </button>
        {resolved !== null && (
          <pre className="overflow-auto rounded-lg bg-slate-50 p-3 text-xs">
            {JSON.stringify(resolved, null, 2)}
          </pre>
        )}
      </div>

      <div className={card}>
        <h3 className="font-bold">
          {sw ? 'Orodha ya Kanda' : 'Zone List'} ({zones.length})
        </h3>
        <div className="overflow-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                <th>{sw ? 'Kodi' : 'Code'}</th>
                <th>{sw ? 'Jina' : 'Name'}</th>
                <th>{sw ? 'Kata / Mtaa' : 'Wards / Street'}</th>
                <th>{sw ? 'Eneo' : 'Coverage'}</th>
                <th>{sw ? 'Hali' : 'Status'}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {zones.map((zone) => (
                <tr key={zone.id}>
                  <td className="font-mono text-xs">{zone.code}</td>
                  <td>
                    {zone.name}
                    <p className="text-xs text-slate-500">
                      {zone.region}
                      {zone.district ? ` · ${zone.district}` : ''}
                    </p>
                  </td>
                  <td className="text-xs">
                    {zone.coveredWards.join(', ') || '—'}
                    {zone.coveredStreets.length > 0 ? (
                      <p className="text-slate-500">{zone.coveredStreets.join(', ')}</p>
                    ) : null}
                  </td>
                  <td className="text-xs">
                    {zone.centerLatitude.toFixed(4)}, {zone.centerLongitude.toFixed(4)}
                    <p className="text-slate-500">{zone.radiusKm} km</p>
                  </td>
                  <td>{zone.isActive ? (sw ? 'Inatumika' : 'Active') : (sw ? 'Imezimwa' : 'Inactive')}</td>
                  <td className="space-x-2">
                    <button
                      type="button"
                      className="text-xs font-semibold text-[#0054A6]"
                      onClick={() => setMapZoneId(zone.id)}
                    >
                      {sw ? 'Ramani' : 'Map'}
                    </button>
                    <button
                      type="button"
                      className="text-xs font-semibold text-emerald-700"
                      disabled={busy}
                      onClick={() => void edit(zone)}
                    >
                      {sw ? 'Hariri' : 'Edit'}
                    </button>
                    <button
                      type="button"
                      className="text-xs font-semibold text-slate-600"
                      disabled={busy}
                      onClick={() =>
                        void run(() =>
                          SokoApiClient.patch(`/admin/delivery-zones/${zone.id}`, {
                            isActive: !zone.isActive,
                          }),
                        )
                      }
                    >
                      {zone.isActive
                        ? sw ? 'Zima' : 'Disable'
                        : sw ? 'Washa' : 'Enable'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!zones.length && (
            <p className="p-3 text-sm text-slate-500">
              {sw ? 'Hakuna kanda bado.' : 'No delivery zones yet.'}
            </p>
          )}
        </div>
      </div>

      <DeliveryZoneOrderMapPanel
        locale={locale}
        zones={zones}
        initialZoneId={mapZoneId}
        apiBase="admin"
      />
    </div>
  );
}
