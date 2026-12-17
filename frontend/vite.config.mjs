import {studies} from './studies.mjs'
const proxy={'/api':'http://127.0.0.1:8000'}
export default {plugins:[{name:'oncovision-studies',configureServer:studies,configurePreviewServer:studies}],server:{host:'localhost',port:5173,strictPort:true,proxy},preview:{proxy}}