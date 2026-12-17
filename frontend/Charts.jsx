import React,{useRef,useState} from 'react'
import {Maximize2} from 'lucide-react'
import {full} from './common'
const palette=['#008c95','#e5484d','#9271db','#cf8726','#4d94d8']
export const number=v=>Number.isFinite(v)?Number(v.toFixed(5)).toLocaleString('en',{maximumFractionDigits:5}):'Results Unavailable'
export function Chart({title,xLabel='',series=[],bars,labels=[],unit=''}){
 const ref=useRef(),[hover,H]=useState(null),[hidden,hide]=useState([])
 const sets=series.map((s,i)=>({...s,color:s.color||palette[i%palette.length],points:s.points.filter(p=>p.every(Number.isFinite))})).filter(s=>s.points.length)
 const pts=sets.flatMap(s=>s.points)
 if(!pts.length)return <div className="emptyChart"><b>{title}</b><small>Results Unavailable</small></div>
 const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]),left=Math.min(...xs),right=Math.max(...xs),low=Math.min(0,...ys),high=Math.max(0,...ys),dx=bars?400/(right-left+1):400/Math.max(1e-10,right-left)
 const x=v=>left===right?258:58+dx*(v-left+(bars?.5:0)),y=v=>170-145*(v-low)/(high-low||1)
 const fmtX=v=>labels[v]??number(v)
 return <div className="graph" ref={ref}><div className="bar"><b>{title}</b><button title="Fullscreen graph" onClick={()=>full(ref.current)}><Maximize2/></button></div>
 <svg viewBox="0 0 480 210" role="img" aria-label={title} onMouseLeave={()=>H(null)} onMouseMove={e=>{
   const svg=e.currentTarget,pt=svg.createSVGPoint();pt.x=e.clientX;pt.y=e.clientY
   const mouse=pt.matrixTransform(svg.getScreenCTM().inverse())
   let best=Infinity,nearest=null
   for(const s of sets)if(!hidden.includes(s.name))for(const [a,b] of s.points){
     const dist=(x(a)-mouse.x)**2+(y(b)-mouse.y)**2
     if(dist<best){best=dist;nearest=[a,b,s]}
   }
   H(nearest)
 }}>
 {[0,.5,1].map(f=><g key={f}><path d={'M58 '+(170-145*f)+'h400'} stroke="var(--line)"/><text textAnchor="end" x="54" y={174-145*f}>{number(low+(high-low)*f)}</text></g>)}
 {(labels.length?labels.map((_,i)=>i).filter(i=>i%Math.ceil(labels.length/7)===0):[...new Set([left,right])]).map(i=><text key={i} x={x(i)} y="186" textAnchor="middle">{fmtX(i)}</text>)}
 <text x="260" y="206" textAnchor="middle">{xLabel}</text>
 {sets.map(s=>hidden.includes(s.name)?null:bars?s.points.map(([a,b],i)=><rect key={i} x={x(a)-dx*.34} width={dx*.68} y={Math.min(y(b),y(0))} height={Math.abs(y(b)-y(0))} rx="3" fill={s.color}><title>{fmtX(a)} · {number(b)} {unit}</title></rect>):<g key={s.name}><polyline fill="none" stroke={s.color} strokeWidth="2.2" points={s.points.map(([a,b])=>x(a)+','+y(b)).join(' ')}/>{s.points.length<80&&s.points.map(([a,b],i)=><circle key={i} cx={x(a)} cy={y(b)} r="3" fill={s.color}/>)}</g>)}
 {hover&&<circle cx={x(hover[0])} cy={y(hover[1])} r="5" fill={hover[2].color} stroke="white"/>}</svg>
 {hover&&<output>{hover[2].name} · {fmtX(hover[0])} → {number(hover[1])} {unit}</output>}
 <div className="legend">{sets.map(s=><button key={s.name} aria-pressed={!hidden.includes(s.name)} onClick={()=>{H(null);hide(hidden.includes(s.name)?hidden.filter(a=>a!==s.name):[...hidden,s.name])}}><i style={{background:s.color}}/>{s.name}</button>)}</div></div>
}
