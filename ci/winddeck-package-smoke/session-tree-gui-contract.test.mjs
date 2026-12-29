// Host-only contract checks for the independent GUI fixture. Not Windows proof.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
const read=name=>readFileSync(new URL(name,import.meta.url),'utf8')
const driver=read('./session-tree-gui.mjs'),native=read('./session-tree-native-menu.ps1')

test('session tree driver parses; checks real package identity and refuses non-disposable execution',()=>{
    const check=spawnSync(process.execPath,['--check',fileURLToPath(new URL('./session-tree-gui.mjs',import.meta.url))],{encoding:'utf8'})
    assert.equal(check.status,0,check.stderr)
    assert.match(driver,/process\.platform,'win32'/)
    assert.match(driver,/GITHUB_ACTIONS==='true'\|\|process\.env\.ALLOW_DISPOSABLE_SMOKE==='yes'/)
    assert.match(driver,/validatePage\(page\.url,exeDir\)/)
    assert.match(driver,/samePath\(identity\.exe,exe,true\)&&identity\.ppid===ownerPid/)
    assert.match(driver,/127\.0\.0\.1/)
    assert.match(driver,/data-winddeck/)
})
test('fixture uses genuine CDP input, not direct Angular handlers or physical COM open',()=>{
    for(const method of ['Input.dispatchMouseEvent','Input.insertText','Input.dispatchKeyEvent','Input.imeSetComposition'])assert.ok(driver.includes(method))
    assert.doesNotMatch(driver,/ng\.getComponent|ng\.probe|\.createProfile\(\s*['"]|\.openUniqueSearchResult\(|\.launchProfile\(/)
    assert.match(driver,/probe\.listen\(0,'127\.0\.0\.1',yes\)/)
    assert.match(driver,/createServer\(socket=>\{connections\+\+;socket\.destroy\(\)\}\)/)
    assert.match(driver,/fixture\.com/)
    assert.doesNotMatch(driver,/SerialPort|\.open\(\{path:/)
})
test('explicit gate covers cancellation, native groups, unique vs empty/multiple Enter, IME, narrow and restart',()=>{
    for(const flag of ['cancelUnchanged','blankCreateSavedNoConnection','nativeGroupCreate','endpointAndFolderSearch','nonEndpointUserNotIndexed','emptyAndAmbiguousEnterNoLaunch','imeCompositionNoLaunch','uniqueEnterActualTabAndLoopback','narrowRestore','actualNewProcessPersistence']){
        assert.ok(driver.includes('evidence.checks.'+flag+'=true'),flag)
    }
    assert.match(driver,/stableDigest\(\),beforeCancel/)
    assert.match(driver,/compositionstart witness/)
    assert.match(driver,/after\.length,tabsBefore\.length\+1/)
    assert.match(driver,/assert\.notEqual\(previous\.ownerPid,ownerPid/)
    assert.match(driver,/assert\.equal\(exceptions,0/)
})
test('native menu is bound to exact owned process and exact menu item, no global fallback',()=>{
    assert.match(native,/OwnerPid/)
    assert.match(native,/ExecutablePath -ine \$expected/)
    assert.match(native,/ControlType\]::MenuItem/)
    assert.match(native,/NameProperty,\$Item/)
    assert.match(native,/Current\.IsEnabled -and !\$el\.Current\.IsOffscreen/)
    assert.match(native,/InvokePattern\]::Pattern/)
    assert.match(native,/Ambiguous owned context menu item/)
    assert.doesNotMatch(native,/SendKeys|mouse_event|SendInput|SetCursorPos/)
})

test('persisted config alone does not satisfy rendered nested hierarchy; bounded wait preserves exact depth/order assertions',()=>{
    const nested=driver.slice(driver.indexOf('async function assertNested(){'),driver.indexOf('async function viewport(){'))
    assert.match(nested,/await wait\('saved group children rendered in expected order and depth'/)
    assert.match(nested,/rows=await treeRows\(\)/)
    assert.match(nested,/serial\.indent===group\.indent\+20&&sub\.indent===group\.indent\+20/)
    assert.match(nested,/rows\.indexOf\(group\)<rows\.indexOf\(serial\)&&rows\.indexOf\(group\)<rows\.indexOf\(sub\)/)
    assert.match(nested,/assert\.equal\(serial\.indent,group\.indent\+20\)/)
    assert.match(nested,/assert\.equal\(sub\.indent,group\.indent\+20\)/)
    assert.match(nested,/evidence\.lastFixtureHierarchy=/)
})

test('real keyboard navigation gate proves trusted input, visible depth, collapse/reopen, scope and exact SSH launch',()=>{
    for(const flag of ['trustedKeyboardNavigationNoLaunch','keyboardSearchCaretPreserved','focusedRowEnterExactLoopback','keyboardImeScoped'])assert.match(driver,new RegExp('evidence.checks.'+flag+'=true'))
    assert.match(driver,/down.trusted&&up.trusted/)
    assert.match(driver,/down.prevented,true\);assert.equal\(up.prevented,true/)
    assert.match(driver,/parent collapsed and children removed/)
    assert.match(driver,/parent reopened with visible children/)
    assert.match(driver,/trustedKey\('Home'\)/)
    assert.match(driver,/trustedKey\('End'\)/)
    assert.match(driver,/trustedKey\('ArrowDown',\{modifiers:2,consumed:false\}\)/)
    assert.match(driver,/caret-1/)
    assert.match(driver,/connections>beforeRowAttempt/)
    assert.match(driver,/afterRowEnter.length,beforeRowEnter.length\+1/)
    assert.match(driver,/!afterRowEnter.includes\(fixture.serial\)/)
})
