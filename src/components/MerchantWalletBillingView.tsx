import { useEffect, useState } from 'react';
import type { Locale } from '../data/i18n';
import { SokoApiClient } from '../services/sokoApiClient';
import { normalizeTzPhoneE164 } from '../types/auth';
import {
  growthButton,
  growthCard,
  growthError,
  growthInput,
  tzs,
  type WalletSummary,
  type WalletTransaction,
} from './growth-shared';

const PRESETS = ['5000', '10000', '25000', '50000'];
const NETWORKS = [
  { code: 'MPESA', label: 'M-Pesa' },
  { code: 'MIXX', label: 'Mixx by Yas' },
  { code: 'AIRTEL', label: 'Airtel Money' },
  { code: 'HALOPESA', label: 'Halopesa' },
] as const;

type SheetPurpose =
  | 'WALLET_TOPUP'
  | 'SETTLE_UNBILLED_FEES'
  | 'SETTLE_WEEKLY_FEES'
  | 'PAY_SINGLE_ORDER_FEE';

type SheetOptions = {
  orderId?: string;
  partySide?: string;
  billingWeekKey?: string;
  amountTzs?: string;
};

type CheckoutResponse = {
  transaction: WalletTransaction;
  provider: {
    mode: string;
    status: string;
    instruction?: string;
    providerRef?: string | null;
  };
};

function breakdown(baseTzs: string, passThrough: boolean, bps: number) {
  const base = BigInt(baseTzs || '0');
  if (!passThrough || bps <= 0) {
    return { base, gatewayFee: 0n, total: base };
  }
  const denominator = BigInt(10000 - Math.min(Math.max(bps, 0), 9999));
  const total = (base * 10000n + denominator - 1n) / denominator;
  return { base, gatewayFee: total - base, total };
}

function txTypeLabel(type: WalletTransaction['txType'], sw: boolean) {
  const labels: Record<WalletTransaction['txType'], [string, string]> = {
    TOP_UP: ['Jaza Salio', 'Wallet top-up'],
    FEE_DEDUCTION: ['Katoni/Kreti zilizolipwa', 'Auto fee deduction'],
    FEE_AUTO_DEDUCTION: ['Ada iliyokatwa moja kwa moja', 'Auto service fee'],
    FEE_INSTANT_PAY: ['Ada ya oda moja (Evpay)', 'Instant single-order fee'],
    FEE_SETTLEMENT: ['Bili ya Huduma', 'Service bill settlement'],
    FEE_WEEKLY_SETTLEMENT: ['Bili ya wiki (Evpay)', 'Weekly fee settlement'],
    SPONSORED_BOOST: ['Boost Sokoni', 'Sponsored Boost'],
    ADMIN_CREDIT: ['Salio la Bonus', 'Admin credit'],
  };
  return sw ? labels[type][0] : labels[type][1];
}

