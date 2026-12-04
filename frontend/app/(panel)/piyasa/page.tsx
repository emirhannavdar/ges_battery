import {Market} from '@/components/market';

export default async function Page({searchParams}: {searchParams:Promise<{islem?:string}>}) {
  return <Market requested={(await searchParams).islem}/>;
}
