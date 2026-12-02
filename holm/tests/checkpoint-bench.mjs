// Local microbenchmark. Pass a second checkout's holm/client path to compare.
// Only synthetic bytes and an in-memory checkpoint endpoint are used.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { chromium } from 'playwright';

const dir = path.resolve(process.argv[2] ?? 'holm/client');
const source = await readFile(path.join(dir, 'transport.js'), 'utf8');
const browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
try {
  const page = await browser.newPage();
  const results = await page.evaluate(async source => {
    const url = URL.createObjectURL(new Blob([source], {type:'text/javascript'}));
    try {
      const {encode,decode} = await import(url);
      return [10240,131072].map(bytes => {
        const data = Uint8Array.from({length:bytes}, (_,i) => (31*i+7)&255);
        const runs=[];
        for(let round=0;round<9;round++) {
          const start=performance.now();
          for(let i=0;i<30;i++) {
            const copy=decode(encode(data));
            if(copy.length!==bytes || copy[i]!==data[i])throw Error('Codec mismatch');
          }
          if(round>=2)runs.push((performance.now()-start)/30);
        }
        return {bytes, medianCodecRoundTripMs:runs.sort((a,b)=>a-b)[3]};
      });
    } finally { URL.revokeObjectURL(url); }
  },source);
  console.table(results);
} finally { await browser.close(); }

const storage=await import(pathToFileURL(path.join(dir,'storage.js')));
const ref=`sample_${'a'.repeat(64)}`, iv=storage.Bytes.fromUint8Array(new Uint8Array(12));
const ciphertext=storage.Bytes.fromUint8Array(new Uint8Array(128*1024));
let stored={revision:0}, reads=0, sceneResponseBytes=0, writes=0;
globalThis.fetch=async(url,init)=>{
  if(url.endsWith('/scene')) {
    const body=JSON.stringify(stored);reads++;sceneResponseBytes+=Buffer.byteLength(body);return new Response(body);
  }
  const input=JSON.parse(init.body);assert.equal(input.revision,stored.revision);
  stored={...input,revision:stored.revision+1};writes++;return Response.json({revision:stored.revision});
};
const close=storage.openSceneCache?.(ref);
try {
  for(let n=1;n<=20;n++)await storage.runTransaction({},async tx=>{
    const doc=await tx.get(ref);
    if(doc.exists())assert.equal(doc.data().sceneVersion,n-1);
    tx.set(ref,{sceneVersion:n,iv,ciphertext});
  });
  console.log({writes,reads,sceneResponseBytes});
} finally {close?.();}
