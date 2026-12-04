'use client';

import Link from 'next/link';
import {useEffect, useMemo, useState} from 'react';
import {ArrowUp, CircleAlert, CircleCheck, Clock, CloudSun, List, Zap} from 'lucide-react';
import {api, ApiError} from '@/lib/client';
import {date, number} from '@/lib/contracts';
import {Chart, type Series} from './chart';
import {Failure} from './data';
import {Dashboard} from './results';
import {useProfile} from './session-gate';

type ProductionDay = {date:string; points:{minute:number; kwh:number}[]; inverter_kwh?:number|null};
type ProductionSite = {inverter_count:number; inverter_ac_rated_kw:number; started_at?:string};
type WeatherSummary = {
  il:string;
  ilce:string;
  hour_start:string;
  temperature_c:number|null;
  cloud_cover_pct:number|null;
  irradiance_w_m2:number|null;
  last_updated_at?:string|null;
  usable?:boolean;
};

type InverterTelemetry = {
  status:string|null;
  fault_reason?:string|null;
  energy_kwh:number|null;
  cell_temperature_c:number|null;
};
type LiveOverview = {
  weather?:WeatherSummary|null;
  weather_refresh_status?:'rate_limited'|'failed'|null;
  site?:ProductionSite|null;
  connected:boolean;
  active:boolean;
  stale?:boolean;
  latest:{
    minute_at:string;
    grid_power_kw:number;
    inverter_power_kw:number;
    inverters?:Record<string,number>;
    inverter_telemetry?:Record<string,InverterTelemetry>;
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

      {!error && data.active && data.connected && <WeatherSourceStatus data={data}/>}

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

      {data.site && <SiteInverters site={data.site} data={data} requestFailed={Boolean(error)}/>}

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

const inverterStatuses: Record<string,string> = {
  running:'Üretimde',
  standby:'Beklemede',
  off:'Kapalı',
};

function getInverterCardState(
  ageMinutes:number,
  hasReading:boolean,
  telemetry:InverterTelemetry|undefined,
  data:LiveOverview,
  requestFailed:boolean,
) {
  const expired = ageMinutes >= 30;
  const weatherMissing = data.connected && !requestFailed && data.weather?.usable === false;
  if (telemetry?.status === 'fault') {
    return {tone:'error',label:telemetry.fault_reason?.trim() || 'İnvertör arızası',expired};
  }
  if (!data.active) return {tone:expired ? 'error' : ageMinutes >= 5 ? 'warning' : 'neutral',label:'Oturum durduruldu',expired};
  if (weatherMissing) {
    return {tone:expired ? 'error' : 'warning',label:'Hava verisi bekleniyor',expired};
  }
  if (expired) {
    return {tone:'error',label:requestFailed ? 'Veri servisine ulaşılamıyor' : 'İletişim hatası',expired};
  }
  if (ageMinutes >= 5) return {tone:'warning',label:ageMinutes + ' dakikadır veri yok',expired};
  if (requestFailed || !data.connected) return {tone:'neutral',label:'Bağlantı kesildi',expired};
  if (!hasReading) return {tone:'neutral',label:'İlk ölçüm bekleniyor',expired};

  const label = telemetry?.status ? inverterStatuses[telemetry.status] : undefined;
  return {tone:'live',label:label ?? 'Ölçüm güncel',expired};
}

function SiteInverters({site,data,requestFailed}: {site:ProductionSite; data:LiveOverview; requestFailed:boolean}) {
  const [now,setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()),1000);
    return () => clearInterval(timer);
  }, []);

  const {latest} = data;
  const ratedPower = site.inverter_ac_rated_kw;

  return <section className="production-inverters" aria-labelledby="production-inverters-heading">
    <header>
      <h2 id="production-inverters-heading">Saha invertörleri</h2>
      <p>Sahada {site.inverter_count} invertör, cihaz başına {number(ratedPower)} kW AC</p>
    </header>
    <ul className="production-inverter-grid">
      {Array.from({length:site.inverter_count}, (_,index) => {
        const id = 'inverter_' + (index + 1);
        const power = latest?.inverters?.[id];
        const telemetry = latest?.inverter_telemetry?.[id];
        const measuredAt = power != null ? latest?.minute_at : undefined;
        const since = measuredAt ?? site.started_at;
        const ageMinutes = since ? Math.max(0,Math.floor((now - Date.parse(since)) / 60000)) : 0;
        const state = getInverterCardState(ageMinutes,power != null,telemetry,data,requestFailed);
        const shownPower = state.expired ? undefined : power;
        const energy = state.expired ? undefined : telemetry?.energy_kwh;
        const temperature = state.expired ? undefined : telemetry?.cell_temperature_c;

        return <li key={id} className="panel production-inverter-card" data-state={state.tone}>
          <div className="production-inverter-title">
            <Zap size={16} aria-hidden="true"/>
            <h3>İnvertör {index + 1}</h3>
            {state.tone === 'live' && <ArrowUp size={18} className="production-inverter-indicator" aria-hidden="true"/>}
            {state.tone === 'warning' && <Clock size={17} className="production-inverter-indicator" aria-hidden="true"/>}
            {state.tone === 'error' && <CircleAlert size={17} className="production-inverter-indicator" aria-hidden="true"/>}
          </div>
          <div className="production-inverter-output">
            <span>AC çıkışı</span>
            <strong>{shownPower == null ? '—' : <>{number(shownPower)} <small>kW</small></>}</strong>
          </div>
          <div className="production-inverter-load">
            <span>{state.label}</span>
            {shownPower != null && <meter aria-label="Nominal AC gücüne oran" min={0} max={ratedPower}
              value={Math.min(shownPower,ratedPower)} className="production-inverter-meter"/>}
          </div>
          <dl className="production-inverter-meta">
            <div><dt>Oturum enerjisi</dt><dd>{energy == null ? '—' : number(energy) + ' kWh'}</dd></div>
            <div><dt>Panel hücresi</dt><dd>{temperature == null ? '—' : number(temperature) + ' °C'}</dd></div>
          </dl>
          {measuredAt && <time dateTime={measuredAt}>
            Son ölçüm {localTime.format(new Date(measuredAt))}
          </time>}
        </li>;
      })}
    </ul>
  </section>;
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

