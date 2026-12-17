import argparse,json,random,shutil,tempfile
from backend.imaging import *

def split(rows):
    rows=sorted(rows,key=lambda r:r['id'])
    random.Random(42).shuffle(rows)
    a,b=round(.7*len(rows)),round(.85*len(rows))
    return dict(train=rows[:a],val=rows[a:b],test=rows[b:])

def extract(row,out,group):
    target=out/group/row['id']
    target.mkdir(parents=True)
    images=out/'images'/group
    labels=out/'labels'/group
    for p in [images,labels]: p.mkdir(exist_ok=True,parents=True)
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        f=Path(tmp)
        align(row['paths'],f)
        meta=inspect(f/'nc.nii')
        for p in f.glob('*.tfm'): shutil.copy(p,target)
        (target/'metadata.json').write_text(json.dumps(dict(grid=meta,original=row['info'],label=row['label'],order=list(PHASES),display='transpose then flip rows',size=256)))
        for z in range(meta['shape'][2]):
            x=np.stack([cv2.resize(window(plane(f,k,z)),(256,256)) for k in PHASES])
            raw=(plane(f,'mask',z)>0).astype('uint8')
            y=cv2.resize(raw,(256,256),interpolation=cv2.INTER_NEAREST)
            # Retain at least one annotated pixel for components missed by nearest sampling.
            count,components=cv2.connectedComponents(raw)
            for i in range(1,count):
                yy,xx=np.where(components==i)
                rows=yy*256//raw.shape[0]
                cols=xx*256//raw.shape[1]
                if not y[rows,cols].any():
                    j=len(rows)//2
                    y[rows[j],cols[j]]=1
                    with (target/'tiny-lesions.log').open('a') as log: print(z,i,file=log)
            stem=row['id']+'_'+str(z)
            np.savez_compressed(target/f'{z}.npz',x=x.astype('float16'),y=y,label=LABELS.index(row['label']))
            if not cv2.imwrite(str(images/(stem+'.png')),np.uint8(x[2]*255)): raise OSError('Image write failed')
            lines=[f'0 {(a+w/2)/256} {(b+h/2)/256} {w/256} {h/256}' for a,b,w,h in boxes(y)]
            (labels/(stem+'.txt')).write_text('\n'.join(lines))
    (target/'complete').touch()

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--root',type=Path,default=RAW)
    parser.add_argument('--extract',action='store_true')
    args=parser.parse_args()
    rows,errors=catalog(args.root)
    out=Path('dataset/processed')
    out.mkdir(parents=True,exist_ok=True)
    est=sum(r['info']['nc']['shape'][2] for r in rows)*720000+6*1024**3
    free=shutil.disk_usage(out).free
    print('Cases',len(rows),'estimated GB',round(est/1e9,1),'free GB',round(free/1e9,1),'logical CPUs',os.cpu_count())
    for e in errors: print(e)
    for r in rows:
        print(r['id'],r['label'],{k:(v['orientation'],v['shape']) for k,v in r['info'].items()})
    if not args.extract: return
    if errors or free<est or len(rows)<7 or any(not r['label'] or 'mask' not in r['paths'] for r in rows):
        raise SystemExit('Resolve verification, mask, label, case count or disk issues first')
    groups=split(rows)
    index=Path('dataset/splits/patients.json')
    index.parent.mkdir(exist_ok=True,parents=True)
    ids={k:[r['id'] for r in v] for k,v in groups.items()}
    if index.exists() and json.loads(index.read_text())!=ids: raise SystemExit('Split changed. Use a clean project copy.')
    index.write_text(json.dumps(ids,indent=2))
    for group,items in groups.items():
        for r in items:
            if not (out/group/r['id']/'complete').exists(): extract(r,out,group)
    (out/'data.yaml').write_text("path: '"+out.resolve().as_posix()+"'\ntrain: images/train\nval: images/val\ntest: images/test\nnames: [tumor]\n")
    (out/'READY').touch()

if __name__=='__main__': main()