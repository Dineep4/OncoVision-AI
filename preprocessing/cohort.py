"""Process the verified release sequentially. No model or GPU dependencies."""
import argparse,os,sys,traceback,time,shutil,json
from preprocessing.acquire import D,RAW,INDEX,FILES,pilot,metadata,acquire,dump,validate
from preprocessing.prepare import extract
from backend.imaging import np,cv2,sitk,PHASES,LABELS,boxes

OUT=D/'processed'
RUN=D/'progress.json'

def verify_case(k,group,label):
    folder=OUT/group/k
    info=json.loads((folder/'metadata.json').read_text())
    n=info['grid']['shape'][2]
    if info['grid']['orientation']!='RAS' or info['label']!=label or len(list(folder.glob('*.npz')))!=n:
        raise ValueError('Wrong grid, label or slice count')
    for phase in ('ap','pvp','dp'):
        t=sitk.ReadTransform(str(folder/f'{phase}.tfm'))
        if not np.isfinite(t.GetParameters()).all(): raise ValueError('Nonfinite transform')
    pos=objects=size=0
    for z in range(n):
        p=folder/f'{z}.npz'
        with np.load(p) as data:
            x,y=data['x'],data['y']
            if x.shape!=(4,256,256) or not np.isfinite(x).all() or x.min()<0 or x.max()>1 or int(data['label'])!=LABELS.index(label):
                raise ValueError(f'Invalid pair {z}')
            if y.shape!=(256,256) or not np.isin(y,[0,1]).all(): raise ValueError('Invalid mask')
        stem=f'{k}_{z}'
        img=OUT/'images'/group/(stem+'.png')
        txt=OUT/'labels'/group/(stem+'.txt')
        a=cv2.imread(str(img),0)
        if a is None or a.shape!=y.shape or np.max(np.abs(a.astype(float)-x[2].astype(float)*255))>1.1:
            raise ValueError('PVP mismatch')
        lines=txt.read_text().splitlines()
        b=boxes(y)
        if len(lines)!=len(b): raise ValueError('Incorrect YOLO count')
        for line,(u,v,w,h) in zip(lines,b):
            if not np.allclose(list(map(float,line.split())),[0,(u+w/2)/256,(v+h/2)/256,w/256,h/256]):
                raise ValueError('Incorrect YOLO coordinates')
        objects+=len(b)
        pos+=int(y.any())
        size+=sum(i.stat().st_size for i in (p,img,txt))
    if not pos: raise ValueError('No positive slices')
    return dict(id=k,group=group,label=label,slices=n,positive=pos,negative=n-pos,boxes=objects,processed_bytes=size,
                tiny_review=(folder/'tiny-lesions.log').exists())

def process(k,group,label):
    p=RAW/k
    record=json.loads((D/'verified'/f'{k}.json').read_text())
    if record['label']!=label: raise ValueError('Label mismatch')
    paths={key:p/'NIFTI'/f'{v}.nii.gz' for key,v in PHASES.items()}
    paths.update(mask=p/'mask_pvp.nii.gz',liver=p/'liver_mask_pvp.nii.gz')
    row=dict(id=k,label=label,paths=paths,info={key:record['files'][path.relative_to(p).as_posix()] for key,path in paths.items()})
    target=OUT/group/k
    if not (target/'complete').is_file():
        if target.exists():
            quarantine=D/'interrupted'
            quarantine.mkdir(exist_ok=True)
            target.rename(quarantine/f'{k}-{time.time_ns()}')
        extract(row,OUT,group)
    stats=verify_case(k,group,label)
    dump(target/'audit.json',stats)
    return stats

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--all',action='store_true')
    parser.add_argument('--status',action='store_true')
    args=parser.parse_args()
    if args.status:
        print(RUN.read_text() if RUN.exists() else 'Not started')
        return
    if args.all:
        from preprocessing.parallel import main as run_parallel
        return run_parallel()
    sitk.ProcessObject.SetGlobalDefaultNumberOfThreads(4)
    cv2.setNumThreads(2)
    cases,labels,groups=metadata()
    membership={k:g for g,ids in groups.items() for k in ids}
    PILOT=pilot(cases)
    order=[PILOT]
    OUT.mkdir(exist_ok=True)
    if not args.all and RUN.exists() and json.loads(RUN.read_text()).get('verified_archives',0)>1:
        raise SystemExit('Use --status or --all')
    failures={}
    start=time.time()
    stats=[]
    def progress(stage,k):
        records=list((D/'verified').glob('*.json'))
        total=sum(cases[p.stem]['filesize'] for p in records)
        dump(RUN,dict(stage=stage,patient=k,updated=time.strftime('%Y-%m-%d %H:%M:%S'),verified_archives=len(records),
            total_archives=517,verified_bytes=total,total_archive_bytes=180122245120,processed=len(stats),
            slices=sum(s['slices'] for s in stats),positive=sum(s['positive'] for s in stats),
            negative=sum(s['negative'] for s in stats),boxes=sum(s['boxes'] for s in stats),
            free_bytes=shutil.disk_usage(D).free,errors=failures,elapsed_seconds=int(time.time()-start)))
        print(time.strftime('%H:%M:%S'),stage,k,len(records),'verified',len(stats),'processed',flush=True)
    for k in order:
        if (D/'PAUSE').exists(): progress('paused',k);return
        if shutil.disk_usage(D).free<32*1024**3: progress('disk reserve',k);return
        try:
            progress('download',k)
            acquire(k,cases[k],labels)
            progress('preprocessing',k)
            stats.append(process(k,membership[k],labels[k]))
            progress('validated',k)
        except Exception as e:
            failures[k]=str(e)
            traceback.print_exc()
            progress('error',k)
            if k==PILOT or len(failures)>=5: raise
    if args.all and len(stats)==517 and not failures:
        dump(OUT/'audit.json',stats)
        shutil.copyfile(INDEX,OUT/'patients.json')
        (OUT/'data.yaml').write_text("path: '"+OUT.resolve().as_posix()+"'\ntrain: images/train\nval: images/val\ntest: images/test\nnames: [tumor]\n")
        (OUT/'READY').touch()
        progress('complete',None)
    elif not args.all: progress('pilot passed',PILOT)
    else: progress('incomplete',None)

if __name__=='__main__': main()