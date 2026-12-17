import {fmt} from './common'
export const mm=x=>Number.isFinite(x)?x.toFixed(1)+' mm':'Unavailable'
export function measurementRows(d){
 return [
  ['Liver volume',fmt(d?.liver)],
  ['Tumor volume',fmt(d?.tumor)],
  ['Maximum tumor diameter',mm(d?.diameter)]
 ]
}
