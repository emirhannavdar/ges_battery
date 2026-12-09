import {Sun} from 'lucide-react';
import {Login,Register} from '@/components/forms';

export default async function Page({searchParams}:{searchParams:Promise<{oturum?:string;islem?:string}>}) {
  const {oturum:status,islem} = await searchParams;
  return <main className="login">
    <section className="login-visual">
      <div className="brand"><span><Sun size={23}/></span>Emirhan GES Panel</div>
      <div className="login-intro"><h1>GES üretim<br/>çalışma alanı</h1><p>Üretim senaryoları, hava verisi ve elektrik piyasası fiyatları.</p></div>
      <div className="login-foot">Santral simülasyonu</div>
    </section>
    <section className="login-content">{islem === 'yeni-hesap' ? <Register/>
      : <Login expired={status === 'bitti'} passwordChanged={status === 'parola'} registered={status === 'kayit'}/>}</section>
  </main>;
}
