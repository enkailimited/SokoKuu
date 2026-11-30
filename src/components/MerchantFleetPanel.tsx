import { useEffect, useState } from 'react';
import type { Locale } from '../data/i18n';
import { SokoApiClient } from '../services/sokoApiClient';
import {
  growthButton as button,
  growthCard as card,
  growthError,
  growthInput as input,
  tzs,
  type DeliveryBatch,
  type DriverQueue,
  type FleetDriver,
  type FleetSummary,
} from './growth-shared';

const VEHICLE_TYPES = ['BODA', 'BAJAJI', 'KIRIKUU', 'CANTER', 'TRUCK'] as const;
const FLEET_STATUSES = ['ACTIVE', 'PAUSED', 'REMOVED'] as const;
const DEFAULT_PRESETS: Record<string, number> = {
  BODA: 10,
  BAJAJI: 25,
  KIRIKUU: 80,
  CANTER: 300,
  TRUCK: 1000,
};

type SearchDriver = {
  id: string;
  fullName: string;
  phoneE164: string;
  linkId: string | null;
  vehicleType: string | null;
  maxCartonCapacity: number | null;
  fleetStatus: string | null;
};

export function MerchantFleetPanel({ locale = 'sw' }: { locale?: Locale }) {
  const sw = locale === 'sw';
  const [fleet, setFleet] = useState<FleetSummary>();
  const [batches, setBatches] = useState<DeliveryBatch[]>([]);
  const [queue, setQueue] = useState<DriverQueue>();
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);
  const [manualDriverIds, setManualDriverIds] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<SearchDriver[]>([]);
  const [attach, setAttach] = useState({
    driverUserId: '',
    vehicleType: 'BODA',
    maxCartonCapacity: '10',
    plateNumber: '',
  });
  const [presets, setPresets] = useState<Record<string, string>>({});
  const [defaultCapacity, setDefaultCapacity] = useState('80');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  async function loadFleet() {
    const data = await SokoApiClient.get<FleetSummary>('/merchant/fleet');
    setFleet(data);
    const next = { ...DEFAULT_PRESETS, ...data.vehicleCapacityPresets };
    setPresets(Object.fromEntries(Object.entries(next).map(([k, v]) => [k, String(v)])));
    setDefaultCapacity(String(data.defaultUnassignedBatchMaxCartons));
  }

  async function loadBatches() {
    const data = await SokoApiClient.get<{ count: number; batches: DeliveryBatch[] }>(
      '/merchant/delivery-batches',
    );
    setBatches(data.batches);
  }

  async function loadQueue(batchId?: string) {
    const query = batchId ? `?batchId=${encodeURIComponent(batchId)}` : '';
    setQueue(await SokoApiClient.get<DriverQueue>(`/merchant/driver-queue${query}`));
  }

  useEffect(() => {
    void Promise.all([loadFleet(), loadBatches()]).catch((error: unknown) =>
      setNotice(growthError(error)),
    );
  }, []);

  async function run(task: () => Promise<unknown>, success?: string) {
    setBusy(true);
    setNotice('');
    try {
      await task();
      await Promise.all([loadFleet(), loadBatches()]);
      if (selectedBatchId) await loadQueue(selectedBatchId);
      setNotice(success ?? (sw ? 'Imehifadhiwa.' : 'Saved.'));
    } catch (error) {
      setNotice(growthError(error));
    } finally {
      setBusy(false);
    }
  }

  function selectBatch(batch: DeliveryBatch) {
    setSelectedBatchId(batch.id);
    setQueue(undefined);
    setManualDriverIds([]);
    void loadQueue(batch.id).catch((error: unknown) => setNotice(growthError(error)));
  }

  function toggleManualDriver(driverUserId: string) {
    setManualDriverIds((current) =>
      current.includes(driverUserId)
        ? current.filter((id) => id !== driverUserId)
        : [...current, driverUserId],
    );
  }

  return (
    <div className="space-y-6">
      <h2 className="text-xl font-bold">
        {sw ? 'Fleet ya Dereva & Foleni ya Usafirishaji' : 'Driver Fleet & Delivery Queue'}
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
          void run(async () => {
            const q = search.trim();
            if (q.length < 2) {
              setResults([]);
              return;
            }
            setResults(
              await SokoApiClient.get<SearchDriver[]>(
                `/merchant/fleet/drivers/search?q=${encodeURIComponent(q)}`,
              ),
            );
          });
        }}
      >
        <h3 className="font-bold">
          {sw ? 'Tafuta Dereva Aliyesajiliwa' : 'Search Registered Drivers'}
        </h3>
        <div className="flex flex-wrap gap-3">
          <input
            className={input}
            minLength={2}
            required
            placeholder={sw ? 'Jina au namba ya simu' : 'Name or phone number'}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button className={button} disabled={busy}>
            {sw ? 'Tafuta' : 'Search'}
          </button>
        </div>
        <div className="divide-y rounded-xl border border-slate-200">
          {results.map((driver) => (
            <div
              key={driver.id}
              className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm"
            >
              <div>
                <p className="font-semibold">{driver.fullName}</p>
                <p className="text-xs text-slate-500">{driver.phoneE164}</p>
              </div>
              <button
                type="button"
                className="text-xs font-semibold text-emerald-700 disabled:opacity-50"
                disabled={Boolean(driver.linkId)}
                onClick={() =>
                  setAttach({
                    ...attach,
                    driverUserId: driver.id,
                    vehicleType: driver.vehicleType ?? 'BODA',
                    maxCartonCapacity: String(driver.maxCartonCapacity ?? 10),
                  })
                }
              >
                {driver.linkId
                  ? sw ? 'Yapo kwenye fleet' : 'Already in fleet'
                  : sw ? 'Ongeza kwenye fleet' : 'Add to fleet'}
              </button>
            </div>
          ))}
          {!results.length && (
            <p className="p-3 text-sm text-slate-500">
              {sw ? 'Hakuna matokeo bado.' : 'No search results yet.'}
            </p>
          )}
        </div>
      </form>

      <form
        className={card}
        onSubmit={(event) => {
          event.preventDefault();
          if (!attach.driverUserId) return;
          void run(async () => {
            await SokoApiClient.post('/merchant/fleet/drivers', {
              driverUserId: attach.driverUserId,
              vehicleType: attach.vehicleType,
              maxCartonCapacity: Number(attach.maxCartonCapacity),
              plateNumber: attach.plateNumber || undefined,
              fleetStatus: 'ACTIVE',
            });
            setAttach({
              driverUserId: '',
              vehicleType: 'BODA',
              maxCartonCapacity: '10',
              plateNumber: '',
            });
          });
        }}
      >
        <h3 className="font-bold">
          {sw ? 'Ongeza Dereva kwenye Fleet' : 'Attach Driver to Fleet'}
        </h3>
        <label className="block">
          {sw ? 'Dereva' : 'Driver'}
          <input
            className={input}
            required
            readOnly
            value={
              results.find((driver) => driver.id === attach.driverUserId)?.fullName ??
              (attach.driverUserId ? sw ? 'Dereva amechaguliwa' : 'Driver selected' : '')
            }
            placeholder={sw ? 'Chagua dereva kutoka matokeo' : 'Choose a driver from search results'}
          />
        </label>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block">
            {sw ? 'Aina ya Gari' : 'Vehicle type'}
            <select
              className={input}
              value={attach.vehicleType}
              onChange={(e) => {
                const type = e.target.value;
                setAttach({
                  ...attach,
                  vehicleType: type,
                  maxCartonCapacity: String(DEFAULT_PRESETS[type] ?? 10),
                });
              }}
            >
              {VEHICLE_TYPES.map((type) => (
                <option key={type}>{type}</option>
              ))}
            </select>
          </label>
          <label className="block">
            {sw ? 'Uwezo wa Katoni' : 'Max carton capacity'}
            <input
              className={input}
              type="number"
              required
              min={1}
              max={100000}
              value={attach.maxCartonCapacity}
              onChange={(e) => setAttach({ ...attach, maxCartonCapacity: e.target.value })}
            />
          </label>
          <label className="block">
            {sw ? 'Namba ya Sajili' : 'Plate number'}
            <input
              className={input}
              minLength={2}
              maxLength={32}
              value={attach.plateNumber}
              onChange={(e) => setAttach({ ...attach, plateNumber: e.target.value })}
            />
          </label>
        </div>
        <button className={button} disabled={busy || !attach.driverUserId}>
          {sw ? 'Ongeza Dereva' : 'Attach Driver'}
        </button>
      </form>

      <form
        className={card}
        onSubmit={(event) => {
          event.preventDefault();
          void run(() =>
            SokoApiClient.patch('/merchant/fleet/capacity', {
              defaultUnassignedBatchMaxCartons: Number(defaultCapacity),
              vehicleCapacityPresets: Object.fromEntries(
                VEHICLE_TYPES.map((type) => [type, Number(presets[type] ?? DEFAULT_PRESETS[type])]),
              ),
            }),
          );
        }}
      >
        <h3 className="font-bold">
          {sw ? 'Mipangilio ya Uwezo wa Fleet' : 'Fleet Capacity Settings'}
        </h3>
        <label className="block">
          {sw ? 'Kikomo cha batch isiyo na dereva' : 'Unassigned batch limit (cartons)'}
          <input
            className={input}
            type="number"
            required
            min={1}
            max={100000}
            value={defaultCapacity}
            onChange={(e) => setDefaultCapacity(e.target.value)}
          />
        </label>
        <div className="grid gap-3 sm:grid-cols-5">
          {VEHICLE_TYPES.map((type) => (
            <label key={type} className="block">
              {type}
              <input
                className={input}
                type="number"
                required
                min={1}
                max={100000}
                value={presets[type] ?? DEFAULT_PRESETS[type]}
                onChange={(e) => setPresets({ ...presets, [type]: e.target.value })}
              />
            </label>
          ))}
        </div>
        <button className={button} disabled={busy}>
          {sw ? 'Hifadhi Uwezo' : 'Save Capacity'}
        </button>
      </form>

      <div className={card}>
        <h3 className="font-bold">
          {sw ? 'Madereva wa Fleet' : 'Fleet Drivers'} ({fleet?.drivers.length ?? 0})
        </h3>
        <div className="overflow-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                <th>{sw ? 'Dereva' : 'Driver'}</th>
                <th>{sw ? 'Gari' : 'Vehicle'}</th>
                <th>{sw ? 'Uwezo' : 'Capacity'}</th>
                <th>{sw ? 'Sajili' : 'Plate'}</th>
                <th>{sw ? 'Foleni' : 'Queue'}</th>
                <th>{sw ? 'Hali' : 'Status'}</th>
              </tr>
            </thead>
            <tbody>
              {fleet?.drivers.map((driver) => (
                <FleetRow
                  key={driver.id}
                  driver={driver}
                  sw={sw}
                  busy={busy}
                  onSave={(data) =>
                    void run(() => SokoApiClient.patch(`/merchant/fleet/drivers/${driver.id}`, data))
                  }
                />
              ))}
            </tbody>
          </table>
          {!fleet?.drivers.length && (
            <p className="p-3 text-sm text-slate-500">
              {sw ? 'Hakuna madereva kwenye fleet bado.' : 'No drivers in the fleet yet.'}
            </p>
          )}
        </div>
      </div>

      <div className={card}>
        <h3 className="font-bold">
          {sw ? 'Foleni ya Batches za Usafirishaji' : 'Delivery Batch Queue'} ({batches.length})
        </h3>
        <div className="overflow-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                <th>#</th>
                <th>{sw ? 'Kodi' : 'Code'}</th>
                <th>{sw ? 'Ward' : 'Ward'}</th>
                <th>{sw ? 'Tarehe' : 'Date'}</th>
                <th>{sw ? 'Mzigo' : 'Load'}</th>
                <th>{sw ? 'Thamani' : 'Value'}</th>
                <th>{sw ? 'Hali' : 'Status'}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {batches.map((batch) => (
                <tr key={batch.id}>
                  <td>{batch.queuePosition}</td>
                  <td className="font-mono text-xs">{batch.batchCode}</td>
                  <td>{batch.zoneWard}</td>
                  <td>{batch.scheduledDate}</td>
                  <td>
                    {batch.totalCartonsCount}/{batch.maxCartonLimit} {sw ? 'katoni' : 'cartons'}
                  </td>
                  <td>{tzs(batch.totalValueTzs)}</td>
                  <td>{batch.status}</td>
                  <td>
                    <button
                      type="button"
                      className="text-xs font-semibold text-emerald-700"
                      onClick={() => selectBatch(batch)}
                    >
                      {sw ? 'Angalia Foleni' : 'View Queue'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!batches.length && (
            <p className="p-3 text-sm text-slate-500">
              {sw ? 'Hakuna batches bado.' : 'No delivery batches yet.'}
            </p>
          )}
        </div>
      </div>

      {selectedBatchId && (
        <div className={card}>
          <h3 className="font-bold">
            {sw ? 'Foleni ya Madereva & Mgawanyo' : 'Driver Queue & Suggested Split'}
          </h3>
          {!queue ? (
            <p role="status">{sw ? 'Inapakia foleni…' : 'Loading queue…'}</p>
          ) : (
            <>
              <p className="text-sm text-slate-600">
                {queue.batchCode} · {queue.requiredCartons} {sw ? 'katoni zinazohitajika' : 'cartons required'} ·{' '}
                {queue.eligibleDriverCount} {sw ? 'madereva wanaofaa' : 'eligible drivers'}
              </p>
              <div className="overflow-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr>
                      <th>{sw ? 'Chagua' : 'Select'}</th>
                      <th>#</th>
                      <th>{sw ? 'Dereva' : 'Driver'}</th>
                      <th>{sw ? 'Gari' : 'Vehicle'}</th>
                      <th>{sw ? 'Uwezo' : 'Capacity'}</th>
                      <th>{sw ? 'Batch Zinazofanya' : 'Active batches'}</th>
                      <th>{sw ? 'Umbali' : 'Distance'}</th>
                      <th>{sw ? 'Inafaa' : 'Suitable'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {queue.ranked.map((driver) => (
                      <tr key={driver.driverUserId}>
                        <td>
                          <input
                            type="checkbox"
                            disabled={!driver.suitable}
                            aria-label={`${sw ? 'Chagua dereva' : 'Select driver'} ${driver.driverName}`}
                            checked={manualDriverIds.includes(driver.driverUserId)}
                            onChange={() => toggleManualDriver(driver.driverUserId)}
                          />
                        </td>
                        <td>{driver.rank}</td>
                        <td>
                          {driver.driverName}
                          <p className="text-xs text-slate-500">{driver.phoneE164}</p>
                        </td>
                        <td>{driver.vehicleType}</td>
                        <td>{driver.maxCartonCapacity}</td>
                        <td>{driver.activeBatchCount}</td>
                        <td>{driver.distanceKm == null ? '—' : `${driver.distanceKm.toFixed(1)} km`}</td>
                        <td>{driver.suitable ? '✓' : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!queue.ranked.length && (
                  <p className="p-3 text-sm text-slate-500">
                    {sw ? 'Hakuna madereva mtandaoni.' : 'No online drivers.'}
                  </p>
                )}
              </div>
              {queue.suggestedSplit.length > 0 && (
                <div className="rounded-xl bg-emerald-50 p-3 text-sm">
                  <p className="font-semibold">
                    {sw ? 'Mgawanyo Unaopendekezwa' : 'Suggested Split'}
                  </p>
                  {queue.suggestedSplit.map((slot) => (
                    <p key={slot.driverUserId}>
                      {slot.driverName} · {slot.vehicleType} · {slot.assignedCartons}/{slot.maxCartonCapacity}{' '}
                      {sw ? 'katoni' : 'cartons'} · {slot.orderIds.length} {sw ? 'oda' : 'orders'}
                    </p>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap gap-3">
                <button
                  className={button}
                  disabled={busy || queue.suggestedSplit.length === 0}
                  onClick={() =>
                    void run(
                      () =>
                        SokoApiClient.post(
                          `/merchant/delivery-batches/${selectedBatchId}/dispatch`,
                          {},
                        ),
                      sw ? 'Batch imetumwa kwa madereva.' : 'Batch dispatched to drivers.',
                    )
                  }
                >
                  {sw ? 'Tuma Kiotomatiki' : 'Auto Dispatch'}
                </button>
                <button
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold"
                  disabled={busy}
                  onClick={() =>
                    void run(() =>
                      SokoApiClient.post(
                        `/merchant/delivery-batches/${selectedBatchId}/dispatch`,
                        {
                          driverUserIds: queue.suggestedSplit.map((slot) => slot.driverUserId),
                        },
                      ),
                    )
                  }
                >
                  {sw ? 'Tuma kwa Mgawanyo Uliopendekezwa' : 'Dispatch Suggested Split'}
                </button>
                <button
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold"
                  disabled={busy || manualDriverIds.length === 0}
                  onClick={() =>
                    void run(
                      () =>
                        SokoApiClient.post(
                          `/merchant/delivery-batches/${selectedBatchId}/dispatch`,
                          { driverUserIds: manualDriverIds },
                        ),
                      sw ? 'Batch imetumwa kwa madereva walioteuliwa.' : 'Batch dispatched to selected drivers.',
                    )
                  }
                >
                  {sw
                    ? `Tuma kwa Waliochaguliwa (${manualDriverIds.length})`
                    : `Dispatch Selected (${manualDriverIds.length})`}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function FleetRow({
  driver,
  sw,
  busy,
  onSave,
}: {
  driver: FleetDriver;
  sw: boolean;
  busy: boolean;
  onSave: (data: Record<string, unknown>) => void;
}) {
  const [vehicleType, setVehicleType] = useState(driver.vehicleType);
  const [capacity, setCapacity] = useState(String(driver.maxCartonCapacity));
  const [plate, setPlate] = useState(driver.plateNumber ?? '');
  const [status, setStatus] = useState(driver.fleetStatus);
  const [online, setOnline] = useState(driver.isDriverOnline);

  return (
    <tr>
      <td>
        {driver.driver.fullName}
        <p className="text-xs text-slate-500">{driver.driver.phoneE164}</p>
      </td>
      <td>
        <select
          className={input}
          value={vehicleType}
          onChange={(e) => {
            setVehicleType(e.target.value);
            setCapacity(String(DEFAULT_PRESETS[e.target.value] ?? driver.maxCartonCapacity));
          }}
        >
          {VEHICLE_TYPES.map((type) => (
            <option key={type}>{type}</option>
          ))}
        </select>
      </td>
      <td>
        <input
          className={`${input} w-24`}
          type="number"
          min={1}
          max={100000}
          value={capacity}
          onChange={(e) => setCapacity(e.target.value)}
        />
      </td>
      <td>
        <input
          className={`${input} w-28`}
          maxLength={32}
          value={plate}
          onChange={(e) => setPlate(e.target.value)}
        />
      </td>
      <td>{driver.activeBatchCount}</td>
      <td>
        <select
          className={input}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          {FLEET_STATUSES.map((item) => (
            <option key={item}>{item}</option>
          ))}
        </select>
        <label className="mt-1 flex items-center gap-1 text-xs">
          <input
            type="checkbox"
            checked={online}
            onChange={(e) => setOnline(e.target.checked)}
          />
          {sw ? 'Mtandaoni' : 'Online'}
        </label>
      </td>
      <td>
        <button
          type="button"
          className="text-xs font-semibold text-emerald-700 disabled:opacity-50"
          disabled={busy}
          onClick={() =>
            onSave({
              vehicleType,
              maxCartonCapacity: Number(capacity),
              plateNumber: plate,
              fleetStatus: status,
              isDriverOnline: online,
            })
          }
        >
          {sw ? 'Hifadhi' : 'Save'}
        </button>
      </td>
    </tr>
  );
}
