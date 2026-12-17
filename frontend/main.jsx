import React,{lazy,Suspense,useEffect,useState,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import axios from 'axios'
import {LayoutDashboard,ScanLine,FolderHeart,Library,Boxes,FileText,Settings,PanelLeft,Sun,Moon,ChevronRight,ShieldCheck,Activity,UserRound,Layers,UploadCloud,Box as Cube,BrainCircuit,Check,LockKeyhole,Clock3,LoaderCircle,Target,Maximize2,ArrowRight,RefreshCw,ChartColumn,Scan,Info,Images,TriangleAlert} from 'lucide-react'
import {Logo,Box,Row,fmt,title,disclaimer,phases,diagnoses} from './common'
import Viewer from './Viewer'
import '@fontsource-variable/inter/index.css'
import './style.css'
import {mm} from './Analytics'
import './advanced.css'
const Performance=lazy(()=>import('./Performance'))
const Anatomy=lazy(()=>import('./Anatomy'))
const Report=lazy(()=>import('./Report'))
const api=axios.create({baseURL:'/api'})
// Keep the original route IDs for existing workspace actions.
const nav={0:'Dashboard',1:'New Analysis',2:'Patient Records',3:'Reference Cases',5:'Model Performance',6:'Reports',7:'Settings'}
const icons={0:LayoutDashboard,1:ScanLine,2:FolderHeart,3:Library,5:Boxes,6:FileText,7:Settings}
const steps=['CT Upload','Virtual Contrast','Detection','Segmentation','Classification','3D Liver','Final Report']
const detail=['Input study','Virtual Contrast Generation','Tumor Detection · YOLOv8','Tumor Segmentation · U-Net','Tumor Classification · ResNet50 / ConvNeXt','Interactive 3D Liver Reconstruction','Explainability and Final Report']
const phaseKeys=Object.keys(phases)

const empty={studies:[],patients:[],progress:{}}
class Guard extends React.Component{
 state={failed:false}
 componentDidCatch(){this.props.failed?.(true)}
 static getDerivedStateFromError(){return {failed:true}}
 render(){return this.state.failed?<div role="alert">3D rendering unavailable. Check WebGL support. <button onClick={this.props.back}>Return to CT</button></div>:this.props.children}
}
function App(){
 const [page,go]=useState(0),[compact,collapse]=useState(innerWidth<1020),[dark,theme]=useState(localStorage.theme==='dark')
 const [catalog,D]=useState(empty),[models,M]=useState({}),[sys,Y]=useState({}),[evaluation,E]=useState({})
 const [c,C]=useState(null),[z,slice]=useState(0),[phase,change]=useState('nc'),[clf,choose]=useState('resnet50'),[r,R]=useState({}),[patient,P]=useState(''),[search,Q]=useState('')
 const [error,err]=useState(''),[busy,B]=useState('Loading OncoVision AI'),[task,U]=useState(-1),[shot,S]=useState(null),[meshReady,G]=useState(false),[reported,exported]=useState(false),[meshError,failed]=useState(false)
 const [mode,toggle]=useState('Reference'),file=useRef(),sequence=useRef(0)
 const [measurements,setMeasurements]=useState(null),[issue,setIssue]=useState(''),[retry,retryNow]=useState(0)
 const frameRef=useRef(null)
 const [resolved,setResolved]=useState(null)
 const [reportSlice,setReportSlice]=useState(null)
 const [fallback,setFallback]=useState(null)
 const needPeak=page===6&&c&&c.id!=='phantom'&&(!c.canMeasure&&!c.canMesh||issue)&&!measurements
 useEffect(()=>{
   if(!needPeak){setFallback(null);return}
   const controller=new AbortController()
   axios.get('/study/peak',{params:{id:c.id},headers:{'X-OncoVision':'selected'},signal:controller.signal})
    .then(({data})=>{if(!controller.signal.aborted)setFallback(data)})
    .catch(()=>{if(!controller.signal.aborted)setFallback({})})
   return ()=>controller.abort()
 },[c,needPeak])
 const reportZ=reportSlice??measurements?.peakSlice??fallback?.peakSlice
 useEffect(()=>{
   if(page===6&&Number.isInteger(reportZ)&&z!==reportZ)slice(reportZ)
 },[page,reportZ,z])
 function display(z,frame){
   if(z===null)return
   sequence.current++
   exported(false)
   frameRef.current={z,id:c.id,clf}
   setResolved(c.id+":"+z+":"+clf);R(frame.data)
   slice(z)
 }
 const {patients,studies,progress}=catalog,ai=c?.source==='Upload',phantom=c?.id==='phantom',ref=c?.source==='Dataset reference'
 const row=patients.find(a=>a.id===c?.patient),has=k=>Boolean(models[k]&&!models[k].error)
 const available=phaseKeys.filter(k=>!ai||k==='nc'||r[k])
 const canMeasure=Boolean(c?.canMeasure??c?.canMesh)
 const can3=Boolean(c?.canMesh&&(ref?row&&c.label&&c.mask:ai))
 const source=ai?'AI Analysis':phantom?'Artificial phantom':'Reference Analysis'
 const path='/cases/'+c?.id
 function navigate(i){go(i);Q('');err('');window.scrollTo(0,0);if(innerWidth<1020)collapse(true)}
 function activate(a){
  setReportSlice(null);setFallback(null);setResolved(null);frameRef.current=null;setMeasurements(null);setIssue('');sequence.current++;C(a);slice(a.focus??Math.floor(a.shape[2]/2));change(a.source==='Upload'?'nc':'pvp');P(a.source==='Dataset reference'?a.patient:'');R({});S(null);G(false);failed(false);exported(false);toggle(a.source==='Upload'?'AI':'Reference')
 }
 async function work(label,fn,step=-1){
  err('');B(label);U(step)
  try{await fn()}catch(e){err(e.response?.data?.detail?.toString()||e.message)}finally{B('');U(-1)}
 }
 async function index(fresh=false){
   const a=(await axios.get('/study/catalog'+(fresh?'?fresh=1':''))).data
   if(!Array.isArray(a.studies))throw Error('Study index unavailable. Start the local Vite server.')
   D(a);return a
 }
 async function refresh(){
   const [models,sys,ev]=await Promise.all(['models','system','evaluation'].map(k=>api.get('/'+k)))
   M(models.data);Y(sys.data);E(ev.data)
 }
 useEffect(()=>{
   work('Loading OncoVision AI',async()=>{
     await refresh()
     const data=await index()
     const a=data.studies.find(x=>x.source==='Dataset reference')
     if(a)activate(a)
     else if(data.patients.length){P(data.patients[0].id);go(1)}
     else activate((await api.post('/demo')).data)
   })
   const timer=setInterval(()=>{if(!document.hidden)index().catch(()=>{})},60000)
   return ()=>clearInterval(timer)
 },[])
 useEffect(()=>{localStorage.theme=dark?'dark':'light'},[dark])
 useEffect(()=>{
  if(!c)return
  const frame=frameRef.current
  frameRef.current=null
  if(frame?.z===z&&frame.id===c.id&&frame.clf===clf)return
  const token=++sequence.current
  exported(false)
  setResolved(null);R({})
  api.get(path+(ai?'/outputs':'/reference'),{params:{z,clf}}).then(({data})=>{if(token===sequence.current){R(data);setResolved(c.id+":"+z+":"+clf)}}).catch(()=>{if(token===sequence.current)err('Slice details unavailable')})
 },[c,z,clf])
 useEffect(()=>{
  if(!c||(!ref&&!ai)||!canMeasure)return
  const controller=new AbortController()
  setIssue('')
  axios.get('/study/measurements',{params:{id:c.id},headers:{'X-OncoVision':'selected'},signal:controller.signal})
    .then(({data})=>{if(!controller.signal.aborted&&data?.lesions)setMeasurements(data)})
    .catch(e=>{if(!controller.signal.aborted)setIssue(e.response?.data?.detail||'Measurements unavailable')})
  return ()=>controller.abort()
 },[c,retry,canMeasure])
 async function opened(a){
   const d=await index(true)
   activate(d.studies.find(x=>x.id===a.id)||a);navigate(0)
 }
 function openPatient(id){
  const hit=studies.find(a=>a.patient===id&&a.source==='Dataset reference')
  if(hit){activate(hit);navigate(0);return}
  work('Registering reference phases locally…',async()=>{
   if(id&&(await index(true)).progress.available_gib<2.5)throw Error('Registration deferred while memory is low.')
   await opened((await api.post('/demo',null,{params:{patient:id}})).data)
  },0)
 }
 function upload(scan){
   if(!scan)return
   work('Checking NCCT and orientation…',async()=>{
    if(!/\.nii(\.gz)?$/i.test(scan.name)||scan.size>512*1024**2)throw Error('Use a .nii or .nii.gz scan up to 512 MiB.')
    const body=new FormData();body.append('file',scan)
    await opened((await api.post('/upload',body)).data)
   },0)
 }
 function predict(action,i,k='ap'){
   work('Running '+action+' on slice '+(z+1),async()=>{
     const {data}=await api.post(path+'/'+action,null,{params:{z,phase:k,clf}})
     R(old=>({...old,...data,[action==='generate'?k:action]:true}))
     if(action==='generate')change(k)
   },i)
 }
 const state=(done,enabled=true)=>done?'Complete':enabled?'Pending':'Unavailable'
 const status=[state(c),ai?state(available.length===4,phaseKeys.slice(1).some(k=>has('bbdm_'+k))):c?'Reference':'Pending',
 ai?state(r.detect,has('yolov8')):c?.mask?'Reference':'Unavailable',
 ai?state(r.segment,has('unet')):c?.mask?'Reference':'Unavailable',
 ai?state(r.label,has(clf)):c?.label?'Reference':'Unavailable',
 state(meshReady,can3),state(reported,!!c)]
 if(task>=0)status[task]='Processing'
 if(page===8&&!meshReady)status[5]=meshError?'Unavailable':'Loading'
 const stepper=<div className="steps">{steps.map((name,i)=>{
 const st=status[i],Icon=st==='Complete'||st==='Reference'?Check:st==='Unavailable'?LockKeyhole:st==='Processing'||st==='Loading'?LoaderCircle:null
 return <button key={name} title={detail[i]+' · '+st} className={st} disabled={i===5&&!can3||i===6&&!c||!!busy} onClick={()=>{if(i===0)navigate(1);else if(i===5)navigate(8);else if(i===6)navigate(6);else{navigate(0);setTimeout(()=>document.getElementById('summary')?.scrollIntoView({block:'nearest'}),50)}}}><span>{Icon?<Icon/>:i+1}</span><div>{name}<small>{st}</small></div></button>})}</div>
 const picker=<><label htmlFor="patient">Validated reference case</label><select id="patient" value={patient} onChange={e=>P(e.target.value)}><option value="">Choose patient</option>{patients.map(a=><option key={a.id} value={a.id}>{a.id} · {a.label}</option>)}</select><button className="primary wide" disabled={!patient||!!busy} onClick={()=>openPatient(patient)}>Open reference <ArrowRight/></button></>
 const chooser=<input hidden type="file" accept=".nii,.nii.gz" ref={file} onChange={e=>{upload(e.target.files[0]);e.target.value=''}}/>
 const drop=<button className="drop" disabled={!!busy} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();upload(e.dataTransfer.files[0])}} onClick={()=>file.current.click()}><UploadCloud/>Upload NCCT<small>Drop or browse · .nii / .nii.gz</small></button>
 const opening=<div className="setup"><Box icon={ScanLine} title="Choose a study"><div className="switch">{['Reference','AI'].map(k=><button key={k} className={mode===k?'active':''} onClick={()=>toggle(k)}>{k} Analysis</button>)}</div>
 {mode==='Reference'?<>{picker}<p>Open aligned CT phases with verified dataset annotations.</p><button onClick={()=>openPatient('')}>Use artificial phantom</button></>:<>{drop}<p>Use a de-identified NCCT, up to 512 MiB expanded. Predictions require compatible checkpoints.</p></>}</Box></div>
 const summary=c&&<div className="stack"><Box icon={UserRound} title="Patient information"><Row name="Patient ID">{c.patient}</Row><Row name="Study">{ai?'NCCT upload':phantom?'Phantom':'Liver CT'}</Row><Row name="Matrix">{c.shape.join(' × ')}</Row><Row name="Grid">{c.orientation}</Row><Row name="Spacing (mm)">{c.spacing.map(v=>v.toFixed(2)).join(' × ')}</Row><label>Available phases</label><div className="tags">{available.map(k=><b key={k}>{phases[k]}</b>)}</div></Box>
 <Box icon={Library} title="Reference cases">{picker}<small>{patients.length} validated patients</small></Box><Box icon={UploadCloud} title="AI analysis">{drop}</Box></div>
 const label=r.label||c?.label
 const results=c&&<div className="stack" id="summary"><Box icon={Activity} title={ai?'AI results':'Analysis summary'}>
 <div className="note">{ai?'Model outputs · current slice':phantom?'Artificial annotations':'Dataset reference annotations'}</div>
 <Row name="Detection">{r.boxes&&(!ai?r.mask:true)?r.boxes.length+' boxes':'Unavailable'}</Row>
 <Row name="Segmentation">{r.mask?(ai?'Predicted':'Annotated'):'Unavailable'}</Row>
 {r.boxes?.map(([x,y,w,h,conf],i)=><small key={i}>Box {i+1} · ({Math.round(x)}, {Math.round(y)}) · {Math.round(w)} × {Math.round(h)} px {conf!=null?Math.round(conf*100)+'%':''}</small>)}
 {r.gradcam&&<p>Warmer colors show stronger positive contributions to the selected class across inputs. This is not a lesion boundary.</p>}<Row name="Grad-CAM">{r.gradcam?'Available':ai&&has(clf)?'Pending':'Unavailable'}</Row></Box>
 <Box icon={BrainCircuit} title="Tumor classification">{label?<div className="diagnosis"><Target/><div><b>{label}</b><small>{diagnoses[label]}</small></div></div>:<p>No classification available.</p>}
 {ai&&<><select aria-label="Classifier" value={clf} onChange={e=>choose(e.target.value)}><option value="resnet50">ResNet50</option><option value="convnext">ConvNeXt Tiny</option></select>{Object.entries(r.probabilities||{}).map(([key,v])=><Row key={key} name={key}>{(v*100).toFixed(2)}%</Row>)}</>}</Box>
 {canMeasure&&<Box icon={Cube} title="Mask measurements">{measurements?<><div className="measures"><div>Tumor<b>{fmt(measurements.tumor)}</b></div><div>Liver<b>{fmt(measurements.liver)}</b></div></div><Row name="Max diameter">{mm(measurements.diameter)}</Row></>:issue?<><p>{issue}</p><button onClick={()=>retryNow(v=>v+1)}>Retry measurements</button></>:<p>Checking native masks…</p>}</Box>}
 {ai&&<Box icon={Boxes} title="Run models"><div className="commands">{phaseKeys.slice(1).map(k=><button key={k} disabled={!has('bbdm_'+k)||r[k]} onClick={()=>predict('generate',1,k)}>Generate {phases[k]}</button>)}
 {['detect','segment','classify','gradcam'].map((k,i)=><button key={k} disabled={!has(['yolov8','unet',clf,clf][i])||(!i?!r.pvp:available.length!==4)} onClick={()=>predict(k,Math.min(6,i===3?6:i+2))}>{i===3?'Grad-CAM':k}</button>)}</div><small>YOLOv8 needs PVP. Other tasks need all four phases. Synthetic values are not calibrated HU.</small><button onClick={()=>navigate(5)}>Check model availability</button></Box>}
 {can3&&<button className="primary explore" onClick={()=>navigate(8)}><Cube/>Explore in 3D <ChevronRight/></button>}
 <button className="wide" onClick={()=>navigate(6)}><FileText/>View final report</button></div>
 const list=page===2?studies:patients
 return <div className={'app '+(compact?'compact ':'')+(dark?'dark':'')}>
 <aside><Logo/><nav>{Object.keys(nav).map(Number).map(i=>{const name=nav[i],Icon=icons[i];return <button title={name} aria-label={name} key={i} className={(page===8?0:page)===i?'active':''} onClick={()=>navigate(i)}><Icon/><span>{name}</span></button>})}</nav><footer><ShieldCheck/><span>Research use only<small>Local imaging workspace</small></span></footer></aside>
 <main><header><button className="icon" title="Toggle navigation" onClick={()=>collapse(!compact)}><PanelLeft/></button><span>Workspace</span><ChevronRight/>{page===8?'3D Reconstruction':nav[page]}<div className="push"/>{c&&<b className="badge"><Layers/>{source}</b>}<button className="icon" title="Toggle theme" onClick={()=>theme(!dark)}>{dark?<Sun/>:<Moon/>}</button></header>
 <article>{chooser}
 {busy&&<div className="notice"><LoaderCircle/>{busy}</div>}{error&&<div role="alert"><TriangleAlert/>{error}</div>}
 <div className="bar heading"><div><h1>{page===0?'Liver Tumor Analysis':page===8?'Interactive 3D workspace':nav[page]}</h1><p>{page===0?title:page===8?source+' · '+c?.patient:'OncoVision AI · Beyond Imaging. Into Insight.'}</p></div>
 {page===0&&<button className="primary" onClick={()=>navigate(1)}><ScanLine/>New analysis</button>}{[2,3,5].includes(page)&&<button onClick={()=>work('Refreshing local status',()=>Promise.all([index(true),refresh()]))}><RefreshCw/>Refresh</button>}</div>
 {[0,1,8].includes(page)&&stepper}
 <fieldset disabled={!!busy}>
 {page===0&&c&&<><div className="workspace">{summary}<Viewer key={c.id} {...{c,r,z,slice,display,clf,busy,positive:measurements?.alignedSlices,available,phase:available.includes(phase)?phase:'nc',change}}/>{results}</div>
 <section className="findings"><Info/><div><b>{ai?'AI analysis':phantom?'Artificial demonstration':'Reference findings'}</b><p>{ai&&!r.label?'No classification result for this slice.':label?diagnoses[label]+' · '+(ai?'Model output':'Case-level dataset label'):'No diagnosis assigned.'} {row&&row.positive+' positive processed slices in this study.'} {ref&&'Check alignment before interpreting overlays.'}</p></div></section></>}
 {(page===1||page===0&&!c&&!busy)&&opening}
 {[2,3].includes(page)&&<section><input type="search" aria-label="Search patient records" placeholder="Search patient ID or category" value={search} onChange={e=>Q(e.target.value)}/><p>{list.length} {page===2?'locally opened studies':'validated reference cases'}</p>
 {list.filter(a=>([a.patient,a.id,a.label].join(' ')).toLowerCase().includes(search.toLowerCase())).map(a=><button className="record" key={a.id} onClick={()=>{if(page===3)openPatient(a.id);else{activate(a);navigate(0)}}}><FolderHeart/><b>{a.patient||a.id}</b><span>{a.source||'Reference · '+a.label}</span><small>{a.date?new Date(a.date).toLocaleDateString():a.slices+' slices'}</small><ChevronRight/></button>)}</section>}
 {page===5&&<Suspense fallback={<p>Loading performance…</p>}><Performance models={models} evaluation={evaluation}/></Suspense>}
{page===7&&<Box icon={Settings} title="Workspace preferences"><Logo/><p>{title}</p><Row name="Dark theme"><input type="checkbox" checked={dark} onChange={()=>theme(!dark)}/></Row><Row name="Device">{sys.device} · {sys.os}</Row><Row name="Runtime">Python {sys.python}</Row><p>Scans and cached reference volumes remain on this computer.</p></Box>}
 <Suspense fallback={<div className="notice">OncoVision AI · Loading workspace…</div>}>
 {page===8&&can3&&<Guard back={()=>navigate(0)}><Anatomy {...{c,z,slice,r,measurements,issue}} back={()=>navigate(0)} capture={S} failed={failed} loaded={()=>{failed(false);G(true)}}/></Guard>}
 {page===6&&(c?<Report key={c.id} {...{c,z,r,available,shot,measurements,issue,can3,canMeasure,clf,reportSlice,setReportSlice}}
    fallback={fallback} selecting={needPeak&&!fallback} ready={resolved===c.id+":"+z+":"+clf&&(reportZ==null||reportZ===z)}
    preview={!shot&&can3&&measurements&&!meshError?<Guard back={()=>navigate(0)} failed={()=>failed(true)}><Suspense fallback={<p>Preparing 3D preview…</p>}><Anatomy preview c={c} z={z} capture={S} failed={failed} loaded={()=>G(true)}/></Suspense></Guard>:null} explore={()=>navigate(8)} done={()=>exported(true)}/>:opening)}
 </Suspense></fieldset>{page!==6&&<div className="disclaimer">{disclaimer}</div>}</article></main></div>
}
createRoot(document.getElementById('root')).render(<App/>)