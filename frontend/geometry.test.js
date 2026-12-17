import {test,expect} from 'vitest'
import {reconstruct} from './geometry.mjs'
test('physical coordinates, closed boundary and separate connected mask components',()=>{
 const shape=[6,5,4],affine=[[0,-2,0,40],[1,0,0,-10],[0,0,3,7],[0,0,0,1]]
 const voxels=new Uint8Array(120)
 voxels[0]=voxels[1]=voxels[119]=1
 const parts=reconstruct(voxels,shape,affine,true)
 expect(parts.map(x=>x.voxels)).toEqual([2,1])
 expect(parts[0].ml).toBeCloseTo(.012)
 expect(parts[1].idx.length).toBe(24)
 expect(Math.max(...parts[0].pos)).toBe(41)
 for(const p of parts)expect(Math.max(...p.idx)).toBeLessThan(p.pos.length/3)
 expect(()=>reconstruct(new Uint8Array(120),shape,affine,true)).toThrow('Empty mask')
})