"""Normalize an explicitly reviewed CSV mapping without inferring diagnoses."""
import argparse,csv
from backend.imaging import RAW,Path,LABELS

def main():
    p=argparse.ArgumentParser()
    p.add_argument('csv',type=Path)
    p.add_argument('--id-column',required=True)
    p.add_argument('--label-column',required=True)
    p.add_argument('--root',type=Path,default=RAW)
    args=p.parse_args()
    found={}
    ids={d.name for d in args.root.iterdir() if d.is_dir()}
    with args.csv.open(encoding='utf-8-sig',newline='') as f:
        for row in csv.DictReader(f):
            key=row[args.id_column].strip()
            if key not in ids: continue
            val=row[args.label_column].strip().upper()
            if key in found or val not in LABELS: raise ValueError('Duplicate or unknown label for '+key)
            found[key]=val
    if not ids or ids!=set(found): raise ValueError('No cases or missing rows: '+str(ids-set(found)))
    with (args.root/'labels.csv').open('x',newline='',encoding='utf8') as f:
        w=csv.writer(f)
        w.writerow(['patient_id','label'])
        w.writerows(sorted(found.items()))
    print('Mapped',len(found),'cases')

if __name__=='__main__': main()