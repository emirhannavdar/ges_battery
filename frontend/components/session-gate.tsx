'use client';

import {createContext, useContext, useState} from 'react';
import type {Profile} from '@/lib/contracts';
import {api} from '@/lib/client';
import {Failure,Loading,useLoad} from './data';
import {Shell} from './shell';

const loadProfile = () => api<Profile>('session/user');
const ProfileContext = createContext<{user:Profile; refresh:()=>Promise<void>}|null>(null);

export function useProfile() {
  const profile = useContext(ProfileContext);
  if (!profile) throw new Error('Oturum bilgisi bulunamadı.');
  return profile;
}

export function SessionGate({children}:{children:React.ReactNode}) {
  const query = useLoad(loadProfile);
  const [updated, setUpdated] = useState<Profile>();
  if(query.error) {
    return <main className="standalone"><Failure message={query.error} retry={query.retry}/></main>;
  }
  if(!query.data) {
    return <main className="standalone"><Loading/></main>;
  }
  const user = updated && updated.id === query.data.id ? updated : query.data;
  return <ProfileContext.Provider value={{user, refresh:async () => setUpdated(await loadProfile())}}>
    <Shell user={user}>{children}</Shell>
  </ProfileContext.Provider>;
}
