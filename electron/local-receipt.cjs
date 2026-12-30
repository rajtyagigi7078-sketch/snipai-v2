'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomBytes,randomUUID,createCipheriv,createDecipheriv}=require('node:crypto');

// Local receipt only. Never persist the activation key or publishable credential.
module.exports=function receipt(profile,product){
  const dir=path.join(profile,'premium-v2');
  const secret=path.join(dir,'local.bin'), file=path.join(dir,product+'.bin');
  const context=Buffer.from('snip-store:'+product+':2');
  async function atomic(target,bytes){
    const tmp=target+'.'+randomUUID();
    try{
      await fs.writeFile(tmp,bytes,{flag:'wx',mode:0o600});
      await fs.rename(tmp,target);
    }finally{await fs.rm(tmp,{force:true})}
  }
  async function prepare(){
    await fs.mkdir(dir,{recursive:true,mode:0o700});
    try{await fs.writeFile(secret,randomBytes(32),{flag:'wx',mode:0o600})}
    catch(e){if(e.code!=='EEXIST')throw e}
    const k=await fs.readFile(secret);
    if(k.length!==32)throw Error('Local Premium storage is damaged. Contact Snip Store support.');
    await fs.access(dir,fs.constants.W_OK);
  }
  async function read(){
    try{
      const data=await fs.readFile(file);
      const cipher=createDecipheriv('aes-256-gcm',await fs.readFile(secret),data.subarray(0,12));
      cipher.setAAD(context);
      cipher.setAuthTag(data.subarray(12,28));
      const r=JSON.parse(Buffer.concat([cipher.update(data.subarray(28)),cipher.final()]).toString());
      return r.product_slug===product && r.active===true && r.device_id?r:null;
    }catch{return null}
  }
  async function save({active,product_slug,device_id,key_last4}){
    if(active!==true || product_slug!==product || !/^[a-f0-9-]{32,64}$/i.test(device_id))throw Error('Invalid Premium response');
    const nonce=randomBytes(12);
    const c=createCipheriv('aes-256-gcm',await fs.readFile(secret),nonce);
    c.setAAD(context);
    const bytes=Buffer.concat([c.update(JSON.stringify({active,product_slug,device_id,key_last4:String(key_last4||'').slice(-4)})),c.final()]);
    await atomic(file,Buffer.concat([nonce,c.getAuthTag(),bytes]));
    if((await read())?.device_id!==device_id)throw Error('Could not save Premium. Retry the same key.');
  }
  return {prepare,read,save,clear:()=>fs.rm(file,{force:true})};
};
