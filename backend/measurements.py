"""Read-only analysis of a single selected study. All physical coordinates use RAS mm."""
import json
import re
import sys
from pathlib import Path

import cv2
import nibabel as nib
import numpy as np
import SimpleITK as sitk

cv2.setNumThreads(1)
sitk.ProcessObject.SetGlobalDefaultNumberOfThreads(1)


def geometry(img):
    scale = {'mm': 1., 'meter': 1000., 'micron': .001}.get(img.header.get_xyzt_units()[0])
    if scale is None:
        raise ValueError('Unknown NIfTI spatial units')
    if len(img.shape) != 3 or np.prod(img.shape) > 55_000_000:
        raise ValueError('Volume exceeds the local measurement budget')
    q, s = img.get_qform(coded=True)[0], img.get_sform(coded=True)[0]
    if q is None and s is None:
        raise ValueError('Missing spatial transform')
    if q is not None and s is not None and not np.allclose(q[:3]*scale, s[:3]*scale, atol=.01, rtol=0):
        raise ValueError('Conflicting NIfTI transforms')
    a = img.affine.copy()
    a[:3] *= scale
    if not np.isfinite(a).all() or abs(np.linalg.det(a[:3,:3])) < 1e-9:
        raise ValueError('Invalid spatial transform')
    return a


def check(img, ref):
    a = geometry(img)
    if img.shape != ref.shape or not np.allclose(a, geometry(ref), atol=.01, rtol=0):
        raise ValueError('Mask and CT grids differ')
    return a


def mask(img):
    data = np.asarray(img.dataobj)
    if data.dtype.kind not in 'iuf' or not np.isfinite(data).all() or data.min() < 0:
        raise ValueError('Invalid segmentation values')
    if data.dtype.kind == 'f' and not np.equal(data, np.floor(data)).all():
        raise ValueError('A discrete segmentation is required')
    return data


def connected(a):
    # ITK raster order is x-fastest, matching the surface worker.
    binary = sitk.GetImageFromArray(np.ascontiguousarray(a.T, dtype=np.uint8))
    regions = sitk.ConnectedComponent(binary, True)
    return sitk.GetArrayFromImage(regions).T


def diameter(points, affine):
    # A farthest pair must be on the convex hull. Reduce each z plane first.
    hull = []
    for z in np.unique(points[:,2]):
        xy = points[points[:,2] == z,:2].astype(np.int32)
        xy = cv2.convexHull(xy).reshape(-1,2)
        hull.append(np.column_stack((xy, np.full(len(xy),z))))
    v = np.concatenate(hull) @ affine[:3,:3].T
    if len(v)>16000:
        return None
    best = 0.
    for i in range(0,len(v),128):
        for j in range(i,len(v),512):
            # Always cover the full upper triangle including the diagonal block.
            delta = v[i:i+128,None,:] - v[None,j:j+512,:]
            best = max(best,float(np.einsum('ijk,ijk->ij',delta,delta).max()))
    return best**.5


def summarize(liver, tumor, reference):
    a = check(tumor,reference)
    liver_affine = check(liver,reference)
    x = a[:3,:3]
    unit = abs(float(np.linalg.det(x))) / 1000
    area = float(np.linalg.norm(np.cross(x[:,0],x[:,1])))
    hepatic = mask(liver) > 0
    labels = mask(tumor)
    positive = labels > 0
    nl, nt = int(hepatic.sum()), int(positive.sum())
    if not nl:
        raise ValueError('Empty liver mask')
    if nt > 3_000_000:
        raise ValueError('Large annotation deferred to protect memory')
    outside = int(np.count_nonzero(positive & ~hepatic))
    counts = positive.sum(axis=(0,1))
    slices = np.flatnonzero(counts)
    liver_parts = int(connected(hepatic).max())
    del hepatic
    values = np.unique(labels[positive])
    if len(values)>128:
        raise ValueError('Unrecognized segmentation label set')
    lesions = []
    components = np.zeros(reference.shape,np.uint16)
    for value in values:
        groups = connected(labels == value)
        if int(groups.max())+len(lesions)>1024:
            raise ValueError('Excessive fragmentation. Review masks.')
        pts = np.argwhere(groups)
        ids = groups[tuple(pts.T)]
        for i in range(1,int(groups.max())+1):
            p = pts[ids==i]
            key = len(lesions)+1
            components[tuple(p.T)] = key
            center = nib.affines.apply_affine(a,p.mean(0))
            lesions.append(dict(id=key,annotation=int(value),voxels=len(p),ml=len(p)*unit,
                diameter=diameter(p,a),center=center.tolist(),first=int(p[:,2].min()+1),last=int(p[:,2].max()+1)))
        del groups
    sizes = [l['diameter'] for l in lesions]
    liver_ml = nl * abs(float(np.linalg.det(liver_affine[:3,:3]))) / 1000
    return dict(liver=liver_ml,tumor=nt*unit,voxelMM3=unit*1000,spacing=np.linalg.norm(x,axis=0).tolist(),
        liverVoxels=nl,tumorVoxels=nt,unionVoxels=nl+outside,outside=outside,liverParts=liver_parts,
        area=(counts*area).tolist(),slices=(slices+1).tolist(),lesions=lesions,
        diameter=max(sizes) if sizes and None not in sizes else None,
        ratio=100*nt*unit/liver_ml if not outside else None,nonTumor=(nl-nt)*unit if not outside else None),components


