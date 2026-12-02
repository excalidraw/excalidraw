// Set HOLM_PUBLIC_ORIGIN when building for a known host: some social crawlers
// require absolute URLs. Never put a room invite or drawing in the share card.
import {copyFile, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
export async function addSocialCard(web, publicOrigin = '') {
  if (publicOrigin) {
    const u = new URL(publicOrigin);
    if (!['http:', 'https:'].includes(u.protocol) || u.origin !== publicOrigin) throw Error('HOLM_PUBLIC_ORIGIN must be an HTTP(S) origin without a path');
  }
  const image = '/excalidraw-og-3.png';
  await copyFile(new URL('../public/og-image-3.png', import.meta.url), path.join(web, image.slice(1)));
  const tags = [
    ['property','og:image',publicOrigin+image], ['property','og:image:type','image/png'],
    ['property','og:image:width','1200'], ['property','og:image:height','675'],
    ['property','og:image:alt','Excalidraw logo'], ['name','twitter:card','summary_large_image'],
    ['name','twitter:image',publicOrigin+image], ['name','twitter:image:alt','Excalidraw logo'],
  ].map(([attr,key,value])=>`<meta ${attr}="${key}" content="${value}" />`).join('\n    ');
  const file = path.join(web,'index.html'), html = await readFile(file,'utf8');
  if (!html.includes('</head>') || /(?:property="og:image"|name="twitter:image")/.test(html)) throw Error('Unexpected social card markup');
  await writeFile(file,html.replace('</head>',`${tags}\n  </head>`));
}
