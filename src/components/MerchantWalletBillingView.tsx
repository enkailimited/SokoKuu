import { useEffect, useState } from 'react';
import type { Locale } from '../data/i18n';
import { SokoApiClient } from '../services/sokoApiClient';
import { normalizeTzPhoneE164 } from '../types/auth';
import { growthButton, growthCard, growthError, growthInput, tzs, type WalletSummary, type WalletTransaction } from './growth-shared';

const PRESETS = ['5000', '10000', '25000', '50000'];
const NETWORKS = [
  { code: 'MPESA', label: 'M-Pesa' },
  { code: 'MIXX', label: 'Mixx by Yas' },
  { code: 'AIRTEL', label: 'Airtel Money' },
  { code: 'HALOPESA', label: 'Halopesa' },
] as const;

type SheetPurpose = 'WALLET_TOPUP' | 'SETTLE_UNBILLED_FEES';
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
    FEE_SETTLEMENT: ['Bili ya Huduma', 'Service bill settlement'],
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
  const canSettle = Boolean(summary && unbilled >= threshold && config?.isEnabled);
  const amounts = breakdown(amountTzs, Boolean(config?.passThroughGatewayFee), Number(config?.gatewayFeeBps ?? 0));

  function openSheet(purpose: SheetPurpose) {
    setNotice('');
    setSheet(purpose);
    if (purpose === 'SETTLE_UNBILLED_FEES') {
      setAmountTzs(unbilled.toString());
    } else {
      setAmountTzs('5000');
    }
  }

  async function pay() {
    if (!sheet) return;
    setBusy(true);
    setNotice('');
    try {
      const phoneE164 = normalizeTzPhoneE164(payerPhone);
      const result = await SokoApiClient.post<CheckoutResponse>('/merchant/wallet/evpay-checkout', {
        purpose: sheet,
        baseAmountTzs: amountTzs,
        mnoNetwork: network,
        payerPhoneE164: phoneE164,
      });
      const providerNote = result.provider.instruction ??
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

  return (
    <section className={growthCard}>
      <h3 className="font-bold">{sw ? 'Akaunti ya Huduma ya SokoKuu' : 'SokoKuu Service Wallet'}</h3>
      {notice && <p role="status" className="text-sm">{notice}</p>}
      {!summary ? (
        <p role="status">{sw ? 'Inapakia salio…' : 'Loading wallet…'}</p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl bg-emerald-50 p-4">
              <p className="text-xs text-emerald-800">{sw ? 'Salio la Akaunti (Wallet Balance)' : 'Wallet Balance'}</p>
              <p className="text-2xl font-bold text-emerald-900">{tzs(summary.serviceWalletBalanceTzs)}</p>
            </div>
            <div className="rounded-xl bg-amber-50 p-4">
              <p className="text-xs text-amber-800">{sw ? 'Bili Inayosubiri (Unbilled Fees)' : 'Unbilled Fees'}</p>
              <p className="text-2xl font-bold text-amber-900">{tzs(summary.unbilledFeesTzs)}</p>
              <p className="text-xs">{summary.unbilledOrderCount} {sw ? 'Katoni/Kreti zilizokamilika' : 'completed cartons/crates'}</p>
            </div>
          </div>

          <div className="flex flex-wrap gap-3">
            <button className={growthButton} onClick={() => openSheet('WALLET_TOPUP')}>+ {sw ? 'Jaza Salio' : 'Top Up Wallet'}</button>
            <button className={growthButton} disabled={!canSettle} onClick={() => openSheet('SETTLE_UNBILLED_FEES')}>
              {sw ? 'Lipa Bili ya Huduma' : 'Settle Service Bill'}
            </button>
            {!canSettle && <p className="text-xs text-slate-500">
              {sw ? `Bili inafikia angalau ${tzs(config?.minPaymentThresholdTzs)}. ` : `Bill must reach at least ${tzs(config?.minPaymentThresholdTzs)}. `}
              {!config?.isEnabled && (sw ? 'Ada zimezimwa na Admin.' : 'Service fees are disabled by Admin.')}
            </p>}
          </div>

          {sheet === 'WALLET_TOPUP' && (
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`rounded-full border px-3 py-1 text-sm ${amountTzs === preset ? 'border-emerald-700 bg-emerald-50 font-semibold text-emerald-800' : 'border-slate-300'}`}
                  onClick={() => setAmountTzs(preset)}
                >
                  {tzs(preset)}
                </button>
              ))}
            </div>
          )}

          {sheet && (
            <div className="rounded-xl border border-emerald-200 bg-white p-4 space-y-3">
              <h4 className="font-semibold">{sw ? 'Lipa kwa Evpay (MNO)' : 'Pay with Evpay (MNO)'}</h4>
              <label className="block">{sw ? 'Mtandao' : 'Network'}
                <select className={growthInput} value={network} onChange={(e) => setNetwork(e.target.value)}>
                  {NETWORKS.map((item) => <option key={item.code} value={item.code}>{item.label}</option>)}
                </select>
              </label>
              <label className="block">{sw ? 'Namba ya Malipo (+255…)' : 'Payer phone (+255…)'}
                <input className={growthInput} inputMode="tel" required value={payerPhone} onChange={(e) => setPayerPhone(e.target.value)} placeholder="+255712345678" />
              </label>
              <div className="rounded-lg bg-slate-50 p-3 text-sm">
                <p><span>{sw ? 'Ada ya SokoKuu' : 'SokoKuu service fee'}</span>: <strong>{tzs(amounts.base.toString())}</strong></p>
                <p><span>{sw ? 'Gharama ya Mtandao' : 'MNO gateway fee'}</span>: <strong>{tzs(amounts.gatewayFee.toString())}</strong></p>
                <p className="font-bold"><span>{sw ? 'Jumla itakayotozwa' : 'Total to charge'}</span>: {tzs(amounts.total.toString())}</p>
              </div>
              <button className={growthButton} disabled={busy || !/^(\+255|0)[67]\d{8}$/.test(payerPhone.replace(/[\s\-()]/g, ''))} onClick={() => void pay()}>
                {busy ? (sw ? 'Inatuma…' : 'Sending…') : (sw ? 'Tuma Ombi la Malipo' : 'Pay Now')}
              </button>
              <button type="button" className="text-xs text-slate-500" onClick={() => setSheet(null)}>{sw ? 'Ghairi' : 'Cancel'}</button>
            </div>
          )}

          <div>
            <h4 className="font-semibold">{sw ? 'Historia ya Malipo' : 'Transaction History'}</h4>
            <div className="divide-y rounded-xl border border-slate-200">
              {summary.transactions.map((tx) => (
                <div key={tx.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                  <div>
                    <p className="font-semibold">{txTypeLabel(tx.txType, sw)}</p>
                    <p className="text-xs text-slate-500">{tx.txRef} · {new Date(tx.createdAt).toLocaleString()}</p>
                  </div>
                  <div className="text-right">
                    <p>{tzs(tx.totalChargedTzs)}</p>
                    <p className="text-xs text-slate-500">{tx.status}{tx.gatewayFeeTzs !== '0' ? ` · MNO ${tzs(tx.gatewayFeeTzs)}` : ''}</p>
                  </div>
                </div>
              ))}
              {!summary.transactions.length && <p className="p-3 text-sm text-slate-500">{sw ? 'Hakuna malipo bado.' : 'No transactions yet.'}</p>}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
