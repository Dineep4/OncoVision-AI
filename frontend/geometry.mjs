// Indexed marching cubes. Coordinates are voxel centres transformed by the NIfTI sform.
import {triTable} from 'three/examples/jsm/objects/MarchingCubes.js'
const corners=[[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]]
const edges=[[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]]
export function reconstruct(data,shape,affine,split){
 const [w,h,d]=shape, wh=w*h
 const [a,b,c]=affine
 const ml=Math.abs(a[0]*(b[1]*c[2]-b[2]*c[1])-a[1]*(b[0]*c[2]-b[2]*c[0])+a[2]*(b[0]*c[1]-b[1]*c[0]))/1000
 const parts=[],n=wh*d
 const labels=split?new Uint16Array(n):null
 const stack=[]
 function component(i){
   const id=parts.length+1
   if(id>1024)throw Error('Too many disconnected regions. Check masks.')
   const part={id,voxels:0,lo:[w,h,d],hi:[0,0,0],pos:[],idx:[],cache:new Map()}
   parts.push(part)
   if(!split)return
   stack.push(i);labels[i]=id
   while(stack.length){
     const k=stack.pop(),x=k%w,y=Math.floor(k/w)%h,z=Math.floor(k/wh)
     for(let t=Math.max(0,z-1);t<=Math.min(d-1,z+1);t++)
     for(let j=Math.max(0,y-1);j<=Math.min(h-1,y+1);j++)
     for(let l=Math.max(0,x-1);l<=Math.min(w-1,x+1);l++){
       const q=t*wh+j*w+l
       if(data[q]>0&&!labels[q]){labels[q]=id;stack.push(q)}
     }
   }
 }
 if(!split)component(0)
 for(let i=0;i<n;i++)if(data[i]>0){
    if(split&&!labels[i])component(i)
    const p=parts[split?labels[i]-1:0]
    p.voxels++
    const x=i%w,y=Math.floor(i/w)%h,z=Math.floor(i/wh)
    p.lo[0]=Math.min(x,p.lo[0]);p.lo[1]=Math.min(y,p.lo[1]);p.lo[2]=Math.min(z,p.lo[2])
    p.hi[0]=Math.max(x,p.hi[0]);p.hi[1]=Math.max(y,p.hi[1]);p.hi[2]=Math.max(z,p.hi[2])
 }
 if(!parts.length||!parts[0].voxels)throw Error('Empty mask')
 let vertices=0
 for(const p of parts){
   const {pos,idx,cache,lo,hi}=p
   const sample=(x,y,z)=>{
     if(x<0||x>=w||y<0||y>=h||z<0||z>=d)return false
     const i=x+w*y+wh*z
     return split?labels[i]===p.id:data[i]>0
   }
   for(let z=lo[2]-1;z<=hi[2];z++)
   for(let y=lo[1]-1;y<=hi[1];y++)
   for(let x=lo[0]-1;x<=hi[0];x++){
     let bits=0
     for(let j=0;j<8;j++){
       const q=corners[j]
       if(sample(x+q[0],y+q[1],z+q[2]))bits|=1<<j
     }
     if(!bits||bits===255)continue
     for(let t=bits*16;triTable[t]!==-1;t++){
       const [u,v]=edges[triTable[t]],l=corners[u],r=corners[v]
       const X=x+(l[0]+r[0])/2,Y=y+(l[1]+r[1])/2,Z=z+(l[2]+r[2])/2
       const key=((2*Z+2)*(2*h+4)+2*Y+2)*(2*w+4)+2*X+2
       let k=cache.get(key)
       if(k===undefined){
         if(++vertices>650000)throw Error('Surface exceeds the interactive memory limit')
         k=pos.length/3;cache.set(key,k)
         for(const row of [a,b,c])pos.push(row[0]*X+row[1]*Y+row[2]*Z+row[3])
       }
       idx.push(k)
     }
   }
   // Positive-valued corners are inside. Reverse winding to face outwards in RAS.
   for(let j=0;j<idx.length;j+=3){const k=idx[j];idx[j]=idx[j+2];idx[j+2]=k}
   cache.clear();delete p.cache
   p.ml=ml*p.voxels
   p.pos=new Float32Array(pos);p.idx=new Uint32Array(idx)
 }
 return parts
}