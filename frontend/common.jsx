import React from 'react'
export const title='AI-Powered Synthetic Contrast CT for Explainable Tumor Detection'
export const disclaimer='Research use only. This system is not clinically validated and is not a replacement for professional medical diagnosis.'
export const phases={nc:'NCCT',ap:'AP',pvp:'PVP',dp:'DP'}
export const names={nc:'Non-contrast',ap:'Arterial',pvp:'Portal venous',dp:'Delayed'}
export const diagnoses={ICC:'Intrahepatic Cholangiocarcinoma',HCC:'Hepatocellular Carcinoma',CRLM:'Colorectal Liver Metastasis',BCLM:'Breast Cancer Liver Metastasis',HH:'Hepatic Hemangioma · benign'}
export const fmt=n=>Number.isFinite(n)&&n>=0?n.toLocaleString('en',{minimumFractionDigits:2,maximumFractionDigits:2})+' mL':'Unavailable'
export const img=(c,k,z,w=400,l=50)=>'/api/cases/'+c.id+'/slice/'+k+'?z='+z+'&width='+w+'&level='+l
export function Logo(){return <div className="brand"><img width="39" src="/logo.svg" alt="OncoVision AI logo"/><div>OncoVision <em>AI</em><small>Beyond Imaging. Into Insight.</small></div></div>}
export function Row({name,children}){return <div className="line"><span>{name}</span><strong>{children}</strong></div>}
export function Box({icon:Icon,title,children,kind=''}){return <section className={kind}><h3>{Icon&&<Icon/>}{title}</h3>{children}</section>}
export function full(el){if(document.fullscreenElement)document.exitFullscreen();else el?.requestFullscreen?.()}
export function Overlay({c,z,r,mask,boxes,opacity=.4,cam,urls}){
 return <>{mask&&r.mask&&<div className="mask" style={{opacity,maskImage:'url('+(urls?.mask||img(c,'mask',z))+')'}}/>}
 {cam&&r.gradcam&&<img className="overlay" alt="Grad-CAM overlay" src={urls?.[r.classifier]||img(c,r.classifier,z)} style={{opacity}}/>}
 {boxes&&r.boxes?.map(([x,y,w,h],i)=><span key={i} className="bbox" style={{left:100*x/c.shape[0]+'%',top:100*y/c.shape[1]+'%',width:100*w/c.shape[0]+'%',height:100*h/c.shape[1]+'%'}}/>)}</>
}