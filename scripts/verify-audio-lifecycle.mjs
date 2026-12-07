import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AudioEngine } from '../src/audio.js';

globalThis.window = { matchMedia: () => ({ matches: true }) };
globalThis.localStorage = { getItem: () => null, setItem() {} };
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return {promise,resolve,reject}; };
const buffer = (bytes = 4000) => ({ duration: 1, sampleRate:1000, numberOfChannels:1, length:bytes/4, getChannelData:()=>new Float32Array(bytes/4) });
const gain = () => ({ connect(){return this;}, gain:{value:1,setValueAtTime(){},linearRampToValueAtTime(){},cancelScheduledValues(){}} });
function context({ decode = async()=>buffer() } = {}) {
  const sources = [];
  return { state:'running', currentTime:0, sources, decodeAudioData:decode,
    createBufferSource(){const source={starts:[],stops:[],connect(){return this;},start(...a){this.starts.push(a);},stop(...a){this.stops.push(a);}};sources.push(source);return source;},
    createGain:gain,
  };
}
function engine(options={},ctx=context()) {const e=new AudioEngine(options);e.ctx=ctx;e.ensureContext=()=>ctx;e.analyser={};return e;}
const response = () => ({ ok:true, headers:new Headers(), arrayBuffer:async()=>new ArrayBuffer(4) });

// Global fetch stubs are scoped sequentially by this file's default test execution.
test('stop invalidates playback even if its load later resolves', async()=>{
  const e=engine(),pending=deferred();e.load=()=>pending.promise;
  const play=e.play({id:'A'},1000);const rejected=assert.rejects(play,{name:'AbortError'});
  e.stop();pending.resolve(buffer());await rejected;
  assert.equal(e.ctx.sources.length,0);assert.equal(e.current,null);
});

test('new playback wins over an earlier out-of-order load', async()=>{
  const e=engine(),a=deferred(),b=deferred();e.load=t=>t.id==='A'?a.promise:b.promise;
  const first=e.play({id:'A'},1000);const rejected=assert.rejects(first,{name:'AbortError'});
  const second=e.play({id:'B'},1000);b.resolve(buffer());await second;a.resolve(buffer());await rejected;
  assert.equal(e.current.trackId,'B');assert.equal(e.ctx.sources.length,1);
});

test('cannot schedule a source when audio context did not resume', async()=>{
  const ctx=context();ctx.state='interrupted';const e=engine({},ctx);e.resumeIfNeeded=async()=>false;
  let loaded=false;e.load=async()=>{loaded=true;return buffer();};
  await assert.rejects(e.play({id:'A'},1000),/audio-not-running/);
  assert.equal(loaded,false);assert.equal(ctx.sources.length,0);
});

test('fetch plus a hanging decode is bounded for the caller', async()=>{
  globalThis.fetch=async()=>response();const decode=deferred(),ctx=context({decode:()=>decode.promise});const e=engine({},ctx);
  await assert.rejects(e.load({id:'A',preview:'mock:A'},{timeoutMs:20}),/audio-load-timeout/);
  assert.equal(e.activeLoads,1,'uncancellable decoder keeps its real slot');assert.equal(e.buffers.size,0);
  decode.resolve(buffer());await delay(0);assert.equal(e.activeLoads,0);assert.equal(e.buffers.size,0,'late timed-out result is discarded');
});

test('one cancelled subscriber does not abort another subscriber for same track', async()=>{
  const decode=deferred();let fetched=0;globalThis.fetch=async()=>{fetched++;return response();};
  const e=engine({},context({decode:()=>decode.promise})),c=new AbortController(),track={id:'same',preview:'mock:same'};
  const one=e.load(track,{signal:c.signal,timeoutMs:1000});const rejected=assert.rejects(one,{name:'AbortError'});
  const two=e.load(track,{timeoutMs:1000});await delay(0);c.abort();await rejected;decode.resolve(buffer());
  assert.equal(await two,e.buffers.get('same'));assert.equal(fetched,1);
});

test('last cancelled subscriber aborts the fetch and removes its load record', async()=>{
  let sawAbort=false;globalThis.fetch=(_url,{signal})=>new Promise((_r,reject)=>signal.addEventListener('abort',()=>{sawAbort=true;reject(Object.assign(new Error('aborted'),{name:'AbortError'}));},{once:true}));
  const e=engine(),c=new AbortController();const p=e.load({id:'A',preview:'mock:A'},{signal:c.signal});const rejected=assert.rejects(p,{name:'AbortError'});
  c.abort();await rejected;await delay(0);assert.equal(sawAbort,true);assert.equal(e.activeLoads,0);assert.equal(e.loadRecords.size,0);
});

