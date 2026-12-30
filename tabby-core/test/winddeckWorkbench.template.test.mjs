import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import pug from 'pug'
import { parseTemplate } from '@angular/compiler'

const read = name => readFileSync(new URL(name, import.meta.url), 'utf8')
const url = new URL('../src/components/appRoot.component.pug', import.meta.url)
const { nodes, errors } = parseTemplate(pug.render(readFileSync(url, 'utf8'), {
    require: path => readFileSync(new URL(path, url), 'utf8'),
}), url.pathname)
const elements = list => list.flatMap(node => [
    ...(node.name ? [node] : []), ...elements(node.children ?? []),
])
const findClass = (list, cls) => elements(list).find(node =>
    node.attributes?.some(a => a.name === 'class' && a.value.split(' ').includes(cls)))
const hasAction = (list, action) => elements(list).some(node =>
    node.outputs?.some(o => o.name === 'click' && o.handler.source.includes(action)))

test('real root template compiles: menu and toolbar are separate host rows', () => {
    assert.deepEqual(errors ?? [], [])
    const menu = findClass(nodes, 'workspace-menubar')
    const bar = findClass(nodes, 'workspace-toolbar')
    assert.equal(menu?.name, 'nav')
    assert.ok(menu && bar)
    const window = findClass(nodes, 'window')
    assert.equal(findClass(window.children, 'workspace-toolbar'), undefined)
    assert.ok(hasAction(bar.children, 'openProtocol("ssh")'))
    assert.ok(hasAction(bar.children, 'openProtocol("serial")'))
    assert.ok(hasAction(bar.children, 'openProfileManager()'))
    assert.ok(hasAction(bar.children, 'newWorkspaceSession("ssh")'))
    assert.ok(hasAction(bar.children, 'newWorkspaceSession("serial")'))
    assert.ok(hasAction(menu.children, 'newWorkspaceSession("ssh")'))
    assert.ok(hasAction(menu.children, 'newWorkspaceSession("serial")'))
    assert.ok(hasAction(bar.children, 'toggleProfileTree()'))
    assert.ok(hasAction(bar.children, 'core:split-r'))
    assert.ok(hasAction(bar.children, 'core:split-b'))
    assert.ok(findClass(window.children, 'tab-bar'))
    assert.ok(elements(window.children).some(x => x.name === 'tab-body'))
})

test('bottom shortcut invokes the existing QuickBar command, not a second sender', () => {
    const shortcuts = findClass(nodes, 'workspace-quick-actions')
    assert.ok(hasAction(shortcuts.children, 'showCommands()'))
    assert.ok(hasAction(shortcuts.children, 'terminal:quickbar'))
    const terminal = read('../../tabby-terminal/src/components/terminalToolbar.component.ts')
    const commands = read('../../tabby-terminal/src/commands.ts')
    assert.match(terminal, /workspaceQuickBar = \(\) => this\.openQuickBar\(\)/)
    assert.match(terminal, /tab\.workspaceQuickBar = undefined/)
    assert.match(terminal, /captureQuickCommandTarget\(/)
    assert.match(terminal, /showMessageBox\(/)
    assert.match(commands, /id: 'terminal:quickbar'/)
    assert.match(commands, /run: async \(\) => tab\.workspaceQuickBar\?\.\(\)/)
})

test('protocol entry routes to existing selector; profile list and free-input providers filtered', () => {
    const service = read('../src/services/profiles.service.ts')
    assert.match(service, /showProfileSelector \(protocol\?: string\)/)
    assert.match(service, /getRecentProfiles\(\)\.filter\(profile => !protocol \|\| profile\.type === protocol\)/)
    assert.match(service, /!x\.isTemplate && \(!protocol \|\| x\.type === protocol\)/)
    assert.match(service, /provider instanceof QuickConnectProfileProvider && \(!protocol \|\| provider\.id === protocol\)/)
    const root = read('../src/components/appRoot.component.ts')
    assert.match(root, /this\.profiles\.showProfileSelector\(type\)/)
    assert.match(root, /this\.profiles\.launchProfile\(profile\)/)
})


test('Session menu exposes guarded current-tab operations and View exposes four-way splits', () => {
    const menu = findClass(nodes, 'workspace-menubar')
    for (const command of ['core:duplicate-tab', 'core:rename-tab', 'core:pin-tab', 'core:close-tab']) {
        const node = elements(menu.children).find(x => x.outputs?.some(o => o.name === 'click' && o.handler.source.includes(`runWorkspaceAction("${command}")`)))
        assert.ok(node, command)
        assert.match(node.inputs.find(x => x.name === 'disabled').value.source, /activeTab/)
        assert.match(node.inputs.find(x => x.name === 'disabled').value.source, /commandBlacklist/)
        if (command === 'core:close-tab') assert.match(node.inputs.find(x => x.name === 'disabled').value.source, /effectivelyPinned/)
    }
    for (const direction of ['r', 'b', 'l', 't']) assert.ok(hasAction(menu.children, `core:split-${direction}`))
    assert.ok(hasAction(menu.children, 'toggleWorkspaceFocusLayout()'))
    const root = read('../src/components/appRoot.component.ts')
    assert.match(root, /if \(this\.config\.store\.commandBlacklist\.includes\(id\)\)/)
    assert.match(root, /this\.commands\.getActiveContexts\(\)/)
    assert.match(root, /await command\?\.run\?\.\(\)/)
})
