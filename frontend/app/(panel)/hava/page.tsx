import {Weather} from '@/components/weather';

export default async function Page({searchParams}: {searchParams:Promise<{islem?:string}>}) {
  return <Weather requested={(await searchParams).islem}/>;
}
