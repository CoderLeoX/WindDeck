"""One-shot deletion of exactly pre-approved obsolete RC refs. No wildcard action."""
import hashlib, json, os, re, subprocess, sys
from pathlib import Path

REPO='CoderLeoX/WindDeck'
RUN_REF='refs/heads/archive/retire-rc-cleanup-run'
ARCHIVE='refs/heads/archive/retired-rc-history'
ARCHIVE_SHA='6c77eb80f2e1a2df4d9516653af39b7e1081b5e1'
EXPECTED_MAIN='ac56641c4fa0657b7470670d36be8cbbb8f015db'
MANIFEST_SHA='3a9101afb47053f9cc0ccb4a6d9e1d707bbdfcb7b4c5e9f25c5a6d7f259801e2'
MANIFEST_BLOB='af13559f50c39de6934caa30cd82102046634775'
PROTECTED={
 'refs/heads/rc19-throughput-loopback-soak',
 'refs/heads/rc23-intermediate-validation',
 'refs/heads/rc24-native-serial-long-soak-bounded-isolation',
 'refs/heads/rc24-unreleased-startup-failure',
 'refs/heads/rc25-native-serial-midnight-final-prepared',
}
BATCH=25
out=Path(os.environ['RUNNER_TEMP'])/'winddeck-rc-retirement.json'
e={'pass':False,'archive':ARCHIVE_SHA,'manifestSHA256':MANIFEST_SHA,'expectedCount':346,'expectedUniqueTips':344,'batchSize':BATCH,'deletedBatches':[],'dryRunBatches':[]}
def save():
    out.write_text(json.dumps(e,indent=2)+'\n',encoding='utf-8')
def require(ok,msg):
    if not ok: raise RuntimeError(msg)
def git(*args):
    p=subprocess.run(['git',*args],text=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=120)
    if p.returncode: raise RuntimeError('git '+args[0]+' rejected: '+p.stderr[-2400:])
    return p.stdout
def refs(kind):
    d={}
    for row in git('ls-remote',kind,'origin').splitlines():
        sha,ref=row.split('\t')
        require(re.fullmatch(r'[0-9a-f]{40}',sha) is not None and ref not in d,'Unexpected remote ref listing')
        d[ref]=sha
    return d
def exact_archive(heads):
    require(heads.get(ARCHIVE)==ARCHIVE_SHA,'Remote archival ref missing/drifted')
def validate_manifest():
    data=Path('retired-refs.tsv').read_bytes()
    require(hashlib.sha256(data).hexdigest()==MANIFEST_SHA,'Wrong retirement manifest bytes')
    require(git('hash-object','retired-refs.tsv').strip()==MANIFEST_BLOB,'Wrong retirement manifest blob')
    require(git('rev-parse',ARCHIVE_SHA+':retired-refs.tsv').strip()==MANIFEST_BLOB,'Archive manifest differs')
    rows=[]
    for row in data.decode('ascii').splitlines():
        sha,ref=row.split('\t')
        require(re.fullmatch(r'[0-9a-f]{40}',sha) is not None,'Invalid expected SHA')
        require(re.fullmatch(r'refs/heads/rc(?:[1-9]|1[0-9]|2[0-6])-[A-Za-z0-9][A-Za-z0-9._-]*',ref) is not None and ref not in PROTECTED,'Forbidden ref')
        git('check-ref-format',ref)
        rows.append((sha,ref))
    require(len(rows)==346 and len({x[0] for x in rows})==344 and len({x[1] for x in rows})==346,'Wrong exact list size')
    reached=set(git('rev-list',ARCHIVE_SHA).splitlines())
    require({s for s,_ in rows}<=reached,'Unreachable archived tip')
    e['archiveReachableTips']=344
    e['archiveCommitCount']=len(reached)
    return rows
def verify_batch(heads,batch):
    exact_archive(heads)
    require(heads.get('refs/heads/main')==EXPECTED_MAIN,'Main changed during cleanup; stop')
    for sha,ref in batch:
        require(heads.get(ref)==sha,'Retired ref missing or changed: '+ref)
def push_batch(batch,dry):
    args=['push','--atomic','--porcelain']
    if dry:args+=['--dry-run']
    args += ['--force-with-lease='+ref+':'+sha for sha,ref in batch]
    args += ['origin']+[':'+ref for _,ref in batch]
    git(*args)
def main():
    require(os.environ.get('GITHUB_REPOSITORY')==REPO and os.environ.get('GITHUB_REF')==RUN_REF and os.environ.get('GITHUB_EVENT_NAME')=='push','Unexpected job identity')
    require(git('rev-parse','HEAD').strip()==os.environ.get('GITHUB_SHA'),'Wrong checkout identity')
    require(git('remote','get-url','origin').strip() in ('https://github.com/'+REPO,'https://github.com/'+REPO+'.git'),'Unexpected origin')
    git('fetch','--no-tags','origin',ARCHIVE)
    require(git('rev-parse','FETCH_HEAD').strip()==ARCHIVE_SHA,'Wrong archived source')
    before=refs('--heads');tags_before=refs('--tags')
    require(before.get(RUN_REF)==os.environ.get('GITHUB_SHA'),'Activation branch changed')
    rows=validate_manifest()
    verify_batch(before,rows)
    require(PROTECTED<=before.keys(),'Required retained evidence ref missing')
    e['beforeHeads']=before;e['beforeTags']=tags_before;save()
    batches=[rows[i:i+BATCH] for i in range(0,len(rows),BATCH)]
    # Verify all intended atomic operations; dry-run must never remove a ref.
    for i,batch in enumerate(batches):
        verify_batch(refs('--heads'),batch)
        push_batch(batch,True)
        e['dryRunBatches'].append({'batch':i+1,'count':len(batch)})
        save()
    require(refs('--heads')==before,'Remote refs changed during dry-run; stop before mutation')
    require(refs('--tags')==tags_before,'Remote tags changed during dry-run; stop before mutation')
    for i,batch in enumerate(batches):
        verify_batch(refs('--heads'),batch)
        push_batch(batch,False)
        now=refs('--heads')
        exact_archive(now)
        require(all(ref not in now for _,ref in batch),'Batch deletion was not complete')
        e['deletedBatches'].append({'batch':i+1,'exact':[{'ref':ref,'sha':sha} for sha,ref in batch]});save()
    after=refs('--heads');tags_after=refs('--tags')
    retired={ref for _,ref in rows}
    require(not retired.intersection(after),'Retired ref remains')
    exact_archive(after)
    require(all(after.get(ref)==sha for ref,sha in before.items() if ref not in retired),'An existing retained head changed')
    require(tags_after==tags_before,'Tag inventory changed')
    e['afterHeads']=after;e['afterTags']=tags_after;e['newUnmodifiedHeads']=sorted(after.keys()-before.keys())
    e['retainedVerified']=len(before)-len(rows);e['deletedVerified']=len(rows);e['pass']=True
    save()
    print('Exact retirement PASS: 346 refs; all prior surviving heads and tags unchanged; 344 archive tips reachable.')
try:
    save();main()
except BaseException as ex:
    e['failure']=str(ex);save();raise
