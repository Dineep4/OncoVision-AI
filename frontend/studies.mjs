// Local supplement to the existing FastAPI endpoints. Read-only study access.
import {history,measurements} from './data-services.mjs'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {fileURLToPath} from 'node:url'
import {Worker} from 'node:worker_threads'
const root=fileURLToPath(new URL('../',import.meta.url))
const output=path.join(root,'outputs'), dataset=path.join(root,'dataset')
const json=file=>JSON.parse(fs.readFileSync(file,'utf8'))
function predictedMasksReady(dir){
 const meta=path.join(dir,'volume-analysis.json')
 if(!fs.existsSync(meta))return false
 const a=json(meta)
 return a.complete===true||a.segmentationComplete===true
}
let active=false
let planeTail=Promise.resolve()
function nextPlane(data,res){
 const job=planeTail.then(()=>{
   if(res.destroyed)return null
   if(os.freemem()<700*1024**2)throw Error('Low memory')
   return work(data)
 })
 planeTail=job.catch(()=>{})
 return job
}
let roster=null, refreshed=0
function catalog(){
 if(roster&&Date.now()-refreshed<15000)return roster
 const patients=[],studies=[]
 let progress={}
 try{
   const {stage,processed,total_archives,verified_archives,updated,mb_per_second,eta_hours}=json(path.join(dataset,'progress.json'))
   progress={stage,processed,total_archives,verified_archives,updated,mb_per_second,eta_hours,available_gib:os.freemem()/1024**3}
   for(const [group,ids] of Object.entries(json(path.join(dataset,'splits/patients.json')))){
     if(!['train','val','test'].includes(group))continue
     for(const id of ids){
       if(!/^[a-z0-9]+$/i.test(id))continue
       const dir=path.join(dataset,'processed',group,id)
       if(!fs.existsSync(path.join(dir,'audit.json'))||!fs.existsSync(path.join(dir,'complete')))continue
       const a=json(path.join(dir,'audit.json'))
       if(a.id!==id||a.group!==group||a.positive<1)continue
       const record=json(path.join(dataset,'verified',id+'.json'))
       if(record.label!==a.label)continue

       patients.push({id,label:a.label,slices:a.slices,positive:a.positive,group})
     }
   }
 }catch{progress.warning='Validation index unavailable or being updated'}
 for(const id of fs.readdirSync(output)){
   if(!/^[a-f0-9]{32}$/.test(id))continue
   try{
     const dir=path.join(output,id),p=path.join(dir,'case.json'),m=json(p)
     if(m.id!==id)continue
     const ref=m.source==='Dataset reference'
     const row=patients.find(x=>x.id===m.patient&&x.label===m.label)
     if(ref&&!row)continue
     const prefix=ref?'':'predicted_'
     const masks=['liver','mask'].every(k=>fs.existsSync(path.join(dir,prefix+k+'.nii')))
     const aiReady=!ref&&fs.existsSync(path.join(dir,'volume-analysis.json'))&&json(path.join(dir,'volume-analysis.json')).complete===true
     let focus
     if(ref&&masks){
       const version=['liver','mask'].map(k=>fs.statSync(path.join(dir,k+'.nii')).mtimeMs).join('-')
       const file=path.join(output,'meshes',id+'-'+version+'.ovm')
       if(fs.existsSync(file)){
         const fd=fs.openSync(file,'r'),header=Buffer.alloc(16384)
         try{fs.readSync(fd,header,0,header.length,0)}finally{fs.closeSync(fd)}
         if(header.indexOf(10)>0){
           const biggest=JSON.parse(header.toString('utf8',0,header.indexOf(10))).slice(1).sort((a,b)=>b.voxels-a.voxels)[0]
           if(biggest)focus=Math.round((biggest.lo[2]+biggest.hi[2])/2)
         }
       }
     }
     studies.push({...m,focus,canMeasure:masks&&(ref?Boolean(row&&m.mask):predictedMasksReady(dir)),date:fs.statSync(p).mtime.toISOString(),canMesh:masks&&(ref?Boolean(row&&m.mask&&m.label):aiReady)})
   }catch{}
 }
 roster={patients:patients.sort((a,b)=>a.id.localeCompare(b.id)),studies:studies.sort((a,b)=>b.date.localeCompare(a.date)),progress}
 refreshed=Date.now()
 return roster
}
function work(data){
 return new Promise((resolve,reject)=>{
   const worker=new Worker(path.join(root,'frontend/volume-worker.mjs'),{workerData:data,resourceLimits:{maxOldGenerationSizeMb:260}})
   worker.once('message',resolve);worker.once('error',reject)
   worker.once('exit',code=>{if(code)reject(Error('Reconstruction worker stopped'))})
 })
}
export function studies(server){
 server.middlewares.use('/study',async(req,res)=>{
   res.setHeader('Cache-Control','private, no-store')
   function reply(status,value){res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value))}
   if(!['::1','127.0.0.1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)||!/^((localhost|127\.0\.0\.1)(:\d+)?)$/.test(req.headers.host)||req.headers['sec-fetch-site']==='cross-site')return reply(403,{detail:'Loopback only'})
   try{
     const u=new URL(req.url,'http://localhost'),p=u.searchParams
     if(u.pathname==='/catalog'){
       if(p.has('fresh'))refreshed=0
       return reply(200,catalog())
     }
     if(u.pathname==='/performance')return reply(200,history(root))
     const study=catalog().studies.find(x=>x.id===p.get('id'))
     if(!study)return reply(404,{detail:'Select an indexed study'})
     const folder=path.join(output,study.id),predicted=study.source==='Upload'
     if(u.pathname==='/peak'){
       if(req.headers['x-oncovision']!=='selected'||(!predicted&&!study.mask))return reply(409,{detail:'No mask'})
       return reply(200,await nextPlane({action:'peak',study,folder,predicted},res))
     }
     if(u.pathname==='/reportMask'){
       const index=Number(p.get('z'))
       if(!predicted||!study.canMeasure||!Number.isInteger(index)||index<0||index>=study.shape[2])return reply(409,{detail:'Missing predicted mask'})
       const buf=await nextPlane({action:'reportMask',study,folder,index},res)
       if(buf&&!res.destroyed){res.writeHead(200,{'Content-Type':'image/png'});res.end(buf)}
       return
     }
     if(u.pathname==='/measurements'){
       if(!study.canMeasure||req.headers['x-oncovision']!=='selected')return reply(409,{detail:'Validated full masks required'})
       if(active)return reply(503,{detail:'Wait for the mesh to finish and retry.'})
       try{return reply(200,await measurements(root,study))}
       catch(e){return reply(422,{detail:e.code?'Native mask files could not be verified':e.message})}
     }
     if(u.pathname==='/plane'){
       const axis=p.get('axis'),index=Number(p.get('index')),phase=p.get('phase'),ww=Number(p.get('ww')),wl=Number(p.get('wl'))
       if(!['coronal','sagittal'].includes(axis)||!Number.isInteger(index)||index<0||index>=study.shape[axis==='coronal'?1:0]||!(predicted?['nc']:['nc','ap','pvp','dp']).includes(phase)||!(ww>=1&&ww<=5000&&wl>=-1500&&wl<=3000))return reply(400,{detail:'Invalid reformatted plane'})
       const buf=await nextPlane({action:'plane',folder,study,phase,axis,index,ww,wl},res)
       if(!buf||res.destroyed)return
       res.writeHead(200,{'Content-Type':'image/png'});return res.end(buf)
     }
     if(u.pathname!=='/mesh'||req.method!=='POST'||req.headers['x-oncovision']!=='selected'||!study.canMesh)return reply(409,{detail:'Validated volume masks and classification required'})
     const dir=path.join(output,'meshes')
     const version=['liver','mask'].map(k=>fs.statSync(path.join(folder,(predicted?'predicted_':'')+k+'.nii')).mtimeMs).join('-')
     const cache=path.join(dir,study.id+'-'+version+'.ovm')
     if(!fs.existsSync(cache)){
       if(active)return reply(429,{detail:'Another study is being reconstructed'})
       const vox=study.shape.reduce((a,b)=>a*b,1)
       if(vox>50000000||os.freemem()<1.5*1024**3+vox*10)return reply(503,{detail:'3D deferred to protect available RAM. Retry later.'})
       active=true
       try{
         fs.mkdirSync(dir,{recursive:true})
         await work({action:'mesh',folder,study,predicted,cache})
       }finally{active=false}
     }
     res.writeHead(200,{'Content-Type':'application/octet-stream'})
     fs.createReadStream(cache).pipe(res)
   }catch(e){reply(422,{detail:'Could not read aligned study. '+(e.code||'Check masks and orientation.')})}
 })
}