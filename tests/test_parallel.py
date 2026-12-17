import hashlib,json,time
import httpx,pytest
from preprocessing import parallel as p,transfers as t

@pytest.mark.parametrize('code',[200,206])
def test_resume_range_or_compare(tmp_path,monkeypatch,code):
    monkeypatch.setattr(t,'D',tmp_path)
    monkeypatch.setattr(t,'STAGE',tmp_path)
    item={'id':10,'filesize':6}
    path=t.part(item)
    path.write_bytes(b'abc')
    def reply(request):
        assert request.headers['range']=='bytes=3-'
        return httpx.Response(code,headers={'Content-Range':'bytes 3-5/6'},stream=httpx.ByteStream(b'abcdef' if code==200 else b'def'))
    with httpx.Client(transport=httpx.MockTransport(reply)) as client:
        t.stream(client,t.Gate(),item,0)
    assert path.read_bytes()==b'abcdef'

def test_bad_range(tmp_path,monkeypatch):
    monkeypatch.setattr(t,'D',tmp_path)
    monkeypatch.setattr(t,'STAGE',tmp_path)
    item={'id':10,'filesize':6}
    t.part(item).write_bytes(b'abc')
    def reply(request):
        return httpx.Response(206,headers={'Content-Range':'bytes 2-5/6'},stream=httpx.ByteStream(b'cdef'))
    with httpx.Client(transport=httpx.MockTransport(reply)) as client,pytest.raises(ValueError):
        t.stream(client,t.Gate(),item,0)
    assert t.part(item).read_bytes()==b'abc'

def test_backoff():
    gate=t.Gate()
    now=time.monotonic()
    gate.observe(httpx.Response(429,headers={'Retry-After':'250'}),0)
    assert gate.cooldown>=now+250
    gate.stop.set()
    with pytest.raises(t.Paused): gate.enter()

def test_capacity():
    assert p.capacity(7,42,56)==(4,2)
    assert p.capacity(2,50,86)==(4,1)
    assert p.capacity(1,90,94)==(1,0)
    assert p.capacity(.5,98,97)==(0,0)

def test_exclusive(tmp_path,monkeypatch):
    monkeypatch.setattr(p,'D',tmp_path)
    with p.exclusive(),pytest.raises(SystemExit):
        with p.exclusive(): pass
    with p.exclusive(): pass

def test_skip_complete(tmp_path,monkeypatch):
    monkeypatch.setattr(p,'D',tmp_path)
    monkeypatch.setattr(p,'RAW',tmp_path/'raw')
    monkeypatch.setattr(p,'OUT',tmp_path/'out')
    monkeypatch.setattr(t,'D',tmp_path)
    monkeypatch.setattr(t,'STAGE',tmp_path)
    for name in p.FILES:
        f=p.RAW/'A'/name
        f.parent.mkdir(parents=True,exist_ok=True)
        f.touch()
    (tmp_path/'verified').mkdir()
    (tmp_path/'verified/A.json').write_text(json.dumps(dict(id='A',md5='abc',label='HH')))
    target=p.OUT/'train/A'
    target.mkdir(parents=True)
    (target/'complete').touch()
    (target/'audit.json').write_text(json.dumps(dict(id='A',group='train',label='HH')))
    (tmp_path/'3.part').touch()
    cases={k:dict(id=i,md5='abc') for i,k in enumerate('ABC',1)}
    _,verified,done,pending,ready=p.restore(cases,dict.fromkeys(cases,'HH'),{'train':list(cases)})
    assert verified==set(done)=={'A'} and list(pending)==['C','B'] and not ready