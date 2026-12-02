#!/usr/bin/env python3
"""Power Tool-only operator deployment. Planning is the default; never runs DockFlow compose."""
import argparse, hashlib, json, os, subprocess, tempfile
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
def run(args):
 r=subprocess.run(args,text=True,capture_output=True)
 if r.returncode:
  fd,log=tempfile.mkstemp(prefix='pt5-deploy-error-',suffix='.log')
  with os.fdopen(fd,'w') as f:f.write(r.stdout+'\n'+r.stderr)
  raise SystemExit('Command failed. Private diagnostic: '+log)
 return r.stdout

def snapshot():
 ids=run(['docker','ps','-aq']).split();rows=json.loads(run(['docker','inspect',*ids])) if ids else []
 for row in rows:
  name=row['Name'].lstrip('/')
  if name in {'power-tool5-power-tool-api-1','power-tool5-power-tool-bridge-1'}:
   labels=row.get('Config',{}).get('Labels',{})
   if labels.get('com.docker.compose.project')!='power-tool5' or labels.get('com.docker.compose.service') not in {'power-tool-api','power-tool-bridge'}:raise SystemExit('Reserved Power Tool container name belongs to an unverified project. No cutover attempted.')
 return {r['Name'].lstrip('/'): {'id':r['Id'],'image':r['Image'],'pid':r['State']['Pid'],'status':r['State']['Status'],'started':r['State']['StartedAt'],'restarts':r['RestartCount'],'mounts':r['Mounts'],'networks':{k:v['NetworkID'] for k,v in r['NetworkSettings']['Networks'].items()}} for r in rows if r['Name'].lstrip('/') not in {'power-tool5-power-tool-api-1','power-tool5-power-tool-bridge-1'}}

def main():
 p=argparse.ArgumentParser();p.add_argument('--env-file',required=True);p.add_argument('--certificate');p.add_argument('--apply',action='store_true');p.add_argument('--approve-power-tool-only',action='store_true');p.add_argument('--output',default='deployment-private.json');a=p.parse_args()
 env=Path(a.env_file).resolve()
 if not env.is_file() or env.is_relative_to(ROOT):raise SystemExit('Use a private environment file outside this repository.')
 if os.name!='nt' and env.stat().st_mode&0o077:raise SystemExit('Private environment must be mode 600 or stricter.')
 command=['docker','compose','--project-name','power-tool5','--env-file',str(env),'-f',str(ROOT/'compose.yml')]
 plan={'app':'power-tool','project':'power-tool5','services':['power-tool-bridge','power-tool-api'],'mode':'plan','changesToDockFlow':False,'command':command+['up','-d','--no-build','--no-deps','power-tool-bridge','power-tool-api']}
 if not a.apply:print(json.dumps(plan,indent=2));return
 if not a.approve_power_tool_only or not a.certificate:raise SystemExit('Apply requires explicit Power Tool-only approval and a completed staging/baseline certificate.')
 cert=json.loads(Path(a.certificate).read_text())
 gates=['actualPowerToolBaselineVerified','dockflow445NoopVerified','companySchemaAndGrantsVerified','backupRestoreVerified','dockerResourceStagingPassed','workstationServiceStagingPassed','routingReviewed','rollbackRehearsed','userAuthorizedThisWindow']
 if any(cert.get(k) is not True for k in gates) or cert.get('tenSessionSoakSeconds',0)<1800:raise SystemExit('NO-GO: one or more required release gates are incomplete.')
 manifest=ROOT/'FILE-MANIFEST.json'
 if cert.get('manifestSha256')!=hashlib.sha256(manifest.read_bytes()).hexdigest():raise SystemExit('Certificate does not match this release manifest.')
 run(['python3',str(ROOT/'ops/verify-release.py')])
 config=json.loads(run(command+['config','--format','json']))
 if config.get('name')!='power-tool5' or set(config['services'])!={'power-tool-api','power-tool-bridge'}:raise SystemExit('Unexpected Compose project or services.')
 if any(v.get('external') for v in config.get('networks',{}).values()) or any(v.get('external') for v in config.get('volumes',{}).values()):raise SystemExit('Shared external networks/volumes are forbidden in this release.')
 images=cert.get('candidateImages',{})
 for service in ['power-tool-api','power-tool-bridge']:
  row=json.loads(run(['docker','image','inspect',config['services'][service]['image']]))[0]
  if not images.get(service) or row['Id']!=images[service]:raise SystemExit('Installed image does not match the reviewed staging certificate: '+service)
 before=snapshot()
 output=Path(a.output).resolve()
 if output.is_relative_to(ROOT):raise SystemExit('Choose an explicit private deployment record outside the source repository.')
 fd=os.open(output,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
 record={**plan,'mode':'starting','protectedBefore':before,'ready':False}
 with os.fdopen(fd,'w') as f:json.dump(record,f,indent=2)
 # The original intentionally stopped PT container is protected along with every other non-PT5 container.
 try:run(plan['command']);after=snapshot()
 except BaseException:
  record['mode']='failed-operator-review';output.write_text(json.dumps(record,indent=2));raise
 record.update(mode='applied',protectedAfter=after,protectedUnchanged=before==after)
 output.write_text(json.dumps(record,indent=2))
 if before!=after:raise SystemExit('Protected container drift detected. No automatic rollback/restart of other services. Inspect private deployment record.')
 print('Only Power Tool services were requested. Run readiness, worker, DB and browser checks from the deployment runbook; routing has not been changed.')
if __name__=='__main__':main()
