import os, csv, re
from pathlib import Path
import numpy as np, nibabel as nib, SimpleITK as sitk, cv2

RAW=Path(os.getenv('CT_DATA','dataset/raw'))
PHASES=dict(nc='nc',ap='art',pvp='pvp',dp='delay')
LABELS='HCC ICC CRLM BCLM HH'.split()
LIMIT=512*1024**2

def inspect(path):
    a=nib.load(path)
    if not isinstance(a,(nib.Nifti1Image,nib.Nifti2Image)) or len(a.shape)!=3 or min(a.shape)<1 or max(a.shape)>2048 or np.prod(a.shape)>128*1024**2 or a.get_data_dtype().kind not in 'iuf':
        raise ValueError('Expected one bounded 3D NIfTI')
    if not np.isfinite(a.affine).all() or abs(np.linalg.det(a.affine))<1e-7:
        raise ValueError('Invalid affine')
    q,s=a.get_qform(coded=True)[0],a.get_sform(coded=True)[0]
    if (q is None and s is None) or (q is not None and s is not None and not np.allclose(q,s,atol=.1)):
        raise ValueError('Missing or conflicting spatial transforms')
    if path.suffix=='.nii' and path.stat().st_size<a.dataobj.offset+np.prod(a.shape)*a.get_data_dtype().itemsize:
        raise ValueError('Truncated volume')
    return dict(shape=list(map(int,a.shape)),spacing=list(map(float,a.header.get_zooms())),orientation=''.join(nib.aff2axcodes(a.affine)),affine=a.affine.tolist())

def catalog(root=RAW):
    labels,valid,errors={},[],[]
    meta=root/'labels.csv'
    if meta.exists():
        with meta.open(encoding='utf-8-sig',newline='') as f:
            for row in csv.DictReader(f):
                key,val=row.get('patient_id'),row.get('label')
                if not key or key in labels or val not in LABELS:
                    errors.append(f'Invalid or duplicate metadata: {key}')
                    val=None
                labels[key]=val
    for p in sorted(root.glob('*')):
        if not p.is_dir(): continue
        try:
            if not re.fullmatch(r'[\w.-]{1,80}',p.name): raise ValueError('Invalid ID')
            paths={k:p/'NIFTI'/f'{v}.nii.gz' for k,v in PHASES.items()}
            for k,name in [('mask','mask_pvp'),('liver','liver_mask_pvp')]:
                if (p/f'{name}.nii.gz').exists(): paths[k]=p/f'{name}.nii.gz'
            info={k:inspect(v) for k,v in paths.items()}
            for k in ('mask','liver'):
                if k in info and (info[k]['shape']!=info['pvp']['shape'] or not np.allclose(info[k]['affine'],info['pvp']['affine'],atol=.01)):
                    raise ValueError('Mask grid differs from PVP')
            valid.append(dict(id=p.name,label=labels.pop(p.name,None),paths=paths,info=info))
        except Exception as e: errors.append(f'{p.name}: {e}')
    errors.extend(f'Unmatched metadata: {k}' for k in labels)
    return valid,errors

def register(fixed,moving):
    r=sitk.ImageRegistrationMethod()
    r.SetInitialTransform(sitk.CenteredTransformInitializer(fixed,moving,sitk.Euler3DTransform(),0))
    r.SetMetricAsMattesMutualInformation(40)
    r.SetMetricSamplingStrategy(r.RANDOM)
    r.SetMetricSamplingPercentage(.015,42)
    r.SetInterpolator(sitk.sitkLinear)
    r.SetOptimizerAsRegularStepGradientDescent(1,.01,80)
    r.SetOptimizerScalesFromPhysicalShift()
    r.SetShrinkFactorsPerLevel([4,2,1])
    r.SetSmoothingSigmasPerLevel([2,1,0])
    return r.Execute(fixed,moving)

def align(paths,out):
    fixed=sitk.DICOMOrient(sitk.ReadImage(str(paths['nc']),sitk.sitkFloat32),'RAS')
    sitk.WriteImage(fixed,str(out/'nc.nii'))
    for k in ('ap','dp','pvp'):
        moving=sitk.ReadImage(str(paths[k]),sitk.sitkFloat32)
        t=register(fixed,moving)
        sitk.WriteTransform(t,str(out/f'{k}.tfm'))
        for key in [k]+([m for m in ('mask','liver') if m in paths] if k=='pvp' else []):
            mask=key!=k
            src=sitk.ReadImage(str(paths[key])) if mask else moving
            dst=sitk.Resample(src,fixed,t,sitk.sitkNearestNeighbor if mask else sitk.sitkLinear,0 if mask else -1024)
            if mask and not sitk.GetArrayViewFromImage(dst).any() and sitk.GetArrayViewFromImage(src).any():
                raise ValueError('Mask lost during registration')
            sitk.WriteImage(dst,str(out/f'{key}.nii'))

def phantom(out):
    y,x=np.mgrid[-1:1:320j,-1:1:320j]
    rng=np.random.default_rng(21)
    for k,enh,focus in zip([*PHASES,'mask'],[0,28,60,31,0],[0,104,42,15,0]):
        data=[]
        for z in range(57):
            h=(z-28)/30
            def oval(a,b,w,r): return ((x-a)/w)**2+((y-b)/r)**2<1-h*h*.52
            lesion=((x+.41)/.093)**2+((y+.09)/.083)**2+((z-28)/7)**2<1
            im=np.full(x.shape,-1000.)
            for region,value in [(oval(0,0,.94,.72),-90),(oval(0,0,.82,.61),31),(oval(-.33,-.12,.44,.31),58+enh),(oval(.55,-.04,.19,.27),51+enh),(oval(.21,-.27,.21,.15),-30),(oval(0,.35,.135,.12),320),(oval(0,.35,.105,.09),110),(oval(.07,.15,.056,.058),40+enh*2),(lesion,31+focus)]:
                im[region]=value
            data.append((lesion if k=='mask' else im+rng.normal(0,7,x.shape))[::-1].T)
        nib.save(nib.Nifti1Image(np.stack(data,2).astype('int16'),np.diag([1,1,3,1])),out/f'{k}.nii')

def plane(folder,k,z):
    return np.ascontiguousarray(nib.load(folder/f'{k}.nii').dataobj[:,:,z].T[::-1],dtype='float32')

def window(a,width=400,level=50):
    return np.clip((a-level)/width+.5,0,1)

def boxes(mask):
    contours=cv2.findContours((mask>0).astype('uint8'),cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)[0]
    return [list(cv2.boundingRect(c)) for c in contours]