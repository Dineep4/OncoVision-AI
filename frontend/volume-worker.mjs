import {workerData,parentPort} from 'node:worker_threads'
import fs from 'node:fs'
import {reconstruct} from './geometry.mjs'
import {deflateSync,crc32} from 'node:zlib'
const {folder,study,action,phase,axis,index,ww,wl,cache,predicted}=workerData
const [w,h,d]=study.shape,wh=w*h
function volume(name,fn){
 const fd=fs.openSync(folder+'/'+name+'.nii','r')
 try{
   const b=Buffer.alloc(352)
   fs.readSync(fd,b,0,352,0)
   const type={2:Uint8Array,4:Int16Array,8:Int32Array,16:Float32Array,64:Float64Array,256:Int8Array,512:Uint16Array,768:Uint32Array}[b.readInt16LE(70)]
   if(!type||b.readInt32LE(0)!==348||study.shape.some((v,i)=>v!==b.readInt16LE(42+i*2)))throw Error('Unsupported NIfTI grid')
   if(action!=='plane'){
     if(!b.readInt16LE(254)||study.affine.slice(0,3).flat().some((v,i)=>Math.abs(b.readFloatLE(280+4*i)-v)>.001))throw Error('Inconsistent mask orientation')
   }
   const off=b.readFloatLE(108),bytes=type.BYTES_PER_ELEMENT
   function read(start,n){
     const buf=Buffer.allocUnsafe(n*bytes)
     if(fs.readSync(fd,buf,0,buf.length,off+start*bytes)!==buf.length)throw Error('Incomplete volume')
     return new type(buf.buffer,buf.byteOffset,n)
   }
   return fn(read,b.readFloatLE(112)||1,b.readFloatLE(116)||0)
 }finally{fs.closeSync(fd)}
}
function png(width,height,pixels){
 function chunk(name,data){
   const out=Buffer.alloc(12+data.length);out.writeUInt32BE(data.length);out.write(name,4);data.copy(out,8)
   out.writeUInt32BE(crc32(out.subarray(4,-4)),out.length-4);return out
 }
 const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8
 return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))])
}
if(action==='peak'){
 // Single-plane inference saves boolean NumPy arrays. Scan only completed files.
 let peakSlice=null,max=0
 function count(row,z,slope=1,offset=0){
  let area=0
  for(let i=0;i<wh;i++)if(row[i]*slope+offset>0)area++
  if(area>max){peakSlice=z;max=area}
 }
 if(predicted){
  for(let z=0;z<d;z++){
   const name=folder+'/'+z+'_mask.npy'
   if(!fs.existsSync(name)||fs.statSync(name).size>wh+4096)continue
   const b=fs.readFileSync(name)
   if(b[0]!==147||b.toString('ascii',1,6)!=='NUMPY'||b[6]!==1)continue
   const start=10+b.readUInt16LE(8),head=b.toString('ascii',10,start)
   if(b.length-start===wh&&head.includes("'descr': '|b1'")&&head.includes("'shape': ("+h+", "+w+")"))count(b.subarray(start),z)
  }
 }else volume('mask',(read,slope,offset)=>{
   for(let z=0;z<d;z++)count(read(z*wh,wh),z,slope,offset)
 })
 parentPort.postMessage({peakSlice,partial:predicted})
}else if(action==='reportMask'){
 const pixels=Buffer.alloc((w+1)*h)
 volume('predicted_mask',(read,slope,offset)=>{
  const row=read(index*wh,wh)
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(row[y*w+x]*slope+offset>0)pixels[(h-1-y)*(w+1)+x+1]=255
 })
 parentPort.postMessage(png(w,h,pixels))
}else if(action==='plane'){
 const width=axis==='coronal'?w:h, pixels=Buffer.alloc((width+1)*d)
 volume(phase,(read,slope,intercept)=>{
   for(let z=0;z<d;z++){
     const row=axis==='coronal'?read(z*wh+(h-1-index)*w,w):read(z*wh,wh)
     for(let x=0;x<width;x++){
       const v=row[axis==='coronal'?x:x*w+index]*slope+intercept
       pixels[(d-z-1)*(width+1)+1+x]=Math.min(255,Math.max(0,255*((v-wl)/ww+.5)))
     }
   }
 })
 parentPort.postMessage(png(width,d,pixels))
}else{
 const parts=[]
 for(const [key,split] of [['liver',false],['mask',true]]){
   parts.push(...volume((predicted?'predicted_':'')+key,read=>reconstruct(read(0,wh*d),study.shape,study.affine,split)))
 }
 const head=JSON.stringify(parts.map(({pos,idx,...info})=>({...info,positions:pos.length,indices:idx.length})))
 const file=fs.openSync(cache+'.tmp','w')
 try{
   fs.writeSync(file,head+' '.repeat(3-head.length%4)+'\n')
   for(const p of parts)for(const a of [p.pos,p.idx])fs.writeFileSync(file,Buffer.from(a.buffer))
 }finally{fs.closeSync(file)}
 fs.renameSync(cache+'.tmp',cache)
 parentPort.postMessage(true)
}