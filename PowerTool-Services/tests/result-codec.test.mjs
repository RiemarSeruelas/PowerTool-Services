import {it} from 'node:test';
import assert from 'node:assert/strict';
import {packResult,unpackResult} from '../shared/result-codec.mjs';
it('internal result encoding preserves exact public shape while transferring each large image once',()=>{
 const image='data:image/png;base64,'+'A'.repeat(100000),result={status:201,body:{toolImage:image,toolImages:[image],details:{text:'ordinary text',image}},headers:{}};
 const packed=packResult(result);assert.equal(packed.images.length,1);assert.equal(packed.images[0].paths.length,3);assert.ok(JSON.stringify(packed).length<JSON.stringify(result).length/2);assert.deepEqual(unpackResult(packed),result);assert.equal(result.body.toolImage,image);
});
it('malformed internal paths cannot mutate object prototypes or overwrite business fields',()=>{
 assert.throws(()=>unpackResult({encoding:'pt5-image-table-1',body:{safe:null},images:[{value:'data:image/png;base64,AA',paths:[['__proto__','polluted']]}]}),e=>e.code==='INVALID_RESULT_ENCODING');assert.equal({}.polluted,undefined);
 assert.throws(()=>unpackResult({encoding:'pt5-image-table-1',body:{safe:'protected'},images:[{value:'data:image/png;base64,AA',paths:[['safe']]}]}),e=>e.code==='INVALID_RESULT_ENCODING');
});
