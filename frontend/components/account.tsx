'use client';

import {useRef} from 'react';
import Link from 'next/link';
import {ApiError, post} from '@/lib/client';
import {roleLabel} from '@/lib/contracts';
import {useProfile} from './session-gate';
import {Feedback, ModuleTabs, PageHead, PlaceFields, SectionForm, formText, useAction} from './workspace';
import {AdminUsers, RoleField, useRoles} from './admin-users';
import {Failure, Loading} from './data';
import {ProfileEditor} from './profile-editor';
import {AdminAuditLogs} from './admin-audit-logs';

const profileTabs = [['profil','Profil ve konum'],['parola','Parola']] as const;
const accountTabs = [...profileTabs, ['yeni','Yeni hesap'], ['kullanicilar','Kullanıcı yönetimi'], ['gecmis','İşlem geçmişi']] as const;

export function Account({requested}: {requested?:string}) {
  const {user, refresh} = useProfile();
  const tabs = user.role === 'admin' ? accountTabs : profileTabs;
  const current = tabs.find(([id]) => id === requested)?.[0] ?? 'profil';
  return <>
    <PageHead title="Hesap ayarları" description="Profilinizi, çalışma konumunuzu ve oturum güvenliğinizi yönetin."/>
    <div className="account-tabs"><ModuleTabs base="/hesap" active={current} tabs={tabs}/></div>
    {requested === 'yeni' && user.role !== 'admin' && <Feedback error="Yeni hesap oluşturmak için yönetici yetkisi gerekir."/>}
    {requested === 'kullanicilar' && user.role !== 'admin' && <Feedback error="Kullanıcı yönetimi için yönetici yetkisi gerekir."/>}
    {requested === 'gecmis' && user.role !== 'admin' && <Feedback error="İşlem geçmişini görmek için yönetici yetkisi gerekir."/>}
    {current === 'gecmis' ? <AdminAuditLogs/> : current === 'kullanicilar' ? <AdminUsers/> : current === 'yeni' ? <CreateAccount/> : current === 'parola' ? <PasswordForm/> : <div className="module-grid">
      <ProfileEditor profile={user} onSave={() => { void refresh().catch(() => undefined); }}/>
      <div className="account-form-stack">
        <LocationForm targetId={user.role === 'admin' ? user.id : undefined} onChange={refresh}/>
        <section className="panel table-panel"><h2>Hesap bilgileri</h2><dl className="parameter-list">
          <div><dt>Yetki</dt><dd>{roleLabel(user.role)}</dd></div>
          <div><dt>Konum kaydı</dt><dd>{user.location_id == null ? 'Atanmamış' : '#' + user.location_id}</dd></div>
        </dl></section>
      </div>
    </div>}
  </>;
}

function LocationForm({targetId,onChange}: {targetId?:number;onChange:()=>Promise<void>}) {
  const action = useAction<{new_location:string; new_location_id:number}>();
  return <SectionForm title="Çalışma konumu" description="Hava verisi ve yeni simülasyonlar bu konuma göre hazırlanır."
    submit={values => void action.run(async () => {
      const path = targetId === undefined ? 'auth/update/location' : 'auth/update/location/' + targetId;
      const result = await post<{new_location:string; new_location_id:number}>(path, {
        il:formText(values,'il').trim(), ilce:formText(values,'ilce').trim(),
      }).catch(error => {
        if (targetId === undefined && error instanceof ApiError && error.status === 404) {
          throw new Error('Kendi çalışma konumunuzu güncelleme işlemi API’de henüz kullanılamıyor.');
        }
        throw error;
      });
      await onChange();
      return result;
    })} label="Konumu kaydet" busy={action.busy}>
    <PlaceFields/>
    <Feedback error={action.error} message={action.data ? 'Konum güncellendi: ' + action.data.new_location + '.' : undefined}/>
  </SectionForm>;
}

function PasswordForm() {
  const action = useAction<{success:true}>();
  return <div className="module-narrow">
    <SectionForm title="Parolayı değiştir" description="Parolanız güncellendiğinde yeniden giriş yapmanız gerekir."
      submit={values => void action.run(() => {
        const next = formText(values,'new_password');
        const repeat = formText(values,'new_password_2');
        if (next !== repeat) throw new Error('Yeni parolalar eşleşmiyor.');
        return post('auth/reset/password', {past_password:formText(values,'past_password'), new_password:next, new_password_2:repeat});
      }, () => window.location.replace('/giris?oturum=parola'))} label="Parolayı güncelle" busy={action.busy}>
      <label>Mevcut parola<input name="past_password" type="password" autoComplete="current-password" required maxLength={1024}/></label>
      <label>Yeni parola<input name="new_password" type="password" autoComplete="new-password" required minLength={16} maxLength={1024} aria-describedby="password-rule"/></label>
      <label>Yeni parola tekrar<input name="new_password_2" type="password" autoComplete="new-password" required minLength={16} maxLength={1024}/></label>
      <p className="field-hint" id="password-rule">En az 16 karakter ve bir özel karakter kullanın.</p>
      <Feedback error={action.error}/>
    </SectionForm>
  </div>;
}

function CreateAccount() {
  const action = useAction<{username:string;message:string}>();
  const password = useRef<HTMLInputElement>(null);
  const roles = useRoles();
  if (roles.error) return <Failure message={roles.error} retry={roles.retry}/>;
  if (!roles.data) return <Loading/>;
  return <div className="module-narrow">
    <SectionForm title="Kullanıcı oluştur" description="Hesabın rolünü ve başlangıç konumunu belirleyin."
      submit={values => void action.run(() => post('auth/sign', {
        username:formText(values,'username').trim(),
        full_name:formText(values,'full_name').trim(),
        email:formText(values,'email').trim(),
        password:formText(values,'password'),
        role:formText(values,'role'),
        il:formText(values,'il').trim(), ilce:formText(values,'ilce').trim(),
      }), () => {if (password.current) password.current.value = '';})} label="Hesabı oluştur" busy={action.busy}>
      <div className="fields">
        <label>Ad soyad<input name="full_name" required maxLength={100} autoComplete="off"/></label>
        <label>Kullanıcı adı<input name="username" required maxLength={50} autoComplete="off"/></label>
        <label>E-posta<input name="email" type="email" required maxLength={100} autoComplete="off"/></label>
        <RoleField label="Yetki" name="role" roles={roles.data} initial={roles.data.includes('viewer') ? 'viewer' : ''}/>
      </div>
      <PlaceFields/>
      <label>Başlangıç parolası<input ref={password} name="password" type="password" required minLength={16} maxLength={1024} autoComplete="new-password"/></label>
      <p className="field-hint">En az 16 karakter ve bir özel karakter kullanın.</p>
      <Feedback error={action.error} message={action.data ? action.data.username + ' hesabı oluşturuldu.' : undefined}/>
    </SectionForm>
  </div>;
}

export function LocationRequired() {
  return <div className="notice" role="status">Bu işlem için bir konum seçin. <Link className="text-link" href="/hesap">Konum ayarlarını aç</Link></div>;
}
