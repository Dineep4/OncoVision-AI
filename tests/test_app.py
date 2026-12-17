import gzip
from fastapi.testclient import TestClient
from backend import main as m
from backend.imaging import *
from preprocessing.prepare import split
import pytest

@pytest.fixture
def client(tmp_path,monkeypatch):
    monkeypatch.setattr(m,'root',tmp_path)
    return TestClient(m.app)

def test_demo(client):
    assert client.post('/api/demo').json()['source']=='Artificial phantom'
    u='/api/cases/phantom/'
    def get(k): return client.get(u+k)
    a=get('slice/nc?z=28').content
    assert a.startswith(b'\x89PNG') and a!=get('slice/nc?z=29').content!=get('slice/nc?z=29&width=150').content
    for k in ['ap','pvp','dp','mask']: assert get(f'slice/{k}?z=28').status_code==200
    assert get('slice/nc?z=57').status_code==422
    assert get('reference?z=28').json()['boxes'] and not get('reference?z=0').json()['boxes']
    assert get('report?z=28').content.startswith(b'%PDF')
    assert client.post(u+'detect?z=28').status_code==409

@pytest.mark.parametrize('compressed',[True,False])
def test_upload(client,compressed,monkeypatch,tmp_path):
    img=nib.Nifti1Image(np.ones((8,12,4),np.int16),np.diag([-1,1,2,1])).to_bytes()
    name='test.nii.gz' if compressed else 'test.nii'
    a=client.post('/api/upload',files={'file':(name,gzip.compress(img) if compressed else img)}).json()
    assert a['orientation']=='RAS'
    url='/api/cases/'+a['id']+'/'
    assert client.get(url+'slice/nc?z=0').status_code==200
    assert client.get(url+'reference?z=1').status_code==409
    monkeypatch.chdir(tmp_path)
    assert all(v['error'] for v in client.get('/api/models').json().values())
    for task in ['detect','generate','segment','classify','gradcam']:
        r=client.post(url+task+'?z=1')
        assert r.status_code==409 and 'Missing' in r.text
    assert client.post('/api/upload',files={'file':('bad.nii',b'xx')}).status_code==422

def test_split():
    g=split([dict(id=str(i)) for i in range(100)])
    assert list(map(len,g.values()))==[70,15,15]
    assert len({r['id'] for rows in g.values() for r in rows})==100

def test_dataset(tmp_path):
    p=tmp_path/'fixture'
    (p/'NIFTI').mkdir(parents=True)
    (tmp_path/'labels.csv').write_text('patient_id,label\nfixture,HH\n')
    x,y,z=np.mgrid[-1:1:80j,-1:1:80j,-1:1:48j]
    a=x*x+y*y+z*z
    for k in PHASES.values():
        nib.save(nib.Nifti1Image((150*np.exp(-3*a)).astype('float32'),np.eye(4)),p/'NIFTI'/f'{k}.nii.gz')
    nib.save(nib.Nifti1Image((a<.08).astype('uint8'),np.eye(4)),p/'mask_pvp.nii.gz')
    rows,errors=catalog(tmp_path)
    assert not errors and rows[0]['label']=='HH'
    align(rows[0]['paths'],p)
    assert boxes(plane(p,'mask',24))
    assert all(np.allclose(nib.load(p/f'{k}.nii').affine,np.eye(4)) for k in PHASES)