def correspond(folder, native, ids, predicted):
    fixed = nib.load(folder/'nc.nii')
    aligned = nib.load(folder/('predicted_mask.nii' if predicted else 'mask.nii'))
    transform = check(aligned,fixed)
    arr = mask(aligned)>0
    indices = np.flatnonzero(arr.any(axis=(0,1))).tolist()
    grouped = connected(arr)
    points = np.argwhere(arr)
    group = grouped[tuple(points.T)]
    if not predicted:
        # Registration maps fixed NCCT LPS points to moving PVP LPS points.
        t = sitk.ReadTransform(str(folder/'pvp.tfm'))
        offset = np.array(t.TransformPoint((0.,0.,0.)))
        rot = np.array([t.TransformPoint(tuple(e)) for e in np.eye(3)]).T - offset[:,None]
        physical = np.eye(4)
        physical[:3,:3],physical[:3,3] = rot,offset
        flip = np.diag([-1.,-1.,1.,1.])
        transform = flip @ physical @ flip @ transform
    mapped = np.rint(nib.affines.apply_affine(np.linalg.inv(geometry(native)) @ transform,points)).astype(int)
    valid = ((mapped>=0)&(mapped<np.array(ids.shape))).all(1)
    hits = np.zeros(len(points),int)
    hits[valid] = ids[tuple(mapped[valid].T)]
    links = {}
    for i in np.unique(group):
        sel = group==i
        matched = np.unique(hits[sel])
        # Do not assign a merged or ambiguous mesh a single lesion measurement.
        if len(matched)==1 and matched[0]>0:
            links[str(i)] = int(matched[0])
    # Parallel planes on the aligned CT grid share a constant pixel area.
    # The first maximum is the deterministic tie-breaker.
    peaks = {}
    for region in np.unique(group):
        peaks[str(region)] = int(np.bincount(points[group == region, 2]).argmax())
    peak = int(np.bincount(points[:, 2]).argmax()) if len(points) else None
    return dict(links=links,alignedSlices=indices,alignedRegions=int(grouped.max()),
                peakSlice=peak,regionSlices=peaks)


def measure(cid):
    if not re.fullmatch('[a-f0-9]{32}',cid):
        raise ValueError('Invalid study')
    folder = Path('outputs')/cid
    info = json.loads((folder/'case.json').read_text())
    predicted = info['source']=='Upload'
    if predicted:
        liver,tumor,reference = [nib.load(folder/(k+'.nii')) for k in ['predicted_liver','predicted_mask','nc']]
    else:
        if info['source']!='Dataset reference' or not re.fullmatch('[a-zA-Z0-9]+',info['patient']):
            raise ValueError('No validated reference masks')
        base = Path('dataset/raw')/info['patient']
        liver,tumor,reference = [nib.load(base/(k+'.nii.gz')) for k in ['liver_mask_pvp','mask_pvp','NIFTI/pvp']]
    stats,ids = summarize(liver,tumor,reference)
    stats.update(correspond(folder,reference,ids,predicted))
    stats['source'] = 'AI-predicted masks' if predicted else 'Native PVP reference masks'
    if predicted:
        meta = json.loads((folder/'volume-analysis.json').read_text())
        for lesion in stats['lesions']:
            label = meta.get('componentLabels',{}).get(str(lesion['id']))
            if label in ['HCC','HH','ICC','BCLM','CRLM']:
                lesion['label'] = label
    return stats


if __name__=='__main__':
    try:
        print(json.dumps(measure(sys.argv[1]),allow_nan=False))
    except ValueError as exc:
        print(json.dumps(dict(detail=str(exc))))