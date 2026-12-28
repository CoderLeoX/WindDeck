const assert = require('node:assert/strict')
const fs = require('node:fs')
const russh = require(process.env.WINDDECK_RUSSH_MODULE || 'russh')
async function main(){
 const [port,keyPath,hash,fingerprint]=process.argv.slice(2)
 const kp=await russh.KeyPair.parse(fs.readFileSync(keyPath,'utf8'))
 assert.equal(kp.algorithm,'ssh-rsa')
 let client, result, error, auth
 try{
  client=await russh.SSHClient.connect(await russh.SshTransport.newSocket('127.0.0.1:'+port),async key=>{
   const fp=key.fingerprint();return fp.replace(/^SHA256:/,'').replace(/=+$/,'')===fingerprint
  },{connectionTimeoutSeconds:5})
  const none=await client.authenticateNone('synthetic-rsa')
  assert.deepEqual(none.remainingMethods,['publickey'])
  result=await client.authenticateWithKeyPair('synthetic-rsa',kp,hash==='null'?null:hash)
  auth=result instanceof russh.AuthenticatedSSHClient
 }catch(e){error=String(e);auth=false}
 try{await (auth?result:client)?.disconnect()}catch{}
 console.log(JSON.stringify({hash,auth,error:error??null,keyAlgorithm:kp.algorithm}))
}
main().then(()=>process.exit(0),e=>{console.error(e);process.exit(2)})
