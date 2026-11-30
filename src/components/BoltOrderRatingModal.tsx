import { useEffect, useRef, useState } from 'react';
import type { Locale } from '../data/i18n';
import { SokoApiClient } from '../services/sokoApiClient';
import { SupportOrder, feedbackTags, growthButton, growthError, growthInput } from './growth-shared';

export function BoltOrderRatingModal({ order, locale, onClose, onSaved }: { order: SupportOrder; locale: Locale; onClose:()=>void; onSaved:()=>void }) {
  const sw=locale==='sw'; const dialog=useRef<HTMLDialogElement>(null);
  const [rating,setRating]=useState(0),[driver,setDriver]=useState(0),[tags,setTags]=useState<string[]>([]),[comment,setComment]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{dialog.current?.showModal();},[]);
  const stars=(value:number,set:(n:number)=>void,label:string)=><div role="group" aria-label={label} className="flex justify-center gap-2">{[1,2,3,4,5].map(n=><button type="button" key={n} aria-label={`${label}: ${n}`} aria-pressed={n<=value} className={`text-4xl p-1 ${n<=value?'text-amber-500':'text-slate-300'}`} onClick={()=>set(n)}>★</button>)}</div>;
  async function submit() {setBusy(true);setError('');try {await SokoApiClient.post(`/orders/${order.id}/review`,{merchantRating:rating,...(driver?{driverRating:driver}:{}),quickTags:tags,comment});onSaved();}catch(e){setError(growthError(e));}finally{setBusy(false);}}
  return <dialog ref={dialog} onCancel={onClose} className="fixed inset-x-0 bottom-0 top-auto m-auto w-full max-w-lg rounded-t-3xl sm:rounded-3xl p-6 backdrop:bg-black/40 space-y-4 max-h-[90vh] overflow-auto">
    <button type="button" className="float-right text-xl" aria-label={sw?'Funga':'Close'} onClick={onClose}>×</button>
    {order.seller.logoCdnUrl&&<img src={order.seller.logoCdnUrl} alt="" className="h-16 w-16 rounded-full mx-auto object-cover"/>}
    <h2 className="text-center text-xl font-bold">{order.seller.businessName}</h2><p className="text-center">{sw?'Je, huduma ya muuzaji ilikuwaje?':'How was the Merchant?'}</p>
    {stars(rating,setRating,sw?'Nyota za muuzaji':'Merchant rating')}<p className="text-center font-semibold">{rating?(sw?['Mbaya Sana','Mbaya','Wastani','Nzuri','Bora Kabisa!']:['Very poor','Poor','Average','Good','Excellent!'])[rating-1]:'☆'}</p>
    <div className="flex flex-wrap gap-2">{feedbackTags.map(([id,swLabel,enLabel])=><button key={id} aria-pressed={tags.includes(id)} onClick={()=>setTags(tags.includes(id)?tags.filter(t=>t!==id):[...tags,id])} className={`rounded-full border px-3 py-2 text-sm ${tags.includes(id)?'bg-emerald-100 border-emerald-600':'border-slate-200'}`}>{sw?swLabel:enLabel}</button>)}</div>
    {order.driverUserId&&<div><p className="text-center">{sw?'Dereva (si lazima)':'Driver (optional)'}</p>{stars(driver,setDriver,sw?'Nyota za dereva':'Driver rating')}</div>}
    <label className="block">{sw?'Maoni (si lazima)':'Comment (optional)'}<textarea className={growthInput} maxLength={500} value={comment} onChange={e=>setComment(e.target.value)}/></label>
    {error&&<p role="alert">{error}</p>}<button className={`${growthButton} w-full`} disabled={busy||!rating} onClick={()=>void submit()}>{sw?'Tuma Tathmini':'Submit rating'}</button>
  </dialog>;
}

export function MerchantReviewBadge({ businessId, averageRating=5, totalReviewsCount=0, locale }: {businessId:string;averageRating?:number;totalReviewsCount?:number;locale:Locale}) {
  const [open,setOpen]=useState(false),[page,setPage]=useState(1),[error,setError]=useState('');
  const [data,setData]=useState<{reviews:Array<{id:string;merchantRating:number;comment?:string;quickTags:string[]}>;topTags:Array<{tag:string;count:number}>;breakdown:Array<{merchantRating:number;_count:number}>}>();
  useEffect(()=>{if(open)void SokoApiClient.get<NonNullable<typeof data>>(`/merchants/${businessId}/reviews?page=${page}`).then(setData).catch(e=>setError(growthError(e)));},[open,businessId,page]);
  return <><button type="button" className="text-amber-700 text-sm" onClick={()=>setOpen(true)}>★ {averageRating.toFixed(1)} ({totalReviewsCount})</button>{open&&<div role="dialog" aria-modal="true" aria-label={locale==='sw'?'Tathmini':'Reviews'} className="fixed inset-0 z-[80] bg-black/40 flex items-end sm:items-center justify-center p-3"><div className="bg-white rounded-2xl p-5 max-w-lg w-full max-h-[80vh] overflow-auto space-y-3"><button onClick={()=>setOpen(false)} className="float-right">× {locale==='sw'?'Funga':'Close'}</button><h3 className="font-bold">{locale==='sw'?'Tathmini za wanunuzi':'Verified buyer reviews'}</h3>{error&&<p role="alert">{error}</p>}{data?.breakdown.map(b=><span className="mr-3" key={b.merchantRating}>{b.merchantRating}★: {b._count}</span>)}{data?.reviews.map(r=><div className="border-t py-3" key={r.id}><p>{'★'.repeat(r.merchantRating)}</p><p>{r.comment}</p><p className="text-xs">{r.quickTags.map(t=>feedbackTags.find(x=>x[0]===t)?.[locale==='sw'?1:2]||t).join(' · ')}</p></div>)}{!data?.reviews.length&&<p>{locale==='sw'?'Hakuna tathmini bado.':'No reviews yet.'}</p>}<div className="flex gap-4"><button disabled={page===1} onClick={()=>setPage(page-1)}>←</button><span>{page}</span><button disabled={page*20>=totalReviewsCount} onClick={()=>setPage(page+1)}>→</button></div></div></div>}</>;
}