export function MerchantWalletBillingView({
  locale,
  role,
  phone,
}: {
  locale: Locale;
  role: string;
  phone?: string;
}) {
  const sw = locale === 'sw';
  const [summary, setSummary] = useState<WalletSummary>();
  const [sheet, setSheet] = useState<SheetPurpose | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [selectedPartySide, setSelectedPartySide] = useState<string | null>(null);
  const [selectedWeekKey, setSelectedWeekKey] = useState<string | null>(null);
  const [amountTzs, setAmountTzs] = useState('5000');
  const [network, setNetwork] = useState<string>('MPESA');
  const [payerPhone, setPayerPhone] = useState(
    phone ? normalizeTzPhoneE164(phone) : '',
  );
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    const data = await SokoApiClient.get<WalletSummary>('/merchant/wallet/summary');
    setSummary(data);
  }

  useEffect(() => {
    void load().catch((error: unknown) => setNotice(growthError(error)));
  }, []);

  if (!['SUPPLIER', 'WHOLESALER'].includes(role)) return null;

  const config = summary?.config;
  const threshold = BigInt(config?.minPaymentThresholdTzs ?? '1000');
  const unbilled = BigInt(summary?.unbilledFeesTzs ?? '0');
  const canSettle = Boolean(
    summary && summary.isApplicableToMe && unbilled >= threshold && config?.isEnabled,
  );
  const amounts = breakdown(
    amountTzs,
    Boolean(config?.passThroughGatewayFee),
    Number(config?.gatewayFeeBps ?? 0),
  );

  function openSheet(purpose: SheetPurpose, options: SheetOptions = {}) {
    setNotice('');
    setSheet(purpose);
    setSelectedOrderId(options.orderId ?? null);
    setSelectedPartySide(options.partySide ?? null);
    setSelectedWeekKey(options.billingWeekKey ?? null);
    setAmountTzs(options.amountTzs ?? (purpose === 'SETTLE_UNBILLED_FEES' ? unbilled.toString() : '5000'));
  }

  async function pay() {
    if (!sheet) return;
    setBusy(true);
    setNotice('');
    try {
      const phoneE164 = normalizeTzPhoneE164(payerPhone);
      const payload: Record<string, string> = {
        purpose: sheet,
        baseAmountTzs: amountTzs,
        mnoNetwork: network,
        payerPhoneE164: phoneE164,
      };
      if (sheet === 'PAY_SINGLE_ORDER_FEE' && selectedOrderId) {
        payload.orderId = selectedOrderId;
        if (selectedPartySide) payload.partySide = selectedPartySide;
      }
      if (sheet === 'SETTLE_WEEKLY_FEES' && selectedWeekKey) {
        payload.billingWeekKey = selectedWeekKey;
      }
      const result = await SokoApiClient.post<CheckoutResponse>(
        '/merchant/wallet/evpay-checkout',
        payload,
      );
      const providerNote =
        result.provider.instruction ??
        (result.provider.providerRef ? `Ref: ${result.provider.providerRef}` : '');
      setNotice(
        `${sw ? 'Ombi la malipo limetumwa. Subiri uthibitisho wa Evpay.' : 'Payment request sent. Awaiting Evpay confirmation.'} ${providerNote}`.trim(),
      );
      setSheet(null);
      await load();
    } catch (error) {
      setNotice(growthError(error));
    } finally {
      setBusy(false);
    }
  }

  const sheetTitle: Record<SheetPurpose, [string, string]> = {
    WALLET_TOPUP: [sw ? 'Jaza Salio' : 'Top Up Wallet', sw ? 'Jaza Salio' : 'Top Up Wallet'],
    SETTLE_UNBILLED_FEES: [sw ? 'Lipa Bili ya Huduma' : 'Settle Service Bill', sw ? 'Bili yote' : 'All unbilled fees'],
    SETTLE_WEEKLY_FEES: [sw ? 'Lipa Bili ya Wiki' : 'Settle Weekly Fees', selectedWeekKey ?? ''],
    PAY_SINGLE_ORDER_FEE: [sw ? 'Lipa Ada ya Oda' : 'Pay Single-Order Fee', selectedOrderId ?? ''],
  };

  return (
    <section className={growthCard}>
      <h3 className="font-bold">
        {sw ? 'Akaunti ya Huduma ya SokoKuu' : 'SokoKuu Service Wallet'}
      </h3>
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}
      {summary && !config?.isEnabled && (
        <p role="status" className="rounded-lg bg-slate-100 p-3 text-sm text-slate-700">
          {sw
            ? 'Ada za huduma zimezimwa na Super Admin. Salio la wallet linaonekana hapa, lakini deni jipya la ada halitaongezeka mpaka huduma iwashwe.'
            : 'Service fees are disabled by the Super Admin. Your wallet is shown here, but no new service-fee bill will accrue until billing is enabled.'}
        </p>
      )}
      {summary && config?.isEnabled && !summary.isApplicableToMe && (
        <p role="status" className="rounded-lg bg-slate-100 p-3 text-sm text-slate-700">
          {sw
            ? 'Ada za huduma zipo hai, lakini hazijachaguliwa kwa aina ya akaunti yako kwenye mpangilio wa sasa wa Admin.'
            : 'Service fees are enabled, but the current Admin billing mode does not target your account role.'}
        </p>
      )}
      {!summary ? (
        <p role="status">{sw ? 'Inapakia salio…' : 'Loading wallet…'}</p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl bg-emerald-50 p-4">
              <p className="text-xs text-emerald-800">
                {sw ? 'Salio la Akaunti (Wallet Balance)' : 'Wallet Balance'}
              </p>
              <p className="text-2xl font-bold text-emerald-900">
                {tzs(summary.serviceWalletBalanceTzs)}
              </p>
            </div>
            <div className="rounded-xl bg-amber-50 p-4">
              <p className="text-xs text-amber-800">
                {sw ? 'Bili Inayosubiri (Unbilled Fees)' : 'Unbilled Fees'}
              </p>
              <p className="text-2xl font-bold text-amber-900">
                {tzs(summary.unbilledFeesTzs)}
              </p>
              <p className="text-xs">
                {summary.unbilledOrderCount}{' '}
                {sw ? 'maingizo ya katoni/kreti' : 'carton/crate fee entries'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-3">
            <button className={growthButton} onClick={() => openSheet('WALLET_TOPUP')}>
              + {sw ? 'Jaza Salio' : 'Top Up Wallet'}
            </button>
            <button
              className={growthButton}
              disabled={!canSettle}
              onClick={() => openSheet('SETTLE_UNBILLED_FEES')}
            >
              {sw ? 'Lipa Bili ya Huduma' : 'Settle Service Bill'}
            </button>
            {!canSettle && (
              <p className="text-xs text-slate-500">
                {sw
                  ? `Bili inafikia angalau ${tzs(config?.minPaymentThresholdTzs)}. `
                  : `Bill must reach at least ${tzs(config?.minPaymentThresholdTzs)}. `}
                {!config?.isEnabled &&
                  (sw ? 'Ada zimezimwa na Admin.' : 'Service fees are disabled by Admin.')}
              </p>
            )}
          </div>

          {summary.weeklyBreakdown && summary.weeklyBreakdown.length > 0 && (
            <div>
              <h4 className="font-semibold">
                {sw ? 'Bili kwa Wiki (ISO Week)' : 'Weekly Breakdown (ISO Week)'}
              </h4>
              <div className="overflow-auto rounded-xl border border-slate-200">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr>
                      <th>{sw ? 'Wiki' : 'Week'}</th>
                      <th>{sw ? 'Vitengo' : 'Units'}</th>
                      <th>TZS</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {summary.weeklyBreakdown.map((week) => (
                      <tr key={week.billingWeekKey}>
                        <td>{week.billingWeekKey}</td>
                        <td>{week.eligibleUnitCount}</td>
                        <td>{tzs(week.totalFeeTzs)}</td>
                        <td>
                          <button
                            type="button"
                            className="text-xs font-semibold text-emerald-700 disabled:opacity-50"
                            disabled={
                              !config?.isEnabled ||
                              BigInt(week.totalFeeTzs) < threshold
                            }
                            onClick={() =>
                              openSheet('SETTLE_WEEKLY_FEES', {
                                billingWeekKey: week.billingWeekKey,
                                amountTzs: week.totalFeeTzs,
                              })
                            }
                          >
                            {sw ? 'Lipa wiki hii' : 'Pay this week'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {summary.recentUnbilledOrders && summary.recentUnbilledOrders.length > 0 && (
            <div>
              <h4 className="font-semibold">
                {sw ? 'Ada za Oda Zilizokamilika' : 'Recent Unbilled Order Fees'}
              </h4>
              <div className="divide-y rounded-xl border border-slate-200">
                {summary.recentUnbilledOrders.slice(0, 8).map((entry) => (
                  <div
                    key={`${entry.orderId}-${entry.partySide}`}
                    className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm"
                  >
                    <div>
                      <p className="font-semibold">
                        {entry.order?.orderRef ?? entry.orderId} ·{' '}
                        {entry.partySide === 'SELLER'
                          ? sw ? 'Muuzaji' : 'Seller'
                          : sw ? 'Mnunuzi' : 'Buyer'}
                      </p>
                      <p className="text-xs text-slate-500">
                        {entry.billingWeekKey} · {entry.eligibleUnitCount}{' '}
                        {sw ? 'vitengo' : 'units'}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span>{tzs(entry.totalFeeTzs)}</span>
                      <button
                        type="button"
                        className="text-xs font-semibold text-emerald-700 disabled:opacity-50"
                        disabled={!config?.isEnabled}
                        onClick={() =>
                          openSheet('PAY_SINGLE_ORDER_FEE', {
                            orderId: entry.orderId,
                            partySide: entry.partySide,
                            amountTzs: entry.totalFeeTzs,
                          })
                        }
                      >
                        {sw ? 'Lipa sasa' : 'Pay now'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {sheet === 'WALLET_TOPUP' && (
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`rounded-full border px-3 py-1 text-sm ${
                    amountTzs === preset
                      ? 'border-emerald-700 bg-emerald-50 font-semibold text-emerald-800'
                      : 'border-slate-300'
                  }`}
                  onClick={() => setAmountTzs(preset)}
                >
                  {tzs(preset)}
                </button>
              ))}
            </div>
          )}

          {sheet && (
            <div className="rounded-xl border border-emerald-200 bg-white p-4 space-y-3">
              <h4 className="font-semibold">
                {sheetTitle[sheet][0]} · {sheetTitle[sheet][1]}
              </h4>
              <label className="block">
                {sw ? 'Mtandao' : 'Network'}
                <select
                  className={growthInput}
                  value={network}
                  onChange={(e) => setNetwork(e.target.value)}
                >
                  {NETWORKS.map((item) => (
                    <option key={item.code} value={item.code}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                {sw ? 'Namba ya Malipo (+255…)' : 'Payer phone (+255…)'}
                <input
                  className={growthInput}
                  inputMode="tel"
                  required
                  value={payerPhone}
                  onChange={(e) => setPayerPhone(e.target.value)}
                  placeholder="+255712345678"
                />
              </label>
              <div className="rounded-lg bg-slate-50 p-3 text-sm">
                <p>
                  <span>{sw ? 'Ada ya SokoKuu' : 'SokoKuu service fee'}</span>:{' '}
                  <strong>{tzs(amounts.base.toString())}</strong>
                </p>
                <p>
                  <span>{sw ? 'Gharama ya Mtandao' : 'MNO gateway fee'}</span>:{' '}
                  <strong>{tzs(amounts.gatewayFee.toString())}</strong>
                </p>
                <p className="font-bold">
                  <span>{sw ? 'Jumla itakayotozwa' : 'Total to charge'}</span>:{' '}
                  {tzs(amounts.total.toString())}
                </p>
              </div>
              <button
                className={growthButton}
                disabled={
                  busy || !/^(\+255|0)[67]\d{8}$/.test(payerPhone.replace(/[\s\-()]/g, ''))
                }
                onClick={() => void pay()}
              >
                {busy
                  ? sw ? 'Inatuma…' : 'Sending…'
                  : sw ? 'Tuma Ombi la Malipo' : 'Pay Now'}
              </button>
              <button
                type="button"
                className="text-xs text-slate-500"
                onClick={() => setSheet(null)}
              >
                {sw ? 'Ghairi' : 'Cancel'}
              </button>
            </div>
          )}

          <div>
            <h4 className="font-semibold">
              {sw ? 'Historia ya Malipo' : 'Transaction History'}
            </h4>
            <div className="divide-y rounded-xl border border-slate-200">
              {summary.transactions.map((tx) => (
                <div
                  key={tx.id}
                  className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm"
                >
                  <div>
                    <p className="font-semibold">{txTypeLabel(tx.txType, sw)}</p>
                    <p className="text-xs text-slate-500">
                      {tx.txRef} · {new Date(tx.createdAt).toLocaleString()}
                    </p>
                  </div>
                  <div className="text-right">
                    <p>{tzs(tx.totalChargedTzs)}</p>
                    <p className="text-xs text-slate-500">
                      {tx.status}
                      {tx.gatewayFeeTzs !== '0'
                        ? ` · MNO ${tzs(tx.gatewayFeeTzs)}`
                        : ''}
                    </p>
                  </div>
                </div>
              ))}
              {!summary.transactions.length && (
                <p className="p-3 text-sm text-slate-500">
                  {sw ? 'Hakuna malipo bado.' : 'No transactions yet.'}
                </p>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
