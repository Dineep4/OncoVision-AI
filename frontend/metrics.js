export const classes=['HCC','ICC','CRLM','BCLM','HH']
export const names={bbdm_ap:'BBDM — AP',bbdm_pvp:'BBDM — PVP',bbdm_dp:'BBDM — DP',yolov8:'YOLOv8',unet:'U-Net',resnet50:'ResNet50',convnext:'ConvNeXt'}
const synthesis=['SSIM','PSNR','MAE','tumor_SSIM'],classification=['accuracy','precision','recall','F1','AUC']
export const fields={bbdm_ap:synthesis,bbdm_pvp:synthesis,bbdm_dp:synthesis,yolov8:['map50','map50_95','precision','recall'],unet:['Dice','IoU'],resnet50:classification,convnext:classification}
export const pretty=k=>({tumor_SSIM:'Tumor-region SSIM',map50:'mAP@50',map50_95:'mAP@50:95',precision:'Precision',recall:'Recall',accuracy:'Accuracy',Dice:'Dice Score',F1:'F1-score'})[k]||k
export function metricRows(ev){
 return Object.keys(fields).flatMap(k=>{
  const available=fields[k].filter(m=>Number.isFinite(ev[k]?.[m]))
  return available.length?[[names[k],available.map(m=>pretty(m)+' '+Number(ev[k][m].toFixed(5))).join(' · ')]]:[]
 })
}