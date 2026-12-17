import React,{useEffect,useRef,useState} from 'react'
import {Play,Pause,ArrowLeft,ArrowRight,Repeat} from 'lucide-react'
import {img,phases} from './common'

export function nextSlice(z,count,reverse,loop,only){
 if(!only){
  const i=z+(reverse?-1:1)
  return i>=0&&i<count?i:loop?(reverse?count-1:0):undefined
 }
 return (reverse?only.findLast(i=>i<z):only.find(i=>i>z))??(loop?(reverse?only.at(-1):only[0]):undefined)
}

// A frame is presented only after all images and slice-specific metadata decode.
export function frameCache(c,clf,width,level){
 const entries=new Map()
 function release(item){
   item.control.abort()
   for(const url of Object.values(item.urls))URL.revokeObjectURL(url)
   item.images.length=0
 }
 function get(z){
   if(entries.has(z)){
     const item=entries.get(z)
     entries.delete(z);entries.set(z,item)
     return item.promise
   }
   const item={control:new AbortController(),urls:{},images:[]}
   const signal=item.control.signal
   const fetchOK=async url=>{
    const response=await fetch(url,{signal,cache:'no-store'})
    if(!response.ok)throw Error('Frame unavailable')
    return response
   }
   item.promise=(async()=>{
     const ai=c.source==='Upload'
     const data=await (await fetchOK('/api/cases/'+c.id+'/'+(ai?'outputs':'reference')+'?z='+z+'&clf='+clf)).json()
     const keys=Object.keys(phases).filter(k=>!ai||k==='nc'||data[k])
     if(data.mask)keys.push('mask')
     if(data.gradcam)keys.push(clf)
     await Promise.all(keys.map(async k=>{
       const blob=await (await fetchOK(img(c,k,z,width,level))).blob()
       signal.throwIfAborted()
       const picture=new Image()
       picture.src=item.urls[k]=URL.createObjectURL(blob)
       item.images.push(picture)
       await picture.decode()
     }))
     return {data,urls:item.urls}
   })()
   entries.set(z,item)
   if(entries.size>5){
     const first=entries.keys().next().value
     release(entries.get(first));entries.delete(first)
   }
   return item.promise
 }
 return {get,clear(){for(const item of entries.values())release(item);entries.clear()}}
}

export function Cine({c,z,slice,axial,clf,width,level,display,positive,busy}){
 const [play,P]=useState(false),[reverse,R]=useState(false),[fps,F]=useState(5),[loop,L]=useState(true),[only,O]=useState(false),[error,E]=useState('')
 const current=useRef(z),callback=useRef(display)
 current.current=z;callback.current=display
 const count=c.shape[2]
 useEffect(()=>{if(!axial||busy)P(false)},[axial,busy])
 useEffect(()=>{
   if(!axial||busy)return
   function key(e){
     if(e.target.closest?.('input,select,textarea,[contenteditable]')||e.ctrlKey||e.metaKey||e.altKey)return
     if(e.code==='Space')P(a=>!a)
     else if(e.code==='KeyR')R(a=>!a)
     else if(e.code==='KeyL')L(a=>!a)
     else if(['ArrowLeft','ArrowRight'].includes(e.code)){
       P(false)
       const next=nextSlice(current.current,count,e.code==='ArrowLeft',false,only?positive:null)
       if(next!=null)slice(next)
     }else return
     e.preventDefault()
   }
   window.addEventListener('keydown',key)
   return ()=>window.removeEventListener('keydown',key)
 },[axial,busy,only,positive,count,slice])
 useEffect(()=>{
   if(!play||!axial||busy)return
   const cache=frameCache(c,clf,width,level),advance=i=>nextSlice(i,count,reverse,loop,only?positive:null)
   let timer,cancelled=false
   E('')
   async function tick(){
     const start=performance.now(),origin=current.current,next=advance(origin)
     if(next==null||next===origin){P(false);return}
     try{
       const ready=cache.get(next)
       let ahead=advance(next)
       for(let i=0;i<2&&ahead!=null&&ahead!==next;i++){
         cache.get(ahead).catch(()=>{})
         ahead=advance(ahead)
       }
       const frame=await ready
       if(cancelled)return
       if(current.current===origin){current.current=next;callback.current(next,frame)}
       timer=setTimeout(tick,Math.max(0,1000/fps-(performance.now()-start)))
     }catch{if(!cancelled){E('Playback paused. A slice failed to load.');P(false)}}
   }
   tick()
   function stop(){if(document.hidden)P(false)}
   document.addEventListener('visibilitychange',stop)
   return ()=>{cancelled=true;clearTimeout(timer);callback.current(null);cache.clear();document.removeEventListener('visibilitychange',stop)}
 },[play,c,clf,axial,busy,width,level,reverse,fps,loop,only,positive])
 return <div className="cine" title="Space: play/pause · R: reverse · L: loop · Left/right: step">
 <button disabled={!axial} aria-label={play?'Pause cine':'Play cine'} className={play?'on':''} onClick={()=>P(!play)}>{play?<Pause/>:<Play/>}Cine</button>
 <button disabled={!axial} aria-label="Reverse playback" aria-pressed={reverse} onClick={()=>R(!reverse)}>{reverse?<ArrowLeft/>:<ArrowRight/>}</button>
 <label><input type="range" min="1" max="30" value={fps} aria-label="Slices per second" onChange={e=>F(+e.target.value)}/>{fps} fps</label>
 <button className={loop?'on':''} aria-label="Loop playback" aria-pressed={loop} onClick={()=>L(!loop)}><Repeat/></button>
 <label><input type="checkbox" checked={only} disabled={!positive?.length||!axial} onChange={e=>O(e.target.checked)}/>Tumor only</label>
 <small>{error||(!axial?'Cine is axial only':'Space · play/pause   R · reverse   L · loop   ← → · step')}</small></div>
}