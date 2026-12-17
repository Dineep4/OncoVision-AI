// @vitest-environment jsdom
import React,{useState} from 'react'
import {test,expect,vi,afterEach} from 'vitest'
import {screen,fireEvent,waitFor,render,cleanup} from '@testing-library/react'
import {nextSlice,frameCache} from './Cine'
import Viewer from './Viewer'
import Performance from './Performance'
import {metricRows} from './metrics'
import {measurementRows} from './Analytics'

afterEach(()=>{cleanup();vi.unstubAllGlobals()})
test('loop, reverse, non-contiguous positive sets',()=>{
 expect(nextSlice(2,3,false,true)).toBe(0)
 expect(nextSlice(0,3,true,false)).toBeUndefined()
 expect(nextSlice(6,10,true,true,[1,4,8])).toBe(4)
 expect(nextSlice(1,10,true,true,[1,4,8])).toBe(8)
 expect(nextSlice(4,10,false,false,[1,4,8])).toBe(8)
})
const c={id:'case',shape:[128,128,10],spacing:[1,1,1],source:'Dataset reference'}
function stub(){
 const revoke=vi.fn()
 vi.stubGlobal('Image',class{decode(){return Promise.resolve()}})
 vi.stubGlobal('URL',{createObjectURL:v=>'blob:'+v,revokeObjectURL:revoke})
 vi.stubGlobal('fetch',vi.fn(async url=>({ok:true,json:async()=>({mask:true,boxes:[[4,4,8,8]]}),blob:async()=>url})))
 return revoke
}
test('frame preloading is bounded and cleaned up',async()=>{
 const revoke=stub(),cache=frameCache(c,'resnet50',400,50)
 for(let z=0;z<6;z++)await cache.get(z)
 expect(revoke).toHaveBeenCalledTimes(5)
 await cache.get(5)
 expect(fetch).toHaveBeenCalledTimes(36)
 cache.clear()
 expect(revoke).toHaveBeenCalledTimes(30)
})
const positive=[1,4,8]
function Workspace(){
 const [z,slice]=useState(1),[r,R]=useState({})
 return <Viewer c={c} z={z} r={r} slice={slice} clf="convnext" phase="pvp" positive={positive} available={['nc','ap','pvp','dp']} display={(n,f)=>{slice(n);R(f.data)}}/>
}
test('cine commits synchronized phase images, mask and boxes together',async()=>{
 stub()
 render(<Workspace/>)
 const click=s=>fireEvent.click(screen.getByRole('button',{name:s}))
 click('Compare available phases')
 fireEvent.click(screen.getByLabelText('Tumor only'))
 fireEvent.change(screen.getByLabelText('Slices per second'),{target:{value:1}})
 click('Play cine')
 await waitFor(()=>expect(screen.getByLabelText('Slice').value).toBe('4'))
 const panels=document.querySelectorAll('.viewport')
 expect(panels.length).toBe(4)
 panels.forEach(p=>{
  expect(p.querySelector('img').src).toContain('z=4')
  expect(p.querySelector('.mask').style.maskImage).toContain('z=4')
  expect(p.querySelector('.bbox')).toBeTruthy()
 })
 click('Pause cine')
 fireEvent.keyDown(document.body,{code:'ArrowLeft'})
 expect(screen.getByLabelText('Slice').value).toBe('1')
})
test('no missing metrics are coerced to zero and all existing tabs remain',async()=>{
 vi.stubGlobal('fetch',async()=>({ok:true,json:async()=>({logs:{},distribution:{}})}))
 render(<Performance models={{unet:{architecture:'U-Net',path:'weights/unet.pth',error:'Missing'}}} evaluation={{}}/>)
 const click=s=>fireEvent.click(screen.getByText(s))
 expect(screen.queryByText('Frozen patient split')).toBeNull()
 click('Training Progress')
 expect(screen.getAllByText('Training Pending')).toHaveLength(7)
 click('Evaluation Metrics')
 expect(screen.getByRole('heading',{name:'BBDM — DP'})).toBeTruthy()
 expect(document.querySelectorAll('.graph svg')).toHaveLength(0)
 click('Model Comparison')
 expect(screen.getByText('ResNet50 versus ConvNeXt')).toBeTruthy()
 click('Checkpoints')
 expect(screen.getByText(/weights\/unet.pth/)).toBeTruthy()
 expect(metricRows({resnet50:{accuracy:null}})).toEqual([])
 expect(measurementRows(null).every(([,v])=>v==='Unavailable')).toBe(true)
})