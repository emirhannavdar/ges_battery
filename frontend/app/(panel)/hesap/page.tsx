import {Account} from '@/components/account';

export default async function Page({searchParams}: {searchParams:Promise<{islem?:string}>}) {
  return <Account requested={(await searchParams).islem}/>;
}
