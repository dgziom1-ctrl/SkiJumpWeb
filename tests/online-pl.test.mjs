import test from 'node:test';import assert from 'node:assert/strict';import {JumpSimulation,FIXED_DT} from '@wieslawsoltes/ski-physics';import {verifyJump} from '../tools/online-server.mjs';import {Competition,normalizePlayer} from '@wieslawsoltes/ski-competition';
test('replay of real commands equals the simulation',()=>{const options={seed:42,rules:'dsj210',assist:false,gate:0,windStrength:1};const sim=new JumpSimulation('pol',options);let ticks=0;const trace=[[0,'c','start']];sim.command('start');while(sim.state.phase!=='finished'&&ticks<14400){if(sim.state.phase==='inrun'&&sim.state.x> -1&&!sim.state.takeoff){trace.push([ticks,'c','takeoff']);sim.command('takeoff');}if(sim.state.phase==='flight'&&sim.state.flightTime>1&&sim.state.landing==='none'){trace.push([ticks,'c','parallel']);sim.command('parallel');}sim.step(FIXED_DT);ticks++;}assert.ok(sim.result);assert.deepEqual(verifyJump('pol',options,trace,ticks),sim.result);});
test('invalid inputs rejected',()=>{assert.throws(()=>verifyJump('pol',{rules:'dsj210'},[[0,'c','hack']],100));assert.throws(()=>verifyJump('pol',{rules:'dsj210'},[],1));});
test('10 players complete two rounds on 2 hills',()=>{const players=Array.from({length:10},(_,i)=>normalizePlayer({id:'p'+i,name:'P'+i},i));const c=new Competition({players,hills:['pol','fin'],rules:'dsj210'});let n=0;while(c.status!=='finished'){if(c.status==='event-complete'){c.nextEvent();continue;}const sim=new JumpSimulation(c.hill,c.options());sim.disqualify();c.submit(sim.result);n++;}assert.equal(n,40);assert.equal(c.history.length,2);});

test('feel presets are opt-in and baseline is preserved',async()=>{
 const {FEEL_PRESETS,normalizeFeel}=await import('@wieslawsoltes/ski-physics');
 const options={seed:42,rules:'dsj210',assist:false,gate:0,windStrength:0,windBase:0};
 const base=new JumpSimulation('pol',options),same=new JumpSimulation('pol',{...options,feel:FEEL_PRESETS.alpha}),fast=new JumpSimulation('pol',{...options,feel:FEEL_PRESETS.responsive});
 for(const s of [base,same,fast]){s.command('start');while(s.state.phase==='inrun'){if(s.state.x> -1&&!s.state.takeoff)s.command('takeoff');s.step(FIXED_DT);}s.control(.5);}
 for(let i=0;i<24;i++)for(const s of [base,same,fast])s.step(FIXED_DT);
 assert.deepEqual(base.snapshot(),same.snapshot());assert.notEqual(base.state.pitch,fast.state.pitch);assert.ok(Number.isFinite(fast.state.pitch));
 assert.equal(normalizeFeel({spring:1000,damping:-1,lift:NaN}).spring,240);
});
