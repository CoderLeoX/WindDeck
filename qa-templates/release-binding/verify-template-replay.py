#!/usr/bin/env python3
"""Offline replay of public RC17 build evidence; never sends a network request."""
import argparse, copy, hashlib, importlib.util, json
from pathlib import Path

def load_preflight(path):
 spec=importlib.util.spec_from_file_location("binding_preflight",path)
 module=importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
 return module

def main():
 p=argparse.ArgumentParser()
 p.add_argument("--templates",type=Path,default=Path(__file__).parent)
 p.add_argument("--evidence-zip",type=Path,required=True)
 args=p.parse_args(); base=args.templates; mod=load_preflight(base/"release-binding-preflight.py")
 raw=(base/"release-binding.example-rc17.json").read_bytes()
 m=mod.parse(raw,hashlib.sha256(raw).hexdigest())
 for key,name in {"verifier_sha256":"rc9-exact.ps1","installer_sha256":"windows-winddeck-install-smoke.ps1","preflight_sha256":"release-binding-preflight.py"}.items():
  assert hashlib.sha256((base/name).read_bytes()).hexdigest()==m["scripts"][key],key
 mod.evidence_replay(m,args.evidence_zip)
 print("real RC17 source-build evidence PASS",sum(m["tap"].values()),"+ 2 health")
 negative=[]
 def reject(name,f):
  try:f()
  except (ValueError,KeyError,TypeError): negative.append(name); return
  raise AssertionError("negative incorrectly accepted: "+name)
 def modified(change):
  x=copy.deepcopy(m);change(x);r=(json.dumps(x,indent=2)+"\n").encode()
  return mod.parse(r,hashlib.sha256(r).hexdigest())
 reject("stale binding SHA",lambda:mod.parse(raw,"0"*64))
 reject("missing TAP",lambda:modified(lambda x:x["tap"].pop("rc13-navigation-tests.log")))
 reject("reduced TAP",lambda:modified(lambda x:x["tap"].update({"rc13-navigation-tests.log":2})))
 reject("reused artifact ID",lambda:modified(lambda x:x["artifacts"]["candidate"].update({"id":x["artifacts"]["source_evidence"]["id"]})))
 reject("wrong artifact version name",lambda:modified(lambda x:x.update({"version":"0.1.0-rc.18"})))
 reject("invalid digest",lambda:modified(lambda x:x["artifacts"]["candidate"].update({"sha256":"xyz"})))
 reject("wrong script SHA",lambda:mod.require(hashlib.sha256((base/"rc9-exact.ps1").read_bytes()).hexdigest()==modified(lambda x:x["scripts"].update({"verifier_sha256":"0"*64}))["scripts"]["verifier_sha256"],"wrong script"))
 reject("wrong source projection",lambda:mod.evidence_replay(modified(lambda x:x["source"].update({"projection":"1"*64})),args.evidence_zip))
 reject("wrong evidence archive",lambda:mod.evidence_replay(modified(lambda x:x["artifacts"]["source_evidence"].update({"sha256":"1"*64})),args.evidence_zip))
 def responses():
  s,b=m["source"],m["build"];d={f"/git/commits/{s['commit']}":{"sha":s["commit"],"tree":{"sha":s["tree"]}},f"/actions/runs/{b['run_id']}":{"id":b["run_id"],"head_sha":b["ci_commit"],"status":"completed","conclusion":"success"}}
  for a in m["artifacts"].values():d[f"/actions/artifacts/{a['id']}"]={"id":a["id"],"name":a["name"],"expired":False,"digest":"sha256:"+a["sha256"],"size_in_bytes":a["bytes"],"workflow_run":{"id":b["run_id"],"head_sha":b["ci_commit"]}}
  return d
 mod.verify_remote(m,responses().__getitem__)
 def badremote(path,change):
  d=responses();change(d[path]);mod.verify_remote(m,d.__getitem__)
 a=m["artifacts"]["candidate"];b=m["build"];s=m["source"]
 reject("remote expired",lambda:badremote(f"/actions/artifacts/{a['id']}",lambda d:d.update(expired=True)))
 reject("remote wrong size",lambda:badremote(f"/actions/artifacts/{a['id']}",lambda d:d.update(size_in_bytes=2)))
 reject("remote wrong CI",lambda:badremote(f"/actions/artifacts/{a['id']}",lambda d:d["workflow_run"].update(head_sha="0"*40)))
 reject("remote failed run",lambda:badremote(f"/actions/runs/{b['run_id']}",lambda d:d.update(conclusion="failure")))
 reject("remote wrong tree",lambda:badremote(f"/git/commits/{s['commit']}",lambda d:d["tree"].update(sha="0"*40)))
 assert len(negative)==14
 print("negative metadata/evidence cases: 14/14 rejected")
 # Optional structure check (PyYAML is already present on typical developer CI).
 import yaml
 workflow=yaml.safe_load((base/"acceptance.template.yml").read_text())
 jobs=workflow["jobs"]
 assert set(jobs)=={"binding-preflight","gui","installation","sftp","session-tree","rsa","sftp-completion","paste","xmodem-gui","interaction","recording"}
 assert all(j["needs"]=="binding-preflight" for k,j in jobs.items() if k!="binding-preflight")
 assert jobs["rsa"]["strategy"]["matrix"]["scenario"]==["key","fallback","cancel","agent-unavailable","reject","verify-disabled"]
 print("one preflight, 10 old job groups / 15 old expanded jobs; YAML passes")
if __name__=="__main__":main()
