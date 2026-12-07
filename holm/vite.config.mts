import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {defineConfig} from 'vite';
import {licenseNotices} from './licenses.mjs';
import react from '@vitejs/plugin-react';
import svgr from 'vite-plugin-svgr';
const here=path.dirname(fileURLToPath(import.meta.url));const repo=path.dirname(here);
const aliases=['common','element','history','sloppy','math','utils','fractional-indexing','laser-pointer'].map(n=>({find:`@excalidraw/${n}`,replacement:path.join(repo,'packages',n,'src')}));
export default defineConfig({root:path.join(here,'web'),envDir:false,publicDir:false,plugins:[{
 name:'holm-providers',enforce:'pre',resolveId(id,importer){
  if(importer?.endsWith('/excalidraw-app/data/firebase.ts')&&id==='./firebaseSDK')return path.join(here,'client/storage.js');
  if(importer?.endsWith('/excalidraw-app/collab/Collab.tsx')&&id==='socket.io-client')return path.join(here,'client/socket.js');
 }},react(),svgr(),licenseNotices()],resolve:{alias:[...aliases,{find:'@excalidraw/excalidraw',replacement:path.join(repo,'packages/excalidraw')}]},define:{
 'import.meta.env.VITE_APP_HOLM':'"true"','import.meta.env.VITE_APP_FIREBASE_CONFIG':'"{}"','import.meta.env.VITE_APP_ENABLE_TRACKING':'"false"',
 'import.meta.env.VITE_APP_LIBRARY_URL':'"https://libraries.excalidraw.com"','import.meta.env.VITE_APP_PLUS_APP':'"https://app.excalidraw.com"','import.meta.env.VITE_APP_PLUS_LP':'"https://excalidraw.com"',
 },build:{outDir:path.join(repo,'dist/holm/web'),emptyOutDir:true,sourcemap:false,assetsInlineLimit:0,rollupOptions:{output:{assetFileNames:a=>a.name?.endsWith('.woff2')?'fonts/[name]-[hash][extname]':'assets/[name]-[hash][extname]'}}}});
