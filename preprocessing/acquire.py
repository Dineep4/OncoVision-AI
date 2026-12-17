"""Pinned Dataverse release 3.1. One archive at a time, resumable and verified."""
import argparse,csv,hashlib,json,random,re,shutil,subprocess,tarfile,tempfile,time
from pathlib import Path
from backend.imaging import inspect,PHASES,np,nib

D=Path('dataset')
RAW=D/'raw'
STAGE=D/'staging'
META=D/'metadata'
INDEX=D/'splits'/'patients.json'
def pilot(cases):
    # Resolve locally from the release instead of embedding a patient ID.
    return min(cases, key=lambda k: cases[k]['filesize'])
FILES={f'NIFTI/{k}.nii.gz' for k in PHASES.values()}|{'mask_pvp.nii.gz','liver_mask_pvp.nii.gz'}

def dump(path,obj):
    tmp=path.with_suffix('.pending')
    tmp.write_text(json.dumps(obj,indent=2))
    tmp.replace(path)

def digest(p):
    with p.open('rb') as f: return hashlib.file_digest(f,'md5').hexdigest()

def fetch(item):
    path=STAGE/f"{item['id']}.part"
    size=item.get('originalFileSize',item['filesize'])
    url=f"https://dataverse.harvard.edu/api/access/datafile/{item['id']}?format=original"
    for n in range(10):
        if path.exists() and path.stat().st_size>=size:
            if path.stat().st_size==size and digest(path)==item['md5']: return path
            path.replace(path.with_suffix('.failed'))
        if n:
            print('retry',item['filename'],n,flush=True)
            time.sleep(min(300,5*2**n))
        args=['curl','-fsSL','--proto','=https','--connect-timeout','40','--speed-limit','1024','--speed-time','120','-C','-','-o',str(path),url]
        rc=subprocess.run(args).returncode
        if rc==33 and path.exists(): path.replace(path.with_suffix('.incomplete'))
    if path.exists() and path.stat().st_size==size and digest(path)==item['md5']: return path
    raise RuntimeError('Download incomplete '+item['filename'])

def metadata():
    for d in [RAW,STAGE,META,INDEX.parent,D/'verified']: d.mkdir(parents=True,exist_ok=True)
    v=json.loads((D/'manifest.json').read_text(encoding='utf8'))['data']['latestVersion']
    if (v['versionNumber'],v['versionMinorNumber'])!=(3,1): raise ValueError('Unexpected release')
    files=[i['dataFile'] for i in v['files'] if not i['restricted']]
    cases={i['filename'][:-4]:i for i in files if re.fullmatch(r'[0-9]{6}[a-z][0-9]+\.tar',i['filename'])}
    if len(cases)!=517: raise ValueError('Unexpected case count')
    for i in files:
        if i['filename'] not in ('meta_info_patient.tab','meta_info_tumor.tab'): continue
        p=META/Path(i['originalFileName']).name
        if not p.exists(): fetch(i).replace(p)
        if digest(p)!=i['md5']: raise ValueError('Metadata checksum mismatch')
        with p.open(encoding='utf-8-sig') as f: rows=list(csv.DictReader(f))
        if len(rows)!=517 or {r['ID'] for r in rows}!=set(cases): raise ValueError('IDs disagree')
        if i['filename']=='meta_info_patient.tab': labels={r['ID']:r['type'] for r in rows}
    groups={'train':[],'val':[],'test':[]}
    rng=random.Random(42)
    for label,a,b in [('HCC',72,15),('ICC',70,15),('CRLM',72,16),('BCLM',81,17),('HH',67,14)]:
        ids=sorted(k for k,v in labels.items() if v==label)
        rng.shuffle(ids)
        for dest,part in zip(groups.values(),(ids[:a],ids[a:a+b],ids[a+b:])): dest.extend(part)
    if sorted(sum(groups.values(),[]))!=sorted(cases) or list(map(len,groups.values()))!=[362,77,78]:
        raise ValueError('Unexpected labels or split')
    if INDEX.exists() and json.loads(INDEX.read_text())!=groups: raise ValueError('Existing split conflict')
    if not INDEX.exists(): dump(INDEX,groups)
    return cases,labels,groups

def unpack(path,dest):
    found=set()
    with tarfile.open(path,'r|') as t:
        for m in t:
            name=m.name.removeprefix('./')
            if name not in FILES: continue
            if not m.isfile() or name in found or m.size>512*1024**2: raise ValueError(name)
            target=dest/name
            target.parent.mkdir(exist_ok=True)
            with t.extractfile(m) as src,target.open('xb') as f: shutil.copyfileobj(src,f,1024**2)
            found.add(name)
    if found!=FILES: raise ValueError(str(FILES-found))

def validate(p):
    info={name:inspect(p/name) for name in sorted(FILES)}
    ref=info['NIFTI/pvp.nii.gz']
    for name,m in info.items():
        if not name.startswith('NIFTI'):
            if m['shape']!=ref['shape'] or not np.allclose(m['affine'],ref['affine'],atol=.01): raise ValueError('Mask grid '+name)
            a=np.asarray(nib.load(p/name).dataobj)
            m['values']=np.unique(a).tolist()
            m['positive']=int((a>0).sum())
            if a.min()<0 or not np.isfinite(a).all() or not m['positive']: raise ValueError('Check mask '+name)
    return info

import threading
_publish_lock=threading.Lock()

def acquire(k,item,labels,verified_path=None):
    record=D/'verified'/f'{k}.json'
    dest=RAW/k
    if not record.exists():
        if shutil.disk_usage(D).free<32*1024**3: raise RuntimeError('Disk reserve reached')
        path=verified_path if verified_path is not None else fetch(item)
        with tempfile.TemporaryDirectory(dir=STAGE) as tmp:
            p=Path(tmp)/k
            p.mkdir()
            unpack(path,p)
            info=validate(p)
            if dest.exists():
                if any(digest(p/x)!=digest(dest/x) for x in FILES): raise ValueError('Existing data conflict')
            else: p.rename(dest)
            dump(record,dict(id=k,label=labels[k],md5=item['md5'],bytes=sum((dest/x).stat().st_size for x in FILES),files=info))
        path.unlink()
    if not all((dest/x).is_file() for x in FILES): raise ValueError('Missing raw data '+k)
    with _publish_lock:
        publish(labels)

def publish(labels):
    target=RAW/'labels.csv'
    if target.exists():
        with target.open(encoding='utf-8-sig') as f:
            if any(labels.get(r['patient_id'])!=r['label'] for r in csv.DictReader(f)): raise ValueError('Existing label conflict')
    tmp=STAGE/'labels.csv'
    with tmp.open('w',newline='') as f:
        w=csv.writer(f)
        w.writerow(['patient_id','label'])
        w.writerows((i,labels[i]) for i in sorted(labels) if (RAW/i).is_dir())
    tmp.replace(target)

if __name__=='__main__':
    cases,labels,groups=metadata()
    PILOT=pilot(cases)
    acquire(PILOT,cases[PILOT],labels)
    print(PILOT,labels[PILOT],next(g for g,x in groups.items() if PILOT in x))