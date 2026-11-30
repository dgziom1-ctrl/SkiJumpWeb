// SPDX-License-Identifier: GPL-3.0-or-later
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../dist/',import.meta.url));
export function readAudioCatalog(){const load=(folder)=>{try{const dir=path.join(root,folder),m=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'),'utf8'));return (Array.isArray(m.clips)?m.clips:[]).filter(c=>c&&typeof c.id==='string'&&typeof c.file==='string'&&/^[a-zA-Z0-9_-]+\.mp3$/.test(c.file)&&fs.existsSync(path.join(dir,c.file))&&fs.statSync(path.join(dir,c.file)).size===c.bytes);}catch{return [];}};return {commentary:load('commentary-v2'),kits:load('music-kits')};}
export function hash(s){let n=2166136261;for(let i=0;i<s.length;i++)n=Math.imul(n^s.charCodeAt(i),16777619);n^=n>>>16;n=Math.imul(n,0x85ebca6b);n^=n>>>13;n=Math.imul(n,0xc2b2ae35);return (n^(n>>>16))>>>0;}
export function chance(key,p){return hash(key)/4294967296<p;}
export function selectClip(clips,events,key,recent=[],humor=false,critical=false){for(const event of events){const pool=clips.filter(c=>c.event===event&&(humor?c.group==='humor':c.group!=='humor'));if(!pool.length)continue;const fresh=pool.filter(c=>!recent.includes(c.id));if(!fresh.length&&!critical)continue;const sorted=(fresh.length?fresh:pool).slice().sort((a,b)=>a.id.localeCompare(b.id));return sorted[hash(key+'|variant')%sorted.length];}return null;}
export function liveEvent(r,events,p,kind){const t=r.turn;if(!t||t.spokenLive||!chance(r.code+'|'+r.serial+'|'+kind,p))return;const clip=selectClip(r.assets.commentary,events,r.code+'|'+r.serial+'|'+kind,r.recent);if(!clip)return;t.spokenLive=true;publish(r,clip,'live');}
function publish(r,clip,phase){r.audioEvents.push({id:r.serial+':'+phase,serial:r.serial,phase,file:clip.file,at:Date.now()});if(r.audioEvents.length>12)r.audioEvents.shift();r.recent.push(clip.id);if(r.recent.length>3)r.recent.shift();}
export function outcome(r,result,before,after,k){if(r.turn?.resultAnnounced||result.dq||result.distanceM<=0)return;const id=r.order[r.pos],last=r.round===2&&r.pos===r.order.length-1,eligible=after.filter(row=>row.jumps.length===2&&row.jumps.every(j=>j&&!j.dq&&j.distanceM>0));const winner=last&&eligible.length>=2&&eligible.filter(x=>x.total===eligible[0].total).length===1;const newLeader=before.some(x=>x.id!==id&&x.jumps.some(j=>j&&!j.dq))&&after[0].id===id&&after[0].total>(after[1]?.total??0)&&before.find(x=>x.id===id).total<=Math.max(...before.filter(x=>x.id!==id).map(x=>x.total));const ratio=result.distanceM/k;const seed=r.code+'|'+r.serial+'|result';let clip=null;
 if(winner)clip=selectClip(r.assets.commentary,['winner'],seed,r.recent,false,true);
 if(!clip&&result.fell)clip=selectClip(r.assets.commentary,['fall'],seed,r.recent,false,true);
 if(!clip&&newLeader&&!result.fell)clip=selectClip(r.assets.commentary,['new_leader'],seed,r.recent,false,true);
 if(!clip&&ratio<.55&&r.serial-(r.lastHumor??-99)>=5&&chance(seed+'|humor',.12)){clip=selectClip(r.assets.commentary,['very_short_result','very_bad_result','bad_result'],seed,r.recent,true);if(clip)r.lastHumor=r.serial;}
 if(!clip&&ratio<.78&&chance(seed+'|bad',.6))clip=selectClip(r.assets.commentary,['short_result','bad_result'],seed,r.recent);
 if(!clip&&ratio>=1.12&&chance(seed+'|great',.7))clip=selectClip(r.assets.commentary,['great_result','good_result'],seed,r.recent);
 if(!clip&&ratio>=.78&&chance(seed+'|normal',.25)){if(result.landing==='telemark')clip=selectClip(r.assets.commentary,['telemark'],seed,r.recent);else if(result.landing==='parallel')clip=selectClip(r.assets.commentary,['parallel_landing'],seed,r.recent);if(!clip&&ratio>=1)clip=selectClip(r.assets.commentary,['good_result'],seed,r.recent);}
 if(clip){r.turn.resultAnnounced=true;publish(r,clip,'result');}
}
