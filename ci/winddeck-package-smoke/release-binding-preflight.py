#!/usr/bin/env python3
"""CI-only launch barrier; never runs product or writes a remote API."""
import argparse, hashlib, json, os, re, sys, urllib.request, zipfile
from pathlib import Path

REPO = "CoderLeoX/WindDeck"
FLOORS = {
 'payload-test.log':11,'ssh-unit.log':88,'candidate-tests.log':171,
 'next-enhancements.log':88,'split-layout-lifecycle.log':4,'template-compiler.log':13,
 'workspace-connection.log':9,'rc7-new-feature-tests.log':41,'rc8-interaction-tests.log':13,
 'rc9-recording-entry-tests.log':13,'independent-identity.log':12,'rc10-log-format-tests.log':13,
 'rc10-session-management-tests.log':15,'rc11-explorer-and-search-tests.log':9,
 'rc12-focus-layout-tests.log':6,'rc13-session-address-tests.log':4,'rc13-form-focus-tests.log':1,
 'rc13-navigation-tests.log':3,'rc14-workflow-tests.log':10,
}
def require(b, reason):
 if not b: raise ValueError(reason)
def exact_keys(o, keys):
 require(type(o) is dict and set(o)==set(keys), "invalid binding object keys")
def sha(data): return hashlib.sha256(data).hexdigest()
def hexn(v, n): return type(v) is str and re.fullmatch(f"[0-9a-f]{{{n}}}", v) is not None
def positive(v): return type(v) is int and v>0
def no_duplicate_keys(pairs):
 out={}
 for k,v in pairs:
  require(k not in out, "duplicate JSON binding key")
  out[k]=v
 return out
def parse(raw, expected_sha):
 require(hexn(expected_sha,64) and sha(raw)==expected_sha, "immutable release binding SHA mismatch")
 m=json.loads(raw, object_pairs_hook=no_duplicate_keys)
 exact_keys(m, ('schema','version','source','build','artifacts','tap','scripts'))
 require(type(m['schema']) is int and m['schema']==1, "wrong schema")
 version=m['version'];require(type(version)is str and re.fullmatch(r'0\.1\.0-rc\.[1-9][0-9]*',version),"invalid pinned candidate version")
 rc=version.split('.')[-1]
 exact_keys(m['source'],('commit','tree','projection'))
 require(hexn(m['source']['commit'],40) and hexn(m['source']['tree'],40) and hexn(m['source']['projection'],64),'invalid source hashes')
 exact_keys(m['build'],('run_id','ci_commit'))
 require(positive(m['build']['run_id']) and hexn(m['build']['ci_commit'],40),'invalid build identity')
 exact_keys(m['artifacts'],('candidate','source_evidence'))
 names={'candidate':f'winddeck-windows-v0.1-rc{rc}-windterm-parity-candidate-unverified','source_evidence':f'winddeck-rc{rc}-windterm-parity-source-build-evidence'}
 for label,a in m['artifacts'].items():
  exact_keys(a,('id','sha256','bytes','name'))
  require(positive(a['id']) and positive(a['bytes']) and hexn(a['sha256'],64) and a['name']==names[label],"invalid artifact identity")
 require(m['artifacts']['candidate']['id']!=m['artifacts']['source_evidence']['id'],"artifact ID reused")
 tap=m['tap']; require(type(tap)is dict and all(k in tap and positive(tap[k]) and tap[k]>=v for k,v in FLOORS.items()),"required TAP gate absent/reduced")
 require(all(re.fullmatch(r'[a-z0-9-]+\.log',k) and positive(v) for k,v in tap.items()),"invalid TAP gate")
 exact_keys(m['scripts'],('verifier_sha256','installer_sha256','preflight_sha256'))
 require(all(hexn(x,64) for x in m['scripts'].values()),"invalid script digests")
 return m
def check_scripts(m, repo):
 paths={'verifier_sha256':'ci/winddeck-package-smoke/rc9-exact.ps1','installer_sha256':'ci/windows-winddeck-install-smoke.ps1','preflight_sha256':'ci/winddeck-package-smoke/release-binding-preflight.py'}
 for k,p in paths.items(): require(sha((repo/p).read_bytes())==m['scripts'][k],f'{k} mismatch')
