"""Rate-aware, interruptible Dataverse TAR transfers."""
import random,re,threading,time,shutil
from email.utils import parsedate_to_datetime
from urllib.parse import urljoin
import httpx
from preprocessing.acquire import STAGE,D,digest

GIB=1024**3

class Paused(Exception): pass

def retry_seconds(value):
    if not value: return 0
    try: return max(0,int(value))
    except ValueError:
        try: return max(0,parsedate_to_datetime(value).timestamp()-time.time())
        except (TypeError,ValueError,OverflowError): return 0

class Gate:
    def __init__(self):
        self.lock=threading.Lock()
        self.next_request=self.cooldown=0
        self.stop=threading.Event()
        self.received=0

    def wait(self,delay=0):
        if self.stop.wait(delay): raise Paused()

    def enter(self):
        while True:
            with self.lock:
                now=time.monotonic()
                delay=max(self.cooldown,self.next_request)-now
                if delay<=0:
                    self.next_request=now+2
                    return
            self.wait(delay)

    def observe(self,response,attempt):
        h=response.headers
        delay=retry_seconds(h.get('retry-after'))
        if response.status_code==429 or h.get('x-ratelimit-remaining')=='0' or h.get('ratelimit-remaining')=='0':
            reset=h.get('x-ratelimit-reset',h.get('ratelimit-reset','0'))
            seconds=int(reset) if reset.isdigit() else 0
            if seconds>1000000000: seconds=max(0,seconds-time.time())
            delay=max(delay,seconds) or min(3600,60*2**attempt)
        if delay:
            with self.lock: self.cooldown=max(self.cooldown,time.monotonic()+delay+1)

def part(item): return STAGE/f"{item['id']}.part"

def stream(client,gate,item,attempt):
    path=part(item)
    offset=path.stat().st_size if path.exists() else 0
    total=item['filesize']
    headers={'Accept-Encoding':'identity'}
    if offset: headers['Range']=f'bytes={offset}-'
    url=f"https://dataverse.harvard.edu/api/access/datafile/{item['id']}?format=original"
    gate.enter()
    for _ in range(6):
        if not url.startswith('https://'): raise ValueError('Non-HTTPS redirect refused')
        with client.stream('GET',url,headers=headers) as res:
            gate.observe(res,attempt)
            if res.is_redirect:
                url=urljoin(url,res.headers['location'])
                continue
            res.raise_for_status()
            if res.status_code==206:
                m=re.fullmatch(r'bytes (\d+)-(\d+)/(\d+)',res.headers.get('content-range',''))
                if not m or int(m[1])!=offset or int(m[3])!=total or int(m[2])>=total:
                    raise ValueError('Unexpected range response')
            elif res.status_code!=200: raise ValueError('Unexpected download response')
            # If Range was ignored, compare the prefix without truncating the partial file.
            skip=offset if res.status_code==200 else 0
            with path.open('a+b') as f:
                f.seek(0)
                for chunk in res.iter_raw(chunk_size=256*1024):
                    if gate.stop.is_set(): raise Paused()
                    if skip:
                        n=min(skip,len(chunk))
                        if f.read(n)!=chunk[:n]: raise ValueError('Remote prefix changed')
                        skip-=n
                        chunk=chunk[n:]
                    if not chunk: continue
                    if offset+len(chunk)>total: raise ValueError('Archive exceeds manifest')
                    if shutil.disk_usage(D).free<33*GIB: raise Paused()
                    f.write(chunk)
                    offset+=len(chunk)
                    with gate.lock: gate.received+=len(chunk)
            return
    raise ValueError('Too many redirects')

def download(item,gate):
    path=part(item)
    with httpx.Client(timeout=httpx.Timeout(100,connect=30),follow_redirects=False) as client:
        for attempt in range(10):
            gate.wait()
            try:
                if not path.exists() or path.stat().st_size<item['filesize']:
                    stream(client,gate,item,attempt)
                if path.stat().st_size>=item['filesize']:
                    if path.stat().st_size==item['filesize'] and digest(path)==item['md5']:
                        return path
                    path.rename(path.with_suffix(f'.bad-{time.time_ns()}'))
                    raise ValueError('MD5 or length mismatch')
                reason='short response'
            except (httpx.HTTPError,ValueError) as exc:
                reason=str(exc.response.status_code) if isinstance(exc,httpx.HTTPStatusError) else type(exc).__name__
            print('retry',item['filename'],attempt+1,reason,flush=True)
            if attempt<9: gate.wait(min(300,3*2**attempt)+random.random()*3)
    raise RuntimeError('Transfer retries exhausted: '+reason)