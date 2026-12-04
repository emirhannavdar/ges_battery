import {LiveSimulation} from '@/components/live-simulation';

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{id?: string}>;
}) {
  const {id} = await searchParams;
  return <LiveSimulation id={typeof id === 'string' ? id : ''}/>;
}