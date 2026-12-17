import argparse,json,math
from pathlib import Path
import numpy as np,torch
from torch.utils.data import DataLoader
from sklearn.metrics import accuracy_score,precision_recall_fscore_support,roc_auc_score,confusion_matrix
from skimage.metrics import structural_similarity
from sklearn.metrics import roc_curve,precision_recall_curve
from backend.imaging import LABELS
import base64,cv2

def class_metrics(truth,scores,pred):
    output={}
    precision,recall,f1,support=precision_recall_fscore_support(truth,pred,labels=range(5),zero_division=0)
    def points(x,y):
        selection=np.linspace(0,len(x)-1,min(500,len(x)),dtype=int)
        return np.column_stack((x[selection],y[selection])).tolist()
    for j,code in enumerate(LABELS):
        binary=np.asarray(truth)==j
        score=np.asarray(scores)[:,j]
        row=dict(support=int(support[j]))
        if binary.any():
            row.update(precision=precision[j],recall=recall[j],F1=f1[j])
        if binary.any() and not binary.all():
            x,y,_=roc_curve(binary,score)
            p,r,_=precision_recall_curve(binary,score)
            row.update(AUC=roc_auc_score(binary,score),roc=points(x,y),pr=points(r,p))
        output[code]=row
    return output

def png(a):
    return 'data:image/png;base64,'+base64.b64encode(cv2.imencode('.png',np.uint8(a.clip(0,1)*255))[1]).decode('ascii')
from training.train import Slices,phase_index,rgb
from inference.runtime import manifest,load,device

@torch.no_grad()
def evaluate(name):
    model=load(name)
    if name=='yolov8':
        b=model.val(data='dataset/processed/data.yaml',split='test',imgsz=256,device=device).box
        return dict(precision=b.mp,recall=b.mr,map50=b.map50,map50_95=b.map)
    loader=DataLoader(Slices(name,'test'),batch_size=1)
    idx=phase_index(name) if name.startswith('bbdm') else None
    pair=None
    values=[]; truth=[]; scores=[]; intersection=predicted=actual=0
    for x,y,label in loader:
        x=x.to(device)
        mask=y[0,0].numpy()>0
        if idx:
            fake=((model.sample(rgb(x,0))[0].mean(0)+1)/2).clamp(0,1).cpu().numpy()
            ref=x[0,idx].cpu().numpy()
            s,map_=structural_similarity(ref,fake,data_range=1,full=True)
            if pair is None and mask.any():
                pair=dict(real=png(ref),synthetic=png(fake))
            diff=np.abs(ref-fake)
            values.append([s,-10*math.log10(max(float(np.mean(diff**2)),1e-12)),diff.mean(),map_[mask].mean() if mask.any() else np.nan])
        elif name=='unet':
            p=model(x)[0,0].cpu().numpy()>0
            intersection+=int((p&mask).sum())
            predicted+=int(p.sum())
            actual+=int(mask.sum())
        else:
            truth.append(label.item())
            scores.append(model(x).softmax(1)[0].cpu().numpy())
    if idx:
        return dict(zip(['SSIM','PSNR','MAE','tumor_SSIM'],np.nanmean(values,axis=0)),comparison=pair)
    if name=='unet':
        return dict(Dice=2*intersection/max(actual+predicted,1),IoU=intersection/max(actual+predicted-intersection,1))
    pred=np.argmax(scores,axis=1)
    p,r,f,_=precision_recall_fscore_support(truth,pred,labels=range(5),average='macro',zero_division=0)
    cm=confusion_matrix(truth,pred,labels=range(5))
    from matplotlib.figure import Figure
    fig=Figure()
    fig.subplots().imshow(cm,cmap='Blues')
    fig.savefig(f'outputs/{name}_confusion.png')
    return dict(accuracy=accuracy_score(truth,pred),precision=p,recall=r,F1=f,
                AUC=roc_auc_score(truth,np.array(scores),multi_class='ovr') if len(set(truth))==5 else None,
                confusion=cm.tolist(),classes=class_metrics(truth,scores,pred))

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('name',choices=list(manifest))
    name=parser.parse_args().name
    results=evaluate(name)
    results={k:None if isinstance(v,(float,np.floating)) and not np.isfinite(v) else v for k,v in results.items()}
    dest=Path('evaluation/results')
    dest.mkdir(exist_ok=True)
    (dest/f'{name}.json').write_text(json.dumps(results,default=float,allow_nan=False,indent=2))