def verify_remote(m, fetch):
 s=m['source'];b=m['build']
 remote=fetch(f"/git/commits/{s['commit']}")
 require(remote['sha']==s['commit'] and remote['tree']['sha']==s['tree'],"remote exact source mismatch")
 run=fetch(f"/actions/runs/{b['run_id']}")
 require(run['id']==b['run_id'] and run['head_sha']==b['ci_commit'] and run['status']=='completed' and run['conclusion']=='success','remote exact build not successful')
 for a in m['artifacts'].values():
  r=fetch(f"/actions/artifacts/{a['id']}")
  require(r['id']==a['id'] and r['name']==a['name'] and r['expired'] is False and r['digest']=='sha256:'+a['sha256'] and r['size_in_bytes']==a['bytes'] and r['workflow_run']['id']==b['run_id'] and r['workflow_run']['head_sha']==b['ci_commit'],'remote exact artifact mismatch')
def evidence_replay(m, p):
 a=m['artifacts']['source_evidence']; raw=p.read_bytes()
 require(len(raw)==a['bytes'] and sha(raw)==a['sha256'],'source evidence archive mismatch')
 with zipfile.ZipFile(p) as z:
  names=z.namelist(); require(len(names)==len(set(names)),'duplicate evidence entry')
  require(all(not n.startswith(('/','\\')) and '..' not in re.split(r'[/\\]',n) and not re.match(r'^[A-Za-z]:',n) for n in names),'unsafe evidence archive')
  def get(n):
   b=z.read(n)
   return b.decode('utf-16' if b.startswith((b'\xff\xfe',b'\xfe\xff')) else 'utf-8-sig')
  source=get('source.txt')
  fragments={'SOURCE_COMMIT':m['source']['commit'],'TREE':m['source']['tree'],'FUNCTIONAL_SOURCE_PROJECTION':m['source']['projection'],'CI_COMMIT':m['build']['ci_commit'],'DESCRIBE':'v'+m['version']}
  for k,v in fragments.items():require(f'{k}={v}' in source.split(),f'source evidence mismatch {k}')
  for key,count in m['tap'].items():
   lines=set(get(key).splitlines())
   require(all(x in lines for x in (f'# tests {count}',f'# pass {count}','# fail 0','# skipped 0')),f'TAP evidence mismatch {key}')
  require(f'WINDDECK_PACKAGE_VERSION={m["version"]}' in get('exact-package-version.log').splitlines(),'exact package version mismatch')
  require('"status": "PASS"' in get('capture-health-model.log') and '"passed": true' in get('capture-health-lifecycle.log'),'capture health gate missing')
def live_fetch(path):
 token=os.environ.get('GH_ACTIONS_READ_TOKEN')
 require(os.environ.get('GITHUB_ACTIONS')=='true' and token,'need runner read token')
 # No arbitrary caller-supplied URL and no redirect to another origin.
 class NoRedirect(urllib.request.HTTPRedirectHandler):
  def redirect_request(self,*args,**kwargs): return None
 opener=urllib.request.build_opener(NoRedirect())
 try:
  req=urllib.request.Request(f'https://api.github.com/repos/{REPO}{path}',headers={'Authorization':'Bearer '+token,'Accept':'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'})
  with opener.open(req,timeout=30) as res: return json.load(res)
 except Exception:
  raise ValueError('GitHub read-only metadata query failed') from None
def main():
 p=argparse.ArgumentParser()
 p.add_argument('--repo',type=Path,required=True)
 p.add_argument('--binding',type=Path,required=True)
 p.add_argument('--sha256',required=True)
 p.add_argument('--verify-api',action='store_true')
 p.add_argument('--evidence-zip',type=Path)
 a=p.parse_args()
 m=parse(a.binding.read_bytes(),a.sha256);check_scripts(m,a.repo)
 if a.verify_api: verify_remote(m,live_fetch)
 if a.evidence_zip: evidence_replay(m,a.evidence_zip)
 print(f"Release binding preflight PASS: {m['version']} / {sum(m['tap'].values())} TAP, pinned source/build/artifacts/scripts")
if __name__=='__main__':
 try:main()
 except Exception as e:
  print(f"Release binding preflight failed: {e}",file=sys.stderr);sys.exit(1)
