import {readHealth} from './monitor.mjs';
const result=await readHealth();console.log(JSON.stringify(result));if(!result.ready)process.exitCode=1;
