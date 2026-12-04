'use client';
import Link from 'next/link';
import {useCallback,useState,type FormEvent} from 'react';
import {ArrowUpRight, GitCompareArrows, Search} from 'lucide-react';
import {api} from '@/lib/client';
import {date,number,type Comparison,type Detail,type Envelope} from '@/lib/contracts';
import {Chart,type Series} from './chart';
import {detail,Empty,Failure,list,simulationPage,Loading,useLoad} from './data';
import {energy} from './results';
import {NewLink} from './shell';

const pageSize = 24;

export function History() {
  const [filters,setFilters] = useState({search:'',day:'',order:'newest',offset:0});
  const {search,day,order,offset} = filters;
  const load = useCallback(() => {
    const params = new URLSearchParams({order,limit:String(pageSize),offset:String(offset)});
    if (search) params.set('search',search);
    if (day) params.set('simulation_date',day);
    return simulationPage(params);
  },[search,day,order,offset]);
  const query = useLoad(load);
  const rows = query.data?.simulations;
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setFilters({
      search:String(values.get('search')).trim().replace(/^#/,''),
      day:String(values.get('day')),
      order:String(values.get('order')),
      offset:0,
    });
  }
  return <><header className="page-head"><div><h1>Simülasyon geçmişi</h1><p>Kaydedilen günlük simülasyonları inceleyin.</p></div><NewLink/></header>
  <section className="panel table-panel">
    <form className="history-filters" onSubmit={submit}>
      <div className="filters"><label>Simülasyon ara<div className="search"><Search size={16}/><input name="search" maxLength={50} placeholder="ID veya tarih"/></div></label>
        <label>Simülasyon tarihi<input name="day" type="date"/></label>
        <label>Sıralama<select name="order" defaultValue="newest"><option value="newest">Yeni tarih önce</option><option value="oldest">Eski tarih önce</option></select></label>
      </div>
      <button className="secondary">Filtrele</button>
    </form>
    {query.error ? <Failure message={query.error} retry={query.retry}/> : !rows ? <Loading/> : rows.length === 0 ?
      <p className="notice">{day || search ? 'Filtrelerle eşleşen kayıt bulunamadı.' : 'Henüz günlük simülasyon kaydınız yok.'}</p> :
      <>
        <div className="table-scroll" tabIndex={0} role="region" aria-label="Simülasyon kayıtları"><table><thead><tr>{['Kayıt','Tarih','İnvertör','EKK (kW)','Üretim (kWh)','Şebeke (kWh)','Kısılan (kWh)','Detay'].map(label=><th scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody>{rows.map(row=><tr key={row.id}><th scope="row">#{row.id}</th><td>{date(row.simulation_date)}</td><td>{row.inverter_count}</td><td>{row.ekk_active_power_limit_kw == null ? '—' : number(row.ekk_active_power_limit_kw)}</td><td>{number(row.total_inverter_energy_kwh)}</td><td>{number(row.total_grid_energy_kwh)}</td><td>{row.total_curtailed_energy_kwh == null ? '—' : number(row.total_curtailed_energy_kwh)}</td><td><Link href={'/sonuclar/'+row.id} aria-label={'Simülasyon '+row.id+' detayını görüntüle'} className="icon-button"><ArrowUpRight size={17}/></Link></td></tr>)}</tbody></table></div>
        <div className="table-actions">
          <button className="secondary" disabled={offset === 0} onClick={() => setFilters({...filters,offset:Math.max(0,offset-pageSize)})}>Önceki sayfa</button>
          <span>Sayfa {offset / pageSize + 1}</span>
          <button className="secondary" disabled={query.data?.next_offset == null} onClick={() => {
            if (query.data?.next_offset != null) setFilters({...filters,offset:query.data.next_offset});
          }}>Sonraki sayfa</button>
        </div>
      </>}
  </section></>;
}

export function Compare() {
  const query = useLoad(list);
  const [ids,setIds] = useState<[string,string]>();
  const [error,setError] = useState('');
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const a = String(form.get('a')), b = String(form.get('b'));
    if(a===b){setError('İki farklı simülasyon seçmelisiniz.');return;}
    setError('');
    setIds([a,b]);
  }
  return <><header className="page-head"><div><h1>Senaryo karşılaştırma</h1><p>İki simülasyonun yapılandırmasını, hava koşullarını ve enerji sonuçlarını inceleyin.</p></div></header>
    {query.error ? <Failure message={query.error} retry={query.retry}/> : !query.data ? <Loading/> : query.data.length<2 ? <Empty comparison/> : <form className="panel settings" onSubmit={submit}><div className="fields">{[['a','Referans senaryo'],['b','Karşılaştırılan senaryo']].map(([key,label])=><label key={key}>{label}<select name={key} required defaultValue=""><option value="" disabled>Simülasyon seçin</option>{query.data?.map(row=><option key={row.id} value={row.id}>#{row.id} ({date(row.simulation_date)})</option>)}</select></label>)}</div>{error && <p className="notice danger" role="alert">{error}</p>}<button className="primary"><GitCompareArrows size={16}/> Karşılaştır</button></form>}
    {ids && <ComparisonResults ids={ids}/>}</>;
}

function ComparisonResults({ids:[a,b]}:{ids:[string,string]}) {
  const load = useCallback(async()=>{
    const {data} = await api<Envelope<Comparison>>('inverter/simulations/compare?'+new URLSearchParams({simulation_id_1:a,simulation_id_2:b}));
    const runs = await Promise.all([detail(data.scenario_1.id),detail(data.scenario_2.id)]);
    return {runs,delta:data.comparison};
  },[a,b]);
  const query = useLoad(load);
  if(query.error) return <Failure message={query.error} retry={query.retry}/>;
  if(!query.data) return <Loading/>;
  const {runs,delta} = query.data;
  const hours = Array.from(new Set(runs.flatMap(run=>run.hourly_results.map(hour=>hour.hour.slice(0,5))))).sort();
  function series(key:'grid_power_kw'|'inverter_power_kw'|'irradiance_w_m2'|'ambient_temperature_c'):Series[] {
    return runs.map((run,index)=>{
      const values = new Map(run.hourly_results.map(hour=>[hour.hour.slice(0,5),hour[key]]));
      return {name:'#'+run.id,tone:index?'green':'amber',values:hours.map(hour=>values.get(hour)??null)};
    });
  }
  const metrics:[string,(run:Detail)=>string][] = [
    ['Tarih',run=>date(run.simulation_date)],['İnvertör sayısı',run=>number(run.inverter_count)],
    ['AC nominal güç',run=>number(run.inverter_ac_rated_kw)+' kW'],['DC nominal güç',run=>number(run.inverter_dc_rated_kw)+' kW'],
    ['EKK limiti',run=>number(run.ekk_active_power_limit_kw)+' kW'],
    ['Trafo verimi',run=>'%'+number(run.transformer_efficiency*100)],
    ...energy.map(([key,label]):[string,(run:Detail)=>string]=>[label,run=>number(run[key])+' kWh']),
  ];
  return <>
    <section className="panel table-panel"><h2>Senaryo özeti</h2><p className="muted">{delta.same_weather_date?'Simülasyon tarihleri aynı.':'Simülasyon tarihleri farklı. Enerji farkını değerlendirirken ışınımı ve sıcaklığı da inceleyin.'}</p>
      <dl className="facts"><div><dt>Şebeke enerjisi farkı (ikinci − birinci)</dt><dd>{number(delta.grid_energy_difference_kwh)} kWh</dd></div><div><dt>Referansa göre değişim</dt><dd>{delta.grid_energy_change_percent===null?'Referans enerji sıfır':'%'+number(delta.grid_energy_change_percent)}</dd></div></dl>
      <div className="table-scroll" tabIndex={0} aria-label="Senaryo özeti"><table><thead><tr><th scope="col">Ölçüm</th>{runs.map(run=><th key={run.id} scope="col"><Link href={'/sonuclar/'+run.id}>Simülasyon #{run.id}</Link></th>)}</tr></thead><tbody>{metrics.map(([label,format])=><tr key={label}><th scope="row">{label}</th>{runs.map(run=><td key={run.id}>{format(run)}</td>)}</tr>)}</tbody></table></div>
    </section>
    <div className="chart-grid">{([
      ['Saatlik invertör gücü','kW','inverter_power_kw'],['Saatlik şebeke gücü','kW','grid_power_kw'],
      ['Güneş ışınımı','W/m²','irradiance_w_m2'],['Ortam sıcaklığı','°C','ambient_temperature_c'],
    ] as const).map(([title,unit,key])=><Chart key={key} title={title} unit={unit} hours={hours} series={series(key)}/>)}</div>
  </>;
}
