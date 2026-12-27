// Dependency-free recovery test for exact production quickConnect body. Test-only
// removes the TypeScript non-null assertion; no user device is opened or queried.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process')
const file='tabby-serial/src/profiles.ts',root=process.env.SOURCE_ROOT||path.resolve(__dirname,'..','..')
const source=process.env.BASELINE==='1'?cp.execFileSync('git',['show','HEAD:'+file],{cwd:root,encoding:'utf8'}):fs.readFileSync(path.join(root,file),'utf8')
const start=source.indexOf('    quickConnect (query: string): PartialProfile<SerialProfile> {')
assert.ok(start>=0);const end=source.indexOf('\n    intoQuickConnectString',start);assert.ok(end>start)
const body=source.slice(source.indexOf('{',start)+1,source.lastIndexOf('}',end)).replaceAll('suffix!','suffix')
const Platform={Linux:'Linux',Windows:'Windows',Web:'Web'},known=new Set(),probes=[]
const quick=new Function('query','Platform','require',body),ctx={hostApp:{platform:Platform.Linux}}
const parse=q=>quick.call(ctx,q,Platform,n=>{assert.equal(n,'fs');return {existsSync:p=>{probes.push(p);return known.has(p)}}}).options
const expected=(port,baudrate=115200)=>({port,baudrate})
test('normal Linux tty and by-id paths, explicit speed suffix',()=>{for(const p of ['/dev/ttyUSB0','/dev/ttyACM0','/dev/serial/by-id/usb-FTDI-if00-port0']){assert.deepEqual(parse(p),expected(p));assert.deepEqual(parse(p+'@9600'),expected(p,9600))}})
test('by-id naming punctuation remains intact',()=>{for(const p of ['/dev/serial/by-id/usb-Vendor:Device-if00','/dev/serial/by-id/usb-Vendor@Device-if00','/dev/serial/by-id/usb-Vendor:Device@Unit-if00']){assert.deepEqual(parse(p),expected(p));assert.deepEqual(parse(p+'@9600'),expected(p,9600))}})
test('existing COM and colon speed suffix',()=>{assert.deepEqual(parse('COM10@9600'),expected('COM10',9600));assert.deepEqual(parse('/dev/ttyUSB0:9600'),expected('/dev/ttyUSB0',9600))})
test('numeric-suffix real path preference, numeric colon literal when unplugged',()=>{const p='/dev/serial/by-id/usb-Vendor@9600';known.add(p);assert.deepEqual(parse(p),expected(p));assert.deepEqual(parse(p+'@19200'),expected(p,19200));const colon='/dev/serial/by-id/usb-Vendor:123';assert.deepEqual(parse(colon),expected(colon));assert.deepEqual(parse(colon+'@9600'),expected(colon,9600))})
test('invalid numeric suffix is not silently truncated; Windows/Web and bare/invalid Linux paths never query fs',()=>{probes.length=0;for(const platform of [Platform.Windows,Platform.Web]){ctx.hostApp.platform=platform;assert.deepEqual(parse('COM10@12345'),expected('COM10',12345));assert.deepEqual(parse('COM10:9600'),expected('COM10',9600));assert.deepEqual(parse('/dev/ttyUSB0@9600'),expected('/dev/ttyUSB0',9600));assert.deepEqual(parse('COM10@9600.5'),expected('COM10@9600.5'))}ctx.hostApp.platform=Platform.Linux;for(const p of ['/dev/ttyUSB0','/dev/ttyUSB0@0','/dev/ttyUSB0@9999999999999999999999','/dev/ttyUSB0@9600.5','/dev/serial/by-id/Vendor:123'])assert.deepEqual(parse(p),expected(p));assert.deepEqual(probes,[]);assert.deepEqual(parse('/dev/ttyUSB0@9600'),expected('/dev/ttyUSB0',9600));assert.deepEqual(probes,['/dev/ttyUSB0@9600'])})
