'use client';

import {api} from '@/lib/client';
import {Feedback, SectionForm, formText, useAction} from './workspace';

type ProfileFields = {username:string; full_name:string|null; email:string|null};
type UpdatedProfile = ProfileFields & {id:number;disabled:boolean|null};
type ProfileResult = {
  success:boolean;
  data:UpdatedProfile;
  warnings?:{field:string;code:string;message:string}[];
};

export function ProfileEditor({profile,targetId,disabled,onSave}: {
  profile:ProfileFields;
  targetId?:number;
  disabled?:boolean|null;
  onSave:(profile:UpdatedProfile)=>void;
}) {
  const action = useAction<ProfileResult>();
  const fields = ['full_name','username','email'] as const;
  const canChangeStatus = targetId !== undefined && disabled !== undefined;

  return <SectionForm title={targetId === undefined ? 'Profili düzenle' : 'Kullanıcı bilgileri'}
    description={canChangeStatus ? 'Pasife alınan hesabın oturumu kapatılır.' : undefined}
    label="Profil değişikliklerini kaydet" busy={action.busy}
    submit={values => void action.run(async () => {
      const patch:Partial<ProfileFields & {disabled:boolean}> = {};
      for (const field of fields) {
        const value = formText(values,field).trim();
        if (value === (profile[field] ?? '')) continue;
        if (!value) throw new Error('Ad soyad, kullanıcı adı ve e-posta boş bırakılamaz.');
        patch[field] = value;
      }
      if (canChangeStatus) {
        const nextDisabled = formText(values,'disabled') === 'true';
        if (nextDisabled !== Boolean(disabled)) patch.disabled = nextDisabled;
      }
      if (Object.keys(patch).length === 0) throw new Error('Kaydedilecek bir değişiklik yok.');

      const path = targetId === undefined ? 'auth/update/user' : 'auth/update/user/' + targetId;
      const result = await api<ProfileResult>(path,{
        method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(patch),
      });
      if (!result.success || !result.data) throw new Error('Profil güncellenemedi.');
      return result;
    },result => onSave(result.data))}>
    <label>Ad soyad<input name="full_name" key={profile.full_name} defaultValue={profile.full_name ?? ''}
      maxLength={150} autoComplete={targetId === undefined ? 'name' : 'off'}/></label>
    <label>Kullanıcı adı<input name="username" key={profile.username} defaultValue={profile.username}
      maxLength={50} autoComplete={targetId === undefined ? 'username' : 'off'}/></label>
    <label>E-posta<input name="email" key={profile.email} type="email" defaultValue={profile.email ?? ''}
      maxLength={255} autoComplete={targetId === undefined ? 'email' : 'off'}/></label>
    {canChangeStatus && <label>Hesap durumu
      <select name="disabled" key={String(disabled)} defaultValue={String(Boolean(disabled))}>
        <option value="false">Aktif</option>
        <option value="true">Pasif</option>
      </select>
    </label>}
    <Feedback error={action.error} message={action.data ? 'Profil değişiklikleri kaydedildi.' : undefined}/>
    {!action.error && action.data?.warnings?.map((warning,index) =>
      <p key={warning.code + index} className="notice warning" role="status">{warning.message}</p>)}
  </SectionForm>;
}
