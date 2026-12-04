'use client';

import Link from 'next/link';
import {useRef, useState, type ReactNode} from 'react';
import {ChevronRight, RefreshCw} from 'lucide-react';
import {number} from '@/lib/contracts';

export function PageHead({title, description, action}: {title:string; description?:string; action?:ReactNode}) {
  return <header className="page-head"><div><h1>{title}</h1>{description && <p>{description}</p>}</div>{action}</header>;
}

export function ModuleTabs({base, active, tabs}: {base:string; active:string; tabs:readonly (readonly [string,string])[]}) {
  return <nav className="module-tabs" aria-label="Bu sayfadaki işlemler">
    {tabs.map(([id,label]) => <Link key={id} href={base + (id === tabs[0][0] ? '' : '?islem=' + id)}
      aria-current={active === id ? 'page' : undefined} scroll={false}>{label}</Link>)}
  </nav>;
}

export function SectionForm({title, description, submit, busy, label, children}: {
  title:string; description?:string; submit:(values:FormData)=>void; busy:boolean; label:string; children:ReactNode;
}) {
  return <form className="panel module-form" aria-busy={busy} onSubmit={event => {
    event.preventDefault();
    submit(new FormData(event.currentTarget));
  }}>
    <header><h2>{title}</h2>{description && <p>{description}</p>}</header>
    <fieldset disabled={busy}>{children}</fieldset>
    <button className="primary" disabled={busy}>{busy ? 'İşlem sürüyor…' : label}{busy ? <RefreshCw size={16}/> : <ChevronRight size={16}/>}</button>
  </form>;
}

export function Feedback({error, message}: {error?:string; message?:string}) {
  if (error) return <p className="notice danger" role="alert">{error}</p>;
  return message ? <p className="notice success" role="status">{message}</p> : null;
}

export function DataTable({label, columns, rows, empty = 'Gösterilecek kayıt yok.'}: {
  label:string; columns:readonly string[]; rows:readonly (readonly (string|number|null|undefined)[])[]; empty?:string;
}) {
  if (!rows.length) return <p className="notice">{empty}</p>;
  return <div className="table-scroll" tabIndex={0} role="region" aria-label={label}>
    <table><thead><tr>{columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
      <tbody>{rows.map((row,index) => <tr key={index}>{row.map((cell,i) => {
        const display = typeof cell === 'number' ? number(cell) : cell ?? '—';
        return i === 0 ? <th key={i} scope="row">{display}</th> : <td key={i}>{display}</td>;
      })}</tr>)}</tbody></table>
  </div>;
}

export function useAction<T>() {
  const pending = useRef(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [data,setData] = useState<T>();
  async function run(request:()=>Promise<T>, after?:(value:T)=>void) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const value = await request();
      setData(value);
      after?.(value);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'İşlem tamamlanamadı.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return {busy, error, data, run};
}

export function formText(values:FormData, field:string) {
  return String(values.get(field) ?? '');
}

export function PlaceFields({province = '', district = ''}: {province?:string;district?:string}) {
  return <div className="fields">
    <label>İl<input name="il" defaultValue={province} required maxLength={81} placeholder="Ör. Ankara" autoComplete="address-level1"/></label>
    <label>İlçe<input name="ilce" defaultValue={district} required maxLength={100} placeholder="Ör. Yenimahalle" autoComplete="address-level2"/></label>
  </div>;
}
