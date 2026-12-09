'use client';

import {useId, useRef, useState} from 'react';
import {z} from 'zod';
import {api, ApiError, post} from '@/lib/client';
import {roleLabel} from '@/lib/contracts';
import {Failure, Loading, useLoad} from './data';
import {useProfile} from './session-gate';
import {ProfileEditor} from './profile-editor';
import {Feedback, PlaceFields, SectionForm, formText, useAction} from './workspace';

const directory = z.object({
  users:z.array(z.object({
    id:z.number().int().positive().optional(),
    username:z.string().optional(),
    full_name:z.string().nullish(),
    disabled:z.boolean().nullish(),
    email:z.string().min(1),
    role:z.string().min(1),
    il:z.string().nullish(),
    ilce:z.string().nullish(),
  })),
});

type AdminUser = z.infer<typeof directory>['users'][number];
type SaveResult = {success:boolean;message?:string};
type RoleResult = SaveResult & {new_role:string};
const userKey = (user:AdminUser) => String(user.id ?? user.email);

async function loadUsers() {
  try {
    const response = await api<unknown>('auth/admin/users');
    const parsed = directory.safeParse(response);
    if (!parsed.success) throw new Error('Kullanıcı listesi beklenen biçimde gelmedi.');
    return parsed.data.users;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      throw new Error('Kullanıcı listesini açmak için FastAPI’de yönetici kullanıcı listesi endpoint’i gerekli.');
    }
    throw error;
  }
}

const loadRoles = () => api<{roles:string[]}>('auth/admin/roles').then(response => response.roles);

export function useRoles() {
  return useLoad(loadRoles);
}

export function RoleField({roles, label, name, initial = ''}: {
  roles:readonly string[]; label:string; name:string; initial?:string;
}) {
  return <label>{label}
    <select name={name} defaultValue={initial} required>
      <option value="" disabled>Rol seçin</option>
      {roles.map(role => <option key={role} value={role}>{roleLabel(role)}</option>)}
    </select>
  </label>;
}

export function AdminUsers() {
  const query = useLoad(loadUsers);
  if (query.error) return <Failure message={query.error} retry={query.retry}/>;
  if (!query.data) return <Loading/>;
  if (query.data.length === 0) return <p className="notice">Yönetilecek kullanıcı bulunamadı.</p>;
  return <UserEditor users={query.data}/>;
}

function UserEditor({users}: {users:AdminUser[]}) {
  const {user,refresh} = useProfile();
  const [selectedKey,setSelectedKey] = useState('');
  const [updates,setUpdates] = useState<Record<string,Partial<AdminUser>>>({});
  const accounts = users.map(account => ({...account,...updates[userKey(account)]}));
  const target = accounts.find(account => userKey(account) === selectedKey);
  function recordUpdate(update:Partial<AdminUser>) {
    setUpdates(current => ({...current,[selectedKey]:{...current[selectedKey],...update}}));
    if (target && (target.id !== undefined ? user.id === target.id : user.email === target.email)) {
      void refresh().catch(() => undefined);
    }
  }
  return <>
    <section className="panel table-panel">
      <h2>Kullanıcı seç</h2>
      <label className="module-narrow">Kullanıcı e-postası
        <select value={selectedKey} onChange={event => setSelectedKey(event.target.value)}>
          <option value="">E-posta seçin</option>
          {accounts.map(account => <option key={userKey(account)} value={userKey(account)}>{account.email}</option>)}
        </select>
      </label>
      {target?.disabled !== undefined && <p className="account-status">
        Hesap durumu <strong className={target.disabled ? 'red' : 'green'}>{target.disabled ? 'Pasif' : 'Aktif'}</strong>
      </p>}
    </section>
    {target && <div className="module-grid" key={selectedKey}>
      <div className="account-form-stack">
        {target.id !== undefined && target.username !== undefined
          ? <ProfileEditor targetId={target.id} disabled={target.disabled}
            profile={{...target,username:target.username,full_name:target.full_name ?? null}}
            onSave={({username,full_name,email,disabled}) => recordUpdate({
              username,full_name,email:email ?? target.email,disabled,
            })}/>
          : <p className="notice">Profil düzenleme için kullanıcı listesinin hesap kimliğini ve kullanıcı adını döndürmesi gerekir.</p>}
        {target.id !== undefined && <PasswordReset targetId={target.id} email={target.email} ownAccount={target.id === user.id}/>}
      </div>
      <div className="account-form-stack">
        <RoleEditor target={target} onSave={role => recordUpdate({role})}/>
        {target.id !== undefined && <LocationEditor target={target} targetId={target.id}
          onSave={(il,ilce) => recordUpdate({il,ilce})}/>}
      </div>
    </div>}
  </>;
}

