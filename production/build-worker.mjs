import {readdir,readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.dirname(fileURLToPath(import.meta.url));
const dir=path.join(root,'frontend');
const textExt=new Set(['.html','.css','.js','.webmanifest','.svg']);
const imageTypes={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp'};
const pages={},images={};
async function scan(folder){for(const e of (await readdir(folder,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){const f=path.join(folder,e.name);if(e.isDirectory()){await scan(f);continue;}const k='/'+path.relative(dir,f).split(path.sep).join('/');const ext=path.extname(f).toLowerCase();if(textExt.has(ext))pages[k]=await readFile(f,'utf8');else if(imageTypes[ext])images[k]={type:imageTypes[ext],b64:(await readFile(f)).toString('base64')};else throw Error('Unsupported frontend asset: '+k);}}
await scan(dir);
if(!pages['/app.js']||!pages['/config.js']||!pages['/index.html']||!pages['/go/index.html']||!images['/go/hub-sos-rider-visual.jpg'])throw Error('Missing production assets');
const wrapper=await readFile(path.join(root,'frontend-worker.js'),'utf8');
const out=path.join(root,'dist');await mkdir(out,{recursive:true});await writeFile(path.join(out,'worker.js'),'const PAGES='+JSON.stringify(pages)+';\nconst IMAGES='+JSON.stringify(images)+';\n'+wrapper);console.log('Production worker built:',Object.keys(pages).length,'pages',Object.keys(images).length,'images');
