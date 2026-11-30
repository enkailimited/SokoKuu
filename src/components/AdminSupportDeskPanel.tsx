import { useCallback, useEffect, useState } from 'react';
import type { Locale } from '../data/i18n';
import { SokoApiClient } from '../services/sokoApiClient';
import { sokoRealtime } from '../services/sokoRealtimeClient';
import { SupportTicket, TicketThread, ticketStatus } from './HelpCenterView';
import { growthInput, growthError } from './growth-shared';

export function AdminSupportDeskPanel({locale='sw'}:{locale?:Locale}) {
  const sw=locale==='sw';const [status,setStatus]=useState(''),[priority,setPriority]=useState(''),[tickets,setTickets]=useState<SupportTicket[]>([]),[id,setId]=useState<string>(),[error,setError]=useState('');
  const load=useCallback(()=>SokoApiClient.get<SupportTicket[]>(`/admin/support/tickets?status=${status}&priority=${priority}`).then(setTickets),[status,priority]);
  useEffect(()=>{void load().catch(e=>setError(growthError(e)));sokoRealtime.connect();return sokoRealtime.on('notification:new',e=>{if(e.eventType==='SUPPORT_TICKET_UPDATED')void load().catch(e=>setError(growthError(e)));});},[load]);
  return <div className="space-y-4"><h2 className="text-xl font-bold">{sw?'Dawati la Tiketi za Msaada':'Support Tickets Desk'}</h2><div className="flex gap-3"><select aria-label="Status filter" className={growthInput} value={status} onChange={e=>setStatus(e.target.value)}><option value="">{sw?'Hali zote':'All statuses'}</option>{['OPEN','IN_PROGRESS','RESOLVED','CLOSED'].map(s=><option key={s} value={s}>{ticketStatus(s,sw)}</option>)}</select><select aria-label="Priority filter" className={growthInput} value={priority} onChange={e=>setPriority(e.target.value)}><option value="">{sw?'Vipaumbele vyote':'All priorities'}</option>{['LOW','NORMAL','HIGH','URGENT'].map(p=><option key={p}>{p}</option>)}</select></div>{error&&<p role="alert">{error}</p>}<div className="grid lg:grid-cols-2 gap-4"><div>{tickets.map(t=><button key={t.id} className="text-left block w-full p-4 border-b" onClick={()=>setId(t.id)}><strong>#{t.ticketCode}</strong> · {t.subject}<p>{ticketStatus(t.status,sw)} · {t.priority} · {t.merchant?.businessName}</p></button>)}{!tickets.length&&<p>{sw?'Hakuna tiketi.':'No tickets.'}</p>}</div>{id&&<TicketThread id={id} locale={locale} admin onChanged={()=>void load()}/>}</div></div>;
}

export function SupportOpenCount() {
  const [count,setCount]=useState(0);
  useEffect(()=>{const load=()=>SokoApiClient.get<SupportTicket[]>('/admin/support/tickets?status=OPEN').then(rows=>setCount(rows.length)).catch(()=>undefined);void load();sokoRealtime.connect();return sokoRealtime.on('notification:new',e=>{if(e.eventType==='SUPPORT_TICKET_UPDATED')void load();});},[]);
  return <span className="rounded-full bg-emerald-100 text-emerald-800 px-2 text-xs">{count}</span>;
}