function PasswordReset({targetId,email,ownAccount}: {targetId:number;email:string;ownAccount:boolean}) {
  const action = useAction<SaveResult>();
  const password = useRef<HTMLInputElement>(null);
  const repeatedPassword = useRef<HTMLInputElement>(null);
  const ruleId = useId();

  return <SectionForm title="Parolayı sıfırla"
    description={ownAccount
      ? 'Kendi parolanızı sıfırladığınızda yeniden giriş yapmanız gerekir.'
      : email + ' hesabının açık oturumu parola değiştiğinde kapanır.'}
    label="Kullanıcı parolasını sıfırla" busy={action.busy}
    submit={values => void action.run(async () => {
      const newPassword = formText(values,'new_password');
      const repeat = formText(values,'new_password_2');
      if (newPassword !== repeat) throw new Error('Yeni parolalar eşleşmiyor.');
      const result = await api<SaveResult>('auth/reset/password/' + targetId,{
        method:'PUT',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({email,new_password:newPassword,new_password_2:repeat}),
      });
      if (!result.success) throw new Error(result.message || 'Parola sıfırlanamadı.');
      return result;
    }, () => {
      if (password.current) password.current.value = '';
      if (repeatedPassword.current) repeatedPassword.current.value = '';
      if (ownAccount) window.location.replace('/giris?oturum=parola');
    })}>
    <label>Yeni parola<input ref={password} name="new_password" type="password"
      autoComplete="new-password" required minLength={10} maxLength={1024} aria-describedby={ruleId}/></label>
    <label>Yeni parola tekrar<input ref={repeatedPassword} name="new_password_2" type="password"
      autoComplete="new-password" required minLength={10} maxLength={1024}/></label>
    <p className="field-hint" id={ruleId}>En az 10 karakter ve bir özel karakter kullanın.</p>
    <Feedback error={action.error} message={action.data ? 'Kullanıcının parolası sıfırlandı.' : undefined}/>
  </SectionForm>;
}

function RoleEditor({target,onSave}: {target:AdminUser;onSave:(role:string)=>void}) {
  const roles = useRoles();
  const action = useAction<RoleResult>();
  if (roles.error) return <Failure message={roles.error} retry={roles.retry}/>;
  if (!roles.data) return <Loading/>;
  const selectable = roles.data.filter(role => role !== target.role);

  return <SectionForm title="Rolü değiştir" description={'Mevcut rol: ' + roleLabel(target.role)}
    submit={values => void action.run(async () => {
      const role = formText(values,'new_role');
      if (!selectable.includes(role)) throw new Error('Listeden geçerli bir rol seçin.');
      const result = await post<RoleResult>('auth/update/role',{email:target.email,new_role:role});
      if (!result.success || !result.new_role) throw new Error(result.message || 'Rol güncellenemedi.');
      return result;
    }, result => onSave(result.new_role))}
    label="Rolü kaydet" busy={action.busy}>
    <RoleField key={target.role} label="Yeni rol" name="new_role" roles={selectable}/>
    <Feedback error={action.error} message={action.data ? 'Yeni rol kaydedildi: ' + roleLabel(action.data.new_role) + '.' : undefined}/>
  </SectionForm>;
}

function LocationEditor({target,targetId,onSave}: {target:AdminUser;targetId:number;onSave:(il:string,ilce:string)=>void}) {
  const action = useAction<SaveResult>();
  const place = [target.il,target.ilce].filter(Boolean).join(' / ');
  return <SectionForm title="Çalışma konumunu değiştir"
    description={place ? 'Mevcut konum: ' + place : 'Seçilen kullanıcının il ve ilçesini belirleyin.'}
    submit={values => void action.run(async () => {
      const il = formText(values,'il').trim();
      const ilce = formText(values,'ilce').trim();
      if (!il || !ilce) throw new Error('İl ve ilçeyi girin.');
      const result = await post<SaveResult>('auth/update/location/' + targetId,{il,ilce});
      if (!result.success) throw new Error(result.message || 'Konum güncellenemedi.');
      onSave(il,ilce);
      return result;
    })} label="Kullanıcı konumunu kaydet" busy={action.busy}>
    <PlaceFields province={target.il ?? ''} district={target.ilce ?? ''}/>
    <Feedback error={action.error} message={action.data ? 'Kullanıcının çalışma konumu güncellendi.' : undefined}/>
  </SectionForm>;
}
