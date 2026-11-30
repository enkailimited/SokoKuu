import { useCallback, useEffect, useState } from 'react';
import type { Locale } from '../data/i18n';
import { SokoApiClient } from '../services/sokoApiClient';
import { normalizeTzPhoneE164 } from '../types/auth';
import {
  growthButton,
  growthError,
  growthInput,
  tzs,
  type MerchantMonetizationSummary,
  type SponsorshipPlan,
} from './growth-shared';

const NETWORKS = [
  { code: 'MPESA', label: 'M-Pesa' },
  { code: 'MIXX', label: 'Mixx by Yas' },
  { code: 'AIRTEL', label: 'Airtel Money' },
  { code: 'HALOPESA', label: 'Halopesa' },
] as const;

type CheckoutResponse = {
  transaction: { id: string; txRef: string; status: string };
  provider: {
    mode: string;
    status: string;
    instruction?: string;
    providerRef?: string | null;
  };
};

function isPlanWeekly(plan: SponsorshipPlan) {
  return plan.durationDays >= 7;
}

function validPhone(value: string) {
  return /^(\+255|0)[67]\d{8}$/.test(value.replace(/[\s\-()]/g, ''));
}

export function MerchantMonetizationPanel({
  locale,
  role,
  phone,
}: {
  locale: Locale;
  role: string;
  phone?: string;
}) {
  const sw = locale === 'sw';
  const [data, setData] = useState<MerchantMonetizationSummary>();
  const [notice, setNotice] = useState('');
  const [busyPlanId, setBusyPlanId] = useState<string | null>(null);
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [network, setNetwork] = useState<string>('MPESA');
  const [payerPhone, setPayerPhone] = useState(() =>
    phone ? normalizeTzPhoneE164(phone) : '',
  );

  const load = useCallback(async () => {
    setData(await SokoApiClient.get<MerchantMonetizationSummary>(
      '/merchant/monetization/summary',
    ));
  }, []);

  useEffect(() => {
    void load().catch((error: unknown) => setNotice(growthError(error)));
  }, [load]);

  useEffect(() => {
    if (phone) {
      setPayerPhone((current) => current || normalizeTzPhoneE164(phone));
    }
  }, [phone]);

  const activePlans = (data?.plans ?? [])
    .filter((plan) => plan.isActive)
    .slice()
    .sort(
      (a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt),
    );
  const checkoutPlan =
    activePlans.find((plan) => plan.id === selectedPlanId) ?? activePlans[0];
  const activeSponsorships = (data?.sponsorships ?? []).filter(
    (sponsor) => sponsor.status === 'ACTIVE' && new Date(sponsor.expiresAt) > new Date(),
  );

  if (!data?.boostConfig.isSponsoredBoostEnabled) return null;

  async function sponsor(plan: SponsorshipPlan) {
    setBusyPlanId(plan.id);
    setNotice('');
    try {
      const result = await SokoApiClient.post<CheckoutResponse>(
        '/merchant/wallet/evpay-checkout',
        {
          purpose: isPlanWeekly(plan) ? 'WEEKLY_BOOST' : 'DAILY_BOOST',
          baseAmountTzs: plan.priceTzs,
          mnoNetwork: network,
          payerPhoneE164: normalizeTzPhoneE164(payerPhone),
          planId: plan.id,
        },
      );
      const providerNote =
        result.provider.instruction ??
        (result.provider.providerRef ? `Ref: ${result.provider.providerRef}` : '');
      setNotice(
        `${sw ? 'Ombi la malipo limetumwa. Subiri uthibitisho wa Evpay.' : 'Payment request sent. Awaiting Evpay confirmation.'} ${providerNote}`.trim(),
      );
      setSelectedPlanId(plan.id);
      await load();
    } catch (error) {
      setNotice(growthError(error));
    } finally {
      setBusyPlanId(null);
    }
  }

  return (
    <section className="rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 to-white p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wide text-emerald-700">
            {sw ? 'Matangazo ya Sokoni' : 'Marketplace promotion'}
          </p>
          <h3 className="mt-1 font-bold text-slate-900">
            {sw
              ? 'Ongeza Mauzo: Chagua Boost yako'
              : 'Sell more: choose your Boost'}
          </h3>
          <p className="mt-1 text-sm text-slate-600">
            {sw
              ? 'Wakilipia, Biashara yako itaonekana juu kwenye utafutaji wa Merchant sokoni.'
              : 'Once paid, your Merchant listing ranks higher in marketplace discovery.'}
          </p>
        </div>
        {activeSponsorships.length > 0 && (
          <span className="rounded-full border border-emerald-300 bg-white px-3 py-1 text-xs font-semibold text-emerald-800">
            {sw ? 'Boost hai' : 'Boost active'}
          </span>
        )}
      </div>

      {notice && (
        <p role="status" className="rounded-lg bg-white p-3 text-sm text-slate-700">
          {notice}
        </p>
      )}

      {['SUPPLIER', 'WHOLESALER'].includes(role) && (
        <p className="text-xs text-slate-500">
          {sw ? 'Ada ya huduma iliyokusanywa' : 'Accrued service fee'}:{' '}
          <strong>{tzs(data.accruedTotalTzs)}</strong>
        </p>
      )}

      {activeSponsorships.length > 0 && (
        <div className="rounded-lg border border-emerald-200 bg-white p-3 text-xs text-emerald-900">
          {activeSponsorships.map((sponsor) => (
            <p key={sponsor.id}>
              {sponsor.tierCode} · {sponsor.status} ·{' '}
              {new Date(sponsor.expiresAt).toLocaleString()} · ×{sponsor.boostMultiplier}
            </p>
          ))}
        </div>
      )}

      {activePlans.length === 0 ? (
        <p role="status" className="text-sm text-slate-600">
          {sw
            ? 'Admin bado hajaandaa kifurushi cha Boost. Tafadhali subiri.'
            : 'No Boost plans have been prepared by Admin yet. Please check back.'}
        </p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            {activePlans.map((plan) => (
              <button
                key={plan.id}
                type="button"
                aria-pressed={checkoutPlan?.id === plan.id}
                className={`rounded-xl border p-3 text-left transition-colors ${
                  checkoutPlan?.id === plan.id
                    ? 'border-emerald-600 bg-emerald-50 shadow-sm'
                    : 'border-slate-200 bg-white hover:border-emerald-300'
                }`}
                onClick={() => {
                  setSelectedPlanId(plan.id);
                  setNotice('');
                }}
              >
                <p className="font-semibold text-slate-900">{plan.name}</p>
                {plan.description && (
                  <p className="mt-0.5 text-xs text-slate-600">{plan.description}</p>
                )}
                <p className="mt-2 text-lg font-bold text-emerald-800">
                  {tzs(plan.priceTzs)}
                </p>
                <p className="text-[11px] text-slate-500">
                  {sw
                    ? `${plan.durationDays} siku ·Boost ×${plan.boostMultiplier}`
                    : `${plan.durationDays} day(s) · Boost ×${plan.boostMultiplier}`}
                </p>
              </button>
            ))}
          </div>

          {checkoutPlan && (
            <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
              <h4 className="text-sm font-bold text-slate-900">
                {sw ? 'Lipa na uwe Sponsored' : 'Pay and become Sponsored'}
              </h4>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-sm">
                  {sw ? 'Mtandao' : 'Network'}
                  <select
                    className={growthInput}
                    value={network}
                    onChange={(event) => setNetwork(event.target.value)}
                  >
                    {NETWORKS.map((item) => (
                      <option key={item.code} value={item.code}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-sm">
                  {sw ? 'Namba ya Malipo (+255…)' : 'Payer phone (+255…)'}
                  <input
                    className={growthInput}
                    inputMode="tel"
                    required
                    value={payerPhone}
                    onChange={(event) => setPayerPhone(event.target.value)}
                    placeholder="+255712345678"
                  />
                </label>
              </div>
              <p className="text-sm text-slate-600">
                <strong>{checkoutPlan.name}</strong> ·{' '}
                {isPlanWeekly(checkoutPlan)
                  ? sw ? 'Kifurushi cha wiki' : 'Weekly plan'
                  : sw ? 'Kifurushi cha siku' : 'Daily plan'}{' '}
                · <strong>{tzs(checkoutPlan.priceTzs)}</strong>
              </p>
              <button
                type="button"
                className={growthButton}
                disabled={Boolean(busyPlanId) || !validPhone(payerPhone)}
                onClick={() => void sponsor(checkoutPlan)}
              >
                {busyPlanId === checkoutPlan.id
                  ? sw ? 'Inatuma…' : 'Sending…'
                  : sw ? 'Lipa na Sponsor' : 'Pay & Sponsor'}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
