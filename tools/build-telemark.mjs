// Build only the pinned Telemark revision; never change its simulation.
// The original MIT app remains in this repository and on backup-before-telemark.
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {patchMenu} from './telemark-menu-patch.mjs';
import {patchOnline} from './telemark-online-patch.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
const sha='9e81ddabdbab474d47a85df07f18bbc949f24ba4';
const remote='https://github.com/visvaya/telemark.git';
const pnpmVersion='12.14.0';
const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'dsj-telemark-'));
const out=path.join(root,'dist');
function run(bin,args,dir=cwd){execFileSync(bin,args,{cwd:dir,stdio:'inherit',env:{...process.env,CI:'true'}});}
function pnpm(...args){run('npx',['--yes','pnpm@'+pnpmVersion,...args]);}
try {
  run('git',['init','-q']);
  run('git',['remote','add','origin',remote]);
  run('git',['fetch','--depth=1','origin',sha]);
  run('git',['checkout','--detach','FETCH_HEAD']);
  const actual=execFileSync('git',['rev-parse','HEAD'],{cwd,encoding:'utf8'}).trim();
  if(actual!==sha)throw Error('Unexpected Telemark revision');
  const license=fs.readFileSync(path.join(cwd,'LICENSE'),'utf8');
  if(!license.includes('GNU GENERAL PUBLIC LICENSE'))throw Error('License missing');
  // Only modify source-code link. Gameplay, input, graphics and physics remain unchanged.
  const link=path.join(cwd,'src/game/version.ts');
  const old=fs.readFileSync(link,'utf8');
  const updated=old.replace('https://github.com/visvaya/telemark','/source.html');
  if(updated===old)throw Error('Source link not found');
  fs.writeFileSync(link,updated);
  patchMenu(cwd);
  patchOnline(cwd);
  // Production images are exact crops from the approved artwork uploaded to this repository.
  const tvDir=path.join(cwd,'public','tv-assets');
  fs.mkdirSync(tvDir,{recursive:true});
  const required={'logo.png':[344,124],'target.png':[571,63],'lower-third.png':[767,109],'chat.png':[304,322],'fullscreen.png':[195,57],'hide-chat.png':[190,57],'top-rail.png':[1672,118],'bottom-rail.png':[1672,168]};
  for(const [name,[width,height]] of Object.entries(required)){
    const bytes=execFileSync('unzip',['-p',path.join(root,'tv-assets.zip'),name],{maxBuffer:4*1024*1024});
    if(bytes.length<24||bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||bytes.readUInt32BE(16)!==width||bytes.readUInt32BE(20)!==height)throw Error('Invalid approved TV asset: '+name);
    fs.writeFileSync(path.join(tvDir,name),bytes);
  }
  fs.writeFileSync(path.join(tvDir,'layout.json'),execFileSync('unzip',['-p',path.join(root,'tv-assets.zip'),'layout.json']));
  run('git',['add','-f','public/tv-assets']);
  fs.mkdirSync(path.join(cwd,'online-host'),{recursive:true});
  for(const name of ['telemark-rooms.mjs','telemark-online.test.mjs','build-telemark.mjs','telemark-menu-patch.mjs','telemark-online-patch.mjs','online-server.mjs'])fs.copyFileSync(path.join(root,'tools',name),path.join(cwd,'online-host',name));
  run('git',['add','src','online-host']);
  run('git',['-c','user.name=Build','-c','user.email=build@example.invalid','commit','-qm','Compact Polish menu and exact corresponding source']);
  pnpm('install','--frozen-lockfile');
  pnpm('test','src/sim/','src/game/');
  pnpm('build');
  pnpm('exec','vite','build','--ssr','src/online-engine.ts','--outDir',path.join(root,'telemark-engine'),'--emptyOutDir');
  if(!fs.existsSync(path.join(root,'telemark-engine','online-engine.js')))throw Error('Server physics bundle missing');
  run('node',['--test','tools/telemark-online.test.mjs'],root);
  run('node',['scripts/build-single-file.mjs']);
  const single=fs.readFileSync(path.join(cwd,'dist-single','telemark.html'),'utf8');
  if(!single.includes('<div id="root">')||!single.includes('<script type="module">'))throw Error('Incomplete Telemark bundle');
  const stage=fs.mkdtempSync(path.join(root,'dist-telemark-'));
  try{
    fs.cpSync(tvDir,path.join(stage,'tv-assets'),{recursive:true});
    fs.writeFileSync(path.join(stage,'index.html'),'<!doctype html>\n<html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover"></head><body>'+single+'</body></html>');
    run('git',['archive','--format=tar.gz','--output='+path.join(stage,'telemark-source.tar.gz'),'HEAD']);
    fs.copyFileSync(path.join(cwd,'LICENSE'),path.join(stage,'GPL-3.0.txt'));
    fs.copyFileSync(path.join(cwd,'src/ui/fonts/OFL.txt'),path.join(stage,'silkscreen-OFL.txt'));
    fs.copyFileSync(fileURLToPath(import.meta.url),path.join(stage,'build-telemark.mjs'));
    fs.copyFileSync(path.join(root,'tools/telemark-menu-patch.mjs'),path.join(stage,'telemark-menu-patch.mjs'));
    fs.copyFileSync(path.join(root,'tools/telemark-online-patch.mjs'),path.join(stage,'telemark-online-patch.mjs'));
    fs.writeFileSync(path.join(stage,'telemark-build.json'),JSON.stringify({upstream:remote,commit:sha,version:JSON.parse(fs.readFileSync(path.join(cwd,'package.json'),'utf8')).version,physics:'upstream unchanged',ui:'online-tv-v6-classic-replay',goldenTests:'require original game and traces; not available'},null,2));
    fs.writeFileSync(path.join(stage,'source.html'),'<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Telemark — kod źródłowy</title><h1>Telemark — kod źródłowy</h1><p>Copyright © 2026 Maciej Budzyński. GPL-3.0-or-later. Niezależny projekt inspirowany Deluxe Ski Jump 2, bez powiązania z Mediamond. Fizyka i sterowanie Telemarka nie zostały zmienione. Zmieniono menu, nazwy skoczni, dodano multiplayer, widok telewizyjny z zatwierdzonymi assetami PNG, czat i weryfikację skoków na serwerze.</p><p><a href="/telemark-source.tar.gz">Pobierz kompletny kod źródłowy tej wersji</a> · <a href="/build-telemark.mjs">Skrypt budowania</a> · <a href="/telemark-menu-patch.mjs">Modyfikacje menu</a> · <a href="/telemark-online-patch.mjs">Modyfikacje multiplayer</a> · <a href="/GPL-3.0.txt">GPL 3.0</a> · <a href="/silkscreen-OFL.txt">Licencja fontu</a></p><p>Oryginalny projekt: <a href="https://github.com/visvaya/telemark/tree/'+sha+'">Telemark '+sha+'</a>. Licencja nie obejmuje plików oryginalnego DSJ. Nie dołączamy plików EXE ani DAT.</p><p><a href="/">Wróć do gry</a></p>');
    fs.rmSync(out,{recursive:true,force:true});fs.renameSync(stage,out);
  }finally{fs.rmSync(stage,{recursive:true,force:true});}
  console.log('Telemark build ready: '+sha);
}finally{fs.rmSync(cwd,{recursive:true,force:true});}

 
// Fixed, opt-in commentary audition; never exposes a public synthesis endpoint.
// Reuse the previously deployed sample rather than paying again on subsequent builds.
if(process.env.RENDER==='true' && process.env.ELEVENLABS_API_KEY && process.env.ELEVENLABS_VOICE_ID){
  const sample='commentary-michal-test-20261130.mp3';
  const file=path.join(out,sample);
  try{
    const previous=await fetch('https://puchar-skoczni-online.onrender.com/'+sample,{signal:AbortSignal.timeout(20000),redirect:'error'});
    let bytes;
    if(previous.ok){
      bytes=Buffer.from(await previous.arrayBuffer());
      console.log('DSJ_COMMENTARY_TEST_REUSED');
    }else if(previous.status===404){
      const response=await fetch('https://api.elevenlabs.io/v1/text-to-speech/'+encodeURIComponent('mUyRQXLciZxkp5pT6gkD')+'?output_format=mp3_44100_128',{
        method:'POST',headers:{'xi-api-key':process.env.ELEVENLABS_API_KEY,'Content-Type':'application/json','Accept':'audio/mpeg'},
        body:JSON.stringify({text:'[excited][rapid-fire] Ależ go niesie! Jeszcze! JESZCZE! [shouting][ecstatic] JEST! REKORD SKOCZNI! Coś niebywałego!',model_id:'eleven_v3',language_code:'pl',voice_settings:{stability:0.0}}),signal:AbortSignal.timeout(60000),redirect:'error'});
      if(!response.ok){let status='unknown';try{const error=await response.json();const code=error?.detail?.status;if(typeof code==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(code))status=code;}catch{}console.log('DSJ_COMMENTARY_TEST_API_STATUS '+response.status+' '+status);throw Error('ElevenLabs rejected the request');}
      bytes=Buffer.from(await response.arrayBuffer());
    }else throw Error('Could not verify previous sample; no synthesis attempted');
    if(bytes.length<1000||bytes.length>2000000||!(bytes.subarray(0,3).toString()==='ID3'||(bytes[0]===255&&(bytes[1]&224)===224)))throw Error('Invalid MP3 response');
    fs.writeFileSync(file,bytes);
    console.log('DSJ_COMMENTARY_TEST_READY '+bytes.length);
  }catch(e){console.warn('DSJ_COMMENTARY_TEST_FAILED '+e.name);}
}else{console.log('DSJ_COMMENTARY_TEST_SKIPPED (configuration absent)');}
