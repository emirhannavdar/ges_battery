'use client';

import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useCallback, useState} from 'react';
import {Activity, ClipboardCopy, Play, RotateCcw} from 'lucide-react';
import {api,post} from '@/lib/client';
import {number} from '@/lib/contracts';
import {useProfile} from './session-gate';
import {useLoad,Failure,Loading} from './data';
import {LocationRequired} from './account';
import {DataTable, Feedback, PageHead, SectionForm, formText, useAction} from './workspace';

type Status = 'created'|'running';
type Session = {id:string; inverter_count:number; status:Status; created_at?:string};
type Reading = {status:string; dc_power_kw:number; ac_power_kw:number; reactive_power_kvar:number; energy_kwh:number};
type Telemetry = {status:Status; current_time:string|null; data:Record<string,Reading>};
type Step = {data:{simulation:{current_time:string}; total:{active_power_kw:number;reactive_power_kvar:number};
  transformer:{output_power_kw:number;loss_kw:number}; curtailment:{curtailed_power_kw:number;curtailed_energy_kwh:number}}};
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const states:Record<Status,string> = {created:'Başlatılmadı',running:'Çalışıyor'};
const inverterStates:Record<string,string> = {off:'Kapalı', standby:'Beklemede', running:'Çalışıyor', fault:'Arıza'};

export function SimulationSessions({id}: {id?:string}) {
  return <>
    <PageHead title="Adımlı simülasyon" description="Bir invertör oturumu açın, saati ilerletin ve arıza senaryolarını deneyin."
      action={id && <Link className="secondary" href="/oturumlar">Oturum listesi</Link>}/>
    {id && uuid.test(id) ? <SessionDetail key={id} id={id}/> : <SessionList invalid={!!id}/>}
  </>;
}

const listSessions = () => api<{sessions:Session[]}>('inverter/sessions');
function SessionList({invalid}: {invalid:boolean}) {
  const result = useLoad(listSessions);
  const create = useAction<{simulation_id:string}>();
  const open = useAction<string>();
  const router = useRouter();
  const move = (id:string) => router.push('/oturumlar?id=' + encodeURIComponent(id));
  return <>
    {invalid && <Feedback error="Oturum kimliği geçersiz."/>}
    <div className="module-grid">
      <SectionForm title="Yeni oturum" label="Oturumu oluştur" busy={create.busy}
        submit={values => void create.run(() => post('inverter/sessions',{inverter_count:Number(formText(values,'count'))}), value => move(value.simulation_id))}>
        <label>İnvertör sayısı<input name="count" type="number" min={1} max={100} defaultValue={3} required/></label>
        <Feedback error={create.error}/>
      </SectionForm>
      <SectionForm title="Kimlikle oturum aç" label="Oturumu aç" busy={open.busy}
        submit={values => void open.run(async () => {
          const id = formText(values,'id').trim();
          if (!uuid.test(id)) throw new Error('Geçerli bir oturum kimliği girin.');
          return id;
        }, move)}>
        <label>Oturum kimliği<input name="id" required placeholder="Oturumun UUID değeri"/></label>
        <Feedback error={open.error}/>
      </SectionForm>
    </div>
    {result.error ? <Failure message={result.error} retry={result.retry}/> : !result.data ? <Loading/> :
      <section className="panel table-panel"><h2>Son oturumlar</h2>
        {result.data.sessions.length === 0 ? <p className="notice">Henüz adımlı simülasyon oturumunuz yok.</p> :
          <div className="table-scroll" role="region" tabIndex={0} aria-label="Simülasyon oturumları">
            <table><thead><tr><th scope="col">Oturum</th><th scope="col">İnvertör</th><th scope="col">Durum</th></tr></thead>
              <tbody>{result.data.sessions.map(session => <tr key={session.id}><th scope="row">
                <Link href={'/oturumlar?id=' + session.id}>{session.id}</Link></th>
                <td>{session.inverter_count}</td><td>{states[session.status] ?? session.status}</td></tr>)}</tbody>
            </table>
          </div>}
      </section>}
  </>;
}

