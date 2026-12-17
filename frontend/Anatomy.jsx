import React,{useMemo,useEffect,useState,useRef} from 'react'
import {Canvas,useFrame} from '@react-three/fiber'
import {OrbitControls} from '@react-three/drei/core/OrbitControls.js'
import * as THREE from 'three'
import {Camera,RotateCcw,Maximize,ArrowLeft,Box as Cube,Scan} from 'lucide-react'
import {Box,Row,fmt,img,full,Overlay} from './common'

import {mm} from './Analytics'

// Two short Taubin passes on a copy, capped at 0.35 mm. Never used in measurements.
export function smooth(pos,idx){
 const output=pos.slice()
 if(pos.length<150)return output
 const sums=new Float32Array(output.length),degree=new Uint32Array(pos.length/3)
 for(const factor of [.35,-.32]){
  sums.fill(0);degree.fill(0)
  for(let i=0;i<idx.length;i+=3){
   for(let k=0;k<3;k++){
    const a=idx[i+k],b=idx[i+(k+1)%3],c=idx[i+(k+2)%3]
    degree[a]+=2
    for(let j=0;j<3;j++)sums[3*a+j]+=output[3*b+j]+output[3*c+j]
   }
  }
  for(let i=0;i<output.length;i++)if(degree[Math.floor(i/3)])output[i]+=factor*(sums[i]/degree[Math.floor(i/3)]-output[i])
 }
 for(let i=0;i<pos.length;i+=3){
  const norm=Math.hypot(output[i]-pos[i],output[i+1]-pos[i+1],output[i+2]-pos[i+2])
  if(norm>.35)for(let j=i;j<i+3;j++)output[j]=pos[j]+(output[j]-pos[j])*.35/norm
 }
 return output
}
export function decode(buffer){
 const end=new Uint8Array(buffer).indexOf(10)
 if(end<0||(end+1)%4)throw Error('Invalid surface cache')
 const parts=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,0,end)))
 let offset=end+1
 for(const p of parts){
   p.pos=new Float32Array(buffer,offset,p.positions);offset+=p.positions*4
   p.idx=new Uint32Array(buffer,offset,p.indices);offset+=p.indices*4
 }
 if(offset!==buffer.byteLength||parts.length<2)throw Error('Incomplete reconstruction')
 return parts
}
function Surface({p,liver,selected,mode,alpha,planes,onClick}){
 const geometry=useMemo(()=>{
   const g=new THREE.BufferGeometry()
   g.setAttribute('position',new THREE.BufferAttribute(smooth(p.pos,p.idx),3))
   g.setIndex(new THREE.BufferAttribute(p.idx,1))
   g.computeVertexNormals()
   return g
 },[p])
 useEffect(()=>()=>geometry.dispose(),[geometry])
 return <mesh geometry={geometry} castShadow receiveShadow onClick={liver?undefined:onClick} renderOrder={liver?2:1}>
 <meshStandardMaterial color={liver?'#973f31':selected?'#ff6151':'#e5484d'} emissive={!liver?'#771218':'#180702'} emissiveIntensity={selected ? .65 : .08} roughness={liver ? .52 : .42} metalness={0} transparent={liver&&alpha<1} opacity={liver?alpha:1} depthWrite={!liver||alpha===1} wireframe={mode==='Wireframe'&&liver} side={THREE.DoubleSide} clippingPlanes={planes}/>
 </mesh>
}
function CapturePreview({snap}){
 const requested=useRef(false),frame=useRef()
 useFrame(()=>{
   if(!requested.current){
     requested.current=true
     frame.current=requestAnimationFrame(()=>snap())
   }
 })
 useEffect(()=>()=>cancelAnimationFrame(frame.current),[])
 return null
}
export default function Anatomy({preview=false,c,z,slice,r,measurements:d,issue,back,capture,loaded,failed}){
 const [parts,set]=useState(null),[error,E]=useState(''),[alpha,A]=useState(36),[mode,M]=useState('Transparent'),[liver,L]=useState(true),[tumor,T]=useState(true),[selected,S]=useState(0),[clip,C]=useState(false),[saved,save]=useState(false)
 const controls=useRef(),holder=useRef(),gl=useRef()
 useEffect(()=>{
   failed(false)
   const abort=new AbortController()
   fetch('/study/mesh?id='+c.id,{method:'POST',headers:{'X-OncoVision':'selected'},signal:abort.signal}).then(async res=>{
    if(!res.ok)throw Error((await res.json()).detail)
    const data=decode(await res.arrayBuffer())
    if(!abort.signal.aborted){set(data);loaded()}
   }).catch(e=>{if(!abort.signal.aborted){failed(true);E(e.message)}})
   return ()=>abort.abort()
 },[c.id])
 const matrix=useMemo(()=>new THREE.Matrix4().set(...c.affine.flat()),[c])
 const center=new THREE.Vector3(...c.shape.map(v=>(v-1)/2)).applyMatrix4(matrix)
 const cut=new THREE.Vector3(0,0,z).applyMatrix4(matrix).sub(center)
 const normal=new THREE.Vector3(0,0,-1).applyMatrix3(new THREE.Matrix3().getNormalMatrix(matrix)).normalize()
 const rot=new THREE.Matrix4().makeRotationX(-Math.PI/2)
 const planes=clip?[new THREE.Plane().setFromNormalAndCoplanarPoint(normal,cut).applyMatrix4(rot)]:[]
 const size=Math.max(...c.shape.map((v,i)=>v*c.spacing[i]))

 function pick(p,event){
   S(p.id)
   let target=Math.round((p.lo[2]+p.hi[2])/2)
   if(event){
     event.stopPropagation()
     target=Math.round(event.point.clone().applyMatrix4(rot.clone().invert()).add(center).applyMatrix4(matrix.clone().invert()).z)
   }
   slice(Math.min(p.hi[2],Math.max(p.lo[2],target)))
 }
 function snap(){
   if(!gl.current)return
   capture({url:gl.current.domElement.toDataURL('image/png'),z,mode,clip,liver,tumor,alpha});save(true)
 }
 const scene=parts&&(<Canvas frameloop="demand" shadows dpr={preview?1.4:[1,1.35]} camera={{position:[0,size*.34,size*1.5],near:.5,far:size*12,fov:40}} gl={{antialias:true,preserveDrawingBuffer:true}} onCreated={({gl:renderer})=>{gl.current=renderer;renderer.localClippingEnabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap}}>
 <color attach="background" args={['#07151f']}/>
 <hemisphereLight intensity={1.15} color="#fff6ea" groundColor="#adbdce"/>
 <directionalLight castShadow position={[200,350,240]} intensity={2.5} shadow-mapSize={[1024,1024]} shadow-camera-left={-size} shadow-camera-right={size} shadow-camera-top={size} shadow-camera-bottom={-size} shadow-camera-far={1500} shadow-normalBias={.45}/>
 <directionalLight position={[-125,75,-180]} intensity={1.45} color="#c5deff"/>
 <directionalLight position={[-200,20,180]} intensity={.55} color="#ffdfcd"/>
 <group rotation={[-Math.PI/2,0,0]}><group position={center.clone().negate()}>
 {parts.map((p,i)=>(i?tumor:liver)&&<Surface key={i} p={p} liver={!i} selected={selected===i&&i>0} mode={mode} alpha={alpha/100} planes={planes} onClick={event=>pick(p,event)}/>)}
 </group></group>
 {preview?<CapturePreview snap={snap}/>:<OrbitControls ref={controls} makeDefault enableDamping={false} minDistance={size*.2} maxDistance={size*5}/>}
 </Canvas>)
 if(preview)return <div className="reportRender">{error||scene||'Preparing 3D reconstruction…'}</div>
 return <div ref={holder} className="anatomy">
 <div className="bar"><button onClick={back}><ArrowLeft/>CT workspace</button><h2>3D liver reconstruction</h2><button className="primary" onClick={snap} disabled={!parts}><Camera/>{saved?'Update report snapshot':'Capture for report'}</button></div>
 <div className="anatomy-grid"><div className="scene">
 {error?<p role="alert">{error}</p>:!parts?<p>Building selected mask surfaces…</p>:scene}
 <div className="scene-buttons"><button onClick={()=>controls.current?.reset()}><RotateCcw/>Reset camera</button><button title="Fullscreen" onClick={()=>full(holder.current)}><Maximize/></button></div>
 <small>Drag to rotate · Scroll to zoom · Right drag to pan · Select a red region</small></div>
 <div className="stack"><Box icon={Cube} title="Surface controls"><select value={mode} onChange={e=>{M(e.target.value);A(e.target.value==='Transparent'?36:100)}}>{['Realistic','Transparent','Wireframe'].map(x=><option key={x}>{x}</option>)}</select>
 <label>Liver opacity · {alpha}%<input type="range" min="0" max="100" value={alpha} onChange={e=>A(+e.target.value)}/></label>
 {[[liver,L,'Liver'],[tumor,T,'Tumor regions'],[clip,C,'Clip at CT slice']].map(([v,fn,name])=><label key={name}><input type="checkbox" checked={v} onChange={()=>fn(!v)}/>{name}</label>)}
 {parts&&<>{d?<><small>{d.source}</small><Row name="Liver">{fmt(d.liver)}</Row><Row name="Tumor total">{fmt(d.tumor)}</Row><Row name="Max diameter">{mm(d.diameter)}</Row></>:<p>{issue||'Checking masks…'}</p>}
 <select aria-label="Choose region" value={selected} onChange={e=>+e.target.value?pick(parts[+e.target.value]):S(0)}><option value="0">Select tumor region</option>{parts.slice(1).map(p=><option key={p.id} value={p.id}>Region {p.id}</option>)}</select></>}</Box>
 <Box icon={Scan} title={'Aligned CT · slice '+(z+1)}><div className="linked"><img alt="Linked axial CT" src={img(c,c.source==='Upload'?'nc':'pvp',z)}/><Overlay c={c} z={z} r={r} mask/></div><input aria-label="Linked slice" type="range" min="0" max={c.shape[2]-1} value={z} onChange={e=>slice(+e.target.value)}/></Box></div></div>
 <p>{c.source==='Upload'?'Predicted masks':'Dataset reference annotations'} · Colors and lighting are rendering choices, not actual tissue appearance.</p></div>
}