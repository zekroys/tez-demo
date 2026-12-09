import sqlite3, json
from pathlib import Path
from demo_data.core import QueryError, json_text, hour_utc
from demo_data.service import Service, integer

def connect(root):
    db=sqlite3.connect(str(Path(root)/'core.sqlite3'))
    db.row_factory=sqlite3.Row
    db.execute('CREATE TEMP TABLE forecast_blob(id INTEGER PRIMARY KEY, payload BLOB NOT NULL)')
    return db

def plan(db,path,p):
    s=Service(db)
    if path not in ('forecast','series','metrics'): return []
    if path=='metrics' and p.get('scope','pooled') not in ('hour','season','horizon'): return []
    e=s.resolve(p)
    if path=='metrics':
        scope=p.get('scope')
        if scope!='horizon' and (p.get('group_timezone','utc')!='madrid' and s.metric_rows(e['id'],scope,p.get('period'))): return []
        if scope=='horizon':
            fields=('protocol','pollutant','model_family','training_window','feature_set','role')
            ids=[r[0] for r in db.execute('SELECT id FROM experiment WHERE '+ ' AND '.join(f'{k} IS ?' for k in fields),tuple(e[k] for k in fields))]
        else: ids=[e['id']]
        return [r[0] for r in db.execute('SELECT DISTINCT blob_id FROM segment WHERE experiment_id IN ('+','.join('?' for _ in ids)+')',ids)]
    if path=='series': start,end=s.time_range(p)
    else: start=s.time(p,'origin'); end=start+1
    return [r[0] for r in db.execute('SELECT DISTINCT blob_id FROM segment WHERE experiment_id=? AND year BETWEEN ? AND ?', (e['id'],hour_utc(start).year,hour_utc(end-1).year))]

def dispatch(db,path,p,root):
    s=Service(db)
    if path=='catalog': return s.catalog()
    if path=='health': return {'status':'ok','data_version':s.meta('data_version')}
    if path=='capabilities': return s.capabilities() | {'external_network_required':True}
    if path=='findings': return s.meta('findings')
    if path=='source': return s.source(integer(p,'id',lower=1,upper=1000000))
    if path=='scenarios':
        obj=json.loads((Path(root)/'scenarios.json').read_text(encoding='utf-8'))
        if 'category' in p: obj['items']=[r for r in obj['items'] if r['category']==p['category']]; obj['total']=len(obj['items'])
        return obj
    if path=='series': return s.forecast(p,series=True)
    if path=='inference/status': return s.inference_status(p)
    if path=='inference': return s.inference(p)
    if path in ('experiments','observations','metrics','ranking','analysis','explanations','forecast'): return getattr(s,path)(p)
    raise QueryError('not_found','Endpoint was not found.',404)

def run(db,path,p,root):
    try: return json_text({'status':200,'body':dispatch(db,path,p,root)})
    except QueryError as e: return json_text({'status':e.status,'body':{'error':e.code,'message':str(e),'details':e.details}})
    except (ValueError,OverflowError) as e: return json_text({'status':400,'body':{'error':'invalid_request','message':str(e)}})
