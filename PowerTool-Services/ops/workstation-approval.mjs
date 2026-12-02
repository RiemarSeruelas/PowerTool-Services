import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {root} from './verify-worker-source.mjs';
export const requiredGates=['actualWorkstationSourceMatched','dockflowNoOpBaselineSaved','companyDatabaseReadOnlyPassed','backupAndIsolatedRestorePassed','additiveSchemaAndGrantsReviewed','stagingFunctionsAndReplayPassed','actualWindowsHttpsWorkerAuthPassed','workstationCapacityReviewed','uncertainOperationsReconciled','operatorAuthorizedRegistration'];
export function validateApproval(value,manifestSha){return value?.status==='GO'&&value.manifestSha256===manifestSha&&typeof value.reviewedAtUtc==='string'&&Number.isFinite(Date.parse(value.reviewedAtUtc))&&Date.now()-Date.parse(value.reviewedAtUtc)>=0&&Date.now()-Date.parse(value.reviewedAtUtc)<86400000&&Array.isArray(value.evidenceReferences)&&value.evidenceReferences.length>0&&requiredGates.every(name=>value[name]===true);}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){try{const value=JSON.parse(await readFile(process.argv[2],'utf8'));const sha=createHash('sha256').update(await readFile(path.join(root,'FILE-MANIFEST.json'))).digest('hex');if(!validateApproval(value,sha))throw new Error();console.log('{"status":"review-gates-passed","taskStarted":false}');}catch{console.error('{"status":"NO-GO","code":"WORKSTATION_REVIEW_GATES_INCOMPLETE"}');process.exitCode=1;}}
