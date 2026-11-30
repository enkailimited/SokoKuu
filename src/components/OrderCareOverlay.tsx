import { useCallback, useEffect, useRef, useState } from 'react';
import type { Locale } from '../data/i18n';
import { SokoApiClient } from '../services/sokoApiClient';
import { sokoRealtime } from '../services/sokoRealtimeClient';
import { HelpCenterView } from './HelpCenterView';
import { BoltOrderRatingModal } from './BoltOrderRatingModal';
import { SupportOrder, openOrderHelp } from './growth-shared';

export function OrderCareOverlay({locale,userId,role}:{locale:Locale;userId:string;role:string}) {
  const [help,setHelp]=useState<{orderId?:string}|null>(null),[rating,setRating]=useState<SupportOrder|null>(null);
  const [history,setHistory]=useState<SupportOrder[]|null>(null),[error,setError]=useState('');
  const seen=useRef(new Set<string>());const ratingOpen=useRef(false);
  const refresh=useCallback(async()=>{
    const orders=await SokoApiClient.get<SupportOrder[]>('/support/recent-orders');
    setHistory(current=>current ? orders : null);
    if(!['CONSUMER','RETAILER','WHOLESALER'].includes(role)||ratingOpen.current)return;
    const pending=orders.find(o=>o.buyerUserId===userId&&o.status==='DELIVERED'&&!o.review&&!seen.current.has(o.id));
    if(pending){seen.current.add(pending.id);ratingOpen.current=true;setRating(pending);}
  },[userId,role]);
  useEffect(()=>{
    const onHelp=(e:Event)=>setHelp((e as CustomEvent).detail||{});
    const onHistory=()=>{void SokoApiClient.get<SupportOrder[]>('/support/recent-orders').then(setHistory).catch(e=>setError(String(e)));};
    window.addEventListener('sokokuu:help',onHelp);window.addEventListener('sokokuu:order-history',onHistory);
    void refresh().catch(()=>undefined);const timer=window.setInterval(()=>{if(document.visibilityState==='visible')void refresh().catch(()=>undefined);},30000);
    sokoRealtime.connect();const off=sokoRealtime.on('notification:new',e=>{if(String(e.eventType).toUpperCase().includes('DELIVER'))void refresh().catch(()=>undefined);});
    return()=>{window.removeEventListener('sokokuu:help',onHelp);window.removeEventListener('sokokuu:order-history',onHistory);window.clearInterval(timer);off();};
  },[refresh]);
  return <>{error&&<p role="alert">{error}</p>}{history&&<div role="dialog" aria-modal="true" aria-label="Orders" className="fixed inset-0 z-[70] bg-black/40 flex justify-center items-center p-3"><div className="bg-white rounded-2xl p-5 max-w-2xl w-full max-h-[85vh] overflow-auto"><button className="float-right" onClick={()=>setHistory(null)}>× {locale==='sw'?'Funga':'Close'}</button><h2 className="font-bold text-lg">{locale==='sw'?'Oda & Tathmini':'Orders & Ratings'}</h2>{history.map(o=><div className="border-b py-4" key={o.id}><p>#{o.orderRef} · {o.seller.businessName} · {o.status}</p><div className="flex gap-4 mt-2"><button onClick={()=>openOrderHelp(o.id)}>{locale==='sw'?'Pata Msaada':'Report issue'}</button>{o.buyerUserId===userId&&o.status==='DELIVERED'&&!o.review&&<button className="text-amber-700" onClick={()=>{ratingOpen.current=true;setRating(o);}}>★ {locale==='sw'?'Toa Nyota':'Rate order'}</button>}</div></div>)}{!history.length&&<p>{locale==='sw'?'Hakuna oda bado.':'No orders yet.'}</p>}</div></div>}
    {help&&<div role="dialog" aria-modal="true" aria-label="Help Center" className="fixed inset-0 z-[80] bg-black/40 flex items-center justify-center p-3"><div className="bg-slate-50 rounded-2xl p-5 max-w-3xl w-full max-h-[90vh] overflow-auto"><button className="float-right" onClick={()=>setHelp(null)}>× {locale==='sw'?'Funga':'Close'}</button><HelpCenterView locale={locale} orderId={help.orderId}/></div></div>}
    {rating&&<BoltOrderRatingModal key={rating.id} order={rating} locale={locale} onClose={()=>{setRating(null);ratingOpen.current=false;}} onSaved={()=>{setRating(null);ratingOpen.current=false;void refresh();}}/>}
  </>;
}
