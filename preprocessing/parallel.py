"""Bounded single-coordinator pipeline for the pinned MCT-LTDiag release."""
import os,time,json,shutil,traceback,sys
from collections import deque
from concurrent.futures import ThreadPoolExecutor,wait,FIRST_COMPLETED
from contextlib import contextmanager
import psutil
from preprocessing.acquire import D,RAW,FILES,INDEX,metadata,acquire,dump,publish
from preprocessing.cohort import process,OUT,RUN,sitk,cv2
from preprocessing.transfers import Gate,Paused,part,download,GIB

@contextmanager
def exclusive():
    with (D/'pipeline.lock').open('a+b') as f:
        f.seek(0)
        try:
            if os.name=='nt':
                import msvcrt
                msvcrt.locking(f.fileno(),msvcrt.LK_NBLCK,1)
            else:
                import fcntl
                fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except OSError as exc: raise SystemExit('Phase 2 is already running') from exc
        yield

def capacity(available,cpu,percent):
    if available<.65 or percent>=97: return 0,0
    producers=1 if available<1.2 or cpu>95 else 2 if available<1.6 or cpu>85 else 4
    consumers=0 if available<1.25 or cpu>96 else 2 if available>=5 and cpu<72 and percent<72 else 1
    return producers,consumers

def restore(cases,labels,groups):
    done={}
    pending=[]
    backlog=[]
    verified=set()
    membership={k:g for g,ids in groups.items() for k in ids}
    for k,item in sorted(cases.items()):
        target=OUT/membership[k]/k
        record=D/'verified'/f'{k}.json'
        if record.exists():
            r=json.loads(record.read_text())
            if (r['id'],r['md5'],r['label'])!=(k,item['md5'],labels[k]) or not all((RAW/k/f).is_file() for f in FILES):
                raise ValueError('Inconsistent verified case '+k)
            verified.add(k)
            if (target/'complete').exists() and (target/'audit.json').exists():
                a=json.loads((target/'audit.json').read_text())
                if (a['group'],a['label'],a['id'])!=(membership[k],labels[k],k): raise ValueError('Invalid audit '+k)
                done[k]=a
            else: backlog.append(k)
        else:
            if (target/'complete').exists(): raise ValueError('Orphaned completed case '+k)
            pending.append(k)
    pending.sort(key=lambda k:not part(cases[k]).exists())
    return membership,verified,done,deque(pending),deque(backlog)

def consume(k,item,labels,group,path):
    acquire(k,item,labels,verified_path=path)
    return process(k,group,labels[k])

def finalize(done):
    dump(OUT/'audit.json',[done[k] for k in sorted(done)])
    shutil.copyfile(INDEX,OUT/'patients.json')
    (OUT/'data.yaml').write_text("path: '"+OUT.resolve().as_posix()+"'\ntrain: images/train\nval: images/val\ntest: images/test\nnames: [tumor]\n")
    (OUT/'READY').touch()

