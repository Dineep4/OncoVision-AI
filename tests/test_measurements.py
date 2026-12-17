import nibabel as nib
import numpy as np
import pytest
from backend.measurements import summarize, diameter

def image(a,affine,unit='mm'):
    img=nib.Nifti1Image(a.astype('uint8'),affine)
    img.header.set_xyzt_units(unit)
    return img

@pytest.mark.parametrize('scale,unit',[(1,'mm'),(.001,'meter'),(1000,'micron')])
def test_physical_measurements(scale,unit):
    # Flipped and sheared grid makes the spacing product incorrect.
    affine=np.array([[-2.,.5,0,10],[0,3,0,0],[0,0,4,0],[0,0,0,1]])
    liver=np.ones((8,9,10),int)
    mask=np.zeros_like(liver)
    mask[1:3,1:3,2]=1
    mask[7,7,8]=1
    a=affine.copy()
    a[:3]*=scale
    ref=image(liver,affine)
    d,_=summarize(ref,image(mask,a,unit),ref)
    assert d['tumor']==pytest.approx(5*24/1000)
    assert d['liver']==pytest.approx(720*24/1000)
    assert d['nonTumor']==pytest.approx(715*24/1000)
    assert d['ratio']==pytest.approx(500/720)
    assert d['slices']==[3,9]
    assert d['area'][2]==pytest.approx(24)
    assert [x['voxels'] for x in d['lesions']]==[4,1]
    assert d['diameter']==pytest.approx(np.hypot(2.5,3))
    assert d['lesions'][0]['center']==pytest.approx([7.75,4.5,8])

def test_outside_does_not_subtract_or_drop():
    a=np.eye(4)
    liver=np.zeros((4,4,4));liver[0]=1
    tumor=np.zeros_like(liver);tumor[0,1,1]=1;tumor[1,1,1]=2
    ref=image(liver,a)
    d,_=summarize(ref,image(tumor,a),ref)
    assert d['outside']==1 and d['ratio'] is None and d['nonTumor'] is None
    assert d['unionVoxels']==17 and d['tumorVoxels']==2 and len(d['lesions'])==2

def test_reject_unknown_and_misaligned():
    vox=np.ones((5,5,5))
    a=np.eye(4)
    ref=image(vox,a)
    with pytest.raises(ValueError,match='units'):summarize(ref,image(vox,a,'unknown'),ref)
    b=a.copy();b[0,3]=1
    with pytest.raises(ValueError,match='grids'):summarize(image(vox,b),ref,ref)

def test_diameter_matches_exhaustive_physical_pairs():
    rng=np.random.default_rng(42)
    pts=rng.integers(0,80,(410,3))
    affine=np.diag([-1.3,2,3,1])
    p=pts@affine[:3,:3]
    assert diameter(pts,affine)==pytest.approx(np.linalg.norm(p[:,None]-p[None,:],axis=2).max())