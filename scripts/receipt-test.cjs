const fs=require('node:fs/promises'),assert=require('node:assert/strict'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const local=require('../electron/local-receipt.cjs');
(async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'license-qa-'))
 for(const product of ['capsnip','snip-ai']){
 const r=local(dir,product),id=crypto.randomUUID()
 await r.prepare()
 assert.equal(await r.read(),null)
 await assert.rejects(r.save({active:false,product_slug:product,device_id:id}))
 await r.save({active:true,product_slug:product,device_id:id,key_last4:'test'})
 assert.equal((await local(dir,product).read()).device_id,id)
 const file=path.join(dir,'premium-v2',product+'.bin')
 const bytes=await fs.readFile(file)
 assert(!bytes.includes(id))
 bytes[35]^=1
 await fs.writeFile(file,bytes)
 assert.equal(await r.read(),null)
 await r.clear()
 }
 await fs.rm(dir,{recursive:true})
 console.log('Receipt persistence and integrity tests passed')
})()
