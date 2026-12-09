'use client';

import Link from 'next/link';
import {usePathname} from 'next/navigation';
import {Activity, ChevronRight, CloudSun, FlaskConical, GitCompareArrows, History, LayoutDashboard, LogOut, Menu, Plus, Settings, Sun, TrendingUp, X} from 'lucide-react';
import {useState} from 'react';
import {api} from '@/lib/client';
import {roleLabel, type Profile} from '@/lib/contracts';

const simulationLinks = [
  ['/yeni', 'Yeni simülasyon', Plus],
  ['/gecmis', 'Simülasyon geçmişi', History],
  ['/karsilastir', 'Karşılaştırma', GitCompareArrows],
  ['/oturumlar', 'Adımlı simülasyon', FlaskConical],
  ['/canli', 'Canlı simülasyon', Activity],
] as const;
const dataLinks = [
  ['/hava', 'Hava verisi', CloudSun],
  ['/piyasa', 'EPİAŞ fiyatları', TrendingUp],
] as const;
const accountLinks = [
  ['/hesap', 'Hesap ayarları', Settings],
  ['/servisler', 'Servis durumu', Activity],
] as const;
const overview = ['/', 'Canlı üretim', LayoutDashboard] as const;

export function Shell({user,children}:{user:Profile;children:React.ReactNode}) {
  const path = usePathname();
  const [menu,setMenu] = useState<{path:string;open:boolean}>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const canOperate = user.role === 'admin' || user.role === 'operator';
  const open = menu?.path === path && menu.open;
  const isResult = path.startsWith('/sonuclar/');
  const restricted = !canOperate && (isResult || [...simulationLinks,...dataLinks].some(([href]) => href === path));
  const groups = [
    {label:'Üretim', items:canOperate ? [overview,...simulationLinks] : [overview]},
    {label:'Veri kaynakları', items:canOperate ? dataLinks : []},
    {label:'Çalışma alanı', items:accountLinks},
  ];
  const current = path === '/gunluk-ozet' ? 'Günlük üretim' : groups.flatMap(group => [...group.items]).find(([href]) => href === path)?.[1];
  async function logout() {
    setBusy(true);
    setError('');
    try {
      await api('session/logout',{method:'POST'});
      try {
        for(const key of Object.keys(sessionStorage)) {
          if(key.startsWith('ges-hours-') || key === 'ges-created') sessionStorage.removeItem(key);
        }
      } catch {}
      window.location.replace('/giris');
    } catch(err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }
  return <div className="shell">
    <a className="skip-link" href="#ana-icerik">İçeriğe geç</a>
    <aside className="sidebar">
      <div className="rail-heading">
        <Link href="/" className="brand" onClick={() => setMenu({path,open:false})}><span><Sun size={21}/></span><div>Emirhan GES Panel<small>GES çalışma alanı</small></div></Link>
        <button className="icon-button mobile-menu" aria-expanded={!!open} aria-controls="workspace-menu" type="button"
          aria-label={open ? 'Menüyü kapat' : 'Menüyü aç'} onClick={() => setMenu({path,open:!open})}>{open ? <X size={20}/> : <Menu size={20}/>}</button>
      </div>
      <nav id="workspace-menu" className={open?'nav-open':undefined} aria-label="Ana gezinme">
        {groups.filter(group => group.items.length > 0).map(({label,items}) => <section className="nav-group" key={label} aria-label={label}>
          <p>{label}</p>
          {items.map(([href,text,Icon]) => <Link key={href} href={href}
            aria-current={path === href || href === '/gecmis' && isResult ? 'page' : undefined}
            onClick={() => setMenu({path,open:false})}><Icon size={18}/><span>{text}</span></Link>)}
        </section>)}
      </nav>
    </aside>
    <div className="workspace">
      <header className="topbar">
        <div className="breadcrumbs"><span>Emirhan GES Panel</span><ChevronRight size={14}/><strong>{current || (isResult ? 'Simülasyon sonucu' : 'Çalışma alanı')}</strong></div>
        <div className="account">
          <Link href="/hesap" className="account-link"><span className="avatar" aria-hidden="true">{user.username.slice(0,2).toLocaleUpperCase('tr-TR')}</span>
            <span><strong>{user.full_name || user.username}</strong><small>{roleLabel(user.role)}</small></span></Link>
          <button type="button" className="icon-button" aria-label="Çıkış yap" title="Çıkış yap" onClick={logout} disabled={busy}><LogOut size={17}/></button>
        </div>
      </header>
      {error && <div className="toast" role="alert">{error}</div>}
      <main id="ana-icerik" tabIndex={-1} className="content" key={path}>{restricted ?
        <section className="panel empty"><h1>Bu sayfaya erişiminiz yok</h1><p>Simülasyon ve veri işlemleri için operatör veya yönetici hesabı gerekir.</p><Link href="/hesap" className="secondary">Hesap ayarları</Link></section>
        : children}</main>
    </div>
  </div>;
}

export function NewLink() {
  return <Link className="primary" href="/yeni"><Plus size={17}/> Yeni simülasyon</Link>;
}
