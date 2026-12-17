import React,{useEffect,useRef,useState} from 'react'
import {Boxes,ChartColumn,Timer} from 'lucide-react'
import {Box,Row,full} from './common'
import {Chart,number} from './Charts'
import {classes,names,fields,pretty} from './metrics'
const tabs=['Overview','Training Progress','Evaluation Metrics','Model Comparison','Checkpoints']
const unavailable='Results Unavailable'
function Matrix({cm}){
 const ref=useRef()
 if(!Array.isArray(cm)||cm.length!==5||!cm.every(r=>r?.length===5&&r.every(Number.isFinite)))return <p>Confusion matrix · {unavailable}</p>
 const max=Math.max(1,...cm.flat())
 return <div ref={ref} className="graph scrollTable"><button onClick={()=>full(ref.current)}>Confusion matrix · fullscreen</button><table><thead><tr><th>Actual ↓ / predicted →</th>{classes.map(c=><th key={c}>{c}</th>)}</tr></thead><tbody>{cm.map((row,i)=><tr key={i}><th>{classes[i]}</th>{row.map((n,j)=><td key={j} title={classes[i]+' → '+classes[j]+': '+n} style={{background:'rgba(0,140,149,'+.55*n/max+')'}}>{n}</td>)}</tr>)}</tbody></table></div>
}
function Evaluation({id,data={}}){
 const series=type=>classes.map(name=>({name,points:data.classes?.[name]?.[type]||[]}))
 return <Box icon={ChartColumn} title={names[id]}>
 {fields[id].map(m=><Row key={m} name={pretty(m)}>{number(data[m])}</Row>)}
 {['resnet50','convnext'].includes(id)&&<>
 <Matrix cm={data.confusion}/>
 <div className="scrollTable"><table><thead><tr>{['Class','Precision','Recall','F1','AUC','Support'].map(x=><th key={x}>{x}</th>)}</tr></thead>
 <tbody>{classes.map(c=><tr key={c}><th>{c}</th>{['precision','recall','F1','AUC','support'].map(m=><td key={m}>{number(data.classes?.[c]?.[m])}</td>)}</tr>)}</tbody></table></div>
 <Chart title="ROC · true positive rate" xLabel="False positive rate" series={series('roc')}/>
 <Chart title="Precision-recall · precision" xLabel="Recall" series={series('pr')}/></>}
 </Box>
}
function Training({id,rows=[]}){
 const keys=[...new Set(rows.flatMap(r=>Object.keys(r).filter(k=>fields[id].includes(k)||k.startsWith('metrics/'))))]
 const series=keys=>keys.map(k=>({name:pretty(k),points:rows.map(r=>[r.epoch,r[k]])}))
 const seconds=rows.at(-1)?.duration_seconds
 return <Box icon={Timer} title={names[id]}>
 {!rows.length?<p>Training Pending</p>:<>
 <Row name="Last logged epoch">{rows.at(-1).epoch}</Row><Row name="Training duration">{Number.isFinite(seconds)?number(seconds)+' s':unavailable}</Row>
 <Chart title={id==='yolov8'?'Loss · sum of logged loss terms':'Training and validation loss'} xLabel="Epoch" series={series(['train','val'])}/>
 <Chart title="Epoch-wise performance" xLabel="Epoch" series={series(keys)}/></>}
 </Box>
}
function Compare({ev,filter}){
 const keys=Object.keys(fields).filter(k=>filter==='all'||filter===k)
 const phase=keys.filter(k=>k.startsWith('bbdm'))
 const classifiers=keys.filter(k=>['convnext','resnet50'].includes(k))
 const comparison=(group,metrics)=>metrics.map(m=><Chart key={m} title={pretty(m)} labels={group.map(k=>names[k])} bars series={[{name:pretty(m),points:group.map((k,i)=>[i,ev[k]?.[m]])}]}/>)
 return <div className="stack">
 {classifiers.length>0&&<Box title="ResNet50 versus ConvNeXt"><div className="chartgrid">{comparison(classifiers,fields.resnet50)}</div></Box>}
 {phase.length>0&&<Box title="BBDM phase comparison"><div className="chartgrid">{comparison(phase,fields.bbdm_ap)}</div>
 <h3>Real versus synthetic CT · matched test slices</h3>
 {phase.map(k=>{
 const pair=ev[k]?.comparison
 return pair?.real?.startsWith('data:image/png;base64,')&&pair?.synthetic?.startsWith('data:image/png;base64,')?<div key={k} className="figures">{['real','synthetic'].map(src=><figure key={src}><img width="256" alt={src+' '+names[k]} src={pair[src]}/><figcaption>{names[k]} · {src}</figcaption></figure>)}</div>:<Row name={names[k]} key={k}>{unavailable}</Row>
 })}</Box>}
 <Box title="NCCT-only versus synthetic and real multi-phase">
 <p>Only matched input experiments are shown. Single-run metrics are not substituted.</p>
 {keys.filter(k=>!k.startsWith('bbdm')).map(k=>{
 const conditions=['ncct','synthetic','real'],inputs=ev[k]?.inputs
 return <div key={k}><h3>{names[k]}</h3>{inputs?<div className="chartgrid">{fields[k].map(m=><Chart key={m} bars title={pretty(m)} labels={['NCCT-only','Synthetic','Real']} series={[{name:pretty(m),points:conditions.map((a,i)=>[i,inputs[a]?.[m]])}]}/>)}</div>:<p>{unavailable}</p>}</div>
 })}</Box></div>
}
export default function Performance({models,evaluation}){
 const [tab,set]=useState(0),[filter,F]=useState('all'),[data,D]=useState({}),[error,E]=useState('')
 useEffect(()=>{const ctl=new AbortController()
  fetch('/study/performance',{signal:ctl.signal}).then(x=>{if(!x.ok)throw Error();return x.json()}).then(d=>{D(d);E('')}).catch(()=>{if(!ctl.signal.aborted)E('Training log index unavailable')})
  return ()=>ctl.abort()
 },[evaluation])
 const keys=Object.keys(names).filter(k=>filter==='all'||k===filter)
 return <div className="stack"><section className="performanceNav"><div className="switch">{tabs.map((v,i)=><button key={v} className={tab===i?'active':''} aria-pressed={tab===i} onClick={()=>set(i)}>{v}</button>)}</div>
 <select aria-label="Filter model" value={filter} onChange={e=>F(e.target.value)}><option value="all">All models</option>{Object.entries(names).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></section>
 {(error||data.warnings?.length>0)&&<p>{error||data.warnings.join(' · ')}</p>}
 {tab===0&&<><Box title="AI architecture"><p>NCCT → preprocessing → latent BBDM → AP, PVP and DP → YOLOv8 → U-Net → ResNet50 or ConvNeXt → Grad-CAM → report</p></Box>
 <Box title="Model readiness">{keys.map(k=><Row key={k} name={names[k]}>{models[k]?.present&&!models[k]?.error?'Ready':data.logs?.[k]?.length?'Checkpoint unavailable':'Training Pending'}</Row>)}</Box>
 </>}
 {tab===1&&<div className="chartgrid">{keys.map(k=><Training id={k} key={k} rows={data.logs?.[k]}/>)}</div>}
 {tab===2&&<div className="chartgrid">{keys.map(k=><Evaluation key={k} id={k} data={evaluation[k]}/>)}</div>}
 {tab===3&&<Compare filter={filter} ev={evaluation}/>}
 {tab===4&&<div className="catalog">{Object.entries(models).filter(([k])=>filter==='all'||k===filter).map(([k,m])=><Box key={k} icon={Boxes} title={m.architecture}><Row name={m.device}>{m.error?'Unavailable':'Ready'}</Row><p>{m.path} · {m.present?'Present':'Missing'}</p><small>{m.format} {m.preprocessing}</small><small>{m.channels&&m.channels+' channels'} {m.version&&' · v'+m.version}</small>{data.checkpoints?.[k]&&<p>{number(data.checkpoints[k].bytes/1e6)} MB · {new Date(data.checkpoints[k].date).toLocaleString()}</p>}{m.error&&<p>{m.error}</p>}</Box>)}</div>}
 </div>
}