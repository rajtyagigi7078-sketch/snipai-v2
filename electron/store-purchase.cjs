const {randomBytes}=require('node:crypto'),fs=require('node:fs/promises'),path=require('node:path');
module.exports=function store(product,{app,shell,safeStorage},legacy,request=fetch,now=Date.now){
  const file=path.join(app.getPath('userData'),product+'-pass.dat');
const base=app.getPath('userData');
  const local=require('./annual-cache.cjs')(base,product);
  async function redeem(input){
    const code=String(input||'').trim().toUpperCase().replace(/[‐‑‒–—−]/g,'-').replace(/\s+/g,'');
    const prefix=product==='capsnip'?'REF-CAP-':'REF-AI-';
    if(!code.startsWith(prefix))throw Error('Use a referral code for '+(product==='capsnip'?'CapSnip':'Snip AI')+'.');
    if(!/^[A-Z0-9]{6}-[A-Z0-9]{6}-[A-Z0-9]{6}$/.test(code.slice(prefix.length)))throw Error('Check the referral code and try again.');
    if(await legacy())return {active:true,lifetime:true};
    const active=await local.read('referral').catch(()=>null);
    if(active?.until>now())return {active:true,until:active.until};
    const paid=await read().catch(()=>null);
    if(paid?.until>now())return {active:true,until:paid.until};
    const token=await local.device();
    const r=await call('redeem',token,undefined,code);
    if(r.state!=='paid'||!Number.isSafeInteger(r.until)||r.until<=now()){
      throw Error(r.state==='used'?'This code is already linked to another device.':r.state==='expired'?'This referral code has expired.':'Invalid referral code for this app.');
    }
    await local.save('referral',{until:r.until});
    return {active:true,until:r.until};
  }

  let next=0,tail=Promise.resolve();
  function serial(fn){const task=tail.then(fn);tail=task.catch(()=>{});return task}
  async function read(){
    const fresh=await local.read('payment');
    if(fresh)return fresh;

    try{const previous=await fs.readFile(file);return JSON.parse(safeStorage.decryptString(previous))}
    catch(e){if(e.code==='ENOENT')return {};throw Error('Could not read Premium access.')}
  }
  async function save(data){
    return local.save('payment',data);

  }
  let inFlight
  function offer(){
    if(!inFlight)inFlight=request('https://lhwvxzumettopbydrysl.supabase.co/functions/v1/store-annual',{cache:'no-store',signal:AbortSignal.timeout(6500)}).then(async r=>{
      if(!r.ok)throw Error('Offline')
      const data=await r.json(),amount=data.prices?.[product],bundle=data.prices?.bundle
      if(!Number.isSafeInteger(amount)||amount<1||amount>99999||!data.annual)throw Error('Invalid plan')
      return {amount,name:data.discounted?.[product]?String(data.name||'Sale').slice(0,60):'',bundle:Number.isSafeInteger(bundle)&&bundle>0?bundle:0}
    }).catch(()=>null).finally(()=>{inFlight=null})
    return inFlight
  }
  async function call(action,token,phone,code,quote){
    const res=await request('https://lhwvxzumettopbydrysl.supabase.co/functions/v1/desktop-plan',{
      method:'POST',headers:{apikey:'sb_publishable_5m7VQ1dQ8jZxMPRmId-SAw_cQsDSzhK','Content-Type':'application/json'},
      body:JSON.stringify({action,product,token,phone,code,plan:'annual-v3',quote}),signal:AbortSignal.timeout(15000)});
    if(res.status===409&&action==='create')throw Error('Price changed. Review the latest offer.')
    if(!res.ok)throw Error('Store unavailable. Please try again later.');
    return res.json();
  }
  async function status(){
    if(await legacy())return {active:true,lifetime:true};
    const ref=await local.read('referral').catch(()=>null);
    if(ref?.until>now())return {active:true,until:ref.until};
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
  async function checkout(phone,quote){
    const current=await status();
    if(current.active)throw Error('Premium already active.');
    let data=await read();
    if(!current.pending){
      await local.device();
      if(!/^\d{10}$/.test(phone))throw Error('Enter a 10-digit mobile number.');
      const token=randomBytes(32).toString('hex');
      const r=await call('create',token,phone,undefined,quote);
      if(!r.session||r.mode!=='production')throw Error('Checkout unavailable.');
      data={token,session:r.session,mode:r.mode};
      await save(data);
      next=0;
    }
    const fragment=new URLSearchParams({session:data.session,mode:data.mode});
    await shell.openExternal('https://snipai.co.in/desktop-checkout.html#'+fragment);
  }
  return {offer,bundle:()=>shell.openExternal("https://snipai.co.in/premium?app=bundle"),redeem:code=>serial(()=>redeem(code)),status:()=>serial(status),checkout:(phone,quote)=>serial(()=>checkout(phone,quote)),paid:()=>serial(async()=>(await status()).active)};
};

