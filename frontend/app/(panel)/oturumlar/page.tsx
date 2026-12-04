import {SimulationSessions} from '@/components/simulation-sessions';

export default async function Page({searchParams}: {searchParams:Promise<{id?:string}>}) {
  const id = (await searchParams).id;
  return <SimulationSessions id={typeof id === 'string' ? id : undefined}/>;
}
