'use client';
import {useEffect,useState} from 'react';
import {createClient} from '@/lib/supabase/client';
export default function ScopedLog(){
 const [items,show]=useState<{at:string;actor:string;action:string}[]>([]);
 const [notice,set]=useState('Đang tải…');
 useEffect(()=>{let active=true;
 if(process.env.NEXT_PUBLIC_KTX_RBAC_V5!=='enabled'){set('Nhật ký cấp dưới chờ kích hoạt Supabase V5.');return}
 void createClient().rpc('ktx_v5_events').then(({data,error})=>{if(!active)return;
 if(error){set('Không thể tải nhật ký trong phạm vi.');return}
 show(data||[]);set(data?.length?'':'Chưa có thao tác.')});
 return()=>{active=false}
 },[]);
 return <section className="p-5 text-tx"><h2 className="font-bold">Nhật ký cấp dưới · 100 thao tác gần nhất</h2>{notice}{items.map((item,i)=><p className="py-3 border-b border-bdr" key={i}>{new Date(item.at).toLocaleString('vi-VN')} · {item.actor} · {item.action}</p>)}</section>
}
