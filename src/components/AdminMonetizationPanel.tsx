import { useCallback, useEffect, useState } from 'react';
import { SokoApiClient } from '../services/sokoApiClient';
import type { Locale } from '../data/i18n';
import {
  BoostConfig,
  FeeConfig,
  growthButton as button,
  growthCard as card,
  growthError,
  growthInput as input,
  SponsorshipPlan,
} from './growth-shared';

type PlanDraft = {
  planId: string;
  code: string;
  name: string;
  description: string;
  durationDays: number;
  priceTzs: string;
  boostMultiplier: number;
  isActive: boolean;
  sortOrder: number;
};

const EMPTY_PLAN_DRAFT: PlanDraft = {
  planId: '',
  code: '',
  name: '',
  description: '',
  durationDays: 1,
  priceTzs: '2000',
  boostMultiplier: 2,
  isActive: true,
  sortOrder: 0,
};

function toPlanDraft(plan: SponsorshipPlan): PlanDraft {
  return {
    planId: plan.id,
    code: plan.code,
    name: plan.name,
    description: plan.description ?? '',
    durationDays: plan.durationDays,
    priceTzs: plan.priceTzs,
    boostMultiplier: plan.boostMultiplier,
    isActive: plan.isActive,
    sortOrder: plan.sortOrder,
  };
}

