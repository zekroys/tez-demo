"""Generate static assets from original DB without changing it. Python 3.10+."""
import argparse, gzip, json, shutil, sqlite3, sys, tempfile
from pathlib import Path
from contextlib import closing
ROOT=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT/'public/engine'))
from demo_data.core import open_readonly,json_text
from demo_data.service import Service

def compress(source,dest):
    with source.open('rb') as a, gzip.open(dest,'wb',compresslevel=5) as b: shutil.copyfileobj(a,b)

def export(source,out):
    out.mkdir(parents=True,exist_ok=True); (out/'blobs').mkdir(exist_ok=True)
    original=open_readonly(source)
    assert original.execute('PRAGMA quick_check').fetchone()[0]=='ok'
    with tempfile.TemporaryDirectory() as td:
        core=Path(td)/'core.sqlite3'; expl=Path(td)/'explanations.sqlite3'
        with closing(sqlite3.connect(core)) as db:
            original.backup(db); db.execute('DROP TABLE forecast_blob'); db.execute('DROP TABLE explanation'); db.commit(); db.execute('VACUUM')
        with closing(sqlite3.connect(expl)) as db:
            db.execute(original.execute("SELECT sql FROM sqlite_master WHERE name='explanation'").fetchone()[0]); db.executemany('INSERT INTO explanation VALUES(?,?,?,?,?,?,?)',original.execute('SELECT * FROM explanation')); db.commit()
        compress(core,out/'core.sqlite3.gz'); compress(expl,out/'explanations.sqlite3.gz')
    count=0
    for i,payload in original.execute('SELECT id,payload FROM forecast_blob'):
        (out/'blobs'/f'{i}.bin').write_bytes(payload); count+=1
    (out/'scenarios.json').write_text(json_text(Service(original).scenarios({})),encoding='utf-8')
    original.close()
    print(f'{count} exact forecast blobs exported; total {sum(p.stat().st_size for p in out.rglob("*") if p.is_file())/1048576:.2f} MiB')
if __name__=='__main__':
    p=argparse.ArgumentParser(); p.add_argument('database',type=Path); p.add_argument('--out',type=Path,default=ROOT/'public/archive'); a=p.parse_args(); export(a.database.resolve(),a.out)
