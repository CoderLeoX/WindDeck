import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { normalizeSerialRecordingSettings } from '../../tabby-terminal/src/recording/serialRecording'

function load (relative: string, modules: Record<string, any>) {
    const { outputText } = ts.transpileModule(readFileSync(new URL(relative, import.meta.url), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, experimentalDecorators: true, esModuleInterop: true },
    })
    const m = { exports: {} as Record<string, any> }
    new Function('require', 'module', 'exports', outputText)((name: string) => modules[name] ?? {}, m, m.exports)
    return m.exports
}

test('SSH and existing serial settings edit only overridden leaves; inherited profile/group defaults remain live', () => {
    const { ConfigProxy } = load('../../tabby-core/src/services/config.service.ts', {
        '@angular/core': { Injectable: () => (v: unknown) => v, Inject: () => () => {}, Optional: () => () => {} },
        'deep-equal': (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b),
        'clone-deep': (v: unknown) => structuredClone(v),
    })
    const { SSHProfileSettingsComponent } = load('../src/components/sshProfileSettings.component.ts', {
        '@angular/core': { Component: () => (v: unknown) => v, ViewChild: () => () => {} },
        'tabby-core': { Platform: {} }, 'tabby-terminal': { normalizeSerialRecordingSettings },
    })
    const { SerialProfileSettingsComponent } = load('../../tabby-serial/src/components/serialProfileSettings.component.ts', {
        '@angular/core': { Component: () => (v: unknown) => v },
        'tabby-core': { Platform: {} }, '../serialRecording': { normalizeSerialRecordingSettings },
    })
    for (const component of [SSHProfileSettingsComponent, SerialProfileSettingsComponent]) {
        const real = { options: {} as Record<string, any> }
        const defaults = { options: { recording: normalizeSerialRecordingSettings({ autoStart: true, directory: '/default' }) } }
        const editor = Object.create(component.prototype)
        editor.profile = new ConfigProxy(real, defaults)
        assert.equal(normalizeSerialRecordingSettings(editor.profile.options.recording).autoStart, true)
        if (component === SSHProfileSettingsComponent) editor.updateRecording('autoStart', false)
        else editor.updateRecording({ ...normalizeSerialRecordingSettings(editor.profile.options.recording), autoStart: false })
        assert.deepEqual(real.options.recording, { autoStart: false })
        editor.profile.__setDefaults({ options: { recording: normalizeSerialRecordingSettings({ autoStart: true, directory: '/new-default' }) } })
        assert.equal(editor.profile.options.recording.directory, '/new-default')
        assert.equal(editor.profile.options.recording.autoStart, false)
    }
})
