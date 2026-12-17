import gzip, io, json, logging, platform, shutil, threading, uuid
from typing import Literal
from fastapi import FastAPI, HTTPException, UploadFile, Query, Response, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from reportlab.pdfgen.canvas import Canvas
from reportlab.lib.utils import ImageReader
from backend.imaging import *
from inference.runtime import status,run,device

app=FastAPI(title='OncoVision AI · Liver CT Research')
app.add_middleware(CORSMiddleware,allow_origins=['http://localhost:5173','http://127.0.0.1:5173'],allow_methods=['GET','POST'],allow_headers=['*'])
root=Path('outputs')
root.mkdir(exist_ok=True)
busy=threading.Lock()
log=logging.getLogger('uvicorn.error')

@app.middleware('http')
async def protect(request:Request,call_next):
    if request.method=='POST':
        length=request.headers.get('content-length','')
        if request.headers.get("transfer-encoding") or not length.isdigit() or int(length)>LIMIT+65536:
            return JSONResponse({'detail':'Upload limit 512 MiB'},413)
    response=await call_next(request)
    response.headers['Cache-Control']='no-store'
    return response

@app.exception_handler(Exception)
async def failure(request,e):
    log.exception('Processing failed')
    return JSONResponse({'detail':'Processing failed. Check local server log.'},500)

@app.get('/api/health')
def health(): return {'status':'ok'}

@app.get('/api/system')
def system(): return dict(os=platform.system(),python=platform.python_version(),device=device,cores=os.cpu_count())

@app.get('/api/models')
def models(): return status()

@app.get('/api/patients')
def patients():
    rows,errors=catalog()
    return dict(patients=[dict(id=r['id'],label=r['label'],mask='mask' in r['paths']) for r in rows],errors=errors)

def finish(folder,source,patient,label=None):
    m=inspect(folder/'nc.nii')
    m.update(id=folder.name,patient=patient,source=source,label=label,mask=(folder/'mask.nii').exists())
    (folder/'case.json').write_text(json.dumps(m))
    return m

@app.post('/api/demo')
def demo(patient:str=''):
    with busy:
        if not patient:
            folder=root/'phantom'
            if not (folder/'case.json').is_file():
                folder.mkdir(exist_ok=True)
                phantom(folder)
            else:
                return case('phantom')[1]
            return finish(folder,'Artificial phantom','PHANTOM-01')
        row=next((r for r in catalog()[0] if r['id']==patient),None)
        if not row: raise HTTPException(404,'No verified case with this ID')
        folder=root/uuid.uuid4().hex
        folder.mkdir()
        try:
            align(row['paths'],folder)
            return finish(folder,'Dataset reference',patient,row['label'])
        except Exception as e:
            shutil.rmtree(folder)
            log.exception('Registration failed')
            raise HTTPException(422,'Registration failed. Verify grids and overlap.') from e

@app.post('/api/upload')
def upload(file:UploadFile):
    name=(file.filename or '').lower()
    if not name.endswith(('.nii','.nii.gz')): raise HTTPException(415,'Choose .nii or .nii.gz')
    folder=root/uuid.uuid4().hex
    folder.mkdir()
    try:
        src=gzip.GzipFile(fileobj=file.file,mode="rb") if name.endswith('.gz') else file.file
        path=folder/'nc.nii'
        with path.open('wb') as f:
            while block:=src.read(1024**2):
                if f.tell()+len(block)>LIMIT: raise HTTPException(413,'Expanded scan exceeds 512 MiB')
                f.write(block)
        m=inspect(path)
        if m['orientation']!='RAS':
            nib.save(nib.as_closest_canonical(nib.load(path)),folder/'ras.nii')
            (folder/'ras.nii').replace(path)
        return finish(folder,'Upload',folder.name)
    except Exception as e:
        shutil.rmtree(folder,ignore_errors=True)
        if isinstance(e,HTTPException): raise
        raise HTTPException(422,'Invalid 3D NIfTI. Check dimensions, affine and file integrity.') from e

