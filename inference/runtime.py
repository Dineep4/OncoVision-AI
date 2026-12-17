import json, threading
from backend.imaging import Path,np,cv2,window,plane,LABELS
manifest=json.loads(Path('configs/manifest.json').read_text())
lock=threading.Lock()
try:
    import torch
    device='cuda' if torch.cuda.is_available() else 'cpu'
except ImportError:
    device='cpu'
    torch=None

def load(name):
    m=manifest[name]
    if not Path(m['path']).is_file(): raise ValueError('Missing '+m['path'])
    if name.startswith('bbdm') and not Path('weights/vq-f4.ckpt').exists(): raise ValueError('Missing weights/vq-f4.ckpt')
    if torch is None: raise ValueError('Install PyTorch runtime')
    if name=='yolov8':
        from ultralytics import YOLO
        model=YOLO(m['path'])
        if model.task!='detect' or model.names!={0:'tumor'}: raise ValueError('Expected single tumor detector')
        return model
    from models.factory import build
    ck=torch.load(m['path'],map_location='cpu',weights_only=True)
    if ck['name']!=name or ck['version']!=m['version']: raise ValueError('Checkpoint mismatch')
    model=build(name)
    model.load_state_dict(ck['state_dict'],strict=True)
    return model.to(device).eval()

def status():
    result={}
    with lock:
        for k,m in manifest.items():
            error=None
            try: load(k)
            except Exception as e: error=str(e) or type(e).__name__
            result[k]=dict(**m,present=Path(m['path']).is_file(),error=error,device=device)
    ok=any(not result[k]['error'] for k in ('resnet50','convnext'))
    result['gradcam']=dict(architecture='Grad-CAM',device=device,path='Selected classifier',present=ok,error=None if ok else 'Needs compatible classifier')
    return result

def run(folder,z,task,clf,phase):
    def src(k):
        if k=='nc': return plane(folder,k,z)
        p=folder/f'{z}_{k}.npy'
        if not p.exists(): raise ValueError('Generate synthetic '+k.upper()+' for this slice first')
        return np.load(p)
    with lock:
        if task=='generate' and (folder/f'{z}_{phase}.npy').exists():
            return {'phase':phase}
        name={'generate':'bbdm_'+phase,'detect':'yolov8','segment':'unet','classify':clf,'gradcam':clf}[task]
        net=load(name)
        h,w=src('nc').shape
        def save(k,a):
            p=folder/f'{z}_{k}.npy'
            np.save(p.with_suffix('.tmp.npy'),a)
            p.with_suffix('.tmp.npy').replace(p)
        def channel(k): return cv2.resize(window(src(k)),(256,256))
        if task=='generate':
            x=torch.tensor(channel('nc'),device=device)[None,None].repeat(1,3,1,1)
            with torch.no_grad(): a=net.sample(x*2-1)[0].mean(0).cpu().numpy()
            save(phase,cv2.resize(a.clip(-1,1)*200+50,(w,h)))
            return {'phase':phase}
        if task=='detect':
            img=cv2.cvtColor((channel('pvp')*255).astype('uint8'),cv2.COLOR_GRAY2BGR)
            b=net.predict(img,imgsz=256,device=device,verbose=False)[0].boxes
            return dict(boxes=[[float(x*w),float(y*h),float((r-x)*w),float((d-y)*h),float(c)] for (x,y,r,d),c in zip(b.xyxyn.tolist(),b.conf.tolist())])
        x=torch.tensor(np.stack([channel(k) for k in ('nc','ap','pvp','dp')]),device=device)[None]
        if task=='segment':
            with torch.no_grad(): a=net(x).sigmoid()[0,0].cpu().numpy()
            save('mask',cv2.resize(a,(w,h))>=.5)
            return dict(mask=True)
        features=[]
        def hook(module,args,out):
            out.retain_grad()
            features.append(out)
        layer=net.layer4 if clf=='resnet50' else net.features[-1]
        handle=layer.register_forward_hook(hook)
        logits=net(x)[0]
        handle.remove()
        i=int(logits.argmax())
        if task=='gradcam':
            logits[i].backward()
            f=features[0]
            cam=(f.grad.mean((2,3),keepdim=True)*f).sum(1).relu()[0].detach().cpu().numpy()
            save(clf,cv2.resize(cam/(cam.max()+1e-9),(w,h)))
        return dict(label=LABELS[i],probabilities=dict(zip(LABELS,logits.softmax(0).tolist())),classifier=clf)