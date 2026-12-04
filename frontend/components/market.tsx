'use client';

import {useState} from 'react';
import {api,post} from '@/lib/client';
import {date,number,type ApiResult} from '@/lib/contracts';
import {useProfile} from './session-gate';
import {DataTable, Feedback, ModuleTabs, PageHead, SectionForm, formText, useAction} from './workspace';

const allTabs = [['aktar','PTF aktar'], ['gecmis','PTF geçmişi'], ['ozet','Günlük özet'], ['kptf','KPTF'], ['tgt','EPİAŞ erişim bileti']] as const;
type ImportedPrices = {items:{date:string;hour:string;price?:number;marketTradePrice?:number}[]};
type PriceHistory = {items:{measurement_time:string;hour:string;price:number;price_usd?:number}[];next_cursor:string|null};
type Summary = {count:number;min_price:number|null;min_time:string|null;max_price:number|null;max_time:string|null;average_price:number|null};
const localTime = new Intl.DateTimeFormat('tr-TR',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Istanbul'});

function local(value:string|null) {
  return value && Number.isFinite(Date.parse(value)) ? localTime.format(new Date(value)) : '—';
}

function marketTimestamp(values:FormData,key:string) {
  const value = formText(values,key);
  return value + (value.length === 16 ? ':00' : '') + '+03:00';
}

function DateRange() {
  return <div className="fields">
    <label>Başlangıç (TSİ)<input type="datetime-local" name="start" required/></label>
    <label>Bitiş (TSİ)<input type="datetime-local" name="end" required/></label>
  </div>;
}

function range(values:FormData) {
  const start = marketTimestamp(values,'start');
  const end = marketTimestamp(values,'end');
  if (end <= start) throw new Error('Bitiş zamanı başlangıçtan sonra olmalı.');
  return [start,end] as const;
}

export function Market({requested}: {requested?:string}) {
  const {user} = useProfile();
  const tabs = user.role === 'admin' ? allTabs : allTabs.slice(0,1);
  const current = tabs.find(([id]) => id === requested)?.[0] ?? 'aktar';
  return <>
    <PageHead title="EPİAŞ fiyatları" description="Piyasa takas fiyatlarını aktarın ve saatlik kayıtları inceleyin."/>
    <ModuleTabs base="/piyasa" active={current} tabs={tabs}/>
    {current === 'gecmis' ? <History/> : current === 'ozet' ? <DailySummary/> : current === 'tgt'
      ? <Ticket/> : <ImportPrices key={current} kptf={current === 'kptf'}/>}
  </>;
}

function ImportPrices({kptf}: {kptf:boolean}) {
  const action = useAction<ApiResult<ImportedPrices>>();
  function submit(values:FormData) {
    void action.run(() => {
      if (kptf) return post('epias/KPTF?' + new URLSearchParams({startDate:formText(values,'date') + 'T00:00:00+03:00'}));
      const [startDate,endDate] = range(values);
      return post('epias/PTF?' + new URLSearchParams({startDate,endDate}));
    });
  }
  return <>
    <div className="module-narrow"><SectionForm title={kptf ? 'KPTF sorgula' : 'Piyasa takas fiyatını aktar'}
      description={kptf ? 'Seçilen gün için EPİAŞ KPTF kayıtlarını görüntüleyin.' : 'EPİAŞ’tan fiyatları alır ve saatlik kayıtları veritabanına yazar.'}
      label={kptf ? 'KPTF getir' : 'PTF al ve kaydet'} busy={action.busy} submit={submit}>
      {kptf ? <label>Tarih<input type="date" name="date" required/></label> : <DateRange/>}
      <Feedback error={action.error} message={action.data?.message}/>
    </SectionForm></div>
    {action.data && <section className="panel table-panel"><h2>{kptf ? 'KPTF kayıtları' : 'Aktarılan PTF kayıtları'}</h2>
      <DataTable label="Saatlik piyasa fiyatları" columns={['Tarih','Saat','Fiyat (TL/MWh)']}
        rows={action.data.data.items.map(row => [local(row.date),row.hour,row.price ?? row.marketTradePrice])}/>
    </section>}
  </>;
}

function History() {
  const action = useAction<ApiResult<PriceHistory>>();
  const [active,setActive] = useState<readonly [string,string]>();
  const [limit,setLimit] = useState(24);
  const [page,setPage] = useState(0);
  const [cursors,setCursors] = useState<(string|null)[]>([null]);
  function load(bounds:readonly [string,string],take:number,cursor:string|null,nextPage:number) {
    const search = new URLSearchParams({limit:String(take)});
    if (cursor) search.set('cursor',cursor);
    return api<ApiResult<PriceHistory>>('epias/PTF/' + bounds.map(encodeURIComponent).join('/') + '?' + search).then(result => {
      setPage(nextPage);
      return result;
    });
  }
  function submit(values:FormData) {
    void action.run(async () => {
      const bounds = range(values);
      const take = Number(formText(values,'limit'));
      const result = await load(bounds,take,null,0);
      setActive(bounds);
      setLimit(take);
      setCursors([null]);
      return result;
    });
  }
  const cursor = action.data?.data.next_cursor;
  return <>
    <div className="module-narrow"><SectionForm title="Kayıtlı PTF fiyatları" description="Sonuçlar en yeni saatten başlar."
      label="Kayıtları getir" busy={action.busy} submit={submit}>
      <DateRange/>
      <label>Sayfa boyutu<select name="limit" defaultValue="24">
        {[24,48,72,168].map(value => <option key={value}>{value}</option>)}
      </select></label>
      <Feedback error={action.error}/>
    </SectionForm></div>
    {action.data && active && <section className="panel table-panel">
      <h2>Saatlik kayıtlar</h2>
      <DataTable label="Kayıtlı PTF fiyatları" columns={['Ölçüm zamanı','Saat','TL/MWh','USD/MWh']}
        rows={action.data.data.items.map(row => [local(row.measurement_time),row.hour,row.price,row.price_usd])}/>
      <div className="table-actions">
        <button type="button" className="secondary" disabled={action.busy || page===0}
          onClick={() => void action.run(() => load(active,limit,cursors[page-1],page-1))}>Önceki sayfa</button>
        <span>Sayfa {page+1}</span>
        <button type="button" className="secondary" disabled={action.busy || !cursor}
          onClick={() => {if(cursor) void action.run(() => load(active,limit,cursor,page+1), () => setCursors([...cursors.slice(0,page+1),cursor]));}}>Sonraki sayfa</button>
      </div>
    </section>}
  </>;
}

function DailySummary() {
  const action = useAction<Summary>();
  const [selected,setSelected] = useState('');
  function submit(values:FormData) {
    const day = formText(values,'date');
    void action.run(() => api('epias/PTF/Summary/' + day), () => setSelected(day));
  }
  return <>
    <div className="module-narrow"><SectionForm title="Günlük PTF özeti" label="Özeti getir" busy={action.busy} submit={submit}>
      <label>Tarih<input type="date" name="date" required/></label><Feedback error={action.error}/>
    </SectionForm></div>
    {action.data && <section className="panel table-panel"><h2>{date(selected)} / PTF özeti</h2>
      {action.data.count === 0 ? <p className="notice">Seçilen gün için kayıt bulunamadı.</p> : <dl className="parameter-list">
        <div><dt>Saatlik kayıt</dt><dd>{action.data.count}</dd></div>
        <div><dt>Ortalama</dt><dd>{action.data.average_price == null ? '—' : number(action.data.average_price) + ' TL/MWh'}</dd></div>
        <div><dt>En düşük / {local(action.data.min_time)}</dt><dd>{action.data.min_price == null ? '—' : number(action.data.min_price) + ' TL/MWh'}</dd></div>
        <div><dt>En yüksek / {local(action.data.max_time)}</dt><dd>{action.data.max_price == null ? '—' : number(action.data.max_price) + ' TL/MWh'}</dd></div>
      </dl>}
    </section>}
  </>;
}

function Ticket() {
  const action = useAction<ApiResult<string>>();
  const [revealed,setRevealed] = useState(false);
  const [copyMessage,setCopyMessage] = useState('');
  return <div className="module-narrow"><SectionForm title="EPİAŞ erişim bileti (TGT)"
    description="EPİAŞ kullanıcı bilgilerinizle bir erişim bileti alın." label="Erişim bileti al" busy={action.busy}
    submit={values => {setRevealed(false);setCopyMessage('');void action.run(() => post('epias/token',{username:formText(values,'username'),password:formText(values,'password')}));}}>
    <label>EPİAŞ kullanıcı adı<input name="username" autoComplete="off" required/></label>
    <label>EPİAŞ parolası<input name="password" type="password" autoComplete="off" required/></label>
    <Feedback error={action.error} message={action.data && !action.error ? 'Erişim bileti alındı.' : undefined}/>
    {action.data && !action.error && !action.busy && <div className="ticket-result">
      <button type="button" className="secondary" onClick={() => setRevealed(!revealed)}>{revealed ? 'Bileti gizle' : 'Bileti göster'}</button>
      {revealed && <><code>{action.data.data}</code>
        <button type="button" className="secondary" onClick={() => {
          const ticket = action.data?.data;
          if (ticket) navigator.clipboard?.writeText(ticket).then(() => setCopyMessage('Bilet kopyalandı.'), () => setCopyMessage('Bileti seçerek kopyalayın.'));
        }}>Kopyala</button></>}
      {copyMessage && <p role="status">{copyMessage}</p>}
    </div>}
  </SectionForm></div>;
}
