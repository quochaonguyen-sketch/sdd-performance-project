"""Read true SOC_received from tracking; keep reduced evidence only."""
import json
from pathlib import Path
import sys
import time
import threading
from concurrent.futures import ThreadPoolExecutor, as_completed
from sdd_data.config import Settings
from sdd_data.wh_tracking import WhClient, tracking_timestamp

root=Path(sys.argv[1])
ids=json.loads((root/'shipment-ids.json').read_text())
settings=Settings.load()
out=[]
lock=threading.Lock()
next_request=0
def read(sid):
    global next_request
    client=WhClient(settings)
    session=client.session()
    get=session.get
    def paced(*args,**kwargs):
        global next_request
        with lock:
            now=time.monotonic()
            delay=max(0,next_request-now)
            next_request=max(now,next_request)+.35
        if delay:time.sleep(delay)
        return get(*args,**kwargs)
    session.get=paced
    try:
        events=client.tracking_events(sid)
        return {'shipment_id':sid,'soc_received_at':tracking_timestamp(events,'8'),'verified':True}
    except Exception as error:
        return {'shipment_id':sid,'soc_received_at':None,'verified':False,'error_type':type(error).__name__}
    finally:
        client.close()
with (root/'tracking-progress.jsonl').open('a',encoding='utf8') as progress, ThreadPoolExecutor(max_workers=3) as pool:
    for task in as_completed([pool.submit(read,sid) for sid in ids]):
        row=task.result()
        out.append(row)
        progress.write(json.dumps(row)+'\n');progress.flush()
(root/'tracking-evidence.json').write_text(json.dumps(out),encoding='utf8')
print(json.dumps({'tracking_checked':len(out),'soc_received_found':sum(bool(r['soc_received_at']) for r in out),'api_errors_retained':sum(not r['verified'] for r in out)}))
