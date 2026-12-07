// HEAD only: does not save audio. HTTP reachability is not playback or rights clearance.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
const tracks = JSON.parse(await readFile(new URL('../data/tracks.json', import.meta.url))).tracks;
const results = []; let cursor = 0; let stopped = false;
await mkdir(new URL('../reports/availability/', import.meta.url), {recursive:true});
async function worker() {
  while (cursor < tracks.length && !stopped) {
    const t = tracks[cursor++]; const url = new URL(t.preview);
    if (url.protocol !== 'https:' || url.hostname !== 'audio-ssl.itunes.apple.com') throw Error('Unapproved media host');
    let row;
    try {
      const r = await fetch(url, {method:'HEAD', signal:AbortSignal.timeout(10000), redirect:'follow'});
      row={id:t.id,artist:t.artist,title:t.title,status:r.status,type:r.headers.get('content-type'),reachable:r.ok};
      if (r.status === 429) stopped=true; // Stop rather than retry against provider throttling.
    } catch(e) { row={id:t.id,artist:t.artist,title:t.title,reachable:false,error:e.name}; }
    results.push(row);
    if (results.length%50===0) console.log(`${results.length}/${tracks.length}`);
    await new Promise(r=>setTimeout(r,150));
  }
}
await Promise.all(Array.from({length:3},worker));
const report={checkedAt:new Date().toISOString(),kind:'HTTP HEAD reachability only; not decode, regional guarantee or music license',total:tracks.length,checked:results.length,reachable:results.filter(r=>r.reachable).length,stoppedFor429:stopped,results};
await writeFile(new URL('../reports/availability/current.json',import.meta.url),JSON.stringify(report,null,2));
console.log(JSON.stringify({total:report.total,checked:report.checked,reachable:report.reachable,stoppedFor429:stopped}));
