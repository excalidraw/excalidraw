import {execFileSync} from 'node:child_process';
import {build} from 'vite';
import {addSocialCard} from './social-card.mjs';
import {cp,readFile,writeFile,mkdir,readdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';import path from 'node:path';
const here=path.dirname(fileURLToPath(import.meta.url));const repo=path.dirname(here),out=path.join(repo,'dist/holm');
await build({configFile:path.join(here,'vite.config.mts')});
await mkdir(path.join(out,'api'),{recursive:true});
for(const f of ['contract.json','main.js','relay.js'])await cp(path.join(here,'api',f),path.join(out,'api',f));
await cp(path.join(here,'holm.json'),path.join(out,'holm.json'));
await cp(path.join(here,'holm.symbol.svg'),path.join(out,'holm.symbol.svg'));
execFileSync('holm',['app','identity','generate',out],{stdio:'inherit'});
await cp(path.join(repo,'LICENSE'),path.join(out,'web','EXCALIDRAW-LICENSE.txt'));
const notes=['Excalidraw — original work by Excalidraw and contributors. Community-maintained Holm adapter; not Excalidraw+.','https://github.com/excalidraw/excalidraw','See EXCALIDRAW-LICENSE.txt. Font metadata and notices:'];
for(const d of await readdir(path.join(repo,'packages/excalidraw/fonts'),{withFileTypes:true}))if(d.isDirectory()){try{const text=await readFile(path.join(repo,'packages/excalidraw/fonts',d.name,'index.ts'),'utf8');for(const m of text.matchAll(/\/\*[\s\S]*?\*\//g))if(/license|copyright/i.test(m[0]))notes.push(d.name+'\n'+m[0]);}catch(e){if(e.code!=='ENOENT')throw e;}}
await writeFile(path.join(out,'web/NOTICES.txt'),notes.join('\n\n'));
await addSocialCard(path.join(out,'web'),process.env.HOLM_PUBLIC_ORIGIN);
console.log('Built dist/holm/ (local build only).');
