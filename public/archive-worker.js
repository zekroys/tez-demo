/* Static archive engine. No model inference or server-side API. */
const base = new URL('./', self.location.href);
const nativeFetch = self.fetch.bind(self);
const cdn = 'https://cdn.jsdelivr.net/pyodide/v0.28.3/full/';
let runtime, boot, initialized = false, explanationLoaded = false, scenariosLoaded = false;
const cached = new Map();
async function bytes(path, gz = false) {
  const url = new URL(path, base).href;
  try {
    const r = await nativeFetch(url);
    if (!r.ok) throw Error(`HTTP ${r.status}`);
    const content = gz ? r.body.pipeThrough(new DecompressionStream('gzip')) : r.body;
    return new Uint8Array(await new Response(content).arrayBuffer());
  } catch(e) { throw Error(`Dosya: ${url} | ${String(e)}`); }
}
const engineFiles = ['bridge.py', 'demo_data/core.py', 'demo_data/service.py', 'demo_data/performance.py'];

async function loadRuntime() {
  let indexURL = new URL('runtime/0.28.3/', base).href;
  try {
    importScripts(indexURL + 'pyodide.js');
  } catch {
    // The development server does not copy deployment-only runtime files.
    indexURL = cdn;
    importScripts(indexURL + 'pyodide.js');
  }
  const python = await loadPyodide({ indexURL });
  await python.loadPackage('sqlite3');
  return python;
}

async function init() {
  const [core, files, python] = await Promise.all([
    bytes('archive/core.sqlite3.gz', true),
    Promise.all(engineFiles.map(path => bytes('engine/' + path))),
    loadRuntime(),
  ]);
  runtime = python;
  runtime.FS.mkdirTree('/engine/demo_data');
  runtime.FS.mkdirTree('/archive');
  engineFiles.forEach((path, index) => runtime.FS.writeFile('/engine/' + path, files[index]));
  runtime.FS.writeFile('/archive/core.sqlite3', core, { canOwn: true });
  runtime.runPython("import sys; sys.path.insert(0,'/engine'); import bridge; db=bridge.connect('/archive'); import json; from demo_data.core import QueryError, json_text");
  initialized = true;
}

async function handle(path,params) {
  boot ??= init();
  await boot;
  if (path === 'scenarios' && !scenariosLoaded) {
    runtime.FS.writeFile('/archive/scenarios.json', await bytes('archive/scenarios.json'));
    scenariosLoaded = true;
  }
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
  catch(e){self.postMessage({id:data.id,status:500,initializationFailed:!initialized,body:{error:'web_archive_error',message:String(e),stack:e.stack||''}});}
});};
