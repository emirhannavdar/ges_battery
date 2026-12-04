'use client';

import Link from 'next/link';
import {useEffect, useMemo, useState} from 'react';
import {ChevronDown, CircleAlert, CircleCheck, Clock, CloudSun, List} from 'lucide-react';
import {api, ApiError} from '@/lib/client';
import {date, number} from '@/lib/contracts';
import {Chart, type Series} from './chart';
import {Failure} from './data';
import {Dashboard} from './results';
import {useProfile} from './session-gate';
import {DataTable} from './workspace';

type ProductionDay = {date:string; points:{minute:number; kwh:number}[]; inverter_kwh?:number|null};
type ProductionSite = {inverter_count:number; inverter_ac_rated_kw:number};
type WeatherSummary = {
  il:string;
  ilce:string;
  hour_start:string;
  temperature_c:number|null;
  cloud_cover_pct:number|null;
  irradiance_w_m2:number|null;
};

type LiveOverview = {
  weather?:WeatherSummary|null;
  site?:ProductionSite|null;
  connected:boolean;
  active:boolean;
  latest:{
    minute_at:string;
    grid_power_kw:number;
    inverter_power_kw:number;
    inverters?:Record<string,number>;
  } | null;
  today:ProductionDay;
  yesterday:ProductionDay;
};

const minutes = Array.from({length:1440}, (_, value) =>
  String(Math.floor(value / 60)).padStart(2,'0') + ':' + String(value % 60).padStart(2,'0'));
const localTime = new Intl.DateTimeFormat('tr-TR', {
  dateStyle:'short', timeStyle:'short', timeZone:'Europe/Istanbul',
});

const localHour = new Intl.DateTimeFormat('tr-TR', {
  hour:'2-digit', minute:'2-digit', timeZone:'Europe/Istanbul',
});

function seriesFor(day:ProductionDay, label:string, tone:Series['tone']): Series {
  const values = Array<number|null>(minutes.length).fill(null);
  for (const point of day.points) {
    if (Number.isInteger(point.minute) && point.minute >= 0 && point.minute < minutes.length) {
      values[point.minute] = point.kwh;
    }
  }
  return {name:label,values,tone,markLast:true};
}

export function LiveProduction() {
  const {user} = useProfile();
  if (user.role !== 'admin' && user.role !== 'operator') return <Dashboard/>;
  return <Production key={user.location_id ?? 'no-location'} locationId={user.location_id}/>;
}

function Production({locationId}: {locationId:number|null}) {
  const [data,setData] = useState<LiveOverview>();
  const [error,setError] = useState('');
  const [attempt,setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    let lastResponse = '';

    async function refresh() {
      try {
        const response = await api<LiveOverview>('inverter/live/overview',{signal:controller.signal});
        if (controller.signal.aborted) return;
        const serialized = JSON.stringify(response);
        if (serialized !== lastResponse) {
          lastResponse = serialized;
          setData(response);
        }
        setError('');
      } catch(error) {
        if (controller.signal.aborted) return;
        const message = error instanceof ApiError && error.status === 404
          ? 'Canlı üretim API’si bulunamadı. FastAPI’de canlı üretim endpoint’ini kontrol edin.'
          : error instanceof Error ? error.message : 'Canlı üretim verisi alınamadı.';
        setError(message);
      }
      if (!controller.signal.aborted) timer = setTimeout(refresh,8000);
    }

    if (locationId != null) void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [attempt,locationId]);

  const yesterday = data?.yesterday;
  const today = data?.today;
  const series = useMemo(() => today && yesterday
    ? [seriesFor(today,'Bugün','green'),seriesFor(yesterday,'Dün','blue')]
    : [],[today,yesterday]);
  const hasProduction = Boolean(today?.points.length || yesterday?.points.length);

  return <>
    <header className="page-head production-head">
      <h1>Canlı üretim</h1>
      {locationId != null && <ProductionWeather weather={data?.weather} loading={!data && !error}/>}
      <Link href="/gunluk-ozet" className="secondary"><List size={16}/> Son günlük simülasyon</Link>
    </header>

    {locationId == null ? <section className="panel empty"><h2>Çalışma konumu seçin</h2>
      <p>Canlı üretim kayıtları hesabınızın çalışma konumuna göre gösterilir.</p>
      <Link href="/hesap" className="secondary">Konum ayarları</Link>
    </section> : !data ? error
      ? <Failure message={error} retry={() => setAttempt(value => value + 1)}/>
      : <section className="panel production-loading" aria-label="Canlı üretim yükleniyor" aria-busy="true">
        <div className="skeleton"/>
      </section>
    : <>
      <div className="panel production-status">
        <Connection data={data} error={error}/>
        <span>{data.latest ? 'Son kayıt ' + localTime.format(new Date(data.latest.minute_at)) : 'Henüz dakika kaydı yok'}</span>
      </div>

      <div className="production-summary">
        <section className="panel production-metrics" aria-labelledby="production-power-heading">
          <h2 id="production-power-heading">Son ölçüm · Güç</h2>
          <dl className="production-facts">
            <ProductionMetric name="İnvertörlerin toplam çıkışı" value={data.latest?.inverter_power_kw} unit="kW"/>
            <ProductionMetric name="Şebekeye verilen güç" value={data.latest?.grid_power_kw} unit="kW"/>
          </dl>
        </section>
        <section className="panel production-metrics" aria-labelledby="production-energy-heading">
          <h2 id="production-energy-heading">Günlük enerji</h2>
          <dl className="production-facts">
            <ProductionMetric name="Bugün üretilen" value={data.today.inverter_kwh} unit="kWh"/>
            <ProductionMetric name="Bugün şebekeye verilen" value={data.today.points.at(-1)?.kwh} unit="kWh"/>
            <ProductionMetric name="Dün şebekeye verilen" value={data.yesterday.points.at(-1)?.kwh} unit="kWh"/>
          </dl>
        </section>
      </div>

      {data.site && <SiteInverters site={data.site} readings={data.latest?.inverters}/>}

      {hasProduction ? <Chart
        title="Şebekeye verilen birikimli enerji"
        description={`Dün ${date(data.yesterday.date)} / Bugün ${date(data.today.date)} / TSİ`}
        unit="kWh"
        hours={minutes}
        series={series}
        labelInterval={239}
        animate={false}
      /> : <section className="panel empty">
        <h2>Üretim kaydı bekleniyor</h2>
        <p>Simülatör ilk dakika sonucunu gönderdiğinde grafik otomatik dolacak.</p>
        <Link href="/canli" className="secondary">Canlı oturumları görüntüle</Link>
      </section>}
      </>
    }
  </>;
}

