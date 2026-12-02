export function generateDirectPassword(){
 const bytes=crypto.getRandomValues(new Uint8Array(8));
 return 'Aa9!'+Array.from(bytes,v=>v.toString(16).padStart(2,'0')).join('');
}
