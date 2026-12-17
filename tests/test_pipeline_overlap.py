"""Simulate a two-worker CPU budget and hold two network requests open."""
from collections import Counter
from types import SimpleNamespace
import threading
from preprocessing import parallel as p

def test_bounded_overlap(tmp_path,monkeypatch):
    cases={k:dict(id=k,filesize=1000) for k in 'ABCDEFGH'}
    labels=dict.fromkeys(cases,'HH')
    monkeypatch.setattr(p,'D',tmp_path)
    monkeypatch.setattr(p,'OUT',tmp_path/'out')
    monkeypatch.setattr(p,'RUN',tmp_path/'progress.json')
    monkeypatch.setattr(p,'metadata',lambda:(cases,labels,{'train':list(cases)}))
    monkeypatch.setattr(p,'publish',lambda labels:None)
    monkeypatch.setattr(p,'finalize',lambda done:None)
    monkeypatch.setattr(p.psutil,'virtual_memory',lambda:SimpleNamespace(available=8*p.GIB,percent=50))
    monkeypatch.setattr(p.psutil,'cpu_percent',lambda:20)
    monkeypatch.setattr(p.shutil,'disk_usage',lambda _:SimpleNamespace(free=100*p.GIB))
    monkeypatch.setattr(p,'part',lambda item:tmp_path/item['id'])
    barrier=threading.Barrier(4,timeout=6)
    overlap=threading.Barrier(4,timeout=6)
    fetched=Counter()
    processed=Counter()
    def download(item,gate):
        k=item['id']
        fetched[k]+=1
        if k in 'ABCD': barrier.wait()
        if k in 'CD': overlap.wait()
        return tmp_path/k
    def consume(k,*args):
        processed[k]+=1
        if k in 'AB': overlap.wait()
        return dict(slices=1,positive=1,negative=0,boxes=1)
    monkeypatch.setattr(p,'download',download)
    monkeypatch.setattr(p,'consume',consume)
    p.run()
    assert fetched==processed==Counter(cases.keys())
    assert not barrier.broken and not overlap.broken
    assert p.json.loads(p.RUN.read_text())['stage']=='complete'