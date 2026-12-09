export const ONBOARDING_LOGO_LIMIT=2*1024*1024;
export const ONBOARDING_LOGO_ACCEPT='image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp';
const extensions={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'} as const;
export type OnboardingLogoType=keyof typeof extensions;

function identifyImage(b:Uint8Array):OnboardingLogoType|null{
 const start=(...signature:number[])=>signature.every((x,i)=>b[i]===x);
 if(start(0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a))return 'image/png';
 if(start(0xff,0xd8,0xff))return 'image/jpeg';
 if(start(0x52,0x49,0x46,0x46)&&b.subarray(8,12).every((x,i)=>x===[0x57,0x45,0x42,0x50][i])&&b.length>=16&&
    b[12]===0x56&&b[13]===0x50&&b[14]===0x38&&[0x20,0x4c,0x58].includes(b[15]))return 'image/webp';
 return null;
}

export async function inspectOnboardingLogo(file:File){
 if(file.size<=0||file.size>ONBOARDING_LOGO_LIMIT)throw new Error('logo_file_size');
 const type=identifyImage(new Uint8Array(await file.slice(0,16).arrayBuffer()));
 if(!type||(file.type&&file.type!==type))throw new Error('logo_file_type');
 return {file,type,extension:extensions[type]};
}

export function storedOnboardingLogoUrl(value:string){
 try{
  const url=new URL(value);
  return url.protocol==='https:'&&!url.username&&!url.password?url.href:'';
 }catch{return ''}
}
