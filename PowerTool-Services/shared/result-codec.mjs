// Internal wire codec only. Public responses and company records keep their exact legacy shape.
// Legacy records contain both toolImage and toolImages[0]; send each image once across the WAN.
import {fault} from './protocol.mjs';
const VERSION='pt5-image-table-1';
export function packResult(result){
  if(result.encoding===VERSION)return result;
  const entries=[],known=new Map();
  function walk(value,path=[]){
    if(typeof value==='string'&&value.length>=8192&&/^data:image\/(png|jpe?g|webp|gif|svg\+xml);base64,/i.test(value)){
      let index=known.get(value);if(index===undefined){index=entries.length;known.set(value,index);entries.push({value,paths:[]});}
      entries[index].paths.push(path);return null;
    }
    if(Array.isArray(value))return value.map((item,i)=>walk(item,[...path,i]));
    if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,walk(item,[...path,key])]));
    return value;
  }
  const body=walk(result.body);
  return entries.length?{...result,body,encoding:VERSION,images:entries}:result;
}
export function unpackResult(result){
  if(result?.encoding!==VERSION)return result;
  if(!Array.isArray(result.images)||result.images.length>128)throw fault('INVALID_RESULT_ENCODING',502,'bridge');
  const body=structuredClone(result.body);
  for(const entry of result.images){
    if(typeof entry.value!=='string'||!entry.value.startsWith('data:image/')||!Array.isArray(entry.paths)||entry.paths.length>512)throw fault('INVALID_RESULT_ENCODING',502,'bridge');
    for(const segments of entry.paths){
      if(!Array.isArray(segments)||!segments.length||segments.length>40||segments.some(s=>typeof s!=='number'&&typeof s!=='string'||['__proto__','constructor','prototype'].includes(s)))throw fault('INVALID_RESULT_ENCODING',502,'bridge');
      let node=body;
      for(const segment of segments.slice(0,-1)){if(!node||!Object.hasOwn(node,segment))throw fault('INVALID_RESULT_ENCODING',502,'bridge');node=node[segment];}
      const last=segments.at(-1);if(!node||!Object.hasOwn(node,last)||node[last]!==null)throw fault('INVALID_RESULT_ENCODING',502,'bridge');node[last]=entry.value;
    }
  }
  const {encoding,images,...rest}=result;return {...rest,body};
}