test('concurrency and queue depth are bounded while actual decoders are pending', async()=>{
  globalThis.fetch=async()=>response();const decoders=[];const e=engine({maxConcurrentLoads:2,maxQueuedLoads:2},context({decode:()=>{const d=deferred();decoders.push(d);return d.promise;}}));
  const controllers=Array.from({length:4},()=>new AbortController());
  const jobs=controllers.map((c,i)=>e.load({id:String(i),preview:'mock:'+i},{signal:c.signal,timeoutMs:1000}));
  const settled=Promise.allSettled(jobs);await delay(0);assert.equal(decoders.length,2);assert.equal(e.activeLoads,2);assert.equal(e.loadQueue.length,2);
  await assert.rejects(e.load({id:'overflow',preview:'mock:overflow'}),/audio-load-busy/);
  controllers.forEach(c=>c.abort());decoders.forEach(d=>d.resolve(buffer()));await settled;await delay(0);assert.equal(e.activeLoads,0);assert.equal(e.loadQueue.length,0);
});

test('decoded cache evicts by bytes as well as object count', async()=>{
  globalThis.fetch=async()=>response();const e=engine({maxDecodedBytes:8000});
  for(let i=0;i<3;i++)await e.load({id:String(i),preview:'mock:'+i});
  assert.deepEqual([...e.buffers.keys()],['1','2']);
  const tooBig=engine({maxDecodedBytes:100});await assert.rejects(tooBig.load({id:'big',preview:'mock:big'}),/audio-buffer-too-large/);
});

test('oversize declared compressed body is rejected before decode', async()=>{
  let decoded=false;globalThis.fetch=async()=>({ok:true,headers:new Headers({'Content-Length':String(17*1024*1024)}),arrayBuffer:async()=>{throw new Error('body should not be read');}});
  const e=engine({},context({decode:async()=>{decoded=true;return buffer();}}));await assert.rejects(e.load({id:'big',preview:'mock:big'}),/audio-file-too-large/);assert.equal(decoded,false);
});

test('preloader bounds alternatives and observes caller cancellation', async()=>{
  const e=engine();let attempts=0;e.load=async()=>{attempts++;throw new Error('not-found');};
  const picked=Array.from({length:5},(_,i)=>({id:String(i)})),spares=picked.map((_,i)=>[{id:i+'a'},{id:i+'b'},{id:i+'c'}]);
  await e.preloadGame(picked,spares,()=>{}, {maxAlternatives:1});assert.equal(attempts,10);
  const c=new AbortController();c.abort();await assert.rejects(e.preloadGame(picked,spares,()=>{}, {signal:c.signal}),{name:'AbortError'});
});

test('whole-game deadline aborts all subscribed loads', async()=>{
  globalThis.fetch=(_url,{signal})=>new Promise((_r,reject)=>signal.addEventListener('abort',()=>reject(Object.assign(new Error('aborted'),{name:'AbortError'})),{once:true}));
  const e=engine();let progress=0;
  await assert.rejects(e.preloadGame([{id:'A',preview:'mock:A'}],[[]],()=>progress++,{deadlineMs:20}),/audio-preload-timeout/);
  await delay(0);assert.equal(progress,0);assert.equal(e.activeLoads,0);assert.equal(e.loadRecords.size,0);
});

test('cancelled pending playback does not cancel an independent preload consumer', async()=>{
  const decode=deferred();globalThis.fetch=async()=>response();const e=engine({},context({decode:()=>decode.promise})),track={id:'shared',preview:'mock:shared'};
  const preload=e.load(track);const p=e.play(track,1000);const rejected=assert.rejects(p,{name:'AbortError'});await delay(0);e.stop();await rejected;
  decode.resolve(buffer());assert.ok(await preload);assert.equal(e.buffers.size,1);assert.equal(e.ctx.sources.length,0);
});

test('failed fetch releases slot and a later retry may succeed', async()=>{
  let attempts=0;globalThis.fetch=async()=>{attempts++;if(attempts===1)throw new Error('offline');return response();};const e=engine();
  await assert.rejects(e.load({id:'A',preview:'mock:A'}),/offline/);await delay(0);
  assert.equal(e.activeLoads,0);assert.equal(e.inflight.size,0);assert.equal(e.loadRecords.size,0);
  assert.ok(await e.load({id:'A',preview:'mock:A'}));assert.equal(attempts,2);
});

