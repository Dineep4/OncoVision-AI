import React,{useState as use,useRef,useEffect} from 'react'
import {ZoomIn,ZoomOut,Maximize,RotateCcw,Move,SlidersHorizontal,Grid2X2,ChevronLeft,ChevronRight,Scan,Layers,Flame} from 'lucide-react'
import {img,phases,names,Overlay,full} from './common'
import {Cine} from './Cine'
const initial={zoom:1,x:0,y:0,brightness:100,contrast:100,width:400,level:50,opacity:42}
export default function Viewer({c,r,z,slice,available,phase,change,display,clf,busy,positive}){
 const [frame,cache]=use(null)
 const urls=frame?.z===z?frame.urls:null
 function present(i,f){cache(i===null?null:{z:i,urls:f.urls});if(i!==null)display(i,f)}
 const [v,V]=use(initial),[multi,M]=use(false),[axis,A]=use('axial'),[reformat,I]=use(0),[tools,T]=use(false),[mask,K]=use(true),[boxes,B]=use(true),[cam,H]=use(false),[error,E]=use(false),[pending,commit]=use({index:0,w:400,l:50})
 const holder=useRef(),drag=useRef()
 const axial=axis==='axial',dim=axial?2:axis==='coronal'?1:0,n=c.shape[dim],index=axial?z:reformat
 const update=o=>V(prev=>({...prev,...o}))
 const move=i=>axial?slice(i):I(i)
 function view(a){A(a);M(false);I(Math.floor(c.shape[a==='coronal'?1:0]/2));if(a!=='axial'&&c.source==='Upload')change('nc')}
 function select(k){if(!axial&&c.source==='Upload')view('axial');change(k);M(false)}
 function reset(){V(initial);view('axial');slice(Math.floor(c.shape[2]/2))}
 useEffect(()=>{E(false)},[index,axis,phase,v.width,v.level])
 function button(Icon,label,fn,on=false,disabled=false){return <button type="button" className={'icon '+(on?'on':'')} aria-label={label} title={label} onClick={fn} disabled={disabled}><Icon/></button>}
 useEffect(()=>{
   if(axial)return
   const t=setTimeout(()=>commit({index,w:v.width,l:v.level}),100)
   return ()=>clearTimeout(t)
 },[axial,index,v.width,v.level])
 function panel(k){
 const url=axial?(urls?.[k]||img(c,k,z,v.width,v.level)):'/study/plane?'+new URLSearchParams({id:c.id,axis,index:Math.min(n-1,pending.index),phase:k,ww:pending.w,wl:pending.l})
 const ratio=c.shape[dim===0?1:0]*c.spacing[dim===0?1:0]/(c.shape[dim===2?1:2]*c.spacing[dim===2?1:2])
 return <div key={k} className="viewport"><div className="pixels" style={{'--ratio':ratio,transform:'translate('+v.x+'px,'+v.y+'px) scale('+v.zoom+')'}}>
 <img draggable="false" alt={phases[k]+' '+axis} style={{filter:'brightness('+v.brightness+'%) contrast('+v.contrast+'%)'}} src={url} onError={()=>E(true)}/>
 {axial&&<Overlay {...{c,z,r,mask,boxes,cam,urls,opacity:v.opacity/100}}/>}</div>
 <small>{phases[k]} · {c.source==='Upload'?(k==='nc'?'Original':'Synthetic'):c.source}</small></div>}
 return <div ref={holder} className="viewer">
 <div className="viewbar"><div className="seg">{['axial','coronal','sagittal'].map(a=><button disabled={c.id==='phantom'&&a!=='axial'} className={axis===a&&!multi?'chosen':''} key={a} onClick={()=>view(a)}>{a}</button>)}</div>
 {button(Grid2X2,'Compare available phases',()=>{A('axial');M(!multi)},multi,available.length<2)}
 <select aria-label="CT phase" value={phase} onChange={e=>select(e.target.value)}>{available.map(k=><option key={k} value={k}>{phases[k]} · {names[k]}</option>)}</select></div>
 <div className="imagezone">
 <div className="rail">{button(Move,'Drag image to pan',()=>update({x:0,y:0}),true)}{button(ZoomIn,'Zoom in',()=>update({zoom:Math.min(4,v.zoom+.25)}))}{button(ZoomOut,'Zoom out',()=>update({zoom:Math.max(.5,v.zoom-.25)}))}{button(SlidersHorizontal,'Window and display controls',()=>T(!tools),tools)}{button(RotateCcw,'Reset',reset)}{button(Maximize,'Fullscreen',()=>full(holder.current))}</div>
 <div className={'stage '+(multi?'quad':'')} onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);drag.current=[e.clientX-v.x,e.clientY-v.y]}} onPointerMove={e=>{if(drag.current)update({x:e.clientX-drag.current[0],y:e.clientY-drag.current[1]})}} onLostPointerCapture={()=>drag.current=null}>
 {(multi?available:[phase]).map(panel)}</div>
 <span className="hud">W {v.width} &nbsp; L {v.level}</span><span className="hud right">{Math.round(v.zoom*100)}% &nbsp; {index+1} / {n}</span>
 {error&&<span className="image-error">Slice unavailable</span>}
 {tools&&<div className="adjust">{[['width',1,3000,'Window width (HU)'],['level',-1000,1500,'Level (HU)'],['brightness',10,200],['contrast',10,200],['opacity',0,100]].map(([key,min,max,label])=><label key={key}>{label||key} <b>{v[key]}</b><input type="range" min={min} max={max} value={v[key]} onChange={e=>update({[key]:+e.target.value})}/></label>)}<button onClick={()=>T(false)}>Done</button></div>}
 </div>
 <div className="slice">{button(ChevronLeft,'Previous slice',()=>move(index-1),false,!index)}<input type="range" aria-label="Slice" value={index} min="0" max={n-1} onChange={e=>move(+e.target.value)}/>{button(ChevronRight,'Next slice',()=>move(index+1),false,index>=n-1)}<b>{index+1} / {n}</b></div>
 <Cine {...{c,z,slice,axial,clf,positive,busy}} display={present} width={v.width} level={v.level}/>
 <div className="thumbs">{Object.keys(phases).map(k=><button key={k} className={!multi&&phase===k?'selected':''} disabled={!available.includes(k)} onClick={()=>select(k)}>{available.includes(k)?<img alt="" src={urls?.[k]||img(c,k,z)}/>:<span>Unavailable</span>}{phases[k]}</button>)}</div>
 <div className="toggles"><button disabled={!axial||!r.boxes} className={boxes&&axial?'on':''} onClick={()=>B(!boxes)}><Scan/>Boxes</button><button disabled={!axial||!r.mask} className={mask&&axial?'on':''} onClick={()=>K(!mask)}><Layers/>Mask</button>{r.gradcam&&<button disabled={!axial} className={cam?'on':''} onClick={()=>H(!cam)}><Flame/>Grad-CAM</button>}<small>{axial?'Drag to pan':'Reformat · image only'}</small></div>
 </div>
}