'use strict';
const { createHash, timingSafeEqual } = require('node:crypto');
const fs = require('node:fs');
const { mkdtemp, rm, rename } = require('node:fs/promises');
const { join } = require('node:path');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');

const feed = 'https://snipai.co.in/updates.json';
const releases = 'https://github.com/rajtyagigi7078-sketch/snipai-v2/releases/download/';
const validVersion = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;
function isNewer(version, current) {
  if (!validVersion.test(version) || !validVersion.test(current)) return false;
  const installed = current.split('.').map(Number);
  const next = version.split('.').map(Number);
  const index = next.findIndex((part,i)=>part!==installed[i]);
  return index >= 0 && next[index] > installed[index];
}

async function verifyWindowsPublisher(path){
  const command = "$signature=Get-AuthenticodeSignature -LiteralPath $env:SNIP_UPDATE_INSTALLER; if($signature.SignerCertificate.Thumbprint -ne '06D0FFF7137441CA83E81A89175222BAFA54D34B' -or $signature.Status -notin @('Valid','NotTrusted','UnknownError')){exit 1}";
  try{
    await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],
      {env:{...process.env,SNIP_UPDATE_INSTALLER:path},windowsHide:true,timeout:30000});
  }catch{throw Error('The update is not signed by the expected Snip AI publisher.');}
}

function createUpdater({app,shell,free,busy,progress}) {
  const mac = process.platform === 'darwin';
  const os = mac ? 'macos' : 'windows';
  const edition = free ? 'free' : 'paid';
  const arch = process.arch;
  // Launching electron/main.mjs directly reports Electron's version during development.
  const version = app.isPackaged === false ? require('../package.json').version : app.getVersion();
  let running = false;
  let ready = null;
  async function check() {
    if (!['win32','darwin'].includes(process.platform)) return {version,update:null};
    const response = await fetch(feed,{signal:AbortSignal.timeout(12000),cache:'no-store'});
    if (!response.ok) throw Error('Could not check for updates. Try again later.');
    const update = (await response.json())[`${os}-${edition}-${arch}`];
    if (!update || !isNewer(update.version,version)) return {version,update:null};
    const name = `Snip-AI${free?'-Free':''}-${update.version}${mac?`-mac-${arch}.dmg`:'-Setup.exe'}`;
    const tag = `v${update.version}-${os}${free?'-free':''}`;
    if (update.url !== releases+tag+'/'+name || !/^[a-f0-9]{64}$/.test(update.sha256) ||
        !Number.isSafeInteger(update.bytes) || update.bytes < 1 || update.bytes > 2_000_000_000) {
      throw Error('The update file could not be verified.');
    }
    return {version,update:{version:update.version,url:update.url,bytes:update.bytes,sha256:update.sha256,name}};
  }
  async function install(requestedVersion) {
    if (running || busy()) throw Error('Finish the current job before updating.');
    running = true;
    let folder;
    try {
      const {update} = await check();
      if (!update || update.version!==requestedVersion) throw Error('The available update changed. Check again.');
      if (mac) { await shell.openExternal(update.url); return {opened:'dmg'}; }
      if (ready?.version !== update.version || ready.sha256 !== update.sha256 || !fs.existsSync(ready.path)) {
        folder = await mkdtemp(join(app.getPath('temp'),'snip-update-'));
        const partial=join(folder,'download.partial');
        const response = await fetch(update.url,{signal:AbortSignal.timeout(900000)});
        if (!response.ok || !response.body || new URL(response.url).protocol!=='https:') throw Error('The update download failed.');
        const hash=createHash('sha256');
        let received=0, lastProgress=0;
        await pipeline(Readable.fromWeb(response.body),new Transform({
          transform(chunk,_encoding,done){
            received+=chunk.length;
            if(received>update.bytes) return done(Error('The update file exceeded its expected size.'));
            hash.update(chunk);
            const now=Date.now();
            if(now-lastProgress>250){lastProgress=now;progress(Math.floor(received*100/update.bytes));}
            done(null,chunk);
          },
        }),fs.createWriteStream(partial,{flags:'wx'}));
        if(received!==update.bytes || !timingSafeEqual(hash.digest(),Buffer.from(update.sha256,'hex'))) throw Error('The update file did not pass verification.');
        const target=join(folder,update.name);
        await rename(partial,target);
        ready={version:update.version,sha256:update.sha256,path:target};
        folder=undefined;
      } else {
        const hash=createHash('sha256');
        for await(const chunk of fs.createReadStream(ready.path))hash.update(chunk);
        if(hash.digest('hex')!==update.sha256){
          await rm(ready.path,{force:true});
          ready=null;
          throw Error('The cached update failed verification. Tap Update to download it again.');
        }
      }
      await verifyWindowsPublisher(ready.path);
      if (busy()) throw Error('Update downloaded. Finish the current job, then press Update again.');
      await new Promise((resolve,reject)=>{
        const installer=spawn(ready.path,['--updated'],{detached:true,stdio:'ignore'});
        installer.once('error',reject);
        installer.once('spawn',()=>{installer.unref();resolve();});
      });
      setTimeout(()=>app.quit(),500);
      return {opened:'installer'};
    } finally {
      running=false;
      if(folder)await rm(folder,{recursive:true,force:true}).catch(()=>{});
    }
  }
  return {check,install};
}
module.exports={createUpdater,isNewer};