test('a queued cancelled load is never fetched', async()=>{
  const decode=deferred();let fetches=0;globalThis.fetch=async()=>{fetches++;return response();};const e=engine({maxConcurrentLoads:1},context({decode:()=>decode.promise}));
  const first=e.load({id:'A',preview:'mock:A'});const c=new AbortController();const queued=e.load({id:'B',preview:'mock:B'},{signal:c.signal});const rejected=assert.rejects(queued,{name:'AbortError'});
  c.abort();await rejected;decode.resolve(buffer());await first;await delay(0);assert.equal(fetches,1);assert.equal(e.activeLoads,0);assert.equal(e.loadQueue.length,0);
});

test('a declared size is not required for streaming response size guard', async()=>{
  let cancelled=false,read=0;const reader={async read(){read++;return {done:false,value:new Uint8Array(9*1024*1024)};},async cancel(){cancelled=true;},releaseLock(){}};
  globalThis.fetch=async()=>({ok:true,headers:new Headers(),body:{getReader:()=>reader}});let decoded=false;
  const e=engine({},context({decode:async()=>{decoded=true;return buffer();}}));
  await assert.rejects(e.load({id:'A',preview:'mock:A'}),/audio-file-too-large/);
  assert.equal(read,2);assert.equal(cancelled,true);assert.equal(decoded,false);
});

test('normal cached playback schedules one bounded source and stop cancels it', async()=>{
  const e=engine();e.buffers.set('A',buffer());await e.play({id:'A'},200);
  assert.equal(e.ctx.sources.length,1);assert.equal(e.current.trackId,'A');assert.equal(e.ctx.sources[0].starts.length,1);
  e.stop();assert.equal(e.current,null);assert.equal(e.ctx.sources[0].stops.length,2,'scheduled end then explicit stop');
});

test('queued tracks retain a full active fetch/decode budget', async()=>{
  globalThis.fetch=async()=>response();const e=engine({maxConcurrentLoads:2},context({decode:async()=>{await delay(15);return buffer();}}));
  const buffers=await Promise.all(Array.from({length:5},(_,i)=>e.load({id:String(i),preview:'mock:'+i},{timeoutMs:30,queueTimeoutMs:200})));
  assert.equal(buffers.length,5);assert.equal(e.buffers.size,5);
});

test('queue waiting itself has a separate finite deadline', async()=>{
  globalThis.fetch=async()=>response();const decode=deferred();const e=engine({maxConcurrentLoads:1},context({decode:()=>decode.promise}));
  const c=new AbortController();const first=e.load({id:'A',preview:'mock:A'},{signal:c.signal,timeoutMs:1000});const caught=assert.rejects(first,{name:'AbortError'});
  await assert.rejects(e.load({id:'B',preview:'mock:B'},{timeoutMs:1000,queueTimeoutMs:15}),/audio-load-queue-timeout/);
  c.abort();decode.resolve(buffer());await caught;await delay(0);assert.equal(e.loadQueue.length,0);assert.equal(e.activeLoads,0);
});

test('declared oversize body aborts its fetch controller promptly', async()=>{
  let requestSignal;globalThis.fetch=async(_url,{signal})=>{requestSignal=signal;return{ok:true,headers:new Headers({'Content-Length':String(20*1024*1024)}),arrayBuffer:async()=>new ArrayBuffer(1)}};
  const e=engine();await assert.rejects(e.load({id:'A',preview:'mock:A'}),/audio-file-too-large/);assert.equal(requestSignal.aborted,true);
});

test('interruption during load does not schedule a silent source as success', async()=>{
  const e=engine(),pending=deferred();e.load=()=>pending.promise;
  const p=e.play({id:'A'},1000);const rejected=assert.rejects(p,/audio-not-running/);
  e.ctx.state='interrupted';pending.resolve(buffer());await rejected;
  assert.equal(e.ctx.sources.length,0);assert.equal(e.current,null);
});

test('stop during asynchronous resume never starts a load', async()=>{
  const ctx=context();ctx.state='suspended';const e=engine({},ctx),resume=deferred();e.resumeIfNeeded=()=>resume.promise;
  let loaded=false;e.load=async()=>{loaded=true;return buffer();};
  const p=e.play({id:'A'},1000);const rejected=assert.rejects(p,{name:'AbortError'});
  e.stop();ctx.state='running';resume.resolve(true);await rejected;assert.equal(loaded,false);assert.equal(ctx.sources.length,0);
});
