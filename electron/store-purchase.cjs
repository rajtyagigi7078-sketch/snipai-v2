const {randomBytes}=require('node:crypto'),fs=require('node:fs/promises'),path=require('node:path');
module.exports=function store(product,{app,shell,safeStorage},legacy,request=fetch,now=Date.now){
  const file=path.join(app.getPath('userData'),product+'-pass.dat');
  let next=0,tail=Promise.resolve();
  function serial(fn){const task=tail.then(fn);tail=task.catch(()=>{});return task}
  async function read(){
    try{return JSON.parse(safeStorage.decryptString(await fs.readFile(file)))}
    catch(e){if(e.code==='ENOENT')return {};throw Error('Could not read Premium access.')}
  }
  async function save(data){
    await fs.writeFile(file+'.tmp',safeStorage.encryptString(JSON.stringify(data)));
    await fs.rename(file+'.tmp',file);
  }
  async function call(action,token,phone){
    const res=await request('https://lhwvxzumettopbydrysl.supabase.co/functions/v1/desktop-plan',{
      method:'POST',headers:{apikey:'sb_publishable_5m7VQ1dQ8jZxMPRmId-SAw_cQsDSzhK','Content-Type':'application/json'},
      body:JSON.stringify({action,product,token,phone}),signal:AbortSignal.timeout(15000)});
    if(!res.ok)throw Error('Store unavailable. Please try again later.');
    return res.json();
  }
  async function status(){
    if(await legacy())return {active:true,lifetime:true};
    const data=await read();
    if(data.token && !data.until && now()>=next){
      next=now()+10000;
      try{
        const r=await call('status',data.token);
        if(r.state==='paid' && Number.isSafeInteger(r.until))await save({...data,until:r.until});
        else if(['expired','closed'].includes(r.state))await save({});
        else return {active:false,pending:true};
        return status();
      }catch{return {active:false,pending:true,offline:true}}
    }
    return {active:data.until>now(),until:data.until,pending:!!data.token&&!data.until};
  }
  async function checkout(phone){
    const current=await status();
    if(current.active)throw Error('Premium already active.');
    let data=await read();
    if(!current.pending){
      if(!safeStorage.isEncryptionAvailable())throw Error('Secure storage unavailable.');
      if(!/^\d{10}$/.test(phone))throw Error('Enter a 10-digit mobile number.');
      const token=randomBytes(32).toString('hex');
      const r=await call('create',token,phone);
      if(!r.session||r.mode!=='production')throw Error('Checkout unavailable.');
      data={token,session:r.session,mode:r.mode};
      await save(data);
      next=0;
    }
    const fragment=new URLSearchParams({session:data.session,mode:data.mode});
    await shell.openExternal('https://snipai.co.in/desktop-checkout.html#'+fragment);
  }
  return {status:()=>serial(status),checkout:phone=>serial(()=>checkout(phone)),paid:()=>serial(async()=>(await status()).active)};
};
