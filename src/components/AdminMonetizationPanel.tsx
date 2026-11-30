import { useEffect, useState } from 'react';
import { SokoApiClient } from '../services/sokoApiClient';
import type { Locale } from '../data/i18n';
import { BoostConfig, FeeConfig, Sponsorship, growthButton as button, growthCard as card, growthError, growthInput as input, tzs } from './growth-shared';

export function AdminMonetizationPanel({ locale = 'sw' }: { locale?: Locale }) {
  const sw = locale === 'sw';
  const [fee, setFee] = useState<FeeConfig>(); const [boost, setBoost] = useState<BoostConfig>();
  const [totals, setTotals] = useState<Array<{ businessProfileId: string; businessName: string; sellerRole?: string; partySide?: string; partyRole?: string; billingWeekKey?: string; totalFeeTzs: string; walletBalanceTzs?: string; settlementStatus: string; orderCount: number }>>([]);
  const [merchants, setMerchants] = useState<Array<{ id: string; businessName: string }>>([]);
  const [sponsors, setSponsors] = useState<Sponsorship[]>([]);
  const [credit, setCredit] = useState({ businessProfileId: '', amountTzs: '1000', reason: '' });
  const [draft, setDraft] = useState({ sponsorshipId: '', businessProfileId: '', tierCode: 'DAILY_BOOST', amountPaidTzs: '', boostMultiplier: 2, startsAt: '', expiresAt: '' });
  const [busy, setBusy] = useState<Record<string, boolean>>({}); const [notice,setNotice] = useState('');
  async function load() {
    const [f,b] = await Promise.all([SokoApiClient.get<{config: FeeConfig; totals: typeof totals}>('/admin/monetization/service-fees'), SokoApiClient.get<{config: BoostConfig; sponsorships: Sponsorship[]; merchants: typeof merchants}>('/admin/monetization/search-boost')]);
    setFee(f.config); setTotals(f.totals); setBoost(b.config); setSponsors(b.sponsorships); setMerchants(b.merchants);
  }
  useEffect(() => { void load().catch(e => setNotice(growthError(e))); }, []);
  async function run(key: string, task: () => Promise<unknown>) { setBusy(current => ({ ...current, [key]: true })); setNotice(''); try { await task(); await load(); setNotice(sw ? 'Imehifadhiwa.' : 'Saved.'); } catch(e) { setNotice(growthError(e)); } finally { setBusy(current => ({ ...current, [key]: false })); } }
  const billingMode = !fee
    ? 'NONE'
    : fee.isBuyerFeeEnabled
      ? fee.isSellerFeeEnabled !== false ? 'DOUBLE' : 'BUYER'
      : fee.isSellerFeeEnabled !== false ? 'SELLER' : 'NONE';
  function setBillingMode(mode: 'SELLER' | 'BUYER' | 'DOUBLE') {
    setFee(current => current ? {
      ...current,
      isSellerFeeEnabled: mode !== 'BUYER',
      isBuyerFeeEnabled: mode !== 'SELLER',
    } : current);
  }
  if (!fee || !boost) return <div className={card}><p role="status">{notice || (sw ? 'Inapakia…' : 'Loading…')}</p><button onClick={() => void load().catch(e => setNotice(growthError(e)))}>↻ {sw ? 'Jaribu tena' : 'Retry'}</button></div>;
  return <div className="space-y-6"><h2 className="text-xl font-bold">{sw ? 'Mapato & Boost' : 'Service Fees & Ranking'}</h2>{notice && <p role="status">{notice}</p>}
    <form className={card} onSubmit={e => { e.preventDefault(); void run('fees', () => SokoApiClient.patch('/admin/monetization/service-fees', { isEnabled: fee.isEnabled, isSellerFeeEnabled: fee.isSellerFeeEnabled ?? true, isBuyerFeeEnabled: fee.isBuyerFeeEnabled ?? false, feePerUnitTzs: fee.feePerUnitTzs, sellerFeePerUnitTzs: fee.sellerFeePerUnitTzs ?? fee.feePerUnitTzs, buyerFeePerUnitTzs: fee.buyerFeePerUnitTzs ?? fee.feePerUnitTzs, minPaymentThresholdTzs: fee.minPaymentThresholdTzs, passThroughGatewayFee: fee.passThroughGatewayFee, gatewayFeeBps: fee.gatewayFeeBps, applicableRoles: fee.applicableRoles, sellerTargetRoles: fee.sellerTargetRoles ?? ['SUPPLIER'], buyerTargetRoles: fee.buyerTargetRoles ?? ['WHOLESALER'], eligibleUnitCodes: fee.eligibleUnitCodes })); }}>
      <h3 className="font-bold">{sw ? 'Ada ya Katoni / Kreti' : 'Carton / Crate service fees'}</h3>
      <label className="flex gap-3"><input type="checkbox" role="switch" checked={fee.isEnabled} onChange={e=>setFee({...fee,isEnabled:e.target.checked})}/>{sw ? 'Washa / Zima Makato ya Huduma' : 'Enable / Disable service fees'}</label>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">{sw ? 'Njia ya Malipo (gusa mara moja)' : 'Billing mode (one tap)'}</legend>
        <div className="flex flex-wrap gap-2">
          {([['SELLER', sw ? 'Muuzaji pekee' : 'Seller-Only'], ['BUYER', sw ? 'Mnunuzi pekee' : 'Buyer-Only'], ['DOUBLE', sw ? 'Pande zote' : 'Double-Sided']] as const).map(([mode,label]) => (
            <button key={mode} type="button" aria-pressed={billingMode===mode} className={`rounded-lg border px-3 py-2 text-sm font-semibold ${billingMode===mode ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-slate-300 bg-white text-slate-700'}`} onClick={()=>setBillingMode(mode)}>{label}</button>
          ))}
        </div>
        <p className="text-xs text-slate-500">{sw ? 'Chaguo hili huweka pande zinazotozwa; bonyeza Hifadhi kutekeleza.' : 'This sets which sides are billed; press Save to apply.'}</p>
      </fieldset>
      <label className="block">{sw ? 'Ada kwa kipimo (TZS)' : 'Rate per unit (TZS)'}<input className={input} required inputMode="numeric" pattern="[0-9]{1,12}" value={fee.feePerUnitTzs} onChange={e=>setFee({...fee,feePerUnitTzs:e.target.value})}/></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex gap-3"><input type="checkbox" role="switch" checked={fee.isSellerFeeEnabled ?? true} onChange={e=>setFee({...fee,isSellerFeeEnabled:e.target.checked})}/>{sw ? 'Ada kwa Muuzaji (Supplier)' : 'Seller fee (Supplier)'}</label>
        <label className="flex gap-3"><input type="checkbox" role="switch" checked={fee.isBuyerFeeEnabled ?? false} onChange={e=>setFee({...fee,isBuyerFeeEnabled:e.target.checked})}/>{sw ? 'Ada kwa Mnunuzi (Wholesaler)' : 'Buyer fee (Wholesaler)'}</label>
        <label className="block">{sw ? 'Ada ya Muuzaji / kipimo (TZS)' : 'Seller rate / unit (TZS)'}<input className={input} required inputMode="numeric" pattern="[0-9]{1,12}" value={fee.sellerFeePerUnitTzs ?? fee.feePerUnitTzs} onChange={e=>setFee({...fee,sellerFeePerUnitTzs:e.target.value})}/></label>
        <label className="block">{sw ? 'Ada ya Mnunuzi / kipimo (TZS)' : 'Buyer rate / unit (TZS)'}<input className={input} required inputMode="numeric" pattern="[0-9]{1,12}" value={fee.buyerFeePerUnitTzs ?? fee.feePerUnitTzs} onChange={e=>setFee({...fee,buyerFeePerUnitTzs:e.target.value})}/></label>
      </div>
      <label className="block">{sw ? 'Kima cha chini cha MNO (TZS)' : 'Minimum MNO checkout (TZS)'}<input className={input} required inputMode="numeric" pattern="[0-9]{1,15}" value={fee.minPaymentThresholdTzs} onChange={e=>setFee({...fee,minPaymentThresholdTzs:e.target.value})}/></label>
      <label className="flex gap-3"><input type="checkbox" role="switch" checked={fee.passThroughGatewayFee} onChange={e=>setFee({...fee,passThroughGatewayFee:e.target.checked})}/>{sw ? 'Beba Gharama ya MNO +2% Kwenye Bili' : 'Pass MNO gateway fee through to the bill'}</label>
      <label className="block">{sw ? 'Asilimia ya Mtandao (bps)' : 'Gateway fee (bps)'}<input className={input} type="number" required min={0} max={9999} step="1" value={fee.gatewayFeeBps} onChange={e=>setFee({...fee,gatewayFeeBps:Number(e.target.value)})}/></label>
      <div className="flex flex-wrap gap-4">{['SUPPLIER','WHOLESALER'].map(role=><label key={role}><input type="checkbox" checked={fee.applicableRoles.includes(role)} onChange={e=>setFee({...fee,applicableRoles:e.target.checked?[...fee.applicableRoles,role]:fee.applicableRoles.filter(x=>x!==role)})}/> {role}</label>)}</div>
      <div className="flex flex-wrap gap-4">{['CARTON','CRATE','DOZEN','PACK','UNIT','SACK_25KG','SACK_50KG'].map(unit=><label key={unit}><input type="checkbox" checked={fee.eligibleUnitCodes.includes(unit)} onChange={e=>setFee({...fee,eligibleUnitCodes:e.target.checked?[...fee.eligibleUnitCodes,unit]:fee.eligibleUnitCodes.filter(x=>x!==unit)})}/> {unit}</label>)}</div>
      <p className="text-sm text-slate-500">{sw ? 'Ada huhesabiwa baada ya mzigo kupokelewa tu.' : 'Fees accrue only after delivery is completed.'}</p>
      <button className={button} disabled={busy.fees || !fee.applicableRoles.length || !fee.eligibleUnitCodes.length}>{busy.fees ? (sw ? 'Inahifadhi…' : 'Saving…') : (sw?'Hifadhi':'Save')}</button>
      <div className="overflow-auto"><table className="w-full text-sm text-left"><thead><tr><th>Merchant</th><th>{sw?'Upande':'Side'}</th><th>{sw?'Wiki':'Week'}</th><th>{sw?'Oda':'Orders'}</th><th>TZS</th><th>{sw?'Hali':'Status'}</th><th>{sw?'Salio':'Wallet'}</th><th>{sw?'Bonus':'Credit'}</th></tr></thead><tbody>{totals.map(t=><tr key={`${t.businessProfileId}-${t.partySide ?? 'SELLER'}-${t.billingWeekKey ?? '-'}-${t.settlementStatus}`}><td>{t.businessName}</td><td>{t.partySide ?? 'SELLER'}</td><td>{t.billingWeekKey ?? '—'}</td><td>{t.orderCount}</td><td>{tzs(t.totalFeeTzs)}</td><td>{t.settlementStatus}</td><td>{tzs(t.walletBalanceTzs)}</td><td><button type="button" className="text-xs font-semibold text-emerald-700" onClick={()=>setCredit({...credit,businessProfileId:t.businessProfileId})}>{sw?'Ongeza Salio la Bonus':'Grant wallet credit'}</button></td></tr>)}</tbody></table>{!totals.length && <p>{sw?'Hakuna ada bado.':'No accrued fees yet.'}</p>}</div>
    </form>
    <form className={card} onSubmit={e=>{e.preventDefault(); if(!credit.businessProfileId) return; void run('credit', async () => { await SokoApiClient.post(`/admin/monetization/merchants/${credit.businessProfileId}/credit-wallet`, { amountTzs: credit.amountTzs, reason: credit.reason || undefined }); setCredit({ ...credit, businessProfileId: '', reason: '' }); }); }}>
      <h3 className="font-bold">{sw?'Ongeza Salio la Bonus (Merchant Wallet)':'Grant promotional wallet credit'}</h3>
      <select aria-label="Merchant" className={input} required value={credit.businessProfileId} onChange={e=>setCredit({...credit,businessProfileId:e.target.value})}><option value="">{sw?'Chagua Mfanyabiashara':'Select Merchant'}</option>{merchants.map(m=><option key={m.id} value={m.id}>{m.businessName}</option>)}{!merchants.some(m=>m.id===credit.businessProfileId) && totals.some(t=>t.businessProfileId===credit.businessProfileId) && <option value={credit.businessProfileId}>{totals.find(t=>t.businessProfileId===credit.businessProfileId)?.businessName}</option>}</select>
      <label className="block">{sw?'Kiasi (TZS)':'Amount (TZS)'}<input className={input} required inputMode="numeric" pattern="[0-9]{1,15}" value={credit.amountTzs} onChange={e=>setCredit({...credit,amountTzs:e.target.value})}/></label>
      <label className="block">{sw?'Sababu / Kumbuka':'Reason / note'}<input className={input} maxLength={240} value={credit.reason} onChange={e=>setCredit({...credit,reason:e.target.value})} placeholder={sw?'Bonasi ya karibu':'Welcome bonus'}/></label>
      <button className={button} disabled={busy.credit}>{busy.credit ? (sw ? 'Inaongeza…' : 'Crediting…') : (sw?'Ongeza Salio':'Credit Wallet')}</button>
    </form>
    <form className={card} onSubmit={e=>{e.preventDefault(); void run('boost', ()=>SokoApiClient.patch('/admin/monetization/search-boost',Object.fromEntries(['isSponsoredBoostEnabled','organicVelocityWeight','proximityWeight','sponsoredBoostWeight','dailySponsorshipPriceTzs','weeklySponsorshipPriceTzs','dailyBoostMultiplier','weeklyBoostMultiplier'].map(k=>[k,boost[k as keyof BoostConfig]]))));}}>
      <h3 className="font-bold">{sw?'Kupandisha Wafanyabiashara Sokoni':'Merchant search ranking'}</h3>
      <label className="flex gap-3"><input type="checkbox" role="switch" checked={boost.isSponsoredBoostEnabled} onChange={e=>setBoost({...boost,isSponsoredBoostEnabled:e.target.checked})}/>{sw?'Washa / Zima Sponsored Boost':'Enable / Disable Sponsored Boost'}</label>
      <div className="grid gap-4 sm:grid-cols-2">{(['dailySponsorshipPriceTzs','weeklySponsorshipPriceTzs'] as const).map((key,i)=><label key={key}>{sw?(i?'Bei ya wiki (TZS)':'Bei ya siku (TZS)'):(i?'Weekly price (TZS)':'Daily price (TZS)')}<input className={input} required pattern="[0-9]{1,12}" inputMode="numeric" value={boost[key]} onChange={e=>setBoost({...boost,[key]:e.target.value})}/></label>)}
      {(['organicVelocityWeight','proximityWeight','sponsoredBoostWeight','dailyBoostMultiplier','weeklyBoostMultiplier'] as const).map((key,i)=><label key={key}>{(sw?['Uzito wa oda na huduma','Uzito wa ukaribu','Uzito wa Sponsored','Nguvu ya siku','Nguvu ya wiki']:['Order performance weight','Proximity weight','Sponsored weight','Daily multiplier','Weekly multiplier'])[i]}<input className={input} type="number" min={i>2?1:0} max={i>2?100:1000} required step="1" value={boost[key]} onChange={e=>setBoost({...boost,[key]:Number(e.target.value)})}/></label>)}</div>
      <button className={button} disabled={busy.boost}>{busy.boost ? (sw ? 'Inahifadhi…' : 'Saving…') : (sw?'Hifadhi':'Save')}</button>
    </form>
    <form className={card} onSubmit={e=>{e.preventDefault(); void run('sponsorship', ()=>SokoApiClient.post('/admin/monetization/sponsorships',{...draft,sponsorshipId:draft.sponsorshipId||undefined,startsAt:new Date(draft.startsAt).toISOString(),expiresAt:new Date(draft.expiresAt).toISOString(),status:'ACTIVE'}));}}>
      <h3 className="font-bold">{sw?'Thibitisha malipo na washa Boost':'Confirm payment & activate Boost'}</h3>
      <select aria-label="Merchant" className={input} required value={draft.businessProfileId} onChange={e=>setDraft({...draft,businessProfileId:e.target.value})}><option value="">{sw?'Chagua Mfanyabiashara':'Select Merchant'}</option>{merchants.map(m=><option key={m.id} value={m.id}>{m.businessName}</option>)}</select>
      <select aria-label="Package" className={input} value={draft.tierCode} onChange={e=>setDraft({...draft,tierCode:e.target.value})}>{['DAILY_BOOST','WEEKLY_BOOST','CUSTOM'].map(t=><option key={t}>{t}</option>)}</select>
      <label>{sw?'Malipo yaliyothibitishwa (TZS)':'Verified payment (TZS)'}<input required className={input} pattern="[0-9]{1,12}" value={draft.amountPaidTzs} onChange={e=>setDraft({...draft,amountPaidTzs:e.target.value})}/></label>
      <label>{sw?'Nguvu ya Boost':'Boost multiplier'}<input className={input} required type="number" min="1" max="100" step="1" value={draft.boostMultiplier} onChange={e=>setDraft({...draft,boostMultiplier:Number(e.target.value)})}/></label>
      <label>{sw?'Mwanzo':'Starts'}<input className={input} required type="datetime-local" value={draft.startsAt} onChange={e=>setDraft({...draft,startsAt:e.target.value})}/></label>
      <label>{sw?'Mwisho':'Expires'}<input className={input} required type="datetime-local" value={draft.expiresAt} onChange={e=>setDraft({...draft,expiresAt:e.target.value})}/></label>
      <button className={button} disabled={busy.sponsorship || !boost.isSponsoredBoostEnabled}>{busy.sponsorship ? (sw ? 'Inawasha…' : 'Activating…') : (sw?'Washa Boost':'Activate Boost')}</button>
    </form>
    <div className={card}>{sponsors.map(s=><div className="border-b py-3 flex flex-wrap gap-3 justify-between" key={s.id}><div><strong>{s.merchant?.businessName}</strong><p>{s.tierCode} · {s.status} · {tzs(s.amountPaidTzs)}</p></div>{s.status==='PENDING_PAYMENT' && <button onClick={()=>{setDraft({sponsorshipId:s.id,businessProfileId:s.businessProfileId,tierCode:s.tierCode,amountPaidTzs:'',boostMultiplier:s.boostMultiplier,startsAt:new Date().toISOString().slice(0,16),expiresAt:new Date(Date.now()+(s.tierCode==='WEEKLY_BOOST'?7:1)*86400000).toISOString().slice(0,16)});setNotice(sw?'Jaza malipo na tarehe kwenye fomu ya Boost.':'Complete payment and dates in the Boost form.');}}>{sw?'Thibitisha':'Review payment'}</button>}{s.status==='ACTIVE' && <button disabled={busy[`expire:${s.id}`]} onClick={()=>void run(`expire:${s.id}`, ()=>SokoApiClient.post('/admin/monetization/sponsorships',{sponsorshipId:s.id,businessProfileId:s.businessProfileId,tierCode:s.tierCode,amountPaidTzs:s.amountPaidTzs,boostMultiplier:s.boostMultiplier,startsAt:s.startsAt,expiresAt:s.expiresAt,status:'EXPIRED'}))}>{busy[`expire:${s.id}`] ? (sw ? 'Inamaliza…' : 'Expiring…') : (sw?'Maliza Boost':'Expire Boost')}</button>}</div>)}</div>
  </div>;
}
