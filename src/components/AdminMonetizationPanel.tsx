import { useEffect, useState } from 'react';
import { SokoApiClient } from '../services/sokoApiClient';
import type { Locale } from '../data/i18n';
import {
  BoostConfig,
  FeeConfig,
  growthButton as button,
  growthCard as card,
  growthError,
  growthInput as input,
} from './growth-shared';

export function AdminMonetizationPanel({ locale = 'sw' }: { locale?: Locale }) {
  const sw = locale === 'sw';
  const [fee, setFee] = useState<FeeConfig>();
  const [boost, setBoost] = useState<BoostConfig>();
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState('');

  async function load() {
    const [feeResponse, boostResponse] = await Promise.all([
      SokoApiClient.get<{ config: FeeConfig }>('/admin/monetization/service-fees'),
      SokoApiClient.get<{ config: BoostConfig }>('/admin/monetization/search-boost'),
    ]);
    setFee(feeResponse.config);
    setBoost(boostResponse.config);
  }

  useEffect(() => {
    void load().catch((error: unknown) => setNotice(growthError(error)));
  }, []);

  async function run(key: string, task: () => Promise<unknown>) {
    setBusy((current) => ({ ...current, [key]: true }));
    setNotice('');
    try {
      await task();
      await load();
      setNotice(sw ? 'Imehifadhiwa.' : 'Saved.');
    } catch (error) {
      setNotice(growthError(error));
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
          void run('fees', () => SokoApiClient.patch('/admin/monetization/service-fees', {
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
          }));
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
          <label className="flex gap-3">
            <input
              type="checkbox"
              role="switch"
              checked={fee.isSellerFeeEnabled ?? true}
              onChange={(event) => setFee({ ...fee, isSellerFeeEnabled: event.target.checked })}
            />
            {sw ? 'Ada kwa Muuzaji (Supplier)' : 'Seller fee (Supplier)'}
          </label>
          <label className="flex gap-3">
            <input
              type="checkbox"
              role="switch"
              checked={fee.isBuyerFeeEnabled ?? false}
              onChange={(event) => setFee({ ...fee, isBuyerFeeEnabled: event.target.checked })}
            />
            {sw ? 'Ada kwa Mnunuzi (Wholesaler)' : 'Buyer fee (Wholesaler)'}
          </label>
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
        <button
          className={button}
          disabled={busy.fees || !fee.applicableRoles.length || !fee.eligibleUnitCodes.length}
        >
          {busy.fees ? (sw ? 'Inahifadhi…' : 'Saving…') : sw ? 'Hifadhi' : 'Save'}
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
                ? index ? 'Bei ya wiki (TZS)' : 'Bei ya siku (TZS)'
                : index ? 'Weekly price (TZS)' : 'Daily price (TZS)'}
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
                    'Nguvu ya siku',
                    'Nguvu ya wiki',
                  ]
                : [
                    'Order performance weight',
                    'Proximity weight',
                    'Sponsored weight',
                    'Daily multiplier',
                    'Weekly multiplier',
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
        <button className={button} disabled={busy.boost}>
          {busy.boost ? (sw ? 'Inahifadhi…' : 'Saving…') : sw ? 'Hifadhi' : 'Save'}
        </button>
      </form>
    </div>
  );
}