export function AdminMonetizationPanel({ locale = 'sw' }: { locale?: Locale }) {
  const sw = locale === 'sw';
  const [fee, setFee] = useState<FeeConfig>();
  const [boost, setBoost] = useState<BoostConfig>();
  const [plans, setPlans] = useState<SponsorshipPlan[]>([]);
  const [planDraft, setPlanDraft] = useState<PlanDraft>(EMPTY_PLAN_DRAFT);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState('');
  const [feeConfirmationOpen, setFeeConfirmationOpen] = useState(false);

  const load = useCallback(async () => {
    const [feeResponse, boostResponse, planResponse] = await Promise.all([
      SokoApiClient.get<{ config: FeeConfig }>('/admin/monetization/service-fees'),
      SokoApiClient.get<{ config: BoostConfig }>('/admin/monetization/search-boost'),
      SokoApiClient.get<SponsorshipPlan[]>('/admin/monetization/sponsorship-plans'),
    ]);
    setFee(feeResponse.config);
    setBoost(boostResponse.config);
    setPlans(planResponse);
  }, []);

  useEffect(() => {
    void load().catch((error: unknown) => setNotice(growthError(error)));
  }, [load]);

  async function run(key: string, task: () => Promise<unknown>) {
    setBusy((current) => ({ ...current, [key]: true }));
    setNotice('');
    try {
      await task();
      await load();
      setNotice(sw ? 'Imehifadhiwa.' : 'Saved.');
      return true;
    } catch (error) {
      setNotice(growthError(error));
      return false;
    } finally {
      setBusy((current) => ({ ...current, [key]: false }));
    }
  }

  const billingMode = !fee
    ? 'NONE'
    : fee.isBuyerFeeEnabled
      ? fee.isSellerFeeEnabled !== false ? 'DOUBLE' : 'BUYER'
      : fee.isSellerFeeEnabled !== false ? 'SELLER' : 'NONE';

  function setBillingMode(mode: 'SELLER' | 'BUYER' | 'DOUBLE') {
    setFee((current) => current
      ? {
          ...current,
          isSellerFeeEnabled: mode !== 'BUYER',
          isBuyerFeeEnabled: mode !== 'SELLER',
        }
      : current);
  }

  function feePayload() {
    if (!fee) return {};
    return {
      isEnabled: fee.isEnabled,
      isSellerFeeEnabled: fee.isSellerFeeEnabled ?? true,
      isBuyerFeeEnabled: fee.isBuyerFeeEnabled ?? false,
      feePerUnitTzs: fee.feePerUnitTzs,
      sellerFeePerUnitTzs: fee.sellerFeePerUnitTzs ?? fee.feePerUnitTzs,
      buyerFeePerUnitTzs: fee.buyerFeePerUnitTzs ?? fee.feePerUnitTzs,
      minPaymentThresholdTzs: fee.minPaymentThresholdTzs,
      passThroughGatewayFee: fee.passThroughGatewayFee,
      gatewayFeeBps: fee.gatewayFeeBps,
      applicableRoles: fee.applicableRoles,
      sellerTargetRoles: fee.sellerTargetRoles ?? ['SUPPLIER'],
      buyerTargetRoles: fee.buyerTargetRoles ?? ['WHOLESALER'],
      eligibleUnitCodes: fee.eligibleUnitCodes,
    };
  }

  function saveFees() {
    void run('fees', () => SokoApiClient.patch(
      '/admin/monetization/service-fees',
      feePayload(),
    ));
  }

  function planPayload() {
    return {
      code: planDraft.code.trim(),
      name: planDraft.name.trim(),
      description: planDraft.description.trim() || undefined,
      durationDays: planDraft.durationDays,
      priceTzs: planDraft.priceTzs,
      boostMultiplier: planDraft.boostMultiplier,
      isActive: planDraft.isActive,
      sortOrder: planDraft.sortOrder,
    };
  }

  if (!fee || !boost) {
    return (
      <div className={card}>
        <p role="status">{notice || (sw ? 'Inapakia…' : 'Loading…')}</p>
        <button type="button" onClick={() => void load().catch((error: unknown) => setNotice(growthError(error)))}>
          ↻ {sw ? 'Jaribu tena' : 'Retry'}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <h2 className="text-xl font-bold">
        {sw ? 'Mipangilio ya Ada & Ranking' : 'Fee & Ranking Settings'}
      </h2>
      {notice && <p role="status">{notice}</p>}

      <form
        className={card}
        onSubmit={(event) => {
          event.preventDefault();
          if (fee.isEnabled) setFeeConfirmationOpen(true);
          else saveFees();
        }}
      >
        <h3 className="font-bold">{sw ? 'Ada ya Katoni / Kreti' : 'Carton / Crate service fees'}</h3>
        <label className="flex gap-3">
          <input
            type="checkbox"
            role="switch"
            checked={fee.isEnabled}
            onChange={(event) => setFee({ ...fee, isEnabled: event.target.checked })}
          />
          {sw ? 'Washa / Zima Makato ya Huduma' : 'Enable / Disable service fees'}
        </label>

        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">
            {sw ? 'Njia ya Malipo (gusa mara moja)' : 'Billing mode (one tap)'}
          </legend>
          <div className="flex flex-wrap gap-2">
            {([
              ['SELLER', sw ? 'Muuzaji pekee' : 'Seller-Only'],
              ['BUYER', sw ? 'Mnunuzi pekee' : 'Buyer-Only'],
              ['DOUBLE', sw ? 'Pande zote' : 'Double-Sided'],
            ] as const).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                aria-pressed={billingMode === mode}
                className={`rounded-lg border px-3 py-2 text-sm font-semibold ${
                  billingMode === mode
                    ? 'border-emerald-700 bg-emerald-700 text-white'
                    : 'border-slate-300 bg-white text-slate-700'
                }`}
                onClick={() => setBillingMode(mode)}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="text-xs text-slate-500">
            {sw
              ? 'Chaguo hili huweka pande zinazotozwa; bonyeza Hifadhi kutekeleza.'
              : 'This sets which sides are billed; press Save to apply.'}
          </p>
        </fieldset>

        <label className="block">
          {sw ? 'Ada kwa kipimo (TZS)' : 'Rate per unit (TZS)'}
          <input
            className={input}
            required
            inputMode="numeric"
            pattern="[0-9]{1,12}"
            value={fee.feePerUnitTzs}
            onChange={(event) => setFee({ ...fee, feePerUnitTzs: event.target.value })}
          />
        </label>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            {sw ? 'Ada ya Muuzaji / kipimo (TZS)' : 'Seller rate / unit (TZS)'}
            <input
              className={input}
              required
              inputMode="numeric"
              pattern="[0-9]{1,12}"
              value={fee.sellerFeePerUnitTzs ?? fee.feePerUnitTzs}
              onChange={(event) => setFee({ ...fee, sellerFeePerUnitTzs: event.target.value })}
            />
          </label>
          <label className="block">
            {sw ? 'Ada ya Mnunuzi / kipimo (TZS)' : 'Buyer rate / unit (TZS)'}
            <input
              className={input}
              required
              inputMode="numeric"
              pattern="[0-9]{1,12}"
              value={fee.buyerFeePerUnitTzs ?? fee.feePerUnitTzs}
              onChange={(event) => setFee({ ...fee, buyerFeePerUnitTzs: event.target.value })}
            />
          </label>
        </div>

        <label className="block">
          {sw ? 'Kima cha chini cha MNO (TZS)' : 'Minimum MNO checkout (TZS)'}
          <input
            className={input}
            required
            inputMode="numeric"
            pattern="[0-9]{1,15}"
            value={fee.minPaymentThresholdTzs}
            onChange={(event) => setFee({ ...fee, minPaymentThresholdTzs: event.target.value })}
          />
        </label>
        <label className="flex gap-3">
          <input
            type="checkbox"
            role="switch"
            checked={fee.passThroughGatewayFee}
            onChange={(event) => setFee({ ...fee, passThroughGatewayFee: event.target.checked })}
          />
          {sw ? 'Beba Gharama ya MNO +2% Kwenye Bili' : 'Pass MNO gateway fee through to the bill'}
        </label>
        <label className="block">
          {sw ? 'Asilimia ya Mtandao (bps)' : 'Gateway fee (bps)'}
          <input
            className={input}
            type="number"
            required
            min={0}
            max={9999}
            step="1"
            value={fee.gatewayFeeBps}
            onChange={(event) => setFee({ ...fee, gatewayFeeBps: Number(event.target.value) })}
          />
        </label>

        <div className="flex flex-wrap gap-4">
          {['SUPPLIER', 'WHOLESALER'].map((role) => (
            <label key={role}>
              <input
                type="checkbox"
                checked={fee.applicableRoles.includes(role)}
                onChange={(event) => setFee({
                  ...fee,
                  applicableRoles: event.target.checked
                    ? [...fee.applicableRoles, role]
                    : fee.applicableRoles.filter((item) => item !== role),
                })}
              />
              {' '}{role}
            </label>
          ))}
        </div>
        <div className="flex flex-wrap gap-4">
          {['CARTON', 'CRATE', 'DOZEN', 'PACK', 'UNIT', 'SACK_25KG', 'SACK_50KG'].map((unit) => (
            <label key={unit}>
              <input
                type="checkbox"
                checked={fee.eligibleUnitCodes.includes(unit)}
                onChange={(event) => setFee({
                  ...fee,
                  eligibleUnitCodes: event.target.checked
                    ? [...fee.eligibleUnitCodes, unit]
                    : fee.eligibleUnitCodes.filter((item) => item !== unit),
                })}
              />
              {' '}{unit}
            </label>
          ))}
        </div>

        <p className="text-sm text-slate-500">
          {sw
            ? 'Ada huhesabiwa baada ya mzigo kupokelewa tu. Takwimu za mapato ziko kwenye ukurasa wa Fedha za Jukwaa.'
            : 'Fees accrue only after delivery is completed. Revenue tracking lives on the Platform Finance page.'}
        </p>
        {feeConfirmationOpen && fee.isEnabled && (
          <aside
            role="alert"
            className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 space-y-2"
          >
            <h4 className="font-bold">
              {sw ? 'Thibitisha kuanza kukusanya ada' : 'Confirm service-fee activation'}
            </h4>
            <ul className="list-disc space-y-1 pl-5">
              <li>
                {sw
                  ? `Mode: ${billingMode === 'SELLER' ? 'Supplier / Muuzaji pekee' : billingMode === 'BUYER' ? 'Wholesaler / Mnunuzi pekee' : 'Supplier na Wholesaler (pande zote)'}.`
                  : `Mode: ${billingMode === 'SELLER' ? 'Supplier / seller only' : billingMode === 'BUYER' ? 'Wholesaler / buyer only' : 'Supplier and wholesaler (both sides)'}.`}
              </li>
              <li>
                {sw
                  ? `Ada huanza kwa oda mpya zenye ${fee.eligibleUnitCodes.join(', ')} baada ya DELIVERED; haibadilishi oda za zamani.`
                  : `Fees begin only for new DELIVERED orders with ${fee.eligibleUnitCodes.join(', ')}; past orders are unchanged.`}
              </li>
              <li>
                {sw
                  ? `Kima cha kulipa kwa MNO: TZS ${fee.minPaymentThresholdTzs}.`
                  : `Minimum MNO settlement: TZS ${fee.minPaymentThresholdTzs}.`}
              </li>
            </ul>
            <div className="flex flex-wrap gap-3 pt-1">
              <button
                type="button"
                className={button}
                disabled={busy.fees}
                onClick={() => {
                  setFeeConfirmationOpen(false);
                  saveFees();
                }}
              >
                {busy.fees ? (sw ? 'Inahifadhi…' : 'Saving…') : sw ? 'Thibitisha na Hifadhi' : 'Confirm and save'}
              </button>
              <button
                type="button"
                className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700"
                disabled={busy.fees}
                onClick={() => setFeeConfirmationOpen(false)}
              >
                {sw ? 'Rudi uhariri' : 'Review settings'}
              </button>
            </div>
          </aside>
        )}
        <button
          className={button}
          disabled={busy.fees || feeConfirmationOpen || !fee.applicableRoles.length || !fee.eligibleUnitCodes.length}
        >
          {busy.fees
            ? (sw ? 'Inahifadhi…' : 'Saving…')
            : fee.isEnabled
              ? (sw ? 'Kagua na Hifadhi' : 'Review and save')
              : (sw ? 'Hifadhi' : 'Save')}
        </button>
      </form>

      <form
        className={card}
        onSubmit={(event) => {
          event.preventDefault();
          void run('boost', () => SokoApiClient.patch('/admin/monetization/search-boost', Object.fromEntries(
            [
              'isSponsoredBoostEnabled',
              'organicVelocityWeight',
              'proximityWeight',
              'sponsoredBoostWeight',
              'dailySponsorshipPriceTzs',
              'weeklySponsorshipPriceTzs',
              'dailyBoostMultiplier',
              'weeklyBoostMultiplier',
            ].map((key) => [key, boost[key as keyof BoostConfig]]),
          )));
        }}
      >
        <h3 className="font-bold">
          {sw ? 'Kupandisha Wafanyabiashara Sokoni' : 'Merchant search ranking'}
        </h3>
        <label className="flex gap-3">
          <input
            type="checkbox"
            role="switch"
            checked={boost.isSponsoredBoostEnabled}
            onChange={(event) => setBoost({ ...boost, isSponsoredBoostEnabled: event.target.checked })}
          />
          {sw ? 'Washa / Zima Sponsored Boost' : 'Enable / Disable Sponsored Boost'}
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          {(['dailySponsorshipPriceTzs', 'weeklySponsorshipPriceTzs'] as const).map((key, index) => (
            <label key={key}>
              {sw
                ? index ? 'Bei ya kale ya wiki (TZS)' : 'Bei ya kale ya siku (TZS)'
                : index ? 'Legacy weekly price (TZS)' : 'Legacy daily price (TZS)'}
              <input
                className={input}
                required
                pattern="[0-9]{1,12}"
                inputMode="numeric"
                value={boost[key]}
                onChange={(event) => setBoost({ ...boost, [key]: event.target.value })}
              />
            </label>
          ))}
          {(['organicVelocityWeight', 'proximityWeight', 'sponsoredBoostWeight', 'dailyBoostMultiplier', 'weeklyBoostMultiplier'] as const).map((key, index) => (
            <label key={key}>
              {(sw
                ? [
                    'Uzito wa oda na huduma',
                    'Uzito wa ukaribu',
                    'Uzito wa Sponsored',
                    'Nguvu ya siku (kale)',
                    'Nguvu ya wiki (kale)',
                  ]
                : [
                    'Order performance weight',
                    'Proximity weight',
                    'Sponsored weight',
                    'Legacy daily multiplier',
                    'Legacy weekly multiplier',
                  ])[index]}
              <input
                className={input}
                type="number"
                min={index > 2 ? 1 : 0}
                max={index > 2 ? 100 : 1000}
                required
                step="1"
                value={boost[key]}
                onChange={(event) => setBoost({ ...boost, [key]: Number(event.target.value) })}
              />
            </label>
          ))}
        </div>
        <p className="text-xs text-slate-500">
          {sw
            ? 'Bei na nguvu za kale zinatumika kwa ombi la zamani. Malipo mapya ya dashboard hutumia vifurushi vilivyoandaliwa hapa chini.'
            : 'Legacy prices and multipliers remain for the older request flow. New dashboard payments use the prepared plans below.'}
        </p>
        <button className={button} disabled={busy.boost}>
          {busy.boost ? (sw ? 'Inahifadhi…' : 'Saving…') : sw ? 'Hifadhi' : 'Save'}
        </button>
      </form>

      <section className={card}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-bold">
              {sw ? 'Vifurushi vya Sponsor vilivyoandaliwa' : 'Prepared Sponsorship plans'}
            </h3>
            <p className="text-xs text-slate-500">
              {sw
                ? 'Merchant huchagua kifurushi kwenye dashboard na kulipa. Siku 7 au zaidi huhesabiwa kama wiki.'
                : 'Merchants choose a plan on their dashboard and pay. 7 days or more is treated as a weekly plan.'}
            </p>
          </div>
          <button
            type="button"
            className="text-xs font-semibold text-emerald-700"
            onClick={() => setPlanDraft(EMPTY_PLAN_DRAFT)}
          >
            + {sw ? 'Kifurushi kipya' : 'New plan'}
          </button>
        </div>

        {plans.length === 0 ? (
          <p role="status" className="text-sm text-slate-500">
            {sw ? 'Hakuna vifurushi bado.' : 'No plans yet.'}
          </p>
        ) : (
          <div className="overflow-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-3 py-2">{sw ? 'Kifurushi' : 'Plan'}</th>
                  <th className="px-3 py-2">{sw ? 'Muda' : 'Duration'}</th>
                  <th className="px-3 py-2">TZS</th>
                  <th className="px-3 py-2">Boost</th>
                  <th className="px-3 py-2">{sw ? 'Hali' : 'Status'}</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {plans.map((plan) => (
                  <tr key={plan.id} className="border-t border-slate-100">
                    <td className="px-3 py-2">
                      <p className="font-semibold text-slate-900">{plan.name}</p>
                      <p className="text-[10px] text-slate-500">{plan.code}</p>
                    </td>
                    <td className="px-3 py-2">{plan.durationDays}</td>
                    <td className="px-3 py-2">{plan.priceTzs}</td>
                    <td className="px-3 py-2">×{plan.boostMultiplier}</td>
                    <td className="px-3 py-2">
                      {plan.isActive
                        ? sw ? 'Inapatikana' : 'Active'
                        : sw ? 'Imezimwa' : 'Inactive'}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        className="font-semibold text-emerald-700"
                        onClick={() => setPlanDraft(toPlanDraft(plan))}
                      >
                        {sw ? 'Hariri' : 'Edit'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <form
          className="grid gap-3 rounded-xl border border-slate-200 p-4 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            void (async () => {
              const saved = await run('plan', async () => {
                if (planDraft.planId) {
                  await SokoApiClient.patch(
                    `/admin/monetization/sponsorship-plans/${planDraft.planId}`,
                    planPayload(),
                  );
                } else {
                  await SokoApiClient.post('/admin/monetization/sponsorship-plans', planPayload());
                }
              });
              if (saved) setPlanDraft(EMPTY_PLAN_DRAFT);
            })();
          }}
        >
          <label className="block">
            {sw ? 'Kodi (bila nafasi)' : 'Code (no spaces)'}
            <input
              className={input}
              required
              pattern="[a-zA-Z][A-Za-z0-9_]{1,31}"
              value={planDraft.code}
              onChange={(event) => setPlanDraft({ ...planDraft, code: event.target.value })}
            />
          </label>
          <label className="block">
            {sw ? 'Jina' : 'Name'}
            <input
              className={input}
              required
              maxLength={120}
              value={planDraft.name}
              onChange={(event) => setPlanDraft({ ...planDraft, name: event.target.value })}
            />
          </label>
          <label className="block sm:col-span-2">
            {sw ? 'Maelezo' : 'Description'}
            <input
              className={input}
              maxLength={240}
              value={planDraft.description}
              onChange={(event) => setPlanDraft({ ...planDraft, description: event.target.value })}
            />
          </label>
          <label className="block">
            {sw ? 'Siku' : 'Duration (days)'}
            <input
              className={input}
              type="number"
              required
              min={1}
              max={365}
              step={1}
              value={planDraft.durationDays}
              onChange={(event) =>
                setPlanDraft({ ...planDraft, durationDays: Number(event.target.value) })
              }
            />
          </label>
          <label className="block">
            {sw ? 'Bei (TZS)' : 'Price (TZS)'}
            <input
              className={input}
              required
              inputMode="numeric"
              pattern="[0-9]{1,12}"
              value={planDraft.priceTzs}
              onChange={(event) => setPlanDraft({ ...planDraft, priceTzs: event.target.value })}
            />
          </label>
          <label className="block">
            {sw ? 'Nguvu ya Boost' : 'Boost multiplier'}
            <input
              className={input}
              type="number"
              required
              min={1}
              max={100}
              step={1}
              value={planDraft.boostMultiplier}
              onChange={(event) =>
                setPlanDraft({ ...planDraft, boostMultiplier: Number(event.target.value) })
              }
            />
          </label>
          <label className="block">
            {sw ? 'Pangilio' : 'Sort order'}
            <input
              className={input}
              type="number"
              required
              min={0}
              max={9999}
              step={1}
              value={planDraft.sortOrder}
              onChange={(event) =>
                setPlanDraft({ ...planDraft, sortOrder: Number(event.target.value) })
              }
            />
          </label>
          <label className="flex items-center gap-3 sm:col-span-2">
            <input
              type="checkbox"
              role="switch"
              checked={planDraft.isActive}
              onChange={(event) => setPlanDraft({ ...planDraft, isActive: event.target.checked })}
            />
            {sw ? 'Kifurushi kinapatikana kwa Merchant' : 'Plan available to Merchants'}
          </label>
          <div className="flex flex-wrap gap-3 sm:col-span-2">
            <button className={button} disabled={busy.plan}>
              {busy.plan
                ? sw ? 'Inahifadhi…' : 'Saving…'
                : planDraft.planId
                  ? sw ? 'Hifadhi mabadiliko' : 'Save changes'
                  : sw ? 'Ongeza kifurushi' : 'Add plan'}
            </button>
            <button
              type="button"
              className="text-xs font-semibold text-slate-500"
              onClick={() => setPlanDraft(EMPTY_PLAN_DRAFT)}
            >
              {sw ? 'Futa fomu' : 'Clear form'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
