"""Explicit GPU-only entry point. Importing this module never starts training."""
import json,argparse,random,time
from pathlib import Path
import numpy as np
import torch
import torch.nn.functional as F
from torch.utils.data import Dataset,DataLoader
from models.factory import build
from backend.imaging import PHASES

class Slices(Dataset):
    def __init__(self,name,split):
        root=Path('dataset/processed')
        if not (root/'READY').exists(): raise ValueError('Complete preprocessing first')
        self.files=sorted((root/split).glob('*/*.npz'))
        if name in ('resnet50','convnext'):
            self.files=[p for p in self.files if positive(p)]
        if not self.files: raise ValueError('Empty '+split+' subset')
    def __len__(self): return len(self.files)
    def __getitem__(self,i):
        with np.load(self.files[i]) as a:
            return a['x'].astype('float32'),a['y'][None].astype('float32'),int(a['label'])

def positive(p):
    with np.load(p) as a: return a['y'].any()

def phase_index(name):
    from models.bbdm.bridge import config
    phase=config(name).target
    if name!='bbdm_'+phase: raise ValueError('Target mismatch')
    return list(PHASES).index(phase)

def rgb(x,i): return x[:,i:i+1].repeat(1,3,1,1)*2-1

def objective(model,x,y,label,name,index):
    if index: return model(rgb(x,index),rgb(x,0))[0]
    out=model(x)
    if name!='unet': return F.cross_entropy(out,label)
    p=out.sigmoid()
    return F.binary_cross_entropy_with_logits(out,y)+1-(2*(p*y).sum()+1)/(p.sum()+y.sum()+1)

def main():
    cfg=json.loads(Path('configs/training.json').read_text())
    parser=argparse.ArgumentParser()
    parser.add_argument('name',choices=list(json.loads(Path('configs/manifest.json').read_text())))
    for key in ['batch','epochs','lr']:
        parser.add_argument('--'+key,type=type(cfg[key]),default=cfg[key])
    parser.add_argument('--amp',action='store_true')
    parser.add_argument('--resume')
    args=parser.parse_args()
    name=args.name
    if not torch.cuda.is_available(): raise SystemExit('NVIDIA CUDA required for training')
    if not Path('dataset/processed/READY').exists(): raise SystemExit('Run preprocessing first')
    for d in ['outputs','weights']: Path(d).mkdir(exist_ok=True)
    random.seed(cfg['seed'])
    np.random.seed(cfg['seed'])
    torch.manual_seed(cfg['seed'])
    if name=='yolov8':
        from models.detection.yolo import train
        return train(args,cfg)
    loaders={s:DataLoader(Slices(name,s),batch_size=args.batch,shuffle=s=='train',
                          num_workers=cfg['workers'],pin_memory=True) for s in ['train','val']}
    idx=phase_index(name) if name.startswith('bbdm') else None
    net=build(name).cuda()
    optim=torch.optim.AdamW([p for p in net.parameters() if p.requires_grad],lr=args.lr)
    scaler=torch.amp.GradScaler('cuda',enabled=args.amp)
    start,best=0,float('inf')
    if args.resume:
        ck=torch.load(args.resume,map_location='cpu',weights_only=True)
        if ck['name']!=name: raise ValueError('Wrong resume file')
        net.load_state_dict(ck['state_dict'])
        optim.load_state_dict(ck['optimizer'])
        scaler.load_state_dict(ck['scaler'])
        start,best=ck['epoch']+1,ck['best']
    prior=ck.get('duration_seconds',0.) if args.resume else 0.
    began=time.monotonic()
    for epoch in range(start,args.epochs):
        logs=dict(epoch=epoch)
        for split,loader in loaders.items():
            train=split=='train'
            net.train(train)
            total=0
            correct=intersection=extent=0
            for batch in loader:
                x,y,label=[v.cuda(non_blocking=True) for v in batch]
                if train: optim.zero_grad(set_to_none=True)
                with torch.set_grad_enabled(train),torch.autocast('cuda',enabled=args.amp):
                    if train or idx:
                        loss=objective(net,x,y,label,name,idx)
                    else:
                        out=net(x)
                        if name=='unet':
                            prob=out.sigmoid()
                            loss=F.binary_cross_entropy_with_logits(out,y)+1-(2*(prob*y).sum()+1)/(prob.sum()+y.sum()+1)
                            intersection+=((out>0)&(y>0)).sum().item()
                            extent+=(out>0).sum().item()+y.sum().item()
                        else:
                            loss=F.cross_entropy(out,label)
                            correct+=(out.argmax(1)==label).sum().item()
                if not torch.isfinite(loss): raise ValueError('Non-finite loss')
                if train:
                    scaler.scale(loss).backward()
                    scaler.step(optim)
                    scaler.update()
                total+=loss.item()*len(x)
            logs[split]=total/len(loader.dataset)
        logs['duration_seconds']=prior+time.monotonic()-began
        if name=='unet' and extent: logs['Dice']=2*intersection/extent
        elif name in ('convnext','resnet50'): logs['accuracy']=correct/len(loaders['val'].dataset)
        print(logs,flush=True)
        with open(f'outputs/{name}.jsonl','a') as f: print(json.dumps(logs),file=f)
        state=dict(version=1,name=name,state_dict=net.state_dict())
        if logs['val']<best:
            best=logs['val']
            torch.save(state,f'weights/{name}.pth')
        torch.save(dict(**state,duration_seconds=logs['duration_seconds'],optimizer=optim.state_dict(),scaler=scaler.state_dict(),epoch=epoch,best=best),f'outputs/{name}_last.pth')

if __name__=='__main__': main()