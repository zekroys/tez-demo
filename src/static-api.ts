// Intercept only the application's same-origin archive API calls.
export function installStaticArchive() {
  const nativeFetch=window.fetch.bind(window);
  let worker:Worker|undefined, next=0;
  const pending=new Map<number,{resolve:(r:Response)=>void,reject:(e:unknown)=>void}>();
  function getWorker(){
    if(worker)return worker;
    worker=new Worker(new URL('archive-worker.js',document.baseURI));
    worker.onmessage=({data})=>{const p=pending.get(data.id); if(!p)return;pending.delete(data.id);p.resolve(new Response(JSON.stringify(data.body),{status:data.status,headers:{'Content-Type':'application/json'}}));};
    worker.onerror=(e)=>{for(const p of pending.values())p.reject(new Error(e.message||'Arşiv motoru başlatılamadı'));pending.clear();worker?.terminate();worker=undefined;};
    return worker;
  }
  window.fetch=(input,init)=>{
    const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url,location.href);
    if(url.origin!==location.origin||!url.pathname.startsWith('/api/')) return nativeFetch(input,init);
    const signal=init?.signal;
    if(signal?.aborted)return Promise.reject(new DOMException('Aborted','AbortError'));
    const id=++next;
    return new Promise<Response>((resolve,reject)=>{
      const abort=()=>{pending.delete(id);reject(new DOMException('Aborted','AbortError'));};
      signal?.addEventListener('abort',abort,{once:true});
      pending.set(id,{resolve:r=>{signal?.removeEventListener('abort',abort);resolve(r);},reject:e=>{signal?.removeEventListener('abort',abort);reject(e);}});
      try{getWorker().postMessage({id,path:url.pathname.slice(5),params:Object.fromEntries(url.searchParams)});}catch(e){pending.delete(id);signal?.removeEventListener('abort',abort);reject(e);}
    });
  };
}
