import { useEffect, useState } from 'react';
import type { Locale } from '../data/i18n';
import { SokoApiClient } from '../services/sokoApiClient';
import { FeeConfig, BoostConfig, Sponsorship, growthButton, growthCard, growthError, tzs } from './growth-shared';

export function MerchantMonetizationPanel({ locale, role }: { locale: Locale; role: string }) {
  const sw=locale==='sw';
  const [data,setData]=useState<{feeConfig:FeeConfig;boostConfig:BoostConfig;accruedTotalTzs:string;sponsorships:Sponsorship[]}>();
  const [notice,setNotice]=useState(''); const [busy,setBusy]=useState(false);
  const load=()=>SokoApiClient.get<NonNullable<typeof data>>('/merchant/monetization/summary').then(setData);
  useEffect(()=>{void load().catch(e=>setNotice(growthError(e)));},[]);
  async function request(tierCode:string) {setBusy(true);try {const result=await SokoApiClient.post<{quotedPriceTzs:string}>('/merchant/monetization/request-boost',{tierCode}); await load();setNotice(`${sw?'Ombi limetumwa. Subiri uthibitisho wa malipo':'Request sent. Await payment confirmation'}: ${tzs(result.quotedPriceTzs)}`);}catch(e){setNotice(growthError(e));}finally{setBusy(false);}}
  return <section className={growthCard}><h3 className="font-bold">{sw?'Ada & Boost':'Billing & Boost'}</h3>{notice&&<p role="status">{notice}</p>}{data&&<>
    {['SUPPLIER','WHOLESALER'].includes(role)&&<div><p>{sw?'Ada kwa kipimo':'Rate per unit'}: {tzs(data.feeConfig.feePerUnitTzs)} · {data.feeConfig.isEnabled?(sw?'Imewashwa':'Enabled'):(sw?'Imezimwa':'Disabled')}</p><p className="text-xl font-bold">{sw?'Jumla ya ada':'Accrued total'}: {tzs(data.accruedTotalTzs)}</p></div>}
    {data.boostConfig.isSponsoredBoostEnabled&&<div className="space-y-3"><h4 className="font-semibold">{sw?'Boost Duka Lako Sokoni (Sponsored)':'Boost your Merchant listing (Sponsored)'}</h4><p>{sw?'Omba kifurushi. Boost huanza baada ya malipo kuthibitishwa.':'Request a package. Boost starts after payment is confirmed.'}</p><div className="flex gap-3 flex-wrap"><button className={growthButton} disabled={busy} onClick={()=>void request('DAILY_BOOST')}>{sw?'Siku':'Daily'} · {tzs(data.boostConfig.dailySponsorshipPriceTzs)}</button><button className={growthButton} disabled={busy} onClick={()=>void request('WEEKLY_BOOST')}>{sw?'Wiki':'Weekly'} · {tzs(data.boostConfig.weeklySponsorshipPriceTzs)}</button></div></div>}
    {data.sponsorships.map(s=><p key={s.id}>{s.tierCode} · {s.status==='ACTIVE'&&new Date(s.expiresAt)<new Date()?'EXPIRED':s.status}</p>)}
  </>}</section>;
}
