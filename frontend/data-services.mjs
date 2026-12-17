import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
const execute=promisify(execFile)
const keys=['bbdm_ap','bbdm_pvp','bbdm_dp','yolov8','unet','resnet50','convnext']
function read(file){
 if(!fs.existsSync(file)||fs.statSync(file).size>4*1024*1024)return ''
 return fs.readFileSync(file,'utf8')
}
export function history(root){
 const logs={},checkpoints={},warnings=[]
 const splits=read(path.join(root,'dataset/splits/patients.json'))
 const distribution=splits?Object.fromEntries(Object.entries(JSON.parse(splits)).map(([k,v])=>[k,v.length])):{}
 const manifest=JSON.parse(read(path.join(root,'configs/manifest.json')))
 for(const key of keys){
  const file=path.resolve(root,manifest[key].path)
  if(fs.existsSync(file)){
   const s=fs.statSync(file)
   checkpoints[key]={bytes:s.size,date:s.mtime.toISOString()}
  }
  if(key==='yolov8')continue
  const records=[]
  for(const line of read(path.join(root,'outputs',key+'.jsonl')).split(/\r?\n/)){
   if(!line.trim())continue
   try{
    const row=JSON.parse(line)
    if(!Number.isInteger(row.epoch))throw Error()
    if(records.length&&row.epoch<=records.at(-1).epoch)records.length=0
    records.push(row)
   }catch{warnings.push(key+' · unreadable log row')}
  }
  logs[key]=records
 }
 const base=path.join(root,'outputs/yolo')
 if(fs.existsSync(base)){
  const latest=fs.readdirSync(base).filter(k=>/^tumor\d*$/.test(k)).map(k=>path.join(base,k,'results.csv')).filter(f=>fs.existsSync(f)).sort((a,b)=>fs.statSync(b).mtimeMs-fs.statSync(a).mtimeMs)[0]
  if(latest){
   const [header,...rows]=read(latest).trim().split(/\r?\n/)
   const columns=header.split(',').map(x=>x.trim())
   logs.yolov8=rows.map(row=>{
    const vals=row.split(',').map(x=>x.trim()?Number(x):NaN)
    const record=Object.fromEntries(columns.map((k,i)=>[k,vals[i]]))
    for(const part of ['train','val']){
     const losses=columns.filter(k=>k.startsWith(part+'/')&&k.endsWith('_loss'))
     if(losses.length)record[part]=losses.reduce((s,k)=>s+record[k],0)
    }
    record.duration_seconds=record.time
    return record
   }).filter(x=>Number.isInteger(x.epoch))
  }
 }
 return {logs,distribution,checkpoints,warnings}
}
const cache=new Map()
let running=null
export async function measurements(root,study){
 if(!study.canMeasure)throw Error('Validated full-volume masks required')
 const folder=path.join(root,'outputs',study.id)
 const inputs=study.source==='Upload'?['nc.nii','predicted_liver.nii','predicted_mask.nii','volume-analysis.json']:
 ['mask.nii','nc.nii','pvp.tfm',...['mask_pvp.nii.gz','liver_mask_pvp.nii.gz','NIFTI/pvp.nii.gz'].map(k=>path.join(root,'dataset/raw',study.patient,k))]
 const key=study.id+fs.statSync(path.join(root,'backend/measurements.py')).mtimeMs+inputs.map(f=>fs.statSync(path.resolve(folder,f)).mtimeMs).join('-')
 if(cache.has(key))return cache.get(key)
 if(running?.key===key)return running.promise
 if(running||os.freemem()<1.5*1024**3+study.shape.reduce((a,b)=>a*b,1)*16)throw Error('Measurements deferred to protect resources. Retry later.')
 const python=path.join(root,'.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python')
 const promise=execute(python,['-B','-m','backend.measurements',study.id],{cwd:root,windowsHide:true,env:{...process.env,OMP_NUM_THREADS:'1',OPENBLAS_NUM_THREADS:'1',MKL_NUM_THREADS:'1'}}).then(({stdout})=>{
  const data=JSON.parse(stdout)
  if(data.detail)throw Error(data.detail)
  if(cache.size>=8)cache.delete(cache.keys().next().value)
  cache.set(key,data)
  return data
 }).finally(()=>{running=null})
 running={key,promise}
 return promise
}