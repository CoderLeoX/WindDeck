import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import pug from 'pug'
import { parseTemplate } from '@angular/compiler'

test('dual-pane SFTP template parses and preserves actual explicit desktop transfer controls', () => {
    const template = readFileSync(new URL('../src/components/sftpPanel.component.pug', import.meta.url), 'utf8')
    // The legacy close icon is a webpack-resolved static SVG, not an Angular expression.
    const html = pug.render(template.replace(/!\{require\([^\n]+\)\}/g, ''))
    const parsed = parseTemplate(html, 'sftp-dualpane')
    assert.deepEqual(parsed.errors ?? [], [])
    assert.match(html, /showLocalPane &amp;&amp; canShowLocalPane|showLocalPane && canShowLocalPane/)
    assert.match(html, /uploadSelectedLocal\(\)/)
    assert.match(html, /downloadSelectedRemote\(\)/)
    assert.match(html, /canUploadLocal/)
    assert.match(html, /canDownloadLocal/)
    assert.match(html, /selectRemote\(item\)/)
    assert.match(html, /onRemoteRowKeyDown\(\$event, item\)/)
    assert.match(html, /onLocalRowKeyDown\(\$event, item\)/)
    assert.match(html, /aria-label="Remote file browser"/)
    assert.match(html, /aria-label="Local file browser"/)
    assert.match(html, /aria-label="Copy remote directory path"/)
    assert.match(html, /copyRemoteDirectory\(\)/)
    assert.match(html, /canCopyRemoteDirectory/)
    for (const method of ['goBack', 'goForward', 'refreshRemote', 'refreshLocal', 'editPath']) assert.ok(html.includes(method + "()"))
})
