#!/usr/bin/env python3
"""Seal/package a reviewed clean source tree; no build, network, Docker or deployment."""
import argparse,hashlib,json,re,stat,zipfile
from pathlib import Path
SKIP={'node_modules','dist','.git','.next','__pycache__','.cache','coverage','playwright-report','test-results','data','uploads','secrets','private','.private','.local'}
def entries(root):
 for p in sorted(root.rglob('*')):
  relative=p.relative_to(root)
  if any(x in SKIP for x in relative.parts) or not p.is_file():continue
  if p.is_symlink():raise SystemExit('Source symlinks require review: '+str(relative))
  if p.name in {'FILE-MANIFEST.json','SHA256SUMS'}:continue
  if (p.name=='.env' or p.name.endswith('.env') or p.name.startswith('.env.') and not p.name.endswith('.example') or p.suffix.lower() in {'.key','.pem','.crt','.pfx','.p12','.bak','.dump','.tar','.sqlite','.db'} or '.sqlite-' in p.name):raise SystemExit('Private/generated file must not be packaged: '+str(relative))
  yield p,relative.as_posix()
def main():
 a=argparse.ArgumentParser();a.add_argument('--root',default=str(Path(__file__).resolve().parents[1]));a.add_argument('--root-name',default='power-tool');a.add_argument('--output');a.add_argument('--seal',action='store_true');args=a.parse_args();root=Path(args.root).resolve()
 if not re.fullmatch(r'[A-Za-z0-9._-]+',args.root_name):raise SystemExit('Invalid clean project root name')
 items=list(entries(root));files=[{'path':r,'bytes':p.stat().st_size,'sha256':hashlib.sha256(p.read_bytes()).hexdigest()} for p,r in items]
 if args.seal:
  manifest={'project':args.root_name,'release':(root/'VERSION').read_text().strip(),'files':files,'selfExclusion':'Manifest excludes itself and SHA256SUMS to avoid circular hashes; ZIP hash is supplied separately'}
  (root/'FILE-MANIFEST.json').write_text(json.dumps(manifest,indent=2)+'\n');checksum=[f"{x['sha256']}  {x['path']}" for x in files];checksum.append(hashlib.sha256((root/'FILE-MANIFEST.json').read_bytes()).hexdigest()+'  FILE-MANIFEST.json');(root/'SHA256SUMS').write_text('\n'.join(checksum)+'\n')
 else:
  manifest=json.loads((root/'FILE-MANIFEST.json').read_text())
  if manifest['files']!=files:raise SystemExit('Source inventory changed; review and explicitly reseal before packaging.')
 if args.output:
  out=Path(args.output).resolve()
  if out.is_relative_to(root):raise SystemExit('Write the archive outside its project tree.')
  out.parent.mkdir(parents=True,exist_ok=True)
  with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED,compresslevel=9) as z:
   for p,r in items+[(root/'FILE-MANIFEST.json','FILE-MANIFEST.json'),(root/'SHA256SUMS','SHA256SUMS')]:
    info=zipfile.ZipInfo(args.root_name+'/'+r,date_time=(1980,1,1,0,0,0));info.compress_type=zipfile.ZIP_DEFLATED;info.external_attr=(stat.S_IFREG|0o644)<<16;z.writestr(info,p.read_bytes())
  print(json.dumps({'archive':str(out),'sha256':hashlib.sha256(out.read_bytes()).hexdigest(),'bytes':out.stat().st_size,'files':len(items)+2}))
 else:print('Reviewed source inventory sealed; no archive or deployment performed.')
if __name__=='__main__':main()
