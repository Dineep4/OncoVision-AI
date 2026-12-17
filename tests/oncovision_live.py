"""Read-only checks. Supply the id of an already cached reference study."""
import httpx,json,sys
from pathlib import Path
import numpy as np
import nibabel as nib

def main(cid):
    with httpx.Client(base_url='http://localhost:5173',trust_env=False,timeout=20) as h:
        assert 'OncoVision AI' in h.get('/').text
        for k in ('health','system','models','evaluation'):
            assert h.get('/api/'+k).is_success
        roster=h.get('/study/catalog').json()
        print('validated',len(roster['patients']))
        m=next(x for x in roster['studies'] if x['id']==cid and x['canMesh'] and x['source']=='Dataset reference')
        metrics=h.get('/study/measurements?id='+cid,headers={'X-OncoVision':'selected'}).raise_for_status().json()
        z=metrics['peakSlice']
        mask=nib.load(Path('outputs')/cid/'mask.nii')
        areas=[np.count_nonzero(mask.dataobj[:,:,i]) for i in range(mask.shape[2])]
        assert max(areas)>0 and z==int(np.argmax(areas))
        assert all(areas[i]>0 for i in metrics['regionSlices'].values())
        print('Verified representative slice',z+1,'of',len(areas))
        u='/api/cases/'+cid
        assert h.get(u).json()['label']==m['label']
        assert h.get(u+'/reference',params={'z':z}).is_success
        for phase in ['nc','ap','pvp','dp','mask']:
            assert h.get(u+'/slice/'+phase,params={'z':z,'width':350,'level':40}).content.startswith(b'\x89PNG')
        for axis in ['coronal','sagittal']:
            assert h.get('/study/plane',params=dict(id=cid,index=150,phase='nc',ww=400,wl=40,axis=axis)).content.startswith(b'\x89PNG')
        upload=next((x for x in roster['studies'] if x['source']=='Upload' and not x['canMesh']),None)
        if upload:
            assert h.post('/study/mesh?id='+upload['id'],headers={'X-OncoVision':'selected'}).status_code==409
        assert h.post('/study/mesh?id=phantom',headers={'X-OncoVision':'selected'}).status_code==404
        assert list(Path('outputs/meshes').glob(cid+'-*.ovm'))
        b=h.post('/study/mesh?id='+cid,headers={'X-OncoVision':'selected'}).raise_for_status().content
        header=b.index(b'\n')+1
        parts=json.loads(b[:header])
        for k,regions in [('liver',parts[:1]),('mask',parts[1:])]:
            a=nib.load('outputs/'+cid+'/'+k+'.nii')
            count=np.count_nonzero(a.dataobj)
            assert sum(p['voxels'] for p in regions)==count
            assert np.isclose(sum(p['ml'] for p in regions),count*abs(np.linalg.det(a.affine[:3,:3]))/1000)
            for p in regions:
                pos=np.frombuffer(b,'<f4',p['positions'],header).reshape(-1,3)
                header+=p['positions']*4
                idx=np.frombuffer(b,'<u4',p['indices'],header)
                header+=p['indices']*4
                assert np.isfinite(pos).all() and idx.max()<len(pos) and len(idx)%3==0
                vox=nib.affines.apply_affine(np.linalg.inv(a.affine),pos)
                assert np.allclose(vox.min(0),np.array(p['lo'])-.5,atol=1e-3)
                assert np.allclose(vox.max(0),np.array(p['hi'])+.5,atol=1e-3)
            print(k,count,'verified surface and volume')
        assert len(b)==header
        print('Live UI/API checks passed')

if __name__=='__main__': main(sys.argv[1])