function SessionDetail({id}: {id:string}) {
  const {user} = useProfile();
  const base = 'inverter/sessions/' + id;
  const load = useCallback(async () => {
    const [session,telemetry] = await Promise.all([api<Session>(base), api<Telemetry>(base + '/data')]);
    return {session,telemetry};
  },[base]);
  const result = useLoad(load);
  const [updated,setUpdated] = useState<{session:Session;telemetry:Telemetry}>();
  const [step,setStep] = useState<Step['data']>();
  const [confirmReset,setConfirmReset] = useState(false);
  const [copied,setCopied] = useState('');
  const action = useAction<{message:string;reloadError?:string}>();
  const data = updated ?? result.data;
  const running = data?.telemetry.status === 'running';

  function change(path:string, message:string, values?:object, onSaved?:(value:unknown)=>void) {
    void action.run(async () => {
      const response = await post(base + '/' + path, values);
      onSaved?.(response);
      try {
        setUpdated(await load());
        return {message};
      } catch(error) {
        return {message, reloadError:error instanceof Error ? error.message : 'Oturum yeniden okunamadı.'};
      }
    });
  }
  if (!data) return result.error ? <Failure message={result.error} retry={result.retry}/> : <Loading/>;
  const {session,telemetry} = data;
  const inverters = Object.entries(telemetry.data);
  const faults = inverters.filter(([,reading]) => reading.status.toLowerCase() === 'fault');
  const active = inverters.filter(([,reading]) => reading.status.toLowerCase() !== 'fault');
  return <>
    <section className="panel table-panel">
      <div className="section-heading"><div><h2>Oturum bilgisi</h2><p className="session-id">{id}</p></div>
        <button className="secondary" onClick={() => {
          if (!navigator.clipboard) {setCopied('Oturum kimliğini seçerek kopyalayın.'); return;}
          void navigator.clipboard.writeText(id).then(() => setCopied('Oturum kimliği kopyalandı.'), () => setCopied('Oturum kimliğini seçerek kopyalayın.'));
        }}><ClipboardCopy size={16}/> Kimliği kopyala</button>
      </div>
      {copied && <p role="status">{copied}</p>}
      <dl className="facts">
        <div><dt>Durum</dt><dd>{states[telemetry.status] ?? telemetry.status}</dd></div>
        <div><dt>İnvertör</dt><dd>{session.inverter_count}</dd></div>
        <div><dt>Simülasyon saati</dt><dd>{telemetry.current_time?.replace('T',' ') ?? 'Henüz ilerletilmedi'}</dd></div>
      </dl>
      <div className="table-actions">
        <button className="primary" disabled={running || action.busy} onClick={() => change('start','Oturum başlatıldı.')}><Play size={16}/> Oturumu başlat</button>
        <button className="secondary" disabled={action.busy} onClick={() => {
          void action.run(async () => {setUpdated(await load());return {message:'Oturum verileri güncellendi.'};});
        }}><Activity size={16}/> Veriyi yenile</button>
        <button className="secondary" disabled={!running || action.busy} onClick={() => setConfirmReset(!confirmReset)}><RotateCcw size={16}/> Oturumu sıfırla</button>
      </div>
      {confirmReset && <div className="notice confirm-row"><span>Bu oturumdaki saat ve invertör durumları başa dönecek.</span>
        <button type="button" className="secondary" onClick={() => setConfirmReset(false)}>Vazgeç</button>
        <button type="button" className="primary" disabled={action.busy} onClick={() => change('reset','Oturum sıfırlandı.',undefined,() => {setStep(undefined);setConfirmReset(false);})}>Sıfırlamayı onayla</button>
      </div>}
      <Feedback error={action.error || action.data?.reloadError} message={action.data?.message}/>
    </section>

    {running && <div className="module-grid">
      {user.location_id == null ? <LocationRequired/> : <SectionForm title="Saati ilerlet" label="Adımı çalıştır" busy={action.busy}
        description="Seçilen saat için konumunuza ait hava kaydı gerekir." submit={values => {
          change('step','Simülasyon saati ilerletildi.', {
            hangi_gun:formText(values,'date'), saat_kac:formText(values,'time') + ':00', dt_seconds:Number(formText(values,'seconds')),
          }, response => setStep((response as Step).data));
        }}>
        <div className="fields"><label>Tarih<input type="date" name="date" required/></label><label>Saat<input type="time" name="time" step={3600} defaultValue="11:00" required/></label></div>
        <label>Adım süresi (saniye)<input type="number" name="seconds" min={1} defaultValue={3600} required/></label>
      </SectionForm>}
      <div className="module-stack">
        {active.length > 0 && <SectionForm title="İnvertör arızası oluştur" label="Arıza uygula" busy={action.busy}
          submit={values => change('fault','İnvertör arızaya alındı.',{inverter_id:formText(values,'inverter'),reason:formText(values,'reason').trim()})}>
          <label>İnvertör<select name="inverter" required>{active.map(([key]) => <option key={key}>{key}</option>)}</select></label>
          <label>Arıza nedeni<input name="reason" required maxLength={300}/></label>
        </SectionForm>}
        {faults.length > 0 && <SectionForm title="İnvertör arızasını temizle" label="Arızayı temizle" busy={action.busy}
          submit={values => change('fault/reset/' + encodeURIComponent(formText(values,'inverter')),'İnvertör arızası temizlendi.')}>
          <label>Arızalı invertör<select name="inverter" required>{faults.map(([key]) => <option key={key}>{key}</option>)}</select></label>
        </SectionForm>}
      </div>
    </div>}

    {step && <section className="panel table-panel"><h2>Son adım / {step.simulation.current_time.replace('T',' ')}</h2>
      <dl className="facts">
        <div><dt>İnvertör gücü</dt><dd>{number(step.total.active_power_kw)} kW</dd></div>
        <div><dt>Şebeke gücü</dt><dd>{number(step.transformer.output_power_kw)} kW</dd></div>
        <div><dt>Trafo kaybı</dt><dd>{number(step.transformer.loss_kw)} kW</dd></div>
        <div><dt>Kısılan enerji</dt><dd>{number(step.curtailment.curtailed_energy_kwh)} kWh</dd></div>
      </dl></section>}
    <section className="panel table-panel"><h2>İnvertör ölçümleri</h2>
      <DataTable label="Oturum invertörleri" columns={['İnvertör','Durum','DC (kW)','AC (kW)','Reaktif (kVAr)','Enerji (kWh)']}
        rows={inverters.map(([name,value]) => [name,inverterStates[value.status.toLowerCase()] ?? value.status,value.dc_power_kw,value.ac_power_kw,value.reactive_power_kvar,value.energy_kwh])}/>
    </section>
  </>;
}
