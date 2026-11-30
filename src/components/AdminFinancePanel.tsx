import { useCallback, useEffect, useState } from 'react';
import type { Locale } from '../data/i18n';
import { SokoApiClient } from '../services/sokoApiClient';
import {
  Sponsorship,
  growthButton as button,
  growthCard as card,
  growthError,
  growthInput as input,
  tzs,
} from './growth-shared';

type FinanceSummary = {
  totalRevenueTzs: string;
  serviceFeeRevenueTzs: string;
  paidServiceFeeTzs: string;
  outstandingServiceFeeTzs: string;
  boostRevenueTzs: string;
  gatewayFeesTzs: string;
  walletTopupsTzs: string;
  serviceFeeEntryCount: number;
  activeSponsorshipCount: number;
  walletTransactionCount: number;
};

type FinanceOverview = {
  summary: FinanceSummary;
  revenueByWeek: Array<{
    week: string;
    serviceFeeTzs: string;
    boostTzs: string;
    totalTzs: string;
  }>;
  revenueByRole: Array<{ role: string; amountTzs: string; entryCount: number }>;
  topMerchants: Array<{
    businessProfileId: string;
    businessName: string;
    smsShortCode: string;
    serviceFeeTzs: string;
    boostTzs: string;
    totalTzs: string;
  }>;
  merchants: Array<{ id: string; businessName: string; smsShortCode: string }>;
  generatedAt: string;
};

type IncomeItem = {
  id: string;
  source: 'SERVICE_FEE' | 'BOOST';
  subType: string;
  label: string;
  merchantName: string;
  merchantCode: string | null;
  amountTzs: string;
  status: string;
  occurredAt: string;
  reference: string | null;
  orderRef: string | null;
};

type IncomeResponse = {
  items: IncomeItem[];
  total: number;
  page: number;
  limit: number;
};