def case(cid,z=0):
    if not re.fullmatch('phantom|[0-9a-f]{32}',cid): raise HTTPException(404,'Unknown case')
    folder=root/cid
    p=folder/'case.json'
    if not p.exists(): raise HTTPException(404,'Unknown case')
    m=json.loads(p.read_text())
    if not 0<=z<m['shape'][2]: raise HTTPException(422,'Slice outside volume')
    return folder,m

@app.get('/api/cases/{cid}')
def metadata(cid:str): return case(cid)[1]

def read(folder,k,z):
    if (folder/f'{k}.nii').exists(): return plane(folder,k,z)
    p=folder/f'{z}_{k}.npy'
    if not p.exists(): raise HTTPException(409,'No output for this slice')
    return np.load(p)

def png(a):
    return cv2.imencode('.png',np.uint8(a*255))[1].tobytes()

@app.get('/api/cases/{cid}/slice/{phase}')
def image(cid:str,phase:Literal['nc','ap','pvp','dp','mask','resnet50','convnext'],z:int,width:float=Query(400,ge=1,le=5000),level:float=Query(50,ge=-1500,le=3000)):
    f,m=case(cid,z)
    a=read(f,phase,z)
    if phase in PHASES: data=png(window(a,width,level))
    elif phase=='mask': data=png(a>0)
    else: data=cv2.imencode('.png',cv2.applyColorMap(np.uint8(a*255),cv2.COLORMAP_TURBO))[1].tobytes()
    return Response(data,media_type='image/png')

@app.get('/api/cases/{cid}/reference')
def reference(cid:str,z:int):
    f,m=case(cid,z)
    if m['source']=='Upload': raise HTTPException(409,'No references for uploads')
    return dict(label=m['label'],mask=m['mask'],boxes=boxes(read(f,'mask',z)) if m['mask'] else [],phases=list(PHASES))

@app.get('/api/cases/{cid}/outputs')
def outputs(cid:str,z:int,clf:Literal['resnet50','convnext']='resnet50'):
    f,m=case(cid,z)
    if m['source']!='Upload': raise HTTPException(409,'Use reference mode')
    result={k:(f/f'{z}_{k}.npy').exists() for k in ('ap','pvp','dp','mask')}
    for key in ['detect','classify','gradcam']:
        p=f/f"{z}_{key}_{clf if key!='detect' else 'shared'}.json"
        if p.exists():
            result.update(json.loads(p.read_text()))
            result[key]=True
    return result

@app.post('/api/cases/{cid}/{task}')
def infer(cid:str,task:Literal['generate','detect','segment','classify','gradcam'],z:int,phase:Literal['ap','pvp','dp']='ap',clf:Literal['resnet50','convnext']='resnet50'):
    f,m=case(cid,z)
    if m['source']!='Upload': raise HTTPException(409,'AI requires a separate NCCT upload')
    try:
        result=run(f,z,task,clf,phase)
        if task!='generate':
            suffix=clf if task in ('classify','gradcam') else 'shared'
            (f/f'{z}_{task}_{suffix}.json').write_text(json.dumps(result))
        return result
    except Exception as e:
        log.warning('Inference failed: %s',e)
        raise HTTPException(409,str(e)[:240])

@app.get('/api/evaluation')
def evaluation():
    return {p.stem:json.loads(p.read_text()) for p in Path('evaluation/results').glob('*.json')}

