"""Check a transferred cohort and regenerate local YOLO paths."""
from pathlib import Path
import hashlib,json
root=Path('dataset/processed')

def main():
    if not (root/'READY').exists() or len(json.loads((root/'audit.json').read_text()))!=517:
        raise ValueError('Incomplete cohort')
    count=0
    with Path('dataset/transfer.sha256').open() as f:
        for line in f:
            digest,name=line.rstrip().split('  ',1)
            p=Path(name)
            if not p.resolve().is_relative_to(root.resolve()): raise ValueError('Invalid path')
            with p.open('rb') as src:
                if hashlib.file_digest(src,'sha256').hexdigest()!=digest: raise ValueError('Corrupt transfer '+name)
            count+=1
    if count!=sum(p.is_file() and p.name!='data.yaml' for p in root.rglob('*')): raise ValueError('File count mismatch')
    (root/'data.yaml').write_text("path: '"+root.resolve().as_posix()+"'\ntrain: images/train\nval: images/val\ntest: images/test\nnames: [tumor]\n")
    print('Transfer verified',count,'files')

if __name__=='__main__': main()