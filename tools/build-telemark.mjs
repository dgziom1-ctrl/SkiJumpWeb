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
  for(const name of ['telemark-rooms.mjs','telemark-commentary.mjs','telemark-online.test.mjs','build-telemark.mjs','telemark-menu-patch.mjs','telemark-online-patch.mjs','online-server.mjs'])fs.copyFileSync(path.join(root,'tools',name),path.join(cwd,'online-host',name));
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
    const kitZip=path.join(root,'music-kits.zip');
    if(fs.existsSync(kitZip)){
      const m=JSON.parse(execFileSync('unzip',['-p',kitZip,'manifest.json'],{encoding:'utf8'}));const dir=path.join(stage,'music-kits');fs.mkdirSync(dir,{recursive:true});const clips=[];
      for(const c of m.clips??[]){if(!/^kit-[0-9]{2}$/.test(c.id)||c.file!==c.id+'.mp3'||typeof c.name!=='string')continue;try{const bytes=execFileSync('unzip',['-p',kitZip,c.file],{maxBuffer:2*1024*1024});if(bytes.length!==c.bytes||bytes.length<1000)continue;fs.writeFileSync(path.join(dir,c.file),bytes);clips.push(c);}catch{}}
      fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify({clips}));console.log('DSJ_MUSIC_KITS '+clips.length);
    }else console.log('DSJ_MUSIC_KITS awaiting music-kits.zip');
    fs.writeFileSync(path.join(stage,'index.html'),'<!doctype html>\n<html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover"></head><body>'+single+'</body></html>');
    run('git',['archive','--format=tar.gz','--output='+path.join(stage,'telemark-source.tar.gz'),'HEAD']);
    fs.copyFileSync(path.join(cwd,'LICENSE'),path.join(stage,'GPL-3.0.txt'));
    fs.copyFileSync(path.join(cwd,'src/ui/fonts/OFL.txt'),path.join(stage,'silkscreen-OFL.txt'));
    fs.copyFileSync(fileURLToPath(import.meta.url),path.join(stage,'build-telemark.mjs'));
    fs.copyFileSync(path.join(root,'tools/telemark-menu-patch.mjs'),path.join(stage,'telemark-menu-patch.mjs'));
    fs.copyFileSync(path.join(root,'tools/telemark-online-patch.mjs'),path.join(stage,'telemark-online-patch.mjs'));
    fs.writeFileSync(path.join(stage,'telemark-build.json'),JSON.stringify({upstream:remote,commit:sha,version:JSON.parse(fs.readFileSync(path.join(cwd,'package.json'),'utf8')).version,physics:'upstream unchanged',ui:'online-tv-v10-results-broadcast',goldenTests:'require original game and traces; not available'},null,2));
    fs.writeFileSync(path.join(stage,'source.html'),'<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Telemark — kod źródłowy</title><h1>Telemark — kod źródłowy</h1><p>Copyright © 2026 Maciej Budzyński. GPL-3.0-or-later. Niezależny projekt inspirowany Deluxe Ski Jump 2, bez powiązania z Mediamond. Fizyka i sterowanie Telemarka nie zostały zmienione. Zmieniono menu, nazwy skoczni, dodano multiplayer, widok telewizyjny z zatwierdzonymi assetami PNG, czat i weryfikację skoków na serwerze.</p><p><a href="/telemark-source.tar.gz">Pobierz kompletny kod źródłowy tej wersji</a> · <a href="/build-telemark.mjs">Skrypt budowania</a> · <a href="/telemark-menu-patch.mjs">Modyfikacje menu</a> · <a href="/telemark-online-patch.mjs">Modyfikacje multiplayer</a> · <a href="/GPL-3.0.txt">GPL 3.0</a> · <a href="/silkscreen-OFL.txt">Licencja fontu</a></p><p>Oryginalny projekt: <a href="https://github.com/visvaya/telemark/tree/'+sha+'">Telemark '+sha+'</a>. Licencja nie obejmuje plików oryginalnego DSJ. Nie dołączamy plików EXE ani DAT.</p><p><a href="/">Wróć do gry</a></p>');
    fs.rmSync(out,{recursive:true,force:true});fs.renameSync(stage,out);
  }finally{fs.rmSync(stage,{recursive:true,force:true});}
  console.log('Telemark build ready: '+sha);
}finally{fs.rmSync(cwd,{recursive:true,force:true});}

 

 // One-off offline asset generation. No runtime synthesis API, no API key in output.
 const commentaryEntries=[
  {
    "id": "record_01",
    "event": "record",
    "group": "record",
    "text": "REKORD SKOCZNI! NIEBYWAŁE!",
    "tts": "[shouting] REKORD SKOCZNI! NIEBYWAŁE!",
    "file": "record_01.mp3"
  },
  {
    "id": "fall_01",
    "event": "fall",
    "group": "fall",
    "text": "O JEZU!",
    "tts": "[shocked] O JEZU!",
    "file": "fall_01.mp3"
  },
  {
    "id": "fall_02",
    "event": "fall",
    "group": "fall",
    "text": "Niestety, upadek.",
    "tts": "Niestety, upadek.",
    "file": "fall_02.mp3"
  },
  {
    "id": "leader_01",
    "event": "new_leader",
    "group": "leader",
    "text": "Mamy nowego lidera!",
    "tts": "[excited] Mamy nowego lidera!",
    "file": "leader_01.mp3"
  },
  {
    "id": "leader_02",
    "event": "not_leader",
    "group": "leader",
    "text": "Nie wystarczy do prowadzenia.",
    "tts": "Nie wystarczy do prowadzenia.",
    "file": "leader_02.mp3"
  },
  {
    "id": "leader_03",
    "event": "podium_battle",
    "group": "leader",
    "text": "Co za walka o podium!",
    "tts": "Co za walka o podium!",
    "file": "leader_03.mp3"
  },
  {
    "id": "leader_04",
    "event": "winner",
    "group": "leader",
    "text": "I mamy zwycięzcę!",
    "tts": "[excited] I mamy zwycięzcę!",
    "file": "leader_04.mp3"
  },
  {
    "id": "leader_05",
    "event": "close_competition",
    "group": "leader",
    "text": "Do ostatniego skoku!",
    "tts": "Do ostatniego skoku!",
    "file": "leader_05.mp3"
  },
  {
    "id": "result_good_01",
    "event": "good_result",
    "group": "result_good",
    "text": "Kapitalna próba!",
    "tts": "Kapitalna próba!",
    "file": "result_good_01.mp3"
  },
  {
    "id": "result_good_02",
    "event": "great_result",
    "group": "result_good",
    "text": "Co za petarda!",
    "tts": "[excited] Co za petarda!",
    "file": "result_good_02.mp3"
  },
  {
    "id": "result_good_03",
    "event": "comeback",
    "group": "result_good",
    "text": "To się nazywa odpowiedź!",
    "tts": "To się nazywa odpowiedź!",
    "file": "result_good_03.mp3"
  },
  {
    "id": "flight_01",
    "event": "strong_flight",
    "group": "flight",
    "text": "Ależ go niesie!",
    "tts": "Ależ go niesie!",
    "file": "flight_01.mp3"
  },
  {
    "id": "flight_02",
    "event": "long_flight",
    "group": "flight",
    "text": "Jeszcze, jeszcze, JESZCZE!",
    "tts": "[excited] Jeszcze, jeszcze, JESZCZE!",
    "file": "flight_02.mp3"
  },
  {
    "id": "flight_03",
    "event": "unstable_flight",
    "group": "flight",
    "text": "Niech to utrzyma!",
    "tts": "Niech to utrzyma!",
    "file": "flight_03.mp3"
  },
  {
    "id": "flight_04",
    "event": "long_flight",
    "group": "flight",
    "text": "To może być naprawdę daleko!",
    "tts": "To może być naprawdę daleko!",
    "file": "flight_04.mp3"
  },
  {
    "id": "flight_05",
    "event": "unstable_flight",
    "group": "flight",
    "text": "Co on tam wyprawia?!",
    "tts": "Co on tam wyprawia?!",
    "file": "flight_05.mp3"
  },
  {
    "id": "landing_01",
    "event": "telemark",
    "group": "landing",
    "text": "I piękny telemark!",
    "tts": "I piękny telemark!",
    "file": "landing_01.mp3"
  },
  {
    "id": "landing_02",
    "event": "saved_landing",
    "group": "landing",
    "text": "Ustał! USTAŁ TO!",
    "tts": "[shouting] Ustał! USTAŁ TO!",
    "file": "landing_02.mp3"
  },
  {
    "id": "landing_03",
    "event": "parallel_landing",
    "group": "landing",
    "text": "Oj, na dwie nogi.",
    "tts": "Oj, na dwie nogi.",
    "file": "landing_03.mp3"
  },
  {
    "id": "takeoff_01",
    "event": "good_takeoff",
    "group": "takeoff",
    "text": "Ależ go wyniosło!",
    "tts": "[excited] Ależ go wyniosło!",
    "file": "takeoff_01.mp3"
  },
  {
    "id": "takeoff_02",
    "event": "good_takeoff",
    "group": "takeoff",
    "text": "Kapitalnie z progu!",
    "tts": "Kapitalnie z progu!",
    "file": "takeoff_02.mp3"
  },
  {
    "id": "takeoff_03",
    "event": "late_takeoff",
    "group": "takeoff",
    "text": "Oj, spóźnił odbicie!",
    "tts": "Oj, spóźnił odbicie!",
    "file": "takeoff_03.mp3"
  },
  {
    "id": "takeoff_04",
    "event": "bad_takeoff",
    "group": "takeoff",
    "text": "Z tego nie będzie daleko.",
    "tts": "Z tego nie będzie daleko.",
    "file": "takeoff_04.mp3"
  },
  {
    "id": "result_bad_01",
    "event": "bad_result",
    "group": "result_bad",
    "text": "Skok do zapomnienia.",
    "tts": "Skok do zapomnienia.",
    "file": "result_bad_01.mp3"
  },
  {
    "id": "result_bad_02",
    "event": "short_result",
    "group": "result_bad",
    "text": "No, zdecydowanie za krótko.",
    "tts": "No, zdecydowanie za krótko.",
    "file": "result_bad_02.mp3"
  },
  {
    "id": "gate_01",
    "event": "gate",
    "group": "gate",
    "text": "No, zobaczymy, na co go stać.",
    "tts": "No, zobaczymy, na co go stać.",
    "file": "gate_01.mp3"
  },
  {
    "id": "gate_02",
    "event": "high_target",
    "group": "gate",
    "text": "Poprzeczka zawieszona wysoko.",
    "tts": "Poprzeczka zawieszona wysoko.",
    "file": "gate_02.mp3"
  },
  {
    "id": "gate_03",
    "event": "gate",
    "group": "gate",
    "text": "Teraz wszystko w jego rękach.",
    "tts": "Teraz wszystko w jego rękach.",
    "file": "gate_03.mp3"
  },
  {
    "id": "humor_01",
    "event": "very_short_result",
    "group": "humor",
    "text": "To nie był skok, to był zjazd.",
    "tts": "To nie był skok, to był zjazd.",
    "file": "humor_01.mp3"
  },
  {
    "id": "humor_02",
    "event": "bad_result",
    "group": "humor",
    "text": "No, ambicje były większe.",
    "tts": "No, ambicje były większe.",
    "file": "humor_02.mp3"
  },
  {
    "id": "humor_03",
    "event": "very_bad_result",
    "group": "humor",
    "text": "Chyba pomylił dyscypliny.",
    "tts": "Chyba pomylił dyscypliny.",
    "file": "humor_03.mp3"
  },
  {
    "id": "humor_04",
    "event": "fall",
    "group": "humor",
    "text": "Proszę państwa, tego nie ćwiczymy.",
    "tts": "Proszę państwa, tego nie ćwiczymy.",
    "file": "humor_04.mp3"
  }
];
 if(process.env.RENDER==='true'){
   const base='https://puchar-skoczni-online.onrender.com/';
   const dir=path.join(out,'commentary-v2');
   const version='dsj-commentary-v2-host-20261130';
   const voice='8nm4Y8vHF1zcqJAafKwe';
   const model='eleven_v3';
   const validMp3=b=>b.length>=1000&&b.length<2000000&&(b.subarray(0,3).toString()==='ID3'||(b[0]===255&&(b[1]&224)===224));
   const remote=async p=>fetch(base+p,{signal:AbortSignal.timeout(20000),redirect:'error'});
   const archive=()=>execFileSync('tar',['-czf',path.join(out,'DSJ_Commentary_v2.tar.gz'),'-C',out,'commentary-v2']);
   try{
     const old=await remote('commentary-v2/manifest.json');
     if(old.ok){
       const m=await old.json();
       if(m.version!==version||!Array.isArray(m.clips)||m.clips.length>32)throw Error('invalid cached manifest');
       fs.mkdirSync(dir,{recursive:true});
       const verified=[];
       for(const clip of m.clips){
         try{
         const entry=commentaryEntries.find(x=>x.id===clip.id&&x.file===clip.file);
         if(!entry)throw Error('invalid cached clip');
         const r=await remote('commentary-v2/'+entry.file);
         if(!r.ok)throw Error('cached clip unavailable');
         const b=Buffer.from(await r.arrayBuffer());
         if(!validMp3(b))throw Error('invalid cached MP3');
         fs.writeFileSync(path.join(dir,entry.file),b);verified.push({...clip,bytes:b.length});
         }catch{console.warn('DSJ_PACK_MISSING '+String(clip.id));}
       }
       fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify({...m,clips:verified,generated:verified.length},null,2));
       archive();console.log('DSJ_PACK_REUSED '+verified.length);
     }else if(old.status===404&&execFileSync('git',['log','-1','--format=%s'],{cwd:root,encoding:'utf8'}).trim()==="Generate one-off DSJ commentary v2 pack with existing host voice"&&process.env.ELEVENLABS_API_KEY){
       fs.mkdirSync(dir,{recursive:true});
       const clips=[];let attemptedCharacters=0,stopReason=null;
       for(const e of commentaryEntries){
         if(attemptedCharacters+e.tts.length>800){stopReason='local_budget';break;}
         attemptedCharacters+=e.tts.length;
         try{
           const r=await fetch('https://api.elevenlabs.io/v1/text-to-speech/'+voice+'?output_format=mp3_44100_128',{
             method:'POST',headers:{'xi-api-key':process.env.ELEVENLABS_API_KEY,'Content-Type':'application/json','Accept':'audio/mpeg'},
             body:JSON.stringify({text:e.tts,model_id:model,language_code:'pl',voice_settings:{stability:0.0}}),signal:AbortSignal.timeout(60000),redirect:'error'});
           if(!r.ok){let code='unknown';try{const j=await r.json();if(typeof j?.detail?.status==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(j.detail.status))code=j.detail.status;}catch{}stopReason='http_'+r.status+'_'+code;break;}
           const b=Buffer.from(await r.arrayBuffer());
           if(!validMp3(b)){stopReason='invalid_audio';break;}
           fs.writeFileSync(path.join(dir,e.file),b);
           const {tts,...item}=e;clips.push({...item,bytes:b.length});
           console.log('DSJ_PACK_CLIP '+e.id+' '+b.length);
         }catch(err){stopReason='request_failed';break;}
       }
       const m={version,voice,model,format:'mp3_44100_128',language:'pl',requested:commentaryEntries.length,generated:clips.length,attemptedCharacters,stopReason,clips,missing:commentaryEntries.filter(e=>!clips.some(c=>c.id===e.id)).map(({tts,...e})=>e)};
       fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify(m,null,2));
       archive();console.log('DSJ_PACK_READY '+clips.length+'/'+commentaryEntries.length+' '+(stopReason||'complete'));
     }else console.log('DSJ_PACK_GENERATION_SKIPPED');
   }catch(err){fs.rmSync(dir,{recursive:true,force:true});console.warn('DSJ_PACK_FAILED '+err.name);}
   // Keep the accepted audition if already published; do not generate it again.
   try{const r=await remote('commentary-host-test-20261130.mp3');if(r.ok){const b=Buffer.from(await r.arrayBuffer());if(validMp3(b))fs.writeFileSync(path.join(out,'commentary-host-test-20261130.mp3'),b);}}catch{}
 }


 // V3: standalone optional offline commentary assets. Keep v2 unchanged.
 const humorEntries=[
  {
    "id": "v3_01",
    "event": "long_flight",
    "group": "humor",
    "text": "On chyba leci po kryształ, nie po kulę!",
    "tts": "[excited] On chyba leci po kryształ, nie po kulę!",
    "file": "v3_01.mp3"
  },
  {
    "id": "v3_02",
    "event": "very_short_result",
    "group": "humor",
    "text": "Bliżej miał do domu niż do punktu K.",
    "tts": "Bliżej miał do domu niż do punktu K.",
    "file": "v3_02.mp3"
  },
  {
    "id": "v3_03",
    "event": "bad_takeoff",
    "group": "humor",
    "text": "Progu użył wyłącznie dekoracyjnie.",
    "tts": "Progu użył wyłącznie dekoracyjnie.",
    "file": "v3_03.mp3"
  },
  {
    "id": "v3_04",
    "event": "fall",
    "group": "humor",
    "text": "I jeszcze przybił piątkę ze skocznią.",
    "tts": "I jeszcze przybił piątkę ze skocznią.",
    "file": "v3_04.mp3"
  },
  {
    "id": "v3_05",
    "event": "great_result",
    "group": "humor",
    "text": "Proszę sprawdzić, co on ma w nartach!",
    "tts": "[excited] Proszę sprawdzić, co on ma w nartach!",
    "file": "v3_05.mp3"
  },
  {
    "id": "v3_06",
    "event": "unstable_flight",
    "group": "humor",
    "text": "Leci, ale nie wygląda na wtajemniczonego.",
    "tts": "Leci, ale nie wygląda na wtajemniczonego.",
    "file": "v3_06.mp3"
  },
  {
    "id": "v3_07",
    "event": "bad_result",
    "group": "humor",
    "text": "Sponsor prosi o zdjęcie logotypu.",
    "tts": "Sponsor prosi o zdjęcie logotypu.",
    "file": "v3_07.mp3"
  },
  {
    "id": "v3_08",
    "event": "fall",
    "group": "humor",
    "text": "Sędziowie oceniają skok, nie breakdance!",
    "tts": "Sędziowie oceniają skok, nie breakdance!",
    "file": "v3_08.mp3"
  },
  {
    "id": "v3_09",
    "event": "record",
    "group": "humor",
    "text": "Zamykamy skocznię, nie ma sensu dalej skakać!",
    "tts": "[shouting] Zamykamy skocznię, nie ma sensu dalej skakać!",
    "file": "v3_09.mp3"
  },
  {
    "id": "v3_10",
    "event": "dominant_lead",
    "group": "humor",
    "text": "Reszta przyjechała chyba na wycieczkę.",
    "tts": "Reszta przyjechała chyba na wycieczkę.",
    "file": "v3_10.mp3"
  },
  {
    "id": "v3_11",
    "event": "very_short_result",
    "group": "humor",
    "text": "Chłop wysiadł na pierwszym przystanku.",
    "tts": "Chłop wysiadł na pierwszym przystanku.",
    "file": "v3_11.mp3"
  },
  {
    "id": "v3_12",
    "event": "unstable_flight",
    "group": "humor",
    "text": "Narty mają inne plany na weekend.",
    "tts": "Narty mają inne plany na weekend.",
    "file": "v3_12.mp3"
  },
  {
    "id": "v3_13",
    "event": "great_result",
    "group": "humor",
    "text": "Kurwa, jaki skok!",
    "tts": "[shouting] Kurwa, jaki skok!",
    "file": "v3_13.mp3"
  },
  {
    "id": "v3_14",
    "event": "bad_result",
    "group": "humor",
    "text": "No i chuj, po premii.",
    "tts": "No i chuj, po premii.",
    "file": "v3_14.mp3"
  },
  {
    "id": "v3_15",
    "event": "long_flight",
    "group": "humor",
    "text": "Halo, wieża kontroli lotów?",
    "tts": "Halo, wieża kontroli lotów?",
    "file": "v3_15.mp3"
  },
  {
    "id": "v3_16",
    "event": "fall",
    "group": "humor",
    "text": "Zaliczył wszystkie dyscypliny zimowe naraz.",
    "tts": "Zaliczył wszystkie dyscypliny zimowe naraz.",
    "file": "v3_16.mp3"
  },
  {
    "id": "v3_17",
    "event": "short_result",
    "group": "humor",
    "text": "Odległość podajemy w centymetrach?",
    "tts": "Odległość podajemy w centymetrach?",
    "file": "v3_17.mp3"
  },
  {
    "id": "v3_18",
    "event": "late_takeoff",
    "group": "humor",
    "text": "Internet Explorer by szybciej zareagował.",
    "tts": "Internet Explorer by szybciej zareagował.",
    "file": "v3_18.mp3"
  },
  {
    "id": "v3_19",
    "event": "new_leader",
    "group": "humor",
    "text": "Proszę państwa, zmiana właściciela skoczni!",
    "tts": "[excited] Proszę państwa, zmiana właściciela skoczni!",
    "file": "v3_19.mp3"
  },
  {
    "id": "v3_20",
    "event": "very_bad_result",
    "group": "humor",
    "text": "W domu pewnie skacze lepiej.",
    "tts": "W domu pewnie skacze lepiej.",
    "file": "v3_20.mp3"
  },
  {
    "id": "v3_21",
    "event": "saved_landing",
    "group": "humor",
    "text": "Jakim cudem on to ustał?!",
    "tts": "[shouting] Jakim cudem on to ustał?!",
    "file": "v3_21.mp3"
  },
  {
    "id": "v3_22",
    "event": "bad_result",
    "group": "humor",
    "text": "Punkty za dobre chęci też przyznajemy?",
    "tts": "Punkty za dobre chęci też przyznajemy?",
    "file": "v3_22.mp3"
  },
  {
    "id": "v3_23",
    "event": "parallel_landing",
    "group": "humor",
    "text": "Telemark został w szatni.",
    "tts": "Telemark został w szatni.",
    "file": "v3_23.mp3"
  },
  {
    "id": "v3_24",
    "event": "good_takeoff",
    "group": "humor",
    "text": "Wystrzelił jak korek od szampana!",
    "tts": "Wystrzelił jak korek od szampana!",
    "file": "v3_24.mp3"
  },
  {
    "id": "v3_25",
    "event": "very_short_result",
    "group": "humor",
    "text": "To był skok po bułki.",
    "tts": "To był skok po bułki.",
    "file": "v3_25.mp3"
  },
  {
    "id": "v3_26",
    "event": "unstable_flight",
    "group": "humor",
    "text": "Sterowanie chyba przejął kot.",
    "tts": "Sterowanie chyba przejął kot.",
    "file": "v3_26.mp3"
  },
  {
    "id": "v3_27",
    "event": "winner",
    "group": "humor",
    "text": "I to jest, proszę państwa, deklasacja!",
    "tts": "[excited] I to jest, proszę państwa, deklasacja!",
    "file": "v3_27.mp3"
  },
  {
    "id": "v3_28",
    "event": "not_leader",
    "group": "humor",
    "text": "Miał być atak, wyszło zapytanie ofertowe.",
    "tts": "Miał być atak, wyszło zapytanie ofertowe.",
    "file": "v3_28.mp3"
  },
  {
    "id": "v3_29",
    "event": "gate",
    "group": "humor",
    "text": "Oby nie powtórzył tego, co na rozgrzewce.",
    "tts": "Oby nie powtórzył tego, co na rozgrzewce.",
    "file": "v3_29.mp3"
  },
  {
    "id": "v3_30",
    "event": "long_flight",
    "group": "humor",
    "text": "Proszę mu zarezerwować miejsce na parkingu!",
    "tts": "Proszę mu zarezerwować miejsce na parkingu!",
    "file": "v3_30.mp3"
  },
  {
    "id": "v3_31",
    "event": "telemark",
    "group": "humor",
    "text": "Elegancko, nawet bym się podpisał.",
    "tts": "Elegancko, nawet bym się podpisał.",
    "file": "v3_31.mp3"
  },
  {
    "id": "v3_32",
    "event": "bad_result",
    "group": "humor",
    "text": "Trener właśnie usunął go ze znajomych.",
    "tts": "Trener właśnie usunął go ze znajomych.",
    "file": "v3_32.mp3"
  },
  {
    "id": "v3_33",
    "event": "fall",
    "group": "humor",
    "text": "Aż mnie kręgosłup zabolał.",
    "tts": "Aż mnie kręgosłup zabolał.",
    "file": "v3_33.mp3"
  },
  {
    "id": "v3_34",
    "event": "great_result",
    "group": "humor",
    "text": "Tak się, kurwa, skacze!",
    "tts": "[excited] Tak się, kurwa, skacze!",
    "file": "v3_34.mp3"
  },
  {
    "id": "v3_35",
    "event": "very_bad_result",
    "group": "humor",
    "text": "Nie zapisujcie tej powtórki.",
    "tts": "Nie zapisujcie tej powtórki.",
    "file": "v3_35.mp3"
  },
  {
    "id": "v3_36",
    "event": "record",
    "group": "extra",
    "text": "NIEWIARYGODNE! NOWY REKORD!",
    "tts": "[shouting] NIEWIARYGODNE! NOWY REKORD!",
    "file": "v3_36.mp3"
  },
  {
    "id": "v3_37",
    "event": "close_competition",
    "group": "extra",
    "text": "Tu się jeszcze wszystko może wywrócić.",
    "tts": "Tu się jeszcze wszystko może wywrócić.",
    "file": "v3_37.mp3"
  },
  {
    "id": "v3_38",
    "event": "winner",
    "group": "extra",
    "text": "Konkurs rozstrzygnięty! Ależ to były emocje!",
    "tts": "[excited] Konkurs rozstrzygnięty! Ależ to były emocje!",
    "file": "v3_38.mp3"
  },
  {
    "id": "v3_39",
    "event": "gate",
    "group": "extra",
    "text": "Cisza na skoczni. Zaraz się zacznie.",
    "tts": "Cisza na skoczni. Zaraz się zacznie.",
    "file": "v3_39.mp3"
  },
  {
    "id": "v3_40",
    "event": "good_result",
    "group": "extra",
    "text": "Bardzo mocna próba!",
    "tts": "[excited] Bardzo mocna próba!",
    "file": "v3_40.mp3"
  },
  {
    "id": "v3_41",
    "event": "bad_takeoff",
    "group": "humor",
    "text": "Odbił się od własnych ambicji.",
    "tts": "Odbił się od własnych ambicji.",
    "file": "v3_41.mp3"
  },
  {
    "id": "v3_42",
    "event": "fall",
    "group": "humor",
    "text": "Proszę państwa, grawitacja jeden, skoczek zero.",
    "tts": "Proszę państwa, grawitacja jeden, skoczek zero.",
    "file": "v3_42.mp3"
  },
  {
    "id": "v3_43",
    "event": "dominant_lead",
    "group": "humor",
    "text": "On gra w inną grę niż pozostali.",
    "tts": "On gra w inną grę niż pozostali.",
    "file": "v3_43.mp3"
  },
  {
    "id": "v3_44",
    "event": "comeback",
    "group": "extra",
    "text": "I wraca do gry! Co za odpowiedź!",
    "tts": "[excited] I wraca do gry! Co za odpowiedź!",
    "file": "v3_44.mp3"
  },
  {
    "id": "v3_45",
    "event": "very_short_result",
    "group": "humor",
    "text": "Lądował, zanim zdążyłem wziąć wdech.",
    "tts": "Lądował, zanim zdążyłem wziąć wdech.",
    "file": "v3_45.mp3"
  }
];
 if(process.env.RENDER==='true'){
   const base='https://puchar-skoczni-online.onrender.com/';
   const dir=path.join(out,'commentary-v3'), version='dsj-commentary-v3-host-20261130';
   const voice='8nm4Y8vHF1zcqJAafKwe', model='eleven_v3';
   const validMp3=b=>b.length>=1000&&b.length<2000000&&(b.subarray(0,3).toString()==='ID3'||(b[0]===255&&(b[1]&224)===224));
   const remote=p=>fetch(base+p,{signal:AbortSignal.timeout(20000),redirect:'error'});
   const archive=()=>execFileSync('tar',['-czf',path.join(out,'DSJ_Commentary_v3.tar.gz'),'-C',out,'commentary-v3']);
   try{
     const old=await remote('commentary-v3/manifest.json');
     if(old.ok){
       const m=await old.json();
       if(m.version!==version||!Array.isArray(m.clips)||m.clips.length>humorEntries.length)throw Error('invalid cached manifest');
       fs.mkdirSync(dir,{recursive:true});
       const clips=[];
       for(const clip of m.clips){
         try{
           const e=humorEntries.find(x=>x.id===clip.id&&x.file===clip.file);
           if(!e)throw Error('invalid clip');
           const r=await remote('commentary-v3/'+e.file);
           if(!r.ok)throw Error('cached clip unavailable');
           const b=Buffer.from(await r.arrayBuffer());
           if(!validMp3(b))throw Error('invalid cached audio');
           fs.writeFileSync(path.join(dir,e.file),b);
           clips.push({...clip,bytes:b.length});
         }catch{console.warn('DSJ_V3_MISSING '+String(clip.id));}
       }
       fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify({...m,clips,generated:clips.length,missing:humorEntries.filter(e=>!clips.some(c=>c.id===e.id)).map(({tts,...e})=>e)},null,2));
       archive();console.log('DSJ_V3_REUSED '+clips.length);
     }else if(old.status===404&&execFileSync('git',['log','-1','--format=%s'],{cwd:root,encoding:'utf8'}).trim()==="Generate optional DSJ humor commentary v3 using remaining voice credits"&&process.env.ELEVENLABS_API_KEY){
       fs.mkdirSync(dir,{recursive:true});
       const clips=[];let attemptedCharacters=0,stopReason=null,budget=1653;
       // Read only subscription counter if permitted by the restricted key; never enable overage.
       try{
         const r=await fetch('https://api.elevenlabs.io/v1/user/subscription',{headers:{'xi-api-key':process.env.ELEVENLABS_API_KEY},signal:AbortSignal.timeout(10000),redirect:'error'});
         if(r.ok){const j=await r.json();if(Number.isFinite(j.character_limit)&&Number.isFinite(j.character_count)){budget=Math.max(0,Math.min(budget,j.character_limit-j.character_count));console.log('DSJ_V3_BUDGET '+budget);}}
         else console.log('DSJ_V3_BALANCE_UNAVAILABLE '+r.status);
       }catch{console.log('DSJ_V3_BALANCE_UNAVAILABLE');}
       for(const e of humorEntries){
         if(attemptedCharacters+e.tts.length>budget){stopReason='remaining_credit_budget';break;}
         attemptedCharacters+=e.tts.length;
         try{
           const r=await fetch('https://api.elevenlabs.io/v1/text-to-speech/'+voice+'?output_format=mp3_44100_128',{
             method:'POST',headers:{'xi-api-key':process.env.ELEVENLABS_API_KEY,'Content-Type':'application/json','Accept':'audio/mpeg'},
             body:JSON.stringify({text:e.tts,model_id:model,language_code:'pl',voice_settings:{stability:0.0}}),signal:AbortSignal.timeout(60000),redirect:'error'});
           if(!r.ok){let code='unknown';try{const j=await r.json();if(typeof j?.detail?.status==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(j.detail.status))code=j.detail.status;}catch{}stopReason='http_'+r.status+'_'+code;break;}
           const b=Buffer.from(await r.arrayBuffer());
           if(!validMp3(b)){stopReason='invalid_audio';break;}
           fs.writeFileSync(path.join(dir,e.file),b);
           const {tts,...item}=e;clips.push({...item,bytes:b.length});
           console.log('DSJ_V3_CLIP '+e.id+' '+b.length);
         }catch{stopReason='request_failed';break;}
       }
       const m={version,voice,model,format:'mp3_44100_128',language:'pl',requested:humorEntries.length,generated:clips.length,attemptedCharacters,stopReason,clips,missing:humorEntries.filter(e=>!clips.some(c=>c.id===e.id)).map(({tts,...e})=>e)};
       fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify(m,null,2));
       archive();console.log('DSJ_V3_READY '+clips.length+'/'+humorEntries.length+' '+(stopReason||'complete'));
     }else console.log('DSJ_V3_GENERATION_SKIPPED');
   }catch(err){console.warn('DSJ_V3_FAILED '+err.name);}
 }
