import React,{useState,useEffect,useRef} from 'react'
import {Download,Box,Expand,Maximize,X,Save} from 'lucide-react'
import {full,title,disclaimer,Overlay,img,diagnoses,phases} from './common'

import './report.css'
import {measurementRows} from './Analytics'

function load(src){
 return new Promise((resolve,reject)=>{
   const im=new Image()
   im.onload=()=>resolve(im)
   im.onerror=()=>reject(Error('An image could not be loaded. Retry the export.'))
   im.src=src
 })
}
async function raster(src,{mask,boxes,cam}={}){
 const im=await load(src),canvas=document.createElement('canvas')
 const w=canvas.width=im.naturalWidth,h=canvas.height=im.naturalHeight
 const ctx=canvas.getContext('2d')
 if(mask){
   ctx.drawImage(await load(mask),0,0,w,h)
   const map=ctx.getImageData(0,0,w,h)
   ctx.drawImage(im,0,0)
   const image=ctx.getImageData(0,0,w,h)
   for(let i=0;i<map.data.length;i+=4)if(map.data[i]){
     if(i<4*w||i>=map.data.length-4*w||i%(4*w)===0||i%(4*w)===4*w-4||
         !map.data[i-4]||!map.data[i+4]||!map.data[i-4*w]||!map.data[i+4*w]){
       image.data.set([255,65,64,255],i);continue
     }
     image.data[i]=image.data[i]*.55+110
     image.data[i+1]*=.55;image.data[i+2]*=.55
   }
   ctx.putImageData(image,0,0)
 }else ctx.drawImage(im,0,0)
 if(cam){ctx.globalAlpha=.46;ctx.drawImage(await load(cam),0,0,w,h);ctx.globalAlpha=1}
 ctx.strokeStyle='#e5484d';ctx.lineWidth=Math.max(2,w/220)
 for(const [x,y,width,height] of boxes||[])ctx.strokeRect(x,y,width,height)
 return canvas
}
export const education={
 HCC:'A primary liver cancer originating from liver cells called hepatocytes.',
 ICC:'A cancer originating from bile ducts located within the liver.',
 CRLM:'Cancer that originates in the colon or rectum and spreads to the liver.',
 BCLM:'Cancer that originates in breast tissue and spreads to the liver.',
 HH:'A benign, non-cancerous liver lesion composed of blood vessels.'
}
const phaseNames={nc:'Non-Contrast CT',ap:'Arterial Phase',pvp:'Portal Venous Phase',dp:'Delayed Phase'}
const explanation='Grad-CAM highlights regions that influenced classification. It cannot establish tumor boundaries or confirm a diagnosis.'
function Picture({entry:a,c,z,r}){
 const target=useRef()
 const [failed,set]=useState(false)
 useEffect(()=>{
  if(!a.mask&&!a.cam)return
  let active=true
  raster(a.src,a).then(canvas=>{if(active)target.current.replaceChildren(canvas)}).catch(()=>{if(active)set(true)})
  return ()=>{active=false}
 },[a.src,a.mask,a.cam])
 if(failed)return <span>Image unavailable</span>
 return <div className="figure" ref={target} style={{'--ratio':c.shape[0]/c.shape[1]}}>
 {!a.mask&&!a.cam&&<><img alt={a.caption} src={a.src} onError={()=>set(true)}/><Overlay c={c} z={z} r={r} boxes={a.boxes}/></>}
 </div>
}
function storageKey(c){return JSON.stringify(['oncovision.review.v1',c.patient,c.id,c.source])}
function readNote(key){try{return localStorage.getItem(key)||''}catch{return ''}}
export default function Report({c,z,r,available,shot,measurements,issue,can3,canMeasure,explore,done,clf,preview,fallback,selecting,ready=true,reportSlice,setReportSlice}){
 const [busy,set]=useState(false),[error,E]=useState(''),[date]=useState(()=>new Date().toLocaleDateString('en-GB'))
 const [zoom,open]=useState(null),dialog=useRef()
 const [skipPreview,skip]=useState(false)
 useEffect(()=>{
   if(!preview)return
   const timer=setTimeout(()=>skip(true),30000)
   return ()=>clearTimeout(timer)
 },[Boolean(preview)])
 const key=storageKey(c)
 const [note,edit]=useState(()=>readNote(key)),[message,notify]=useState('')
 function save(){
   try{if(note.trim())localStorage.setItem(key,note);else localStorage.removeItem(key)
    notify('Saved in this browser for this study.')}
   catch{notify('Unable to save locally. Export the PDF to keep your notes.')}
 }
 const ai=c.source==='Upload',phantom=c.id==='phantom',label=r.label||(!ai&&c.label)
 const type=ai?'AI Analysis':phantom?'Artificial phantom demonstration':'Reference Analysis'
 const provenance=ai?'Model predictions':phantom?'Artificial annotations':'Dataset reference annotations'
 const limitation=ai?'Synthetic contrast images and AI predictions may contain inaccuracies and require professional medical verification.':phantom?'This demonstration uses an artificial phantom.':'Findings come from existing dataset annotations.'
 const base=img(c,available.includes('pvp')?'pvp':'nc',z)
 const scans=Object.keys(phases).filter(k=>available.includes(k)).map(k=>({
  caption:phases[k]+' · '+phaseNames[k]+' · '+(phantom?'Phantom':ai?k==='nc'?'Original':'Synthetic':'Reference'),src:img(c,k,z)
 }))
 const original={caption:'Original NCCT',src:img(c,'nc',z)}
 const findings=[]
 if(r.boxes&&(ai||r.mask))findings.push({caption:'Tumor detection',src:base,boxes:r.boxes})
 const segmentation=ai&&measurements?'/study/reportMask?id='+c.id+'&z='+z:r.mask?img(c,'mask',z):null
 if(segmentation)findings.push({caption:'Tumor segmentation & contour',src:base,mask:segmentation})
 const snapshot=shot&&{caption:'3D liver reconstruction'+(shot.clip?' · clipped view':''),src:shot.url}
 const heat=ai&&r.gradcam&&img(c,clf,z)
 const cams=heat?[original,{caption:'Grad-CAM',src:heat},{caption:'Heatmap overlay',src:original.src,cam:heat}]:[]
 const cards=measurementRows(measurements)
 const diagnosis=[label,diagnoses[label]].filter(Boolean).join(' · ')||'Classification unavailable'
 const summary=[]
 if(education[label])summary.push((ai?'The model predicts ':phantom?'The demonstration label is ':'The dataset classifies this case as ')+diagnoses[label]+' ('+label+').')
 if(Number.isFinite(measurements?.tumor))summary.push((ai?'Predicted':'Annotated')+' tumor volume is '+cards[1][1]+(Number.isFinite(measurements.diameter)?', with a maximum measured diameter of '+cards[2][1]:'')+'.')
 if(findings.length&&r.boxes)summary.push('Slice '+(z+1)+' shows '+r.boxes.length+(ai?' predicted':' mask-derived')+' bounding box'+(r.boxes.length===1?'':'es')+'.')
 if(segmentation)summary.push((ai?'Predicted':'Reference')+' segmentation is displayed for this slice.')
 const confidence=ai?r.probabilities?.[label]:null
 if(Number.isFinite(confidence))summary.push('Classifier probability: '+(confidence*100).toFixed(1)+'%.')
 if(ai&&r.boxes?.some(b=>Number.isFinite(b[4])))summary.push('Highest detection confidence: '+(100*Math.max(...r.boxes.map(b=>b[4]).filter(Number.isFinite))).toFixed(1)+'%.')
 if(shot)summary.push('A 3D reconstruction is available for anatomical review.')
 if(!summary.length)summary.push('No findings available for this slice.')
 const text=summary.join(' ')
 const peak=measurements?.peakSlice??fallback?.peakSlice,regions=Object.entries(measurements?.regionSlices||{})
 const waiting=selecting||canMeasure&&!measurements&&!issue
 function gallery(entries,kind=''){
  return <div className={'reportImages '+kind}>{entries.map(a=><figure key={a.caption}>
   <button className="imageButton" aria-label={'Expand '+a.caption} onClick={()=>{open(a);dialog.current.showModal()}}>
    <Picture key={a.src} entry={a} {...{c,z,r}}/><Expand/>
   </button><figcaption>{a.caption}</figcaption></figure>)}</div>
 }
 async function pdf(){
  set(true);E('')
  try{
   const {jsPDF}=await import('jspdf')
   const doc=new jsPDF({unit:'pt',format:'a4',compress:true})
   doc.setProperties({title:'OncoVision AI · Liver Tumor Analysis'})
   const logo=await raster('/logo.svg')
   function header(){
     doc.addImage(logo,'PNG',32,26,32,32)
     doc.setTextColor('#082f38').setFont('helvetica','bold').setFontSize(17).text('OncoVision AI',74,41)
     doc.setFont('helvetica','normal').setFontSize(9).text('Beyond Imaging. Into Insight.',74,55)
     doc.setTextColor('#007781').text(type,562,43,{align:'right'})
     doc.setFontSize(12).setTextColor('#082f38').text(title,32,83)
     doc.setDrawColor('#cfdee3').line(32,96,562,96)
     doc.setFontSize(10).text('Patient ID   '+c.patient,32,116,{maxWidth:318})
     doc.text('Analysis date   '+date,562,116,{align:'right'})
     doc.setDrawColor('#cfdee3').line(32,790,562,790)
     doc.setFontSize(8).text(disclaimer,32,808,{maxWidth:525})
   }
   header()
   doc.setFontSize(14).setFont('helvetica','bold').text(diagnosis,32,149)
   cards.forEach(([name,value],i)=>{
    const x=32+i*180
    doc.setFillColor('#eff7f7').roundedRect(x,163,170,57,5,5,'F')
    doc.setFont('helvetica','normal').setFontSize(10).text(name,x+12,182)
    doc.setFont('helvetica','bold').setFontSize(15).setTextColor('#006b71').text(value,x+12,205)
   })
   async function panel(entry,x,y,width,height){
    const canvas=await raster(entry.src,entry)
    const scale=Math.min(width/canvas.width,height/canvas.height)
    const w=canvas.width*scale,h=canvas.height*scale
    doc.setFillColor('#07151f').rect(x,y,width,height,'F')
    doc.addImage(canvas,'PNG',x+(width-w)/2,y+(height-h)/2,w,h)
    doc.setFont('helvetica','normal').setFontSize(10).setTextColor('#082f38').text(entry.caption,x,y+15+height)
   }
   function heading(text,y){
    doc.setTextColor('#082f38').setFont('helvetica','bold').setFontSize(13).text(text,32,y)
   }
   heading('CT phase comparison   /   Slice '+(z+1),246)
   for(const [i,a] of scans.entries())await panel(a,32+i%2*270,258+Math.floor(i/2)*264,260,232)
   {
    doc.addPage();header()
    let y=151
    if(findings.length){
     heading(provenance+'   /   Slice '+(z+1),y)
     for(const [i,a] of findings.entries())await panel(a,32+i*270,y+12,260,246)
     y+=312
    }
    if(snapshot){
     const height=Math.min(358,748-y)
     await panel(snapshot,32,y,530,height)
     y+=height+48
    }
    if(cams.length){
     if(y+218>772){doc.addPage();header();y=151}
     for(const [i,a] of cams.entries())await panel(a,32+i*180,y,170,165)
     y+=201
     doc.setFontSize(9).text(explanation,32,y,{maxWidth:528})
     y+=38
    }
    const sections=[['Analysis findings',text],['Tumor description',education[label]],['Review notes · entered manually',note.trim()],['Research use only',limitation+' '+disclaimer]]
    for(const [name,body] of sections){
     if(!body)continue
     const lines=doc.setFont('helvetica','normal').setFontSize(11).splitTextToSize(body,522)
     if(y+Math.min(lines.length,5)*15+20>775){doc.addPage();header();y=151}
     heading(name,y);y+=21
     for(const line of lines){
      if(y>775){doc.addPage();header();heading(name+' (continued)',151);y=172}
      doc.setFont('helvetica','normal').setFontSize(11).text(line,32,y)
      y+=15
     }
     y+=20
    }
   }
   const count=doc.getNumberOfPages()
   for(let page=1;page<=count;page++){
    doc.setPage(page)
    doc.setFontSize(9).text(page+' / '+count,562,823,{align:'right'})
   }
   doc.save('OncoVision-AI-'+c.id.slice(0,8)+'-slice-'+(z+1)+'.pdf')
   done()
  }catch(e){E(e.message)}finally{set(false)}
 }
 return <div className="studyReport">
 <div className="reportHead"><div><span className="badge">{type}</span><h2>{diagnosis}</h2>
 <div>Patient ID <b>{c.patient}</b> · Analysis date <b>{date}</b></div></div>
 <button className="primary" disabled={busy||waiting||!ready||Boolean(preview&&!skipPreview)} onClick={pdf}><Download/>{busy?'Preparing PDF…':'Export PDF'}</button></div>
 {error&&<div role="alert">{error}</div>}
 <div className="reportTotals">{cards.map(([name,v])=><section key={name}>{name}<strong>{v}</strong></section>)}</div>
 <section><div className="reportHead"><h3>CT phase comparison</h3><b>Slice {z+1} / {c.shape[2]}</b></div>
 <div className="sliceChoice">
 <input type="range" aria-label="Report slice" min="0" max={c.shape[2]-1} value={z} onChange={e=>setReportSlice(+e.target.value)}/>
 {Number.isInteger(peak)&&<button onClick={()=>setReportSlice(null)}>Largest tumor area</button>}
 {regions.length>1&&<select aria-label="Representative tumor region" value="" onChange={e=>setReportSlice(+e.target.value)}><option value="" disabled>Choose region</option>{regions.map(([id,index])=><option key={id} value={index}>Region {id} · slice {index+1}</option>)}</select>}
 </div>
 <p>{waiting?'Checking tumor masks…':Number.isInteger(peak)?reportSlice==null?fallback?.partial?'Largest area among available predicted slices only.':'Automatically selected by largest tumor area.':'Manually selected slice.':'Automatic tumor-based selection unavailable. No verified tumor area for this study.'}</p>
 {ready?gallery(scans,'phases'):<p>Loading slice details…</p>}</section>
 <section><div className="reportHead"><h3>Detection and segmentation</h3><span className="badge">{provenance}</span></div>
 {ready&&findings.length?gallery([original,...findings]):<p>No imaging findings available for this slice.</p>}</section>
 <div className="reportReview">
 <section><div className="reportHead"><h3>3D liver reconstruction</h3>{can3&&<button onClick={explore}><Box/>Explore in 3D</button>}</div>
 {snapshot?gallery([snapshot],'reconstruction'):(!skipPreview&&preview)||<p>{can3?'Preview unavailable. Open the 3D workspace to capture a view.':'A reconstruction requires validated liver and tumor masks.'}</p>}</section>
 <section><h3>Analysis findings</h3><p>{ready?text:'Loading findings…'}</p>
 {education[label]&&<><h3>Tumor description</h3><p>{education[label]}</p></>}
 {ai&&<p>{limitation}</p>}</section></div>
 {ready&&heat&&<section><h3>Grad-CAM explainability</h3>{gallery(cams)}<p>{explanation}</p></section>}
 <section><h3>Review notes</h3><textarea aria-label="Review notes" placeholder="Add your own observations…" value={note} rows={4} onChange={e=>{edit(e.target.value);notify('Unsaved changes')}}/>
 <div className="reportHead"><span>{message||'Manual notes are stored in this browser. Current text is included in the PDF.'}</span><button onClick={save}><Save/>Save notes</button></div></section>
 <footer>{limitation} {disclaimer}</footer>
 <dialog ref={dialog} className="reportDialog" onClose={()=>open(null)}>
 {zoom&&<><div className="reportHead"><b>{zoom.caption}</b><button aria-label="Fullscreen" onClick={()=>full(dialog.current.querySelector('.zoomView'))}><Maximize/></button><button aria-label="Close preview" onClick={()=>dialog.current.close()}><X/></button></div>
 <div className="zoomView"><Picture entry={zoom} {...{c,z,r}}/></div></>}</dialog>
 </div>
}
