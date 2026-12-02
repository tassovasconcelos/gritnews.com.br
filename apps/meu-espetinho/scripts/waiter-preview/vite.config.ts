import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {fileURLToPath} from 'node:url';
export default defineConfig({plugins:[react(),{name:'local-fixtures',enforce:'pre',resolveId(s,i){if(i?.endsWith('/src/App.tsx')&&s==='./cloudStore')return fileURLToPath(new URL('./cloud.ts',import.meta.url));if(s.endsWith('/lib/supabase')||s==='./lib/supabase')return fileURLToPath(new URL('./client.ts',import.meta.url));}}],server:{host:'127.0.0.1',port:5183,strictPort:true}});
