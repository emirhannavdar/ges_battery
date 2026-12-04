'use client';

import {api, ApiError} from '@/lib/client';
import {useLoad, Failure} from './data';
import {PageHead} from './workspace';

type Health = {status:'ready'|'degraded'; checks:{postgres:string; redis:string}};

async function readHealth() {
  try {
    return await api<Health>('health/ready');
  } catch(error) {
    if (error instanceof ApiError && error.status === 503 && error.body && typeof error.body === 'object'
      && 'status' in error.body && error.body.status === 'degraded' && 'checks' in error.body) return error.body as Health;
    throw error;
  }
}

export function ServiceStatus() {
  const result = useLoad(readHealth);
  return <>
    <PageHead title="Servis durumu" description="FastAPI’nin PostgreSQL ve Redis bağlantılarını kontrol edin."
      action={<button type="button" className="secondary" onClick={result.retry}>Yenile</button>}/>
    {result.error ? <Failure message={result.error} retry={result.retry}/> : !result.data ? <p className="notice" role="status">Servisler kontrol ediliyor…</p> :
      <section className="panel table-panel"><header className="section-heading"><h2>Bağlantılar</h2>
        <span className={'status-label ' + (result.data.status === 'ready' ? 'green' : 'red')}>{result.data.status === 'ready' ? 'Hazır' : 'Kısıtlı çalışıyor'}</span></header>
        <dl className="parameter-list">{([['postgres','PostgreSQL'],['redis','Redis']] as const).map(([key,title]) =>
          <div key={key}><dt>{title}</dt><dd>{result.data?.checks[key] === 'ok' ? 'Erişilebilir' : 'Erişilemiyor'}</dd></div>)}</dl>
      </section>}
  </>;
}
