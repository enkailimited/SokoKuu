import { useEffect, useState } from 'react';
import type { Locale } from '../data/i18n';
import { SokoApiClient } from '../services/sokoApiClient';
import {
  growthButton as button,
  growthCard as card,
  growthError,
  growthInput as input,
  type DeliveryZone,
} from './growth-shared';

type ZoneDraft = {
  id?: string;
  code: string;
  name: string;
  region: string;
  centerLatitude: string;
  centerLongitude: string;
  radiusKm: string;
  coveredWards: string;
  isActive: boolean;
};

const EMPTY_DRAFT: ZoneDraft = {
  code: '',
  name: '',
  region: 'Dar es Salaam',
  centerLatitude: '-6.82',
  centerLongitude: '39.28',
  radiusKm: '5',
  coveredWards: '',
  isActive: true,
};

export function AdminDeliveryZonesPanel({ locale = 'sw' }: { locale?: Locale }) {
  const sw = locale === 'sw';
  const [zones, setZones] = useState<DeliveryZone[]>([]);
  const [draft, setDraft] = useState<ZoneDraft>(EMPTY_DRAFT);
  const [resolve, setResolve] = useState({ latitude: '', longitude: '', ward: '' });
  const [resolved, setResolved] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  async function load() {
    const list = await SokoApiClient.get<DeliveryZone[]>('/admin/delivery-zones');
    setZones(list);
  }

  useEffect(() => {
    void load().catch((error: unknown) => setNotice(growthError(error)));
  }, []);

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

  function edit(zone: DeliveryZone) {
    setDraft({
      id: zone.id,
      code: zone.code,
      name: zone.name,
      region: zone.region,
      centerLatitude: String(zone.centerLatitude),
      centerLongitude: String(zone.centerLongitude),
      radiusKm: String(zone.radiusKm),
      coveredWards: zone.coveredWards.join(', '),
      isActive: zone.isActive,
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function payload() {
    return {
      ...(draft.id ? {} : { code: draft.code.trim().toUpperCase() }),
      name: draft.name.trim(),
      region: draft.region.trim(),
      centerLatitude: Number(draft.centerLatitude),
      centerLongitude: Number(draft.centerLongitude),
      radiusKm: Number(draft.radiusKm),
      coveredWards: draft.coveredWards
        .split(',')
        .map((ward) => ward.trim())
        .filter(Boolean),
      isActive: draft.isActive,
    };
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
        <label className="block">
          {sw ? 'Mkoa' : 'Region'}
          <input
            className={input}
            maxLength={120}
            value={draft.region}
            onChange={(e) => setDraft({ ...draft, region: e.target.value })}
          />
        </label>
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
              onChange={(e) => setDraft({ ...draft, centerLatitude: e.target.value })}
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
              onChange={(e) => setDraft({ ...draft, centerLongitude: e.target.value })}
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
              onChange={(e) => setDraft({ ...draft, radiusKm: e.target.value })}
            />
          </label>
        </div>
        <label className="block">
          {sw ? 'Wards zilizofunikwa (zikitenganishwa na koma)' : 'Covered wards (comma-separated)'}
          <input
            className={input}
            value={draft.coveredWards}
            placeholder="Kivule, Kipawa, Ilala"
            onChange={(e) => setDraft({ ...draft, coveredWards: e.target.value })}
          />
        </label>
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
          <button className={button} disabled={busy}>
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
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block">
            {sw ? 'Latitude' : 'Latitude'}
            <input
              className={input}
              type="number"
              step="0.000001"
              value={resolve.latitude}
              onChange={(e) => setResolve({ ...resolve, latitude: e.target.value })}
            />
          </label>
          <label className="block">
            {sw ? 'Longitude' : 'Longitude'}
            <input
              className={input}
              type="number"
              step="0.000001"
              value={resolve.longitude}
              onChange={(e) => setResolve({ ...resolve, longitude: e.target.value })}
            />
          </label>
          <label className="block">
            {sw ? 'Ward' : 'Ward'}
            <input
              className={input}
              value={resolve.ward}
              onChange={(e) => setResolve({ ...resolve, ward: e.target.value })}
            />
          </label>
        </div>
        <button
          className={button}
          onClick={() =>
            void run(async () => {
              const params = new URLSearchParams({
                latitude: resolve.latitude,
                longitude: resolve.longitude,
                ward: resolve.ward,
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
                <th>{sw ? 'Wards' : 'Wards'}</th>
                <th>{sw ? 'Kipenyo' : 'Radius'}</th>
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
                    <p className="text-xs text-slate-500">{zone.region}</p>
                  </td>
                  <td className="text-xs">{zone.coveredWards.join(', ') || '—'}</td>
                  <td>{zone.radiusKm} km</td>
                  <td>{zone.isActive ? (sw ? 'Inatumika' : 'Active') : (sw ? 'Imezimwa' : 'Inactive')}</td>
                  <td className="space-x-2">
                    <button
                      type="button"
                      className="text-xs font-semibold text-emerald-700"
                      onClick={() => edit(zone)}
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
    </div>
  );
}
