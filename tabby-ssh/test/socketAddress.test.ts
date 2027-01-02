import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// Exercise the actual production direct-socket branch without opening a
// connection. The native integration separately accepts an IPv6 socket.
const source = readFileSync(new URL('../src/session/ssh.ts', import.meta.url), 'utf8')
const branch = source.match(/const host = identityTarget\.host\.trim\(\)\r?\n\s*const socketHost = [^\r\n]+\r?\n\s*transport = await russh\.SshTransport\.newSocket\([^\r\n]+\)/)?.[0]
assert.ok(branch)
const resolveSocket = new Function('identityTarget', 'russh', 'return (async()=>{let transport;'+branch+';return transport})()')
test('direct socket separates raw IPv6 and port; existing DNS, IPv4 and bracketed profiles retain routing', async () => {
    const russh = { SshTransport: { newSocket: async (value: string) => value } }
    for (const [host, port, expected] of [
        ['::1', 22, '[::1]:22'], ['2001:db8::1', 2222, '[2001:db8::1]:2222'],
        ['[::1]', 2222, '[::1]:2222'], ['HOST.Example', 22, 'HOST.Example:22'],
        [' 127.0.0.1 ', 2222, '127.0.0.1:2222'],
    ]) {
        assert.equal(await resolveSocket({host, port}, russh), expected)
    }
})
