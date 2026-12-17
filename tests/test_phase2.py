import io,tarfile,json
import pytest
from preprocessing import acquire as a

def test_allowlist(tmp_path):
    tar=tmp_path/'a.tar'
    with tarfile.open(tar,'w') as t:
        for name in [*a.FILES,'DICOM/foo.dcm','../side-effect','./NIFTI/extra.nii.gz']:
            m=tarfile.TarInfo('./'+name)
            m.size=2
            t.addfile(m,io.BytesIO(b'ok'))
    out=tmp_path/'safe'
    out.mkdir()
    a.unpack(tar,out)
    assert {p.relative_to(out).as_posix() for p in out.rglob('*') if p.is_file()}==a.FILES
    assert not (tmp_path/'side-effect').exists()

def test_missing(tmp_path):
    tar=tmp_path/'empty.tar'
    with tarfile.open(tar,'w'): pass
    with pytest.raises(ValueError): a.unpack(tar,tmp_path)

def test_resume(tmp_path,monkeypatch):
    monkeypatch.setattr(a,'STAGE',tmp_path)
    path=tmp_path/'123.part'
    path.write_bytes(b'abc')
    item=dict(id=123,filesize=3,md5=a.digest(path),filename='a.tar')
    path.write_bytes(b'a')
    def resume(args):
        assert '-C' in args
        with path.open('ab') as f: f.write(b'bc')
        return type('Result',(),dict(returncode=0))
    monkeypatch.setattr(a.subprocess,'run',resume)
    assert a.fetch(item).read_bytes()==b'abc'

def test_release():
    if not a.INDEX.exists(): pytest.skip('Requires local metadata')
    groups=json.loads(a.INDEX.read_text())
    assert list(map(len,groups.values()))==[362,77,78]
    assert len(set(sum(groups.values(),[])))==517
    with (a.META/'meta_info_patient.csv').open() as f:
        labels={r['ID']:r['type'] for r in a.csv.DictReader(f)}
    for g,ids in groups.items():
        for label in set(labels.values()):
            assert abs(sum(labels[k]==label for k in ids)-list(labels.values()).count(label)*(.70 if g=='train' else .15))<1