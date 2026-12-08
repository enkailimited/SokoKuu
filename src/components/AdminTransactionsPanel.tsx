import { useCallback, useEffect, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import type { Locale } from '../data/i18n';
import { SokoApiClient, isSokoNetworkError } from '../services/sokoApiClient';
import { BackendOfflineBanner, EmptyStateCard } from './DatabaseStateBanner';
import { growthCard, tzs } from './growth-shared';

type Tab = 'wallet' | 'orders' | 'logs';

interface WalletTx {
  id: string;
  businessProfileId: string;
  merchantName: string;
  merchantCode: string | null;
  txRef: string;
  txType: string;
  purpose: string;
  baseAmountTzs: string;
  gatewayFeeTzs: string;
  totalChargedTzs: string;
  mnoNetwork: string | null;
  payerPhoneE164: string | null;
  status: string;
  externalProviderRef: string | null;
  createdAt: string;
  completedAt: string | null;
}

interface ManagedOrder {
  traceId: string;
  orderRef8: string;
  merchantName: string;
  helpdeskStatus: string;
  orderStatus?: string;
  expectedTotalTzs: number;
  recordedAt: string;
}

interface FinancialLog {
  id: string;
  orderId: string | null;
  eventType: string;
  amountTzs: number;
  previousState: string | null;
  newState: string | null;
  createdAt: string;
}

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

function downloadCsv(filename: string, headers: string[], rows: unknown[][]): void {
  const lines = [headers.map(csvCell).join(','), ...rows.map((row) => row.map(csvCell).join(','))];
  const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function AdminTransactionsPanel({ locale = 'sw' }: { locale?: Locale }) {
  const sw = locale === 'sw';
  const [tab, setTab] = useState<Tab>('wallet');
  const [wallet, setWallet] = useState<{ items: WalletTx[]; total: number }>({ items: [], total: 0 });
  const [walletStatus, setWalletStatus] = useState('');
  const [walletBusinessId, setWalletBusinessId] = useState('');
  const [walletPage, setWalletPage] = useState(1);
  const [orders, setOrders] = useState<ManagedOrder[]>([]);
  const [logs, setLogs] = useState<FinancialLog[]>([]);
  const [loading, setLoading] = useState(false);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadWallet = useCallback(async () => {
    const params = new URLSearchParams({
      page: String(walletPage),
      limit: '50',
      ...(walletStatus ? { status: walletStatus } : {}),
      ...(walletBusinessId.trim() ? { businessId: walletBusinessId.trim() } : {}),
    });
    const res = await SokoApiClient.get<{ items: WalletTx[]; total: number }>(
      `/admin/finance/wallet-transactions?${params.toString()}`,
    );
    setWallet(res);
  }, [walletPage, walletStatus, walletBusinessId]);

  const loadOrders = useCallback(async () => {
    const res = await SokoApiClient.get<{ traces: ManagedOrder[] }>(
      '/admin/managed-orders?routingOutputCode=ROUTED_PLATFORM_MANAGED_HELPDESK',
    );
    setOrders(res.traces ?? []);
  }, []);

  const loadLogs = useCallback(async () => {
    const res = await SokoApiClient.get<{ logs: FinancialLog[] }>('/audit/financial-logs');
    setLogs(res.logs ?? []);
  }, []);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (tab === 'wallet') await loadWallet();
      else if (tab === 'orders') await loadOrders();
      else await loadLogs();
      setOffline(false);
    } catch (err) {
      if (isSokoNetworkError(err)) setOffline(true);
      else setError(err instanceof Error ? err.message : 'Failed to load transactions');
    } finally {
      setLoading(false);
    }
  }, [tab, loadWallet, loadOrders, loadLogs]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const tabs: Array<{ key: Tab; sw: string; en: string }> = [
    { key: 'wallet', sw: 'Miamala ya Wallet', en: 'Wallet transactions' },
    { key: 'orders', sw: 'Miamala ya Oda', en: 'Order audit' },
    { key: 'logs', sw: 'Kumbukumbu za Fedha', en: 'Financial logs' },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">{sw ? 'Miamala na Kumbukumbu' : 'Transactions & Audit'}</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {sw
              ? 'Miamala yote ya wallet, oda zinazosimamiwa, na logs za fedha — Super Admin pekee.'
              : 'All wallet payments, managed orders, and financial logs — Super Admin only.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void reload()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          {sw ? 'Onyesha upya' : 'Refresh'}
        </button>
      </div>

      {offline && <BackendOfflineBanner locale={locale} onRetry={() => void reload()} retrying={loading} />}
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {tabs.map((item) => (
          <button
            key={item.key}
            type="button"
            aria-pressed={tab === item.key}
            onClick={() => {
              setTab(item.key);
              setError(null);
            }}
            className={`rounded-full px-3.5 py-1.5 text-xs font-bold ${
              tab === item.key
                ? 'bg-emerald-700 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            } cursor-pointer`}
          >
            {sw ? item.sw : item.en}
          </button>
        ))}
      </div>

      {loading ? (
        <div className={growthCard}>
          <p role="status" className="text-sm text-slate-500">
            {sw ? 'Inapakia miamala…' : 'Loading transactions…'}
          </p>
        </div>
      ) : tab === 'wallet' ? (
        <section className={growthCard}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-bold">{sw ? 'Historia ya Miamala ya Wallet' : 'Wallet transaction history'}</h3>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label={sw ? 'Hali' : 'Status'}
                value={walletStatus}
                onChange={(event) => {
                  setWalletStatus(event.target.value);
                  setWalletPage(1);
                }}
                className="min-h-[34px] rounded-md border border-slate-300 bg-white px-2 text-xs"
              >
                <option value="">{sw ? 'Hali zote' : 'All statuses'}</option>
                {['PENDING', 'COMPLETED', 'FAILED', 'DEAD_LETTER'].map((status) => (
                  <option key={status} value={status}>{status}</option>
                ))}
              </select>
              <input
                type="text"
                value={walletBusinessId}
                onChange={(event) => {
                  setWalletBusinessId(event.target.value);
                  setWalletPage(1);
                }}
                placeholder={sw ? 'Business ID (hiari)' : 'Business ID (optional)'}
                className="min-h-[34px] w-44 rounded-md border border-slate-300 px-2 text-xs"
              />
              <button
                type="button"
                onClick={() =>
                  downloadCsv(
                    `sokokuu-wallet-transactions-${new Date().toISOString().slice(0, 10)}.csv`,
                    [
                      sw ? 'Duka' : 'Merchant', 'TxRef', sw ? 'Aina' : 'Type', sw ? 'Kusudi' : 'Purpose',
                      sw ? 'Kiasi' : 'Amount', sw ? 'Ada ya Mtandao' : 'Gateway fee', sw ? 'Jumla' : 'Total',
                      sw ? 'Hali' : 'Status', sw ? 'Tarehe' : 'Date',
                    ],
                    wallet.items.map((tx) => [
                      tx.merchantName, tx.txRef, tx.txType, tx.purpose,
                      tx.baseAmountTzs, tx.gatewayFeeTzs, tx.totalChargedTzs, tx.status, tx.createdAt,
                    ]),
                  )
                }
                disabled={wallet.items.length === 0}
                className="inline-flex items-center gap-1.5 rounded-md border border-emerald-300 px-2.5 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" /> CSV
              </button>
            </div>
          </div>
          <p className="text-xs text-slate-500">
            {wallet.total.toLocaleString()} {sw ? 'miamala' : 'transactions'}
          </p>
          {wallet.items.length === 0 ? (
            <EmptyStateCard
              locale={locale}
              titleSw="Hakuna miamala"
              titleEn="No transactions"
              descriptionSw="Hakuna miamala ya wallet inayolingana na filter hii."
              descriptionEn="No wallet transactions match this filter."
            />
          ) : (
            <div className="overflow-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-slate-500">
                  <tr>
                    <th className="py-1.5">{sw ? 'Duka' : 'Merchant'}</th>
                    <th>TxRef</th>
                    <th>{sw ? 'Aina / Kusudi' : 'Type / Purpose'}</th>
                    <th>{sw ? 'Kiasi' : 'Amount'}</th>
                    <th>{sw ? 'Hali' : 'Status'}</th>
                    <th>{sw ? 'Tarehe' : 'Date'}</th>
                  </tr>
                </thead>
                <tbody>
                  {wallet.items.map((tx) => (
                    <tr key={tx.id} className="border-t border-slate-100">
                      <td className="py-1.5 font-semibold">
                        {tx.merchantName}
                        {tx.merchantCode && <span className="block text-[10px] text-slate-500">{tx.merchantCode}</span>}
                      </td>
                      <td className="py-1.5 font-mono text-[10px]">{tx.txRef}</td>
                      <td className="py-1.5">
                        {tx.txType}
                        <span className="block text-[10px] text-slate-500">{tx.purpose}</span>
                      </td>
                      <td className="py-1.5 font-semibold">{tzs(tx.totalChargedTzs)}</td>
                      <td className="py-1.5">{tx.status}</td>
                      <td className="py-1.5">{new Date(tx.createdAt).toLocaleString(sw ? 'sw-TZ' : 'en-TZ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="mt-3 flex items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setWalletPage((p) => Math.max(1, p - 1))}
                  disabled={walletPage === 1}
                  className="rounded-md border border-slate-300 px-2.5 py-1 disabled:opacity-40 cursor-pointer"
                >
                  {sw ? 'Nyuma' : 'Previous'}
                </button>
                <span>{walletPage} / {Math.max(1, Math.ceil(wallet.total / 50))}</span>
                <button
                  type="button"
                  onClick={() => setWalletPage((p) => p + 1)}
                  disabled={walletPage * 50 >= wallet.total}
                  className="rounded-md border border-slate-300 px-2.5 py-1 disabled:opacity-40 cursor-pointer"
                >
                  {sw ? 'Mbele' : 'Next'}
                </button>
              </div>
            </div>
          )}
        </section>
      ) : tab === 'orders' ? (
        <section className={growthCard}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-bold">{sw ? 'Oda Zinazosimamiwa na Admin' : 'Admin-managed order audit'}</h3>
            <button
              type="button"
              onClick={() =>
                downloadCsv(
                  `sokokuu-order-audit-${new Date().toISOString().slice(0, 10)}.csv`,
                  [sw ? 'Oda' : 'Order', sw ? 'Duka' : 'Merchant', sw ? 'Hali ya Oda' : 'Order status',
                   sw ? 'Hali ya Dawati' : 'Helpdesk status', sw ? 'Kiasi' : 'Amount', sw ? 'Tarehe' : 'Date'],
                  orders.map((o) => [o.orderRef8, o.merchantName, o.orderStatus ?? '', o.helpdeskStatus, o.expectedTotalTzs, o.recordedAt]),
                )
              }
              disabled={orders.length === 0}
              className="inline-flex items-center gap-1.5 rounded-md border border-emerald-300 px-2.5 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" /> CSV
            </button>
          </div>
          {orders.length === 0 ? (
            <EmptyStateCard
              locale={locale}
              titleSw="Hakuna oda"
              titleEn="No managed orders"
              descriptionSw="Hakuna oda zinazosimamiwa na dawati la admin kwa sasa."
              descriptionEn="No orders are currently routed to the admin helpdesk."
            />
          ) : (
            <div className="overflow-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-slate-500">
                  <tr>
                    <th className="py-1.5">{sw ? 'Oda' : 'Order'}</th>
                    <th>{sw ? 'Duka' : 'Merchant'}</th>
                    <th>{sw ? 'Hali ya Oda' : 'Order status'}</th>
                    <th>{sw ? 'Hali ya Dawati' : 'Helpdesk'}</th>
                    <th>{sw ? 'Kiasi' : 'Amount'}</th>
                    <th>{sw ? 'Tarehe' : 'Date'}</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map((o) => (
                    <tr key={o.traceId} className="border-t border-slate-100">
                      <td className="py-1.5 font-mono font-semibold">#{o.orderRef8}</td>
                      <td className="py-1.5">{o.merchantName}</td>
                      <td className="py-1.5">{o.orderStatus ?? '—'}</td>
                      <td className="py-1.5">{o.helpdeskStatus}</td>
                      <td className="py-1.5">{o.expectedTotalTzs.toLocaleString()} TZS</td>
                      <td className="py-1.5">{new Date(o.recordedAt).toLocaleString(sw ? 'sw-TZ' : 'en-TZ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : (
        <section className={growthCard}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-bold">{sw ? 'Kumbukumbu za Miamala ya Fedha' : 'Financial audit logs'}</h3>
            <button
              type="button"
              onClick={() =>
                downloadCsv(
                  `sokokuu-financial-audit-${new Date().toISOString().slice(0, 10)}.csv`,
                  ['ID', sw ? 'Oda' : 'Order', sw ? 'Tukio' : 'Event', sw ? 'Kiasi' : 'Amount',
                   sw ? 'Hali ya Awali' : 'Previous', sw ? 'Hali Mpya' : 'New state', sw ? 'Tarehe' : 'Date'],
                  logs.map((l) => [l.id, l.orderId ?? '', l.eventType, l.amountTzs, l.previousState ?? '', l.newState ?? '', l.createdAt]),
                )
              }
              disabled={logs.length === 0}
              className="inline-flex items-center gap-1.5 rounded-md border border-emerald-300 px-2.5 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" /> CSV
            </button>
          </div>
          {logs.length === 0 ? (
            <EmptyStateCard
              locale={locale}
              titleSw="Hakuna kumbukumbu"
              titleEn="No audit logs"
              descriptionSw="Hakuna matukio ya fedha yaliyorekodiwa bado."
              descriptionEn="No financial events have been recorded yet."
            />
          ) : (
            <div className="overflow-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-slate-500">
                  <tr>
                    <th className="py-1.5">{sw ? 'Tukio' : 'Event'}</th>
                    <th>{sw ? 'Oda' : 'Order'}</th>
                    <th>{sw ? 'Kiasi' : 'Amount'}</th>
                    <th>{sw ? 'Hali' : 'State'}</th>
                    <th>{sw ? 'Tarehe' : 'Date'}</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((l) => (
                    <tr key={l.id} className="border-t border-slate-100">
                      <td className="py-1.5 font-semibold">{l.eventType}</td>
                      <td className="py-1.5 font-mono text-[10px]">{l.orderId?.slice(0, 8) ?? '—'}</td>
                      <td className="py-1.5">{Number(l.amountTzs).toLocaleString()} TZS</td>
                      <td className="py-1.5">{l.previousState ?? '—'} → {l.newState ?? '—'}</td>
                      <td className="py-1.5">{new Date(l.createdAt).toLocaleString(sw ? 'sw-TZ' : 'en-TZ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
