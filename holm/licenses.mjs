// Preserve license texts of third-party packages actually contributing code to chunks.
import fs from 'node:fs';import path from 'node:path';
export function licenseNotices(){return {name:'holm-bundle-notices',generateBundle(_options,bundle){
 const roots=new Set(),texts=[];
 for(const chunk of Object.values(bundle))if(chunk.type==='chunk')for(const module of Object.keys(chunk.modules)){
   const id=module.replace(/^\0/,'').split('?')[0],pos=id.lastIndexOf('/node_modules/');if(pos<0)continue;
   const parts=id.slice(pos+14).split('/');if(!parts[0]||parts[0]==='.vite')continue;
   roots.add(path.join(id.slice(0,pos+14),...parts.slice(0,parts[0].startsWith('@')?2:1)));
 }
 for(const root of [...roots].sort()){
   if(!fs.existsSync(path.join(root,'package.json')))continue;
   const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));texts.push(`\n${pkg.name} ${pkg.version} — ${typeof pkg.license==='string'?pkg.license:'see upstream terms'}`);
   for(const name of fs.readdirSync(root).filter(n=>/^(licen[sc]e|copying|notice)([.-].*)?$/i.test(n))){const f=path.join(root,name);if(fs.statSync(f).isFile())texts.push(fs.readFileSync(f,'utf8'));}
 }
 this.emitFile({type:'asset',fileName:'THIRD-PARTY-NOTICES.txt',source:texts.join('\n')+'\n'});
}};}
