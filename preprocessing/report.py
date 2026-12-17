"""Read-only progress inspection and transfer checks. No training imports."""
import argparse,hashlib,json,time,shutil
from pathlib import Path
from collections import Counter
from preprocessing.acquire import D,INDEX,FILES,RAW,dump

OUT=D/'processed'

def report():
    status=json.loads((D/'progress.json').read_text())
    manifest=json.loads((D/'manifest.json').read_text())['data']['latestVersion']
    archives={item['dataFile']['filename'][:-4]:item['dataFile'] for item in manifest['files'] if item['dataFile']['filename'].endswith('.tar')}
    ids=json.loads(INDEX.read_text())
    if sorted(sum(ids.values(),[]))!=sorted(archives): raise ValueError('Split overlap or missing patients')
    records=[json.loads(p.read_text()) for p in (D/'verified').glob('*.json')]
    completed={i['id']:i for i in records}
    staged=sum(p.stat().st_size for p in (D/'staging').glob('*.part') if p.is_file())
    raw=sum(i['bytes'] for i in records)
    verified=sum(archives[k]['filesize'] for k in completed)
    total=sum(a['filesize'] for a in archives.values())
    audits=[]
    for g,patients in ids.items():
        for k in patients:
            p=OUT/g/k/'audit.json'
            if p.exists():
                a=json.loads(p.read_text())
                if k!=a['id'] or g!=a['group'] or a['label']!=completed[k]['label']: raise ValueError('Audit mismatch '+k)
                audits.append(a)
    slices=sum(a['slices'] for a in audits)
    positive=sum(a['positive'] for a in audits)
    stats=[f"Stage: {status['stage']} | Last worker event: {status['updated']}",
        f"Published archives: {len(records)}/517 ({verified:,} / {total:,} bytes, {100*verified/total:.3f}%)",
        f"Staged bytes (includes queued files): {staged:,}",
        f"Raw NIfTI: {raw:,} bytes | Remaining free: {shutil.disk_usage(D).free:,} bytes",
        f"Validated cases: {len(audits)}/517 | Samples per target: {slices:,}",
        f"Positive: {positive:,} | Negative: {slices-positive:,} | Boxes: {sum(a['boxes'] for a in audits):,}",
        f"Processed sample bytes: {sum(a['processed_bytes'] for a in audits):,}",
        f"Cases with tiny-component review flags: {sum(a['tiny_review'] for a in audits)}",
        f"Errors: {len(status['errors'])}"]
    if 'limits' in status:
        eta=status['eta_hours']
        # First-wave completions include the entire concurrent startup wait.
        # Show a separate network estimate while the end-to-end rate stabilizes.
        rate=status['mb_per_second']
        net_hours=max(0,total-verified-staged)/(rate*3.6e9) if rate else None
        projection=f'{net_hours:.1f} h of transfers at current speed' if net_hours is not None else 'speed pending'
        if status['elapsed_seconds']<1200:
            eta='warming up'
        stats.extend([
            f"Transfers: {len(status['downloading'])} | Preprocessing: {len(status['preprocessing'])} | Queued: {status['queued']} | Admission limits: {status['limits']}",
            f"CPU: {status['cpu_percent']}% | RAM: {status['ram_percent']}% ({status['available_gib']} GiB available)",
            f"Recent speed: {status['mb_per_second']} MB/s | Estimated hours remaining: {eta if eta is not None else 'pending'} | Retry cooldown: {status['cooldown_seconds']} s",
            f"Network projection: {projection}",
            f"MD5 checked including queued archives: {status['verified_archives']}/517"
        ])
    for group,keys in ids.items():
        stats.append(f"{group} {len(keys)} planned / {dict(Counter(a['label'] for a in audits if a['group']==group))} verified")
    ready=(OUT/'READY').exists() and len(audits)==len(records)==517 and not status['errors'] and status['stage']=='complete'
    if ready:
        for k,r in completed.items():
            if r['md5']!=archives[k]['md5'] or any(not (RAW/k/name).exists() for name in FILES):
                raise ValueError('Raw file missing or checksum record invalid '+k)
    stats.append('Complete. Review alignment and flagged lesions before training.' if ready else 'INCOMPLETE. Do not use this partial cohort for training.')
    text='\n'.join(stats)
    print(text,flush=True)
    if ready: (OUT/'completion.txt').write_text(text)
    return ready,status['stage']

def checksums():
    with (D/'transfer.sha256.pending').open('w') as f:
        for p in sorted(OUT.rglob('*')):
            if p.is_file() and p.name!='data.yaml':
                with p.open('rb') as src: digest=hashlib.file_digest(src,'sha256').hexdigest()
                print(digest,'',p.as_posix(),file=f)
    (D/'transfer.sha256.pending').replace(D/'transfer.sha256')

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--watch',action='store_true')
    parser.add_argument('--hash',action='store_true')
    args=parser.parse_args()
    while True:
        ready,stage=report()
        if ready:
            if args.hash: checksums()
            break
        if not args.watch or stage in ('incomplete','paused','disk reserve'): break
        time.sleep(300)