export function AdminFinancePanel({ locale = 'sw' }: { locale?: Locale }) {
  const sw = locale === 'sw';
  const [overview, setOverview] = useState<FinanceOverview | null>(null);
  const [income, setIncome] = useState<IncomeResponse | null>(null);
  const [sponsors, setSponsors] = useState<Sponsorship[]>([]);
  const [source, setSource] = useState('ALL');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [credit, setCredit] = useState({ businessProfileId: '', amountTzs: '1000', reason: '' });
  const [draft, setDraft] = useState({
    sponsorshipId: '',
    businessProfileId: '',
    tierCode: 'DAILY_BOOST',
    amountPaidTzs: '',
    boostMultiplier: 2,
    startsAt: '',
    expiresAt: '',
  });
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState('');

  const loadOverview = useCallback(async () => {
    const [finance, boost] = await Promise.all([
      SokoApiClient.get<FinanceOverview>('/admin/finance/overview'),
      SokoApiClient.get<{ sponsorships: Sponsorship[] }>('/admin/monetization/search-boost'),
    ]);
    setOverview(finance);
    setSponsors(boost.sponsorships);
  }, []);

  const loadIncome = useCallback(async () => {
    const params = new URLSearchParams({
      page: String(page),
      limit: '20',
      source,
      ...(status ? { status } : {}),
    });
    setIncome(await SokoApiClient.get<IncomeResponse>(`/admin/finance/income?${params.toString()}`));
  }, [page, source, status]);

  useEffect(() => {
    void loadOverview().catch((error: unknown) => setNotice(growthError(error)));
  }, [loadOverview]);

  useEffect(() => {
    void loadIncome().catch((error: unknown) => setNotice(growthError(error)));
  }, [loadIncome]);

  async function run(key: string, task: () => Promise<unknown>) {
    setBusy((current) => ({ ...current, [key]: true }));
    setNotice('');
    try {
      await task();
      await Promise.all([loadOverview(), loadIncome()]);
      setNotice(sw ? 'Imehifadhiwa.' : 'Saved.');
    } catch (error) {
      setNotice(growthError(error));
    } finally {
      setBusy((current) => ({ ...current, [key]: false }));
    }
  }

  const maxWeekTotal = (overview?.revenueByWeek ?? []).reduce((max, row) => {
    const value = BigInt(row.totalTzs);
    return value > max ? value : max;
  }, 1n);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold">{sw ? 'Fedha za Jukwaa' : 'Platform Finance'}</h2>
        <button
          type="button"
          className="text-xs font-semibold text-emerald-700"
          onClick={() =>
            void Promise.all([loadOverview(), loadIncome()]).catch((error: unknown) =>
              setNotice(growthError(error)),
            )
          }
        >
          ↻ {sw ? 'Onyesha upya' : 'Refresh'}
        </button>
      </div>
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}

      {!overview ? (
        <div className={card}>
          <p role="status" className="text-sm">
            {sw ? 'Inapakia takwimu za fedha…' : 'Loading finance statistics…'}
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {[
              { label: sw ? 'Mapato yote' : 'Total revenue', value: overview.summary.totalRevenueTzs, highlight: true },
              { label: sw ? 'Ada za huduma' : 'Service fees', value: overview.summary.serviceFeeRevenueTzs },
              { label: sw ? 'Zilizolipwa' : 'Paid fees', value: overview.summary.paidServiceFeeTzs },
              { label: sw ? 'Zinazosubiri' : 'Outstanding fees', value: overview.summary.outstandingServiceFeeTzs },
              { label: sw ? 'Mapato ya Boost' : 'Boost revenue', value: overview.summary.boostRevenueTzs },
              { label: sw ? 'Ada za mtandao (taarifa)' : 'Gateway fees (info)', value: overview.summary.gatewayFeesTzs },
            ].map((item) => (
              <div
                key={item.label}
                className={`rounded-xl border p-4 ${
                  item.highlight
                    ? 'border-emerald-300 bg-emerald-50'
                    : 'border-slate-200 bg-white'
                }`}
              >
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  {item.label}
                </p>
                <p className="mt-1 text-lg font-bold text-slate-900">{tzs(item.value)}</p>
              </div>
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
              <span className="block text-[10px] uppercase text-slate-500">
                {sw ? 'Viingilio vya ada' : 'Fee entries'}
              </span>
              <strong>{overview.summary.serviceFeeEntryCount}</strong>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
              <span className="block text-[10px] uppercase text-slate-500">
                {sw ? 'Boost hai' : 'Active boosts'}
              </span>
              <strong>{overview.summary.activeSponsorshipCount}</strong>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
              <span className="block text-[10px] uppercase text-slate-500">
                {sw ? 'Miamala ya wallet' : 'Wallet transactions'}
              </span>
              <strong>{overview.summary.walletTransactionCount}</strong>
            </div>
          </div>

          <section className={card}>
            <h3 className="font-bold">
              {sw ? 'Takwimu za Mapato kwa Wiki' : 'Weekly revenue statistics'}
            </h3>
            {overview.revenueByWeek.length === 0 && (
              <p className="mt-2 text-sm text-slate-500">
                {sw ? 'Hakuna mapato yaliyorekodiwa bado.' : 'No revenue recorded yet.'}
              </p>
            )}
            <div className="mt-3 space-y-2">
              {overview.revenueByWeek.map((row) => (
                <div key={row.week} className="grid grid-cols-[80px_1fr_120px] items-center gap-3 text-xs">
                  <span className="font-mono text-slate-600">{row.week}</span>
                  <div className="h-3 overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-emerald-500"
                      style={{
                        width: `${Math.max(
                          2,
                          Number((BigInt(row.totalTzs) * 100n) / maxWeekTotal),
                        )}%`,
                      }}
                    />
                  </div>
                  <span className="text-right font-semibold text-slate-800">
                    {tzs(row.totalTzs)}
                  </span>
                </div>
              ))}
            </div>
          </section>

          <div className="grid gap-4 lg:grid-cols-2">
            <section className={card}>
              <h3 className="font-bold">
                {sw ? 'Mapato kwa Upande' : 'Revenue by party side'}
              </h3>
              <table className="mt-2 w-full text-left text-xs">
                <thead>
                  <tr className="text-slate-500">
                    <th>{sw ? 'Upande' : 'Side'}</th>
                    <th>{sw ? 'Viingilio' : 'Entries'}</th>
                    <th>{sw ? 'Kiasi' : 'Amount'}</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.revenueByRole.map((row) => (
                    <tr key={row.role} className="border-t border-slate-100">
                      <td className="py-1.5 font-semibold">{row.role}</td>
                      <td className="py-1.5">{row.entryCount}</td>
                      <td className="py-1.5">{tzs(row.amountTzs)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
            <section className={card}>
              <h3 className="font-bold">
                {sw ? 'Wafanyabiashara Wakuu' : 'Top Merchants'}
              </h3>
              <table className="mt-2 w-full text-left text-xs">
                <thead>
                  <tr className="text-slate-500">
                    <th>{sw ? 'Duka / Merchant' : 'Merchant'}</th>
                    <th>{sw ? 'Ada' : 'Fees'}</th>
                    <th>Boost</th>
                    <th>{sw ? 'Jumla' : 'Total'}</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.topMerchants.map((row) => (
                    <tr key={row.businessProfileId} className="border-t border-slate-100">
                      <td className="py-1.5">
                        {row.businessName}
                        <p className="text-[10px] text-slate-500">{row.smsShortCode}</p>
                      </td>
                      <td className="py-1.5">{tzs(row.serviceFeeTzs)}</td>
                      <td className="py-1.5">{tzs(row.boostTzs)}</td>
                      <td className="py-1.5 font-semibold">{tzs(row.totalTzs)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>

          <section className={card}>
            <h3 className="font-bold">
              {sw ? 'Usimamizi wa Mapato' : 'Revenue management'}
            </h3>
            <div className="mt-3 grid gap-4 lg:grid-cols-2">
              <form
                className="space-y-2 rounded-lg border border-slate-200 p-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!credit.businessProfileId) return;
                  void run('credit', async () => {
                    await SokoApiClient.post(
                      `/admin/monetization/merchants/${credit.businessProfileId}/credit-wallet`,
                      { amountTzs: credit.amountTzs, reason: credit.reason || undefined },
                    );
                    setCredit({ ...credit, businessProfileId: '', reason: '' });
                  });
                }}
              >
                <h4 className="text-sm font-semibold">
                  {sw ? 'Ongeza Salio la Bonus' : 'Grant promotional wallet credit'}
                </h4>
                <select
                  aria-label={sw ? 'Mfanyabiashara' : 'Merchant'}
                  className={input}
                  required
                  value={credit.businessProfileId}
                  onChange={(event) => setCredit({ ...credit, businessProfileId: event.target.value })}
                >
                  <option value="">{sw ? 'Chagua Mfanyabiashara' : 'Select Merchant'}</option>
                  {overview.merchants.map((merchant) => (
                    <option key={merchant.id} value={merchant.id}>
                      {merchant.businessName}
                    </option>
                  ))}
                </select>
                <label className="block">
                  {sw ? 'Kiasi (TZS)' : 'Amount (TZS)'}
                  <input
                    className={input}
                    required
                    inputMode="numeric"
                    pattern="[0-9]{1,15}"
                    value={credit.amountTzs}
                    onChange={(event) => setCredit({ ...credit, amountTzs: event.target.value })}
                  />
                </label>
                <label className="block">
                  {sw ? 'Sababu / Kumbuka' : 'Reason / note'}
                  <input
                    className={input}
                    maxLength={240}
                    value={credit.reason}
                    onChange={(event) => setCredit({ ...credit, reason: event.target.value })}
                  />
                </label>
                <button className={button} disabled={busy.credit}>
                  {busy.credit
                    ? sw ? 'Inaongeza…' : 'Crediting…'
                    : sw ? 'Ongeza Salio' : 'Credit Wallet'}
                </button>
              </form>

              <form
                className="space-y-2 rounded-lg border border-slate-200 p-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  void run('sponsorship', () =>
                    SokoApiClient.post('/admin/monetization/sponsorships', {
                      ...draft,
                      sponsorshipId: draft.sponsorshipId || undefined,
                      startsAt: new Date(draft.startsAt).toISOString(),
                      expiresAt: new Date(draft.expiresAt).toISOString(),
                      status: 'ACTIVE',
                    }),
                  );
                }}
              >
                <h4 className="text-sm font-semibold">
                  {sw ? 'Thibitisha malipo na washa Boost' : 'Confirm payment & activate Boost'}
                </h4>
                <select
                  aria-label={sw ? 'Mfanyabiashara' : 'Merchant'}
                  className={input}
                  required
                  value={draft.businessProfileId}
                  onChange={(event) => setDraft({ ...draft, businessProfileId: event.target.value })}
                >
                  <option value="">{sw ? 'Chagua Mfanyabiashara' : 'Select Merchant'}</option>
                  {overview.merchants.map((merchant) => (
                    <option key={merchant.id} value={merchant.id}>
                      {merchant.businessName}
                    </option>
                  ))}
                </select>
                <select
                  aria-label={sw ? 'Kifurushi' : 'Package'}
                  className={input}
                  value={draft.tierCode}
                  onChange={(event) => setDraft({ ...draft, tierCode: event.target.value })}
                >
                  {['DAILY_BOOST', 'WEEKLY_BOOST', 'CUSTOM'].map((tier) => (
                    <option key={tier}>{tier}</option>
                  ))}
                </select>
                <div className="grid gap-2 sm:grid-cols-2">
                  <label>
                    {sw ? 'Malipo yaliyothibitishwa (TZS)' : 'Verified payment (TZS)'}
                    <input
                      required
                      className={input}
                      pattern="[0-9]{1,12}"
                      value={draft.amountPaidTzs}
                      onChange={(event) => setDraft({ ...draft, amountPaidTzs: event.target.value })}
                    />
                  </label>
                  <label>
                    {sw ? 'Nguvu ya Boost' : 'Boost multiplier'}
                    <input
                      className={input}
                      required
                      type="number"
                      min="1"
                      max="100"
                      step="1"
                      value={draft.boostMultiplier}
                      onChange={(event) =>
                        setDraft({ ...draft, boostMultiplier: Number(event.target.value) })
                      }
                    />
                  </label>
                  <label>
                    {sw ? 'Mwanzo' : 'Starts'}
                    <input
                      className={input}
                      required
                      type="datetime-local"
                      value={draft.startsAt}
                      onChange={(event) => setDraft({ ...draft, startsAt: event.target.value })}
                    />
                  </label>
                  <label>
                    {sw ? 'Mwisho' : 'Expires'}
                    <input
                      className={input}
                      required
                      type="datetime-local"
                      value={draft.expiresAt}
                      onChange={(event) => setDraft({ ...draft, expiresAt: event.target.value })}
                    />
                  </label>
                </div>
                <button className={button} disabled={busy.sponsorship}>
                  {busy.sponsorship
                    ? sw ? 'Inawasha…' : 'Activating…'
                    : sw ? 'Washa Boost' : 'Activate Boost'}
                </button>
              </form>
            </div>

            {sponsors.length > 0 && (
              <div className="mt-4 overflow-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="text-slate-500">
                      <th>{sw ? 'Duka / Merchant' : 'Merchant'}</th>
                      <th>{sw ? 'Kifurushi' : 'Package'}</th>
                      <th>{sw ? 'Kiasi' : 'Amount'}</th>
                      <th>{sw ? 'Hali' : 'Status'}</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {sponsors.map((sponsor) => (
                      <tr key={sponsor.id} className="border-t border-slate-100">
                        <td className="py-1.5">{sponsor.merchant?.businessName ?? '—'}</td>
                        <td className="py-1.5">{sponsor.tierCode}</td>
                        <td className="py-1.5">{tzs(sponsor.amountPaidTzs)}</td>
                        <td className="py-1.5">{sponsor.status}</td>
                        <td className="py-1.5 text-right">
                          {sponsor.status === 'PENDING_PAYMENT' && (
                            <button
                              type="button"
                              className="font-semibold text-emerald-700"
                              onClick={() => {
                                setDraft({
                                  sponsorshipId: sponsor.id,
                                  businessProfileId: sponsor.businessProfileId,
                                  tierCode: sponsor.tierCode,
                                  amountPaidTzs: '',
                                  boostMultiplier: sponsor.boostMultiplier,
                                  startsAt: new Date().toISOString().slice(0, 16),
                                  expiresAt: new Date(
                                    Date.now() +
                                      (sponsor.tierCode === 'WEEKLY_BOOST' ? 7 : 1) * 86400000,
                                  )
                                    .toISOString()
                                    .slice(0, 16),
                                });
                                setNotice(
                                  sw
                                    ? 'Jaza malipo na tarehe kwenye fomu ya Boost.'
                                    : 'Complete payment and dates in the Boost form.',
                                );
                              }}
                            >
                              {sw ? 'Thibitisha' : 'Review payment'}
                            </button>
                          )}
                          {sponsor.status === 'ACTIVE' && (
                            <button
                              type="button"
                              className="font-semibold text-slate-600"
                              disabled={busy[`expire:${sponsor.id}`]}
                              onClick={() =>
                                void run(`expire:${sponsor.id}`, () =>
                                  SokoApiClient.post('/admin/monetization/sponsorships', {
                                    sponsorshipId: sponsor.id,
                                    businessProfileId: sponsor.businessProfileId,
                                    tierCode: sponsor.tierCode,
                                    amountPaidTzs: sponsor.amountPaidTzs,
                                    boostMultiplier: sponsor.boostMultiplier,
                                    startsAt: sponsor.startsAt,
                                    expiresAt: sponsor.expiresAt,
                                    status: 'EXPIRED',
                                  }),
                                )
                              }
                            >
                              {busy[`expire:${sponsor.id}`]
                                ? sw ? 'Inamaliza…' : 'Expiring…'
                                : sw ? 'Maliza Boost' : 'Expire Boost'}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className={card}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="font-bold">{sw ? 'Orodha ya Mapato' : 'Income list'}</h3>
              <div className="flex flex-wrap gap-2">
                {(['ALL', 'SERVICE_FEE', 'BOOST'] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={source === option}
                    className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                      source === option
                        ? 'border-emerald-700 bg-emerald-700 text-white'
                        : 'border-slate-300 bg-white text-slate-600'
                    }`}
                    onClick={() => {
                      setSource(option);
                      setPage(1);
                    }}
                  >
                    {option === 'ALL'
                      ? sw ? 'Zote' : 'All'
                      : option === 'SERVICE_FEE'
                        ? sw ? 'Ada za huduma' : 'Service fees'
                        : 'Boost'}
                  </button>
                ))}
                <select
                  aria-label={sw ? 'Hali' : 'Status'}
                  className="min-h-[32px] rounded-md border border-slate-300 bg-white px-2 text-xs"
                  value={status}
                  onChange={(event) => {
                    setStatus(event.target.value);
                    setPage(1);
                  }}
                >
                  <option value="">{sw ? 'Hali zote' : 'All statuses'}</option>
                  <option value="UNBILLED">UNBILLED</option>
                  <option value="PAID">PAID</option>
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="EXPIRED">EXPIRED</option>
                </select>
              </div>
            </div>

            {!income ? (
              <p className="mt-2 text-sm text-slate-500">
                {sw ? 'Inapakia orodha ya mapato…' : 'Loading income list…'}
              </p>
            ) : (
              <>
                <div className="mt-3 overflow-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="text-slate-500">
                        <th>{sw ? 'Chanzo' : 'Source'}</th>
                        <th>{sw ? 'Duka / Merchant' : 'Merchant'}</th>
                        <th>{sw ? 'Maelezo' : 'Details'}</th>
                        <th>{sw ? 'Hali' : 'Status'}</th>
                        <th>{sw ? 'Tarehe' : 'Date'}</th>
                        <th>{sw ? 'Kiasi' : 'Amount'}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {income.items.map((item) => (
                        <tr key={`${item.source}-${item.id}`} className="border-t border-slate-100">
                          <td className="py-1.5 font-semibold">
                            {item.source === 'SERVICE_FEE'
                              ? sw ? 'Ada ya huduma' : 'Service fee'
                              : 'Boost'}
                          </td>
                          <td className="py-1.5">
                            {item.merchantName}
                            {item.merchantCode ? (
                              <p className="text-[10px] text-slate-500">{item.merchantCode}</p>
                            ) : null}
                          </td>
                          <td className="py-1.5">
                            {item.subType}
                            {item.orderRef ? ` · ${item.orderRef}` : ''}
                            {item.reference ? (
                              <p className="text-[10px] text-slate-500">{item.reference}</p>
                            ) : null}
                          </td>
                          <td className="py-1.5">{item.status}</td>
                          <td className="py-1.5">
                            {new Date(item.occurredAt).toLocaleDateString(sw ? 'sw-TZ' : 'en-TZ')}
                          </td>
                          <td className="py-1.5 font-semibold">{tzs(item.amountTzs)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {income.items.length === 0 && (
                    <p className="p-3 text-sm text-slate-500">
                      {sw ? 'Hakuna mapato yanayolingana.' : 'No matching income entries.'}
                    </p>
                  )}
                </div>
                <div className="mt-3 flex items-center justify-between text-xs text-slate-600">
                  <span>
                    {sw ? 'Jumla' : 'Total'}: {income.total}
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="rounded border border-slate-300 px-2 py-1 disabled:opacity-40"
                      disabled={page <= 1}
                      onClick={() => setPage((current) => current - 1)}
                    >
                      {sw ? 'Nyuma' : 'Previous'}
                    </button>
                    <span>
                      {sw ? 'Ukurasa' : 'Page'} {income.page}
                    </span>
                    <button
                      type="button"
                      className="rounded border border-slate-300 px-2 py-1 disabled:opacity-40"
                      disabled={page * income.limit >= income.total}
                      onClick={() => setPage((current) => current + 1)}
                    >
                      {sw ? 'Mbele' : 'Next'}
                    </button>
                  </div>
                </div>
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