def run():
    if (D/'PAUSE').exists(): raise SystemExit('PAUSE is set')
    sitk.ProcessObject.SetGlobalDefaultNumberOfThreads(3)
    cv2.setNumThreads(1)
    cases,labels,groups=metadata()
    membership,verified,done,pending,ready=restore(cases,labels,groups)
    publish(labels)
    gate=Gate()
    initial=len(done)
    total=sum(i['filesize'] for i in cases.values())
    active={}
    checked={}
    errors={}
    start=time.monotonic()
    last=0
    samples=deque([(start,0)])
    stopping=None
    psutil.cpu_percent()
    print('Resuming',initial,'audited,',len(verified),'published,',len(pending),'pending',flush=True)
    with ThreadPoolExecutor(4,thread_name_prefix='fetch') as net,ThreadPoolExecutor(2,thread_name_prefix='ct') as cpu_pool:
        while True:
            now=time.monotonic()
            ram=psutil.virtual_memory()
            cpu=psutil.cpu_percent()
            free=shutil.disk_usage(D).free
            dl,pc=capacity(ram.available/GIB,cpu,ram.percent)
            for f in list(active):
                if not f.done(): continue
                kind,k=active.pop(f)
                try:
                    result=f.result()
                    if kind=='download':
                        checked[k]=result
                        ready.append(k)
                    else:
                        done[k]=result
                        verified.add(k)
                        checked.pop(k,None)
                    print(time.strftime('%H:%M:%S'),kind,k,'OK',len(done),'processed',flush=True)
                except Paused: stopping=stopping or 'disk reserve'
                except Exception as e:
                    errors[k]=str(e)[:300]
                    traceback.print_exc()
                last=0
            downloading=[k for kind,k in active.values() if kind=='download']
            processing=[k for kind,k in active.values() if kind=='preprocessing']
            if (D/'PAUSE').exists(): stopping='paused'
            if len(errors)>=5: stopping='incomplete'
            # Budget two simultaneous scratch volumes and bounded staging in addition to reserve.
            if free<33*GIB: stopping='disk reserve'
            if stopping: gate.stop.set()
            else:
                while ready and len(processing)<pc:
                    if free<(33+6*(len(processing)+1)+len(downloading))*GIB: break
                    k=ready.popleft()
                    active[cpu_pool.submit(consume,k,cases[k],labels,membership[k],checked.get(k))]=('preprocessing',k)
                    processing.append(k)
                while pending and len(downloading)<dl and len(downloading)+len(ready)<6 and now>=gate.cooldown:
                    if free<(40+6*len(processing)+len(downloading))*GIB: break
                    k=pending.popleft()
                    active[net.submit(download,cases[k],gate)]=('download',k)
                    downloading.append(k)
                if not active and free<40*GIB and (pending or ready): stopping='disk reserve'
            finished=not active and (stopping or (not pending and not ready))
            stage=stopping if finished else 'draining' if stopping else 'running'
            if finished and not stopping:
                if len(done)==len(cases) and not errors:
                    finalize(done)
                    stage='complete'
                else: stage='incomplete'
            if now-last>=5 or finished:
                last=now
                samples.append((now,gate.received))
                while len(samples)>2 and samples[1][0]<now-120: samples.popleft()
                speed=(gate.received-samples[0][1])/max(.1,now-samples[0][0])
                downloaded=verified|set(checked)
                size=sum(cases[k]['filesize'] for k in downloaded)
                partial=0
                for k in downloading:
                    try: partial+=part(cases[k]).stat().st_size
                    except FileNotFoundError: pass
                elapsed=now-start
                remaining=max(0,total-size-partial)
                eta=None
                if stage=='running' and elapsed>30 and (speed or not remaining):
                    eta=max(remaining/max(speed,1),elapsed*(len(cases)-len(done))/max(1,len(done)-initial) if len(done)>initial else 0)
                sums={key:sum(a[key] for a in done.values()) for key in ('slices','positive','negative','boxes')}
                state=dict(stage=stage,updated=time.strftime('%Y-%m-%d %H:%M:%S'),pid=os.getpid(),
                    patient=(processing+downloading+[None])[0],verified_archives=len(downloaded),total_archives=len(cases),
                    verified_bytes=size,total_archive_bytes=total,processed=len(done),free_bytes=free,errors=errors,
                    elapsed_seconds=int(elapsed),downloading=downloading,preprocessing=processing,queued=len(ready),
                    limits=[dl,pc],cpu_percent=cpu,ram_percent=ram.percent,available_gib=round(ram.available/GIB,2),
                    mb_per_second=round(speed/1e6,3),eta_hours=round(eta/3600,2) if eta is not None else None,
                    cooldown_seconds=max(0,int(gate.cooldown-now)),**sums)
                for n in range(10):
                    try:
                        dump(RUN,state)
                        break
                    except PermissionError:
                        if n==9: raise
                        time.sleep(.2)
                if finished: return
            if active: wait(active,timeout=3,return_when=FIRST_COMPLETED)
            else: time.sleep(3)

def main():
    with exclusive(): run()

if __name__=='__main__': main()