// The legacy isolated serial lifecycle tests transpile production TypeScript
// before webpack links tabby-terminal. Resolve the tab-owned logging pair and
// panel through those same real source modules; only Angular's UI decorators
// are inert because these tests exercise the serial lifecycle, not the DOM.
module.exports = (load, { logCore, recordingCore, deadline, Dummy, identity }) => {
    const prefix = '../../tabby-terminal/src/recording/'
    const manual = load(prefix + 'manualRecordingStart.ts', { './serialRecording': recordingCore })
    const opener = load(prefix + 'currentLogOpener.ts', { './serialDeadline': deadline })
    const settings = load(prefix + 'profileRecordingSettings.ts', { './dailySessionLog': logCore, './serialRecording': recordingCore })
    const quickCommands = load('../../tabby-terminal/src/quickCommands.ts')
    const terminal = { ...manual, ...opener, ...settings, ...quickCommands }
    const decorator = () => () => undefined
    const angular = { Injector: Dummy, Component: () => identity, ViewChild: decorator, Input: decorator, Output: decorator, EventEmitter: Dummy }
    const panel = load('components/serialRecordingPanel.component.ts', {
        '@angular/core': angular, 'tabby-core': { ConfigService: Dummy }, 'tabby-terminal': terminal,
        '../serialRecording': recordingCore, '../currentLogOpener': opener,
    })
    return { angular, terminal, panel }
}