function SiteInverters({site,readings}: {site:ProductionSite; readings?:Record<string,number>}) {
  const rows = Object.entries(readings ?? {}).sort(([a],[b]) => a.localeCompare(b,'tr',{numeric:true}))
    .map(([id, power]) => [id.replace(/^inverter_(\d+)$/, 'İnvertör $1'), power]);

  return <details className="panel production-inverters">
    <summary>
      <span><strong>Sahada {site.inverter_count} invertör</strong>
        <small>{number(site.inverter_ac_rated_kw)} kW AC / cihaz</small>
      </span>
      <ChevronDown size={18} aria-hidden="true"/>
    </summary>
    <DataTable label="İnvertör başına son AC çıkışı" columns={['İnvertör','Son AC çıkışı (kW)']}
      rows={rows} empty="Bu oturumda henüz invertör ölçümü yok."/>
  </details>;
}

function ProductionWeather({weather,loading}: {weather?:WeatherSummary|null; loading:boolean}) {
  const hasWeather = weather && [weather.temperature_c, weather.cloud_cover_pct, weather.irradiance_w_m2]
    .some(value => value != null);

  return <section className="production-weather" aria-label="Konuma ait saatlik hava verisi">
    <CloudSun size={22} aria-hidden="true"/>
    <div className="production-weather-location">
      {weather && <strong>{weather.ilce}, {weather.il}</strong>}
      {hasWeather
        ? <time dateTime={weather.hour_start}>{localHour.format(new Date(weather.hour_start))} TSİ</time>
        : <span>{loading ? 'Hava verisi yükleniyor' : 'Bu saat için hava verisi yok'}</span>}
    </div>
    {hasWeather && <dl className="production-weather-facts">
      {weather.temperature_c != null && <div><dt>Sıcaklık</dt><dd>{number(weather.temperature_c)} °C</dd></div>}
      {weather.cloud_cover_pct != null && <div><dt>Bulutluluk</dt><dd>%{number(weather.cloud_cover_pct)}</dd></div>}
      {weather.irradiance_w_m2 != null && <div><dt>Işınım</dt><dd>{number(weather.irradiance_w_m2)} W/m²</dd></div>}
    </dl>}
  </section>;
}

function Connection({data,error}: {data:LiveOverview; error:string}) {
  if (error) return <span className="production-connection red" role="status">
    <CircleAlert size={16}/> Bağlantı kontrol edilemiyor
  </span>;
  if (!data.connected) return <span className="production-connection red" role="status">
    <CircleAlert size={16}/> Simülatöre ulaşılamıyor
  </span>;
  if (!data.active || !data.latest) return <span className="production-connection" role="status">
    <Clock size={16}/> Veri bekleniyor
  </span>;
  return <span className="production-connection green" role="status">
    <CircleCheck size={16}/> Simülatör bağlı
  </span>;
}

function ProductionMetric({name, value, unit}: {name:string; value?:number|null; unit:string}) {
  return <div><dt>{name}</dt><dd>{value == null ? '—' : number(value)} <small>{unit}</small></dd></div>;
}
