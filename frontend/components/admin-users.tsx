'use client';

import {useState} from 'react';
import {z} from 'zod';
import {api, ApiError, post} from '@/lib/client';
import {roleLabel} from '@/lib/contracts';
import {Failure, Loading, useLoad} from './data';
import {useProfile} from './session-gate';
import {Feedback, PlaceFields, SectionForm, formText, useAction} from './workspace';

const directory = z.object({
  users:z.array(z.object({
    email:z.string().min(1),
    role:z.string().min(1),
    il:z.string().nullish(),
    ilce:z.string().nullish(),
  })),
});

type AdminUser = z.infer<typeof directory>['users'][number];
type SaveResult = {success:boolean;message?:string};
type RoleResult = SaveResult & {new_role:string};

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
  const [email,setEmail] = useState('');
  const [updates,setUpdates] = useState<Record<string,Partial<AdminUser>>>({});
  const selected = users.find(account => account.email === email);
  const target = selected ? {...selected,...updates[email]} : undefined;
  function recordUpdate(accountEmail:string, update:Partial<AdminUser>) {
    setUpdates(current => ({...current,[accountEmail]:{...current[accountEmail],...update}}));
    if (user.email === accountEmail) void refresh().catch(() => undefined);
  }
  return <>
    <section className="panel table-panel">
      <h2>Kullanıcı seç</h2>
      <label className="module-narrow">Kullanıcı e-postası
        <select value={email} onChange={event => setEmail(event.target.value)}>
          <option value="">E-posta seçin</option>
          {users.map(account => <option key={account.email} value={account.email}>{account.email}</option>)}
        </select>
      </label>
    </section>
    {target && <div className="module-grid" key={target.email}>
      <RoleEditor target={target} onSave={role => recordUpdate(target.email,{role})}/>
      <LocationEditor target={target} onSave={(il,ilce) => recordUpdate(target.email,{il,ilce})}/>
    </div>}
  </>;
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

function LocationEditor({target,onSave}: {target:AdminUser;onSave:(il:string,ilce:string)=>void}) {
  const action = useAction<SaveResult>();
  const place = [target.il,target.ilce].filter(Boolean).join(' / ');
  return <SectionForm title="Çalışma konumunu değiştir"
    description={place ? 'Mevcut konum: ' + place : 'Seçilen kullanıcının il ve ilçesini belirleyin.'}
    submit={values => void action.run(async () => {
      const il = formText(values,'il').trim();
      const ilce = formText(values,'ilce').trim();
      if (!il || !ilce) throw new Error('İl ve ilçeyi girin.');
      const result = await post<SaveResult>('auth/admin/users/location',{email:target.email,il,ilce});
      if (!result.success) throw new Error(result.message || 'Konum güncellenemedi.');
      onSave(il,ilce);
      return result;
    })} label="Kullanıcı konumunu kaydet" busy={action.busy}>
    <PlaceFields province={target.il ?? ''} district={target.ilce ?? ''}/>
    <Feedback error={action.error} message={action.data ? 'Kullanıcının çalışma konumu güncellendi.' : undefined}/>
  </SectionForm>;
}
