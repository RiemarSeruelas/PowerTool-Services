#!/usr/bin/env python3
"""Verifies immutable shipped files. Generated dependencies/evidence stay outside the seal."""
import hashlib,json
from pathlib import Path
root=Path(__file__).resolve().parents[1];manifest=json.loads((root/'FILE-MANIFEST.json').read_text())
for item in manifest['files']:
 path=root/item['path']
 if not path.is_file() or path.is_symlink() or hashlib.sha256(path.read_bytes()).hexdigest()!=item['sha256']:raise SystemExit('Mismatch: '+item['path'])
print('PASS: release file inventory matches. This is not production deployment approval.')
