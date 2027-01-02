import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp,mkdir,readFile,rm,symlink,readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { seedSftpCompletionFixture } from './sftp-completion-gui.mjs'

test('seed uses only owned sibling fixture roots and never reuses a prior gate directory',async()=>{
    const root=await mkdtemp(join(tmpdir(),'wd-sftp-completion-seed-'))
    try {
        const roots={localRoot:join(root,'sftp-local-root'),peerRoot:join(root,'sftp-peer-root'),gateRoot:join(root,'sftp-completion-gates')}
        await mkdir(roots.localRoot);await mkdir(roots.peerRoot)
        await seedSftpCompletionFixture(roots)
        assert.deepEqual(await readdir(roots.gateRoot),[])
        assert.equal((await readFile(join(roots.localRoot,'zero-local.bin'))).length,0)
        assert.equal((await readFile(join(roots.peerRoot,'zero-remote.bin'))).length,0)
        assert.equal((await readFile(join(roots.peerRoot,"remote file's name.txt"))).toString(),'COPY_ONLY_FIXTURE')
        const a=await readFile(join(roots.localRoot,'blocked-local.bin'))
        assert.equal(a.length,4096)
        assert.ok(a.equals(await readFile(join(roots.localRoot,'partial-local.bin'))))
        await assert.rejects(seedSftpCompletionFixture(roots),/EEXIST/)
    } finally { await rm(root,{recursive:true,force:true}) }
})

test('seed refuses a different parent before creating any files or release gates',async()=>{
    const root=await mkdtemp(join(tmpdir(),'wd-sftp-completion-unsafe-'))
    try {
        const parent=join(root,'other')
        const roots={localRoot:join(root,'sftp-local-root'),peerRoot:join(parent,'sftp-peer-root'),gateRoot:join(root,'sftp-completion-gates')}
        await mkdir(parent);await mkdir(roots.localRoot);await mkdir(roots.peerRoot)
        await assert.rejects(seedSftpCompletionFixture(roots),/owned temporary parent/)
        assert.deepEqual(await readdir(roots.localRoot),[])
        assert.deepEqual(await readdir(roots.peerRoot),[])
        assert.ok(!(await readdir(root)).includes('sftp-completion-gates'))
    } finally { await rm(root,{recursive:true,force:true}) }
})

test('seed refuses a redirected local fixture root',{skip:process.platform==='win32'},async()=>{
    const root=await mkdtemp(join(tmpdir(),'wd-sftp-completion-link-'))
    try {
        const actual=join(root,'unrelated')
        const roots={localRoot:join(root,'sftp-local-root'),peerRoot:join(root,'sftp-peer-root'),gateRoot:join(root,'sftp-completion-gates')}
        await mkdir(actual);await mkdir(roots.peerRoot);await symlink(actual,roots.localRoot,'dir')
        await assert.rejects(seedSftpCompletionFixture(roots),/redirected or non-directory/)
        assert.deepEqual(await readdir(actual),[])
        assert.deepEqual(await readdir(roots.peerRoot),[])
        assert.ok(!(await readdir(root)).includes('sftp-completion-gates'))
    } finally { await rm(root,{recursive:true,force:true}) }
})
