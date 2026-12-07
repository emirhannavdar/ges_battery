'use client';

import {useState} from 'react';
import {z} from 'zod';
import {api} from '@/lib/client';
import {Failure, Loading, useLoad} from './data';
import {DataTable} from './workspace';

const auditResponse = z.object({
  success:z.literal(true),
  data:z.array(z.object({
    id:z.number().int().positive(),
    actor_user_id:z.number().int().positive(),
    target_user_id:z.number().int().positive(),
    action:z.string(),
    created_at:z.string(),
    details:z.unknown(),
  })),
});

const actionLabels = new Map([
  ['new_user','Hesap oluşturuldu'],
  ['role_changed','Rol değiştirildi'],
  ['user_information_update','Profil veya hesap durumu güncellendi'],
  ['account_status_changed','Hesap durumu değiştirildi'],
  ['password_reset','Parola sıfırlandı'],
  ['update_location','Çalışma konumu değiştirildi'],
  ['user_deleted','Hesap silindi'],
]);
const actionLabel = (action:string) => actionLabels.get(action) ?? action;
const localTime = new Intl.DateTimeFormat('tr-TR',{
  dateStyle:'short',timeStyle:'medium',timeZone:'Europe/Istanbul',
});

async function loadAuditLogs() {
  const response = await api<unknown>('auth/admin/audit-logs?limit=100');
  const parsed = auditResponse.safeParse(response);
  if (!parsed.success) throw new Error('İşlem geçmişi yanıtı okunamadı.');
  return parsed.data.data;
}

function detailsMessage(details:unknown) {
  if (typeof details === 'string') return details;
  if (details && typeof details === 'object' && 'message' in details
    && typeof details.message === 'string') return details.message;
  return null;
}

export function AdminAuditLogs() {
  const query = useLoad(loadAuditLogs);
  const [action,setAction] = useState('');
  const [target,setTarget] = useState('');
  if (query.error) return <Failure message={query.error} retry={query.retry}/>;
  if (!query.data) return <Loading/>;

  const logs = query.data;
  const actions = [...new Set(logs.map(log => log.action))];
  const rows = logs.filter(log => (!action || log.action === action)
    && (!target.trim() || String(log.target_user_id) === target.trim()));
  const empty = logs.length ? 'Filtreye uyan işlem bulunamadı.' : 'Henüz yönetici işlemi kaydedilmemiş.';

  return <section className="panel table-panel admin-audit" aria-labelledby="audit-title">
    <header className="audit-head">
      <div>
        <h2 id="audit-title">Yönetici işlem geçmişi</h2>
        <p>Son 100 kaydı hedef hesap veya işlem türüne göre filtreleyin.</p>
      </div>
      <button type="button" className="secondary" onClick={query.retry}>Kayıtları yenile</button>
    </header>
    {logs.length > 0 && <div className="audit-filters">
      <label>Hedef hesap ID
        <input type="text" inputMode="numeric" value={target} onChange={event=>setTarget(event.target.value)}/>
      </label>
      <label>İşlem türü
        <select value={action} onChange={event=>setAction(event.target.value)}>
          <option value="">Tümü</option>
          {actions.map(item=><option key={item} value={item}>{actionLabel(item)}</option>)}
        </select>
      </label>
    </div>}
    <DataTable label="Yönetici işlemleri" columns={['Tarih (TSİ)','Yönetici','Hedef hesap','İşlem','Açıklama']}
      rows={rows.map(log=>{
        const moment = new Date(log.created_at);
        return [Number.isNaN(moment.getTime()) ? null : localTime.format(moment),
          '#' + log.actor_user_id,'#' + log.target_user_id,actionLabel(log.action),detailsMessage(log.details)];
      })} empty={empty}/>
  </section>;
}
