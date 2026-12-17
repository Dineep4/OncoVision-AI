// @vitest-environment jsdom
import React from 'react'
import {render,screen,fireEvent,waitFor} from '@testing-library/react'
import {test,expect,vi} from 'vitest'
import Report,{education} from './Report'
const saved=vi.hoisted(()=>vi.fn())
vi.mock('jspdf',async original=>{
 const real=await original()
 return {jsPDF:class {
  constructor(options){
   const pdf=new real.jsPDF({...options,compress:false})
   pdf.save=()=>saved(pdf.output())
   return pdf
  }
 }}
})
test('PDF layout includes native measurements, paginated notes and snapshot',async()=>{
 const native={source:'Native PVP reference masks',liver:1156.684,tumor:48.594,ratio:.1,nonTumor:.999,diameter:55.63,spacing:[1,1,1],
   slices:[1],liverParts:1,liverVoxels:1000,tumorVoxels:1,unionVoxels:1000,
   lesions:[{id:1,voxels:1,ml:.001,diameter:55.63,first:1,last:1,center:[0,0,0]}]}
 const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({drawImage(){}})
 vi.spyOn(HTMLCanvasElement.prototype,'toDataURL').mockReturnValue(png)
 vi.stubGlobal('Image',class{naturalWidth=1;naturalHeight=1;set src(v){this.onload()}})
 const done=vi.fn()
 render(<Report c={{label:'ICC',patient:'Fixture',shape:[10,10,10],id:'fixture',source:'Dataset reference',spacing:[1,1,1],orientation:'RAS'}}
  r={{}} z={6} available={['nc','ap','pvp','dp']} shot={{url:png,z:0,mode:'Wireframe'}} models={{}} evaluation={{}} measurements={native} done={done}/>)
 expect(Object.keys(education).sort()).toEqual(['BCLM','CRLM','HCC','HH','ICC'])
 expect(screen.getByText(/bile ducts/)).toBeTruthy()
 fireEvent.change(screen.getByLabelText('Review notes'),{target:{value:'Reviewer observation '.repeat(450)+ '\nFinal line'}})
 fireEvent.click(screen.getByText('Export PDF'))
 await waitFor(()=>expect(done).toHaveBeenCalled(),{timeout:4000})
 const body=saved.mock.calls[0][0]
 for(const text of ['%PDF','Slice 7','Analysis findings','Tumor description','Review notes','Final line','continued','Reviewer observation','1,156.68 mL','48.59 mL','55.6 mm','Intrahepatic Cholangiocarcinoma','3D liver reconstruction','CT phase comparison'])expect(body).toContain(text)
 for(const text of ['Tumor / liver','Foreground voxel count','Component #1','Wireframe','Results Unavailable','CT spacing','RAS','Models ready','Model evaluation']){
  expect(body).not.toContain(text)
  expect(document.body.textContent).not.toContain(text)
 }
 vi.restoreAllMocks()
 vi.unstubAllGlobals()
})