function WeatherSourceStatus({data}: {data:LiveOverview}) {
  const {weather,weather_refresh_status: refreshStatus} = data;
  const missing = weather?.usable === false;
  const usingCache = weather?.usable === true && Boolean(refreshStatus);
  if (!missing && !usingCache) return null;

  const detail = refreshStatus === 'rate_limited' ? 'Hava sağlayıcısının istek sınırına ulaşıldı.'
    : refreshStatus === 'failed' ? 'Sağlayıcıdan yeni hava verisi alınamadı.'
    : 'Bu saat için geçerli ışınım veya sıcaklık kaydı gerekiyor.';
  const lastUpdated = weather?.last_updated_at;

  return <aside className="panel production-weather-notice" data-tone={missing ? 'missing' : 'cached'} role="status">
    {missing ? <Clock size={18} aria-hidden="true"/> : <CloudSun size={18} aria-hidden="true"/>}
    <div>
      <strong>{missing ? 'Hava verisi bekleniyor' : 'Kayıtlı hava verisi kullanılıyor'}</strong>
      <p>{detail}</p>
    </div>
    {lastUpdated && <time dateTime={lastUpdated}>Son kayıt güncellemesi {localTime.format(new Date(lastUpdated))} TSİ</time>}
  </aside>;
}

function Connection({data,error}: {data:LiveOverview; error:string}) {
  if (error) return <span className="production-connection red" role="status">
    <CircleAlert size={16}/> Bağlantı kontrol edilemiyor
  </span>;
  if (!data.connected) return <span className="production-connection red" role="status">
    <CircleAlert size={16}/> Simülatöre ulaşılamıyor
  </span>;
  if (data.active && data.weather?.usable === false) return <span className="production-connection green" role="status">
    <CircleCheck size={16}/> Simülatör bağlı
  </span>;
  if (!data.active || !data.latest) return <span className="production-connection" role="status">
    <Clock size={16}/> Veri bekleniyor
  </span>;
  if (data.stale) return <span className="production-connection red" role="status">
    <Clock size={16}/> Yeni ölçüm bekleniyor
  </span>;
  return <span className="production-connection green" role="status">
    <CircleCheck size={16}/> Simülatör bağlı
  </span>;
}

function ProductionMetric({name, value, unit}: {name:string; value?:number|null; unit:string}) {
  return <div><dt>{name}</dt><dd>{value == null ? '—' : number(value)} <small>{unit}</small></dd></div>;
}
