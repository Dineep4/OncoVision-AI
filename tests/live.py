"""Exercise the running localhost servers with a small artificial upload."""
import gzip
import httpx,nibabel as nib,numpy as np
with httpx.Client(base_url='http://localhost:5173',trust_env=False,timeout=30) as c:
    for path in ['/','/main.jsx','/api/health','/api/patients','/api/models','http://localhost:8000/docs']:
        print(path,c.get(path).raise_for_status().status_code)
    a=nib.Nifti1Image(np.arange(32*32*8,dtype=np.int16).reshape(32,32,8)-200,np.eye(4))
    scan=c.post('/api/upload',files={'file':('test.nii.gz',gzip.compress(a.to_bytes()))}).raise_for_status().json()
    u='/api/cases/'+scan['id']
    assert c.get(u+'/slice/nc?z=2').raise_for_status().content.startswith(b'\x89PNG')
    if not c.get('/api/models').json()['bbdm_ap']['present']:
        assert c.post(u+'/generate?z=2').status_code==409
    assert not c.get(u+'/outputs?z=2').json()['ap']
    c.post('/api/demo').raise_for_status()
    assert c.get('/api/cases/phantom/report?z=28').raise_for_status().content.startswith(b'%PDF')
    print('Live checks passed')