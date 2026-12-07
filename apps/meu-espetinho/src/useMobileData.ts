import {useCallback,useEffect,useRef,useState} from 'react';
import {mobileCall,mobileError} from './mobileApi';
import {extraCall} from './extraApi';
import {accountCall} from './accountApi';
export function useMobileData<T>(client:any,scope:string,action:string,payload:Record<string,unknown>={},api:'mobile'|'account'|'extra'='mobile',enabled=true){
 const[data,setData]=useState<T|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[updatedAt,setUpdatedAt]=useState('');
 const version=useRef(0),mounted=useRef(true);const payloadKey=JSON.stringify(payload);
 const refresh=useCallback(async()=>{if(!enabled){setData(null);setError('');setLoading(false);return null;}const current=++version.current;setLoading(true);
  try{const next=await (api==='extra'?extraCall<T>(client,scope,action,JSON.parse(payloadKey)):(api==='account'?accountCall<T>:mobileCall<T>)(client,action,scope,JSON.parse(payloadKey)));if(mounted.current&&version.current===current){setData(next);setError('');setUpdatedAt(new Date().toISOString());}return next;}
  catch(e){if(mounted.current&&version.current===current)setError(mobileError(e));return null;}
  finally{if(mounted.current&&version.current===current)setLoading(false)}
 },[client,scope,action,payloadKey,api,enabled]);
 useEffect(()=>{mounted.current=true;setData(null);setError('');void refresh();
  const onFocus=()=>{if(document.visibilityState==='visible')void refresh()};
  const timer=setInterval(onFocus,30000);window.addEventListener('focus',onFocus);document.addEventListener('visibilitychange',onFocus);
  return()=>{mounted.current=false;version.current++;clearInterval(timer);window.removeEventListener('focus',onFocus);document.removeEventListener('visibilitychange',onFocus)};
 },[refresh]);
 return {data,loading,error,updatedAt,refresh};
}
