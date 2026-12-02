#!/usr/bin/env python3
"""Operator-run read-only host inventory. Does not start containers, exec apps, or query company records."""
import argparse, datetime, hashlib, json, os, subprocess
from pathlib import Path
p=argparse.ArgumentParser();p.add_argument('--output',required=True);args=p.parse_args()
def docker(*a):return subprocess.check_output(['docker',*a],text=True)
names=docker('ps','-aq').split();rows=json.loads(docker('inspect',*names)) if names else []
result={'recordedAtUtc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'readOnly':True,'productionChanged':False,'containers':[]}
for row in rows:
 env=[s.partition('=')[0] for s in row.get('Config',{}).get('Env',[])]
 result['containers'].append({'name':row['Name'].lstrip('/'),'id':row['Id'],'image':row['Image'],'status':row['State']['Status'],'startedAt':row['State']['StartedAt'],'pid':row['State']['Pid'],'restarts':row['RestartCount'],'oomKilled':row['State'].get('OOMKilled'),'health':row['State'].get('Health',{}).get('Status'),'composeProject':row.get('Config',{}).get('Labels',{}).get('com.docker.compose.project'),'composeFiles':row.get('Config',{}).get('Labels',{}).get('com.docker.compose.project.config_files'),'environmentNames':sorted(env),'mounts':[{'source':m['Source'],'destination':m['Destination'],'readWrite':m['RW']} for m in row['Mounts']],'ports':row['NetworkSettings']['Ports']})
result['dockerRoot']=docker('info','--format','{{.DockerRootDir}}').strip()
result['remainingEvidence']=['Exact stopped Power Tool application source and redacted runtime config values','Existing company workstation service source/version/task identity and DB schema grants','Public /power-tool/ upstream routing and protected DockFlow queue status/latency snapshot']
out=Path(args.output);out.parent.mkdir(parents=True,exist_ok=True);os.chmod(out.parent,0o700)
fd=os.open(out,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
with os.fdopen(fd,'w') as f:json.dump(result,f,indent=2)
print('Read-only inventory saved; no production services changed. Review privately before sharing.')
