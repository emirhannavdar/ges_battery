'use client';

import {useState} from 'react';
import Link from 'next/link';
import {api,post} from '@/lib/client';
import {date,type ApiResult} from '@/lib/contracts';
import {useProfile} from './session-gate';
import {LocationRequired} from './account';
import {DataTable, Feedback, ModuleTabs, PageHead, SectionForm, formText, useAction} from './workspace';

const operatorTabs = [['tahmin','Tahmini aktar'],['kontrol','Eksik kayıtlar'],['gecmis','Geçmişi tamamla']] as const;
const adminTabs = [...operatorTabs, ['ayrinti','Ayrıntılı hava verisi']] as const;

type WeatherRecord = {datetime:string; temp:number; cloudcover:number; solarradiation:number; solarenergy:number; windspeed?:number; humidity?:number; conditions?:string};
type WeatherDay = WeatherRecord & {hours:WeatherRecord[]};
type WeatherData = {address:string; timezone:string; days:WeatherDay[]};
type Gaps = {eksik_tarihler:string[]; eksik_saatler:{tarih:string;saatler:string[]}[]};

export function Weather({requested}: {requested?:string}) {
  const {user} = useProfile();
  const tabs = user.role === 'admin' ? adminTabs : operatorTabs;
  const current = tabs.find(([id]) => id === requested)?.[0] ?? 'tahmin';
  return <>
    <PageHead title="Hava verisi" description="Konumunuz için simülasyonda kullanılan ışınım ve sıcaklık kayıtlarını hazırlayın."
      action={<Link href="/hesap" className="secondary">Konum ayarları</Link>}/>
    <ModuleTabs base="/hava" active={current} tabs={tabs}/>
    {user.location_id == null ? <LocationRequired/> : <WeatherOperation key={current} current={current}/>}
  </>;
}

function WeatherOperation({current}: {current:string}) {
  const action = useAction<ApiResult<WeatherData | Gaps | []>>();
  const check = current === 'kontrol';
  const backfill = current === 'gecmis';
  const full = current === 'ayrinti';
  const actionLabel = check ? 'Kayıtları kontrol et' : backfill ? 'Eksik veriyi al' : full ? 'Ayrıntılı veriyi getir' : 'Tahmini al ve kaydet';
  const reason = check ? 'Başlangıç tarihinden tahmin aralığının sonuna kadar eksik saatleri listeler.'
    : backfill ? 'Seçilen aralıkta eksik saat bulunan günleri tamamlar. En fazla 31 takvim günü seçin.'
    : full ? 'Konumunuz için ayrıntılı gün ve saat verilerini gösterir.'
    : 'Visual Crossing tahminini alır ve çalışma konumunuzun saatlik kayıtlarını günceller.';
  function submit(form:FormData) {
    void action.run(() => {
      const search = new URLSearchParams();
      if (check || backfill) search.set('baslangic_tarihi',formText(form,'start'));
      if (backfill) {
        const end = formText(form,'end');
        if (end < formText(form,'start')) throw new Error('Bitiş tarihi başlangıçtan önce olamaz.');
        search.set('bitis_tarihi',end);
      }
      if (check) return api('visual_crossing/controle/past/data?' + search);
      if (full) return api('visual_crossing/weather/full');
      return post(backfill ? 'weather/backfill?' + search : 'weather/import');
    });
  }
  const payload = action.data?.data;
  return <>
    <div className="module-narrow">
      <SectionForm title={tabsTitle(current)} description={reason} submit={submit} label={actionLabel} busy={action.busy}>
        {(check || backfill) && <div className="fields">
          <label>Başlangıç tarihi<input type="date" name="start" required/></label>
          {backfill && <label>Bitiş tarihi<input type="date" name="end" required/></label>}
        </div>}
        <Feedback error={action.error} message={action.data?.message}/>
      </SectionForm>
    </div>
    {payload && !Array.isArray(payload) && ('days' in payload
      ? <WeatherTable key={payload.days[0]?.datetime} data={payload} title={backfill ? 'Son alınan gün' : 'Hava kayıtları'}/>
      : <section className="panel table-panel"><h2>Eksik saatler</h2>
        <DataTable label="Eksik hava kayıtları" columns={['Tarih','Eksik saat sayısı','Saatler']}
          rows={payload.eksik_saatler.map(day => [date(day.tarih),day.saatler.length,day.saatler.join(', ')])}
          empty="Kontrol edilen aralıkta eksik saat yok."/>
      </section>)}
  </>;
}

function tabsTitle(id:string) {
  return adminTabs.find(([key]) => key === id)?.[1] ?? 'Hava verisi';
}

function WeatherTable({data, title}: {data:WeatherData;title:string}) {
  const [selected,setSelected] = useState('');
  const day = data.days.find(item => item.datetime === selected) ?? data.days[0];
  return <section className="panel table-panel">
    <header className="section-heading"><div><h2>{title}</h2><p>{data.address} / {data.timezone}</p></div>
      {day && <label>Gün<select value={day.datetime} onChange={event => setSelected(event.target.value)}>
        {data.days.map(item => <option key={item.datetime} value={item.datetime}>{date(item.datetime)}</option>)}
      </select></label>}
    </header>
    <DataTable label="Saatlik meteoroloji ölçümleri" columns={['Saat','Sıcaklık (°C)','Işınım (W/m²)','Güneş enerjisi (MJ/m²)','Bulut (%)','Rüzgâr (km/sa)','Nem (%)','Koşullar']}
      rows={day?.hours.map(hour => [hour.datetime.slice(0,5),hour.temp,hour.solarradiation,hour.solarenergy,hour.cloudcover,hour.windspeed,hour.humidity,hour.conditions]) ?? []}/>
  </section>;
}