@app.get('/api/cases/{cid}/report')
def report(cid:str,z:int,clf:Literal['resnet50','convnext']='resnet50'):
    f,m=case(cid,z)
    buf=io.BytesIO()
    pdf=Canvas(buf,pagesize=(595,842))
    pdf.setFillColorRGB(.05,.15,.26)
    pdf.setFont('Helvetica-Bold',19)
    demo=m['source']!='Upload'
    pdf.setTitle('OncoVision AI research report')
    pdf.setFillColorRGB(0,.55,.58)
    pdf.roundRect(36,792,31,31,8,fill=1,stroke=0)
    pdf.setStrokeColorRGB(1,1,1)
    pdf.circle(51.5,807.5,10)
    pdf.setFillColorRGB(1,1,1)
    pdf.circle(51.5,807.5,3,fill=1,stroke=0)
    pdf.setFillColorRGB(.05,.15,.26)
    pdf.drawString(76,806,'OncoVision AI')
    pdf.setFont('Helvetica',8)
    pdf.drawString(76,794,'Beyond Imaging. Into Insight.')
    pdf.drawString(36,781,'AI-Powered Synthetic Contrast CT for Explainable Tumor Detection')
    pdf.setFont('Helvetica-Bold',12)
    from datetime import date
    from backend.report_values import summary
    r=reference(cid,z) if demo else outputs(cid,z,clf)
    label=r.get('label') or m.get('label')
    names={'HCC':'Hepatocellular Carcinoma','ICC':'Intrahepatic Cholangiocarcinoma',
           'CRLM':'Colorectal Liver Metastasis','BCLM':'Breast Cancer Liver Metastasis','HH':'Hepatic Hemangioma'}
    pdf.drawRightString(559,807,m['source'] if demo else 'AI analysis')
    pdf.setFont('Helvetica',10)
    pdf.drawString(36,756,'Patient ID   '+m['patient'])
    pdf.drawRightString(559,756,'Analysis date   '+date.today().strftime('%d/%m/%Y'))
    pdf.setFont('Helvetica-Bold',14)
    pdf.drawString(36,724,f"{label}  /  {names[label]}" if label in names else 'Classification unavailable')
    for i,(name,value) in enumerate(summary(f,m)):
        x=36+i*177
        pdf.setFillColorRGB(.93,.97,.97)
        pdf.roundRect(x,652,168,54,5,fill=1,stroke=0)
        pdf.setFillColorRGB(.03,.19,.22)
        pdf.setFont('Helvetica',10)
        pdf.drawString(x+10,687,name)
        pdf.setFont('Helvetica-Bold',14)
        pdf.drawString(x+10,665,value)

    def footer():
        pdf.setFont('Helvetica',8)
        pdf.drawString(36,32,'Research use only. This system is not clinically validated and is not a replacement for professional medical diagnosis.')

    def panel(data,x,y,caption,size=254):
        pdf.drawImage(ImageReader(io.BytesIO(data)),x,y,size,size,preserveAspectRatio=True)
        pdf.setFont('Helvetica',10)
        pdf.drawString(x,y-14,caption)

    pdf.setFont('Helvetica-Bold',13)
    pdf.drawString(36,623,'CT phase comparison')
    for i,k in enumerate(PHASES):
        if i and not demo and not r.get(k): continue
        caption=['NCCT','AP','PVP','DP'][i]+(' (synthetic)' if i and not demo else '')
        panel(png(window(read(f,k,z))),36+i%2*267,354-i//2*288,caption)
    footer()
    detection=r.get('mask') if demo else r.get('detect')
    if detection or r.get('mask') or r.get('gradcam'):
        pdf.showPage()
        pdf.setFillColorRGB(.03,.19,.22)
        pdf.setFont('Helvetica-Bold',14)
        pdf.drawString(36,795,'OncoVision AI   /   '+m['patient'])
        pdf.drawRightString(559,795,m['source'] if demo else 'AI analysis')
        base=cv2.cvtColor(np.uint8(window(read(f,'pvp' if demo or r.get('pvp') else 'nc',z))*255),cv2.COLOR_GRAY2BGR)
        if detection:
            boxes_image=base.copy()
            for x,y,w,h,*_ in r.get('boxes',[]):
                cv2.rectangle(boxes_image,(int(x),int(y)),(int(x+w),int(y+h)),(77,72,229),2)
            panel(cv2.imencode('.png',boxes_image)[1].tobytes(),36,505,'Tumor detection')
        if r.get('mask'):
            selected=read(f,'mask',z)>0
            base[selected]=base[selected]*.55+np.array([77,72,229])*.45
            panel(cv2.imencode('.png',base)[1].tobytes(),303,505,'Tumor segmentation')
        if r.get('gradcam'):
            cam=cv2.applyColorMap(np.uint8(read(f,clf,z)*255),cv2.COLORMAP_TURBO)
            panel(cv2.imencode('.png',cam)[1].tobytes(),97,77,'Grad-CAM',400)
        footer()
    pdf.save()
    return Response(buf.getvalue(),media_type='application/pdf',headers={'Content-Disposition':'attachment; filename=OncoVision-AI-report.pdf'})
