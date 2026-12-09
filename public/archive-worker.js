/* Static archive engine. No model inference or server-side API. */
const base = new URL('./', self.location.href);
const nativeFetch = self.fetch.bind(self);
const cdn = 'https://cdn.jsdelivr.net/pyodide/v0.28.3/full/';
let runtime, boot, explanationLoaded = false;
const cached = new Map();
async function bytes(path, gz = false) {
  const url = new URL(path, base).href;
  try {
    const r = await nativeFetch(url);
    if (!r.ok) throw Error(`HTTP ${r.status}`);
    const raw = await r.arrayBuffer();
    if (!gz) return new Uint8Array(raw);
    return new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  } catch(e) { throw Error(`Dosya: ${url} | ${String(e)}`); }
}
async function init() {
  importScripts(cdn+'pyodide.js');
  runtime = await loadPyodide({indexURL:cdn});
  try { await runtime.loadPackage('sqlite3'); } catch(e) { throw Error('sqlite3: '+String(e)); }
  runtime.FS.mkdirTree('/engine/demo_data'); runtime.FS.mkdirTree('/archive');
  await Promise.all(['bridge.py','demo_data/core.py','demo_data/service.py','demo_data/performance.py'].map(async p => runtime.FS.writeFile('/engine/'+p,await bytes('engine/'+p))));
  await Promise.all([['core.sqlite3',true],['scenarios.json',false]].map(async ([p,gz])=>runtime.FS.writeFile('/archive/'+p,await bytes('archive/'+p+(gz?'.gz':''),gz))));
  try { runtime.runPython("import sys; sys.path.insert(0,'/engine'); import bridge; db=bridge.connect('/archive'); import json; from demo_data.core import QueryError, json_text"); } catch(e) { throw Error('Python bridge: '+String(e)); }
}
async function handle(path,params) {
  if (!boot) boot=init().catch(e=>{boot=null;throw e});
  await boot;
  runtime.globals.set('request_path',path); runtime.globals.set('request_json',JSON.stringify(params));
  const planning=JSON.parse(runtime.runPython(`\ntry:\n    result={'ids':bridge.plan(db,request_path,json.loads(request_json))}\nexcept QueryError as e:\n    result={'error':{'status':e.status,'body':{'error':e.code,'message':str(e),'details':e.details}}}\njson_text(result)`));
  if (planning.error) return planning.error;
  if (path==='explanations' && !explanationLoaded) {
    runtime.FS.writeFile('/archive/explanations.sqlite3',await bytes('archive/explanations.sqlite3.gz',true));
    runtime.runPython("db.execute(\"ATTACH DATABASE '/archive/explanations.sqlite3' AS xai\")"); explanationLoaded=true;
  }
  const ids=planning.ids;
  const missing=ids.filter(id=>!cached.has(id));
  const loaded=await Promise.all(missing.map(async id=>[id,await bytes('archive/blobs/'+id+'.bin')]));
  for(const [id,data] of loaded){
    runtime.globals.set('blob_id',id); runtime.globals.set('blob_data',data);
    runtime.runPython("db.execute('INSERT OR REPLACE INTO temp.forecast_blob VALUES (?,?)',(blob_id,bytes(blob_data.to_py())))");
    cached.set(id,true);
  }
  for(const id of ids){cached.delete(id);cached.set(id,true);}
  while(cached.size>Math.max(64,ids.length)){
    const id=cached.keys().next().value; cached.delete(id); runtime.globals.set('blob_id',id);
    runtime.runPython("db.execute('DELETE FROM temp.forecast_blob WHERE id=?',(blob_id,))");
  }
  return JSON.parse(runtime.runPython("bridge.run(db,request_path,json.loads(request_json),'/archive')"));
}
let queue=Promise.resolve();
self.onmessage=({data})=>{queue=queue.then(async()=>{
  try {self.postMessage({id:data.id,...await handle(data.path,data.params)});}
  catch(e){self.postMessage({id:data.id,status:500,body:{error:'web_archive_error',message:String(e),stack:e.stack||''}});}
});};
