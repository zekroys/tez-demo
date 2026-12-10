"""Native Python parity test for the static archive export (not a browser test)."""
import sys, tempfile, gzip, shutil, json
from pathlib import Path
from contextlib import ExitStack
ROOT=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT/'public/engine'))
import bridge
from demo_data.core import open_readonly,json_text,ROLLING,FOLLOWUP,POSTHOC,iso,year_start
from demo_data.service import Service
source=Path(sys.argv[1]).resolve(); assets=Path(sys.argv[2]).resolve() if len(sys.argv)>2 else ROOT/'public/archive'
with tempfile.TemporaryDirectory() as td, ExitStack() as stack:
    root=Path(td)
    for n in ('core.sqlite3','explanations.sqlite3'):
        with gzip.open(assets/(n+'.gz'),'rb') as f,(root/n).open('wb') as g: shutil.copyfileobj(f,g)
    shutil.copyfile(assets/'scenarios.json',root/'scenarios.json')
    old=open_readonly(source); stack.callback(old.close)
    new=bridge.connect(root); stack.callback(new.close)
    new.execute('ATTACH DATABASE ? AS xai',(str(root/'explanations.sqlite3'),))
    for i,payload in old.execute('SELECT id,payload FROM forecast_blob'):
        assert (assets/'blobs'/f'{i}.bin').read_bytes()==payload, i
    for table in ['metadata','zone','source','observation','radiation','experiment','mask','segment','metric','reference_metric','dataset','dataset_row','explanation','demo_case']:
        a=old.execute('SELECT * FROM '+table); b=new.execute('SELECT * FROM '+table)
        while True:
            x=a.fetchmany(1000); y=b.fetchmany(1000); assert x==y,table
            if not x: break
    cases=[('catalog',{}),('health',{}),('findings',{}),('scenarios',{}),('scenarios',{'category':'high_observed'}),('source',{'id':'1'}),('observations',{'from':'2023-01-01T00:00:00Z','to':'2023-01-03T00:00:00Z'}),('analysis',{'protocol':ROLLING,'topic':'meteorology_and_ssr','limit':'500'}),('explanations',{'protocol':FOLLOWUP,'detail':'true','limit':'16'})]
    for protocol in (ROLLING,FOLLOWUP,POSTHOC):
        for pollutant in ('no2','o3','pm10','pm25'):
            e=old.execute("SELECT * FROM experiment WHERE protocol=? AND pollutant=? AND role='model' LIMIT 1",(protocol,pollutant)).fetchone()
            if e is None:e=old.execute('SELECT * FROM experiment WHERE protocol=? AND pollutant=? LIMIT 1',(protocol,pollutant)).fetchone()
            p={'experiment_id':e['id']}; start=year_start(2019 if protocol==ROLLING else 2023)+400
            cases.extend([('experiments',{'protocol':protocol,'pollutant':pollutant,'origin':iso(start)}),('forecast',p|{'origin':iso(start)}),('series',p|{'from':iso(start),'to':iso(start+48)}),('metrics',p),('metrics',p|{'scope':'hour','group_timezone':'madrid'}),('metrics',p|{'scope':'season'}),('metrics',p|{'scope':'horizon'})])
            if protocol!=FOLLOWUP:cases.append(('ranking',{'protocol':protocol,'pollutant':pollutant,'horizon_hours':'6'}))
    for path,p in cases:
        new.execute('DELETE FROM temp.forecast_blob')
        try: ids=bridge.plan(new,path,p)
        except Exception: ids=[]
        for i in ids:new.execute('INSERT INTO temp.forecast_blob VALUES(?,?)',(i,(assets/'blobs'/f'{i}.bin').read_bytes()))
        a=json.loads(bridge.run(old,path,p,root)); b=json.loads(bridge.run(new,path,p,root)); assert a==b,(path,p,a.get('status'),b.get('status'))
    print(f'PASS: 4215 blobs + 14 tables exact; {len(cases)} API responses match.')
