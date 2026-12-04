'use client';

import {useEffect, useState} from 'react';
import {useRouter} from 'next/navigation';
import {api, post} from '@/lib/client';
import {LocationRequired} from './account';
import {Failure, useLoad} from './data';
import {useProfile} from './session-gate';
import {
  DataTable, Feedback, PageHead, SectionForm, formText, useAction,
} from './workspace';

type LiveSession = {
  id: string;
  started_at: string;
  stopped_at: string | null;
};

type MinuteReading = {
  minute_at: string;
  reading: {
    total: {active_power_kw: number};
    transformer: {output_power_kw: number; loss_kw: number};
    energy_analyzer: {active_power_kw: number; energy_kwh: number};
    curtailment: {available_active_power_kw: number; curtailed_power_kw: number};
    ekk: {active_power_limit_exceeded: boolean};
    inverters: Record<string, {
      solarradiation: number;
      ambient_temperature_c: number;
    }>;
  };
};

type ReadingsResponse = {
  session: LiveSession;
  readings: MinuteReading[];
};

const base = 'inverter/live/sessions';
const loadSessions = () => api<{sessions: LiveSession[]}>(base);

const localTime = new Intl.DateTimeFormat('tr-TR', {
  dateStyle: 'short',
  timeStyle: 'medium',
  timeZone: 'Europe/Istanbul',
});

export function LiveSimulation({id}: {id: string}) {
  const router = useRouter();
  const {user} = useProfile();
  const sessions = useLoad(loadSessions);
  const start = useAction<{id: string}>();

  function selectSession(next: string) {
    router.replace(next ? `/canli?id=${encodeURIComponent(next)}` : '/canli');
  }

  return <>
    <PageHead
      title="Canlı simülasyon"
      description="Saatlik hava verisinden hesaplanan dakika sonuçlarını izleyin."
    />

    <div className="module-grid">
      {user.location_id == null ? <LocationRequired/> :
        <SectionForm
          title="Yeni canlı oturum"
          label="Canlı simülasyonu başlat"
          busy={start.busy}
          submit={values => void start.run(
            () => post<{id: string}>(base, {
              inverter_count: Number(formText(values, 'inverter_count')),
            }),
            result => {
              sessions.retry();
              selectSession(result.id);
            },
          )}
        >
          <label>İnvertör sayısı
            <input name="inverter_count" type="number" min={1} max={100}
              defaultValue={3} required/>
          </label>
          <Feedback error={start.error}/>
        </SectionForm>}

      <section className="panel table-panel">
        <h2>Oturum seç</h2>
        {sessions.error ? <Failure message={sessions.error} retry={sessions.retry}/> :
          !sessions.data ? <p role="status">Oturumlar yükleniyor…</p> :
          <label>Canlı oturum
            <select value={id} onChange={event => selectSession(event.target.value)}>
              <option value="">Oturum seçin</option>
              {sessions.data.sessions.map(session =>
                <option key={session.id} value={session.id}>
                  {localTime.format(new Date(session.started_at))}
                  {session.stopped_at ? ' — Durduruldu' : ' — Çalışıyor'}
                </option>
              )}
            </select>
          </label>}
      </section>
    </div>

    {id && <LiveReadings key={id} id={id} onStop={sessions.retry}/>}
  </>;
}

function LiveReadings({id, onStop}: {id: string; onStop: () => void}) {
  const path = `${base}/${encodeURIComponent(id)}`;
  const [session, setSession] = useState<LiveSession>();
  const [rows, setRows] = useState<MinuteReading[]>([]);
  const [error, setError] = useState('');
  const stop = useAction<{stopped_at: string}>();
  const stopped = stop.data?.stopped_at ?? session?.stopped_at;

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    let after: string | undefined;
    const limit = 120;

    async function poll() {
      let nextDelay = 5000;
      try {
        const search = new URLSearchParams({limit: String(limit)});
        if (after) search.set('after', after);

        const data = await api<ReadingsResponse>(`${path}/readings?${search}`);
        if (cancelled) return;

        setSession(data.session);
        setError('');

        if (data.readings.length) {
          after = data.readings.at(-1)?.minute_at;
          setRows(previous => [...previous, ...data.readings].slice(-240));
        }

        if (data.readings.length === limit) nextDelay = 0;
        else if (data.session.stopped_at) return;
      } catch (cause) {
        if (cancelled) return;
        setError(cause instanceof Error ? cause.message : 'Dakika kayıtları alınamadı.');
      }

      if (!cancelled) timer = setTimeout(poll, nextDelay);
    }

    void poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [path]);

  return <section className="panel table-panel">
    <header className="section-heading">
      <div>
        <h2>Dakikalık sonuçlar</h2>
        <p>{!session ? 'Oturum okunuyor…' : stopped ? 'Durduruldu' : 'Çalışıyor'}</p>
      </div>
      {session && !stopped && <button
        type="button"
        className="secondary"
        disabled={stop.busy}
        onClick={() => void stop.run(() => post(`${path}/stop`), onStop)}
      >Oturumu durdur</button>}
    </header>

    <Feedback error={error || stop.error}/>
    <DataTable
      label="Canlı simülasyon kayıtları"
      columns={[
        'Zaman (TSİ)', 'Işınım (W/m²)', 'Sıcaklık (°C)',
        'Kullanılabilir güç (kW)', 'İnvertör çıkışı (kW)',
        'Kısılan güç (kW)', 'Şebeke (kW)', 'Trafo kaybı (kW)',
        'Analizör gücü (kW)', 'Birikimli enerji (kWh)', 'EKK aşımı',
      ]}
      rows={rows.map(({minute_at, reading}) => {
        const weather = Object.values(reading.inverters)[0];

        return [
          localTime.format(new Date(minute_at)),
          weather?.solarradiation,
          weather?.ambient_temperature_c,
          reading.curtailment.available_active_power_kw,
          reading.total.active_power_kw,
          reading.curtailment.curtailed_power_kw,
          reading.transformer.output_power_kw,
          reading.transformer.loss_kw,
          reading.energy_analyzer.active_power_kw,
          reading.energy_analyzer.energy_kwh,
          reading.ekk.active_power_limit_exceeded ? 'Var' : 'Yok',
        ];
      })}
      empty={stopped ? 'Bu oturumda dakika kaydı yok.' : 'İlk dakika kaydı bekleniyor.'}
    />
  </section>;
}