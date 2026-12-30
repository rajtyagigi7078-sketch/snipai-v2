const { readFile, writeFile, rename, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');

const releaseUrl = 'https://lhwvxzumettopbydrysl.supabase.co/functions/v1/store-release-license';
const activationUrl = releaseUrl.replace('store-release-license', 'store-activate-license');

function createUninstallLicense(profile, encryption, request = fetch) {
  const receipt = process.platform==='darwin' ? require('./local-receipt.cjs')(profile,'snip-ai') : null;
  const credential = join(profile, 'uninstall-license.bin');
  const marker = join(profile, 'license-released');

  function validate({key, deviceId, publishableKey}) {
    if (!/^SNIP-AI-[A-Z0-9-]{8,80}$/.test(key) || !/^[a-f0-9-]{32,64}$/i.test(deviceId) ||
        !/^(sb_publishable_[\w-]+|eyJ[\w.-]+)$/.test(publishableKey)) throw new Error('Invalid uninstall credential.');
  }

  async function save({key, deviceId, publishableKey}) {
    if (!encryption.isEncryptionAvailable()) throw new Error('System credential protection is unavailable.');
    validate({key, deviceId, publishableKey});
    const temp = credential + '.' + randomUUID();
    try {
      await writeFile(temp, encryption.encryptString(JSON.stringify({key, deviceId, publishableKey})));
      await rename(temp, credential);
      await rm(marker, {force:true});
    } finally {
      await rm(temp, {force:true});
    }
  }

  async function activate(activation) {
    validate(activation);
    if(receipt) await receipt.prepare();
    else if(!encryption.isEncryptionAvailable()) throw Error('System credential protection is unavailable.');
    const { key, deviceId, publishableKey } = activation;
    const response = await request(activationUrl, {
      method: 'POST',
      headers: { apikey: publishableKey, 'Content-Type': 'application/json', ...(publishableKey.startsWith('eyJ') ? { Authorization: 'Bearer ' + publishableKey } : {}) },
      body: JSON.stringify({ product_slug: 'snip-ai', license_key: key, device_id: deviceId }),
      signal: AbortSignal.timeout(20000),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || data?.active !== true || data.product_slug !== 'snip-ai') {
      throw new Error(data?.error || 'This key could not activate Snip AI.');
    }
    if(data.device_id && data.device_id!==deviceId)throw Error('Unexpected activation response.');
    if(receipt){
      await receipt.save({active:true,product_slug:'snip-ai',device_id:deviceId,key_last4:key.slice(-4)});
      await rm(marker,{force:true});
    }else await save(activation);
    return { active: true, product_slug: 'snip-ai', key_last4: data.key_last4 || key.slice(-4) };
  }

  async function isActive() {
    if(receipt)return Boolean(await receipt.read());
    try {
      validate(JSON.parse(encryption.decryptString(await readFile(credential))));
      return true;
    } catch {
      return false;
    }
  }

  async function clear() {
    if(receipt)await receipt.clear();
    await writeFile(marker, '');
    await rm(credential, {force:true});
  }

  async function release() {
    const encrypted = await readFile(credential).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (!encrypted) return;
    const {key, deviceId, publishableKey} = JSON.parse(encryption.decryptString(encrypted));
    const response = await request(releaseUrl, {
      method: 'POST',
      headers: { apikey: publishableKey, 'Content-Type': 'application/json', ...(publishableKey.startsWith('eyJ') ? {Authorization: 'Bearer '+publishableKey} : {}) },
      body: JSON.stringify({product_slug:'snip-ai', license_key:key, device_id:deviceId}),
      signal: AbortSignal.timeout(15000),
    });
    const data = await response.json();
    if (!response.ok || data?.released !== true) throw new Error('Device release failed.');
    await clear();
  }

  return {activate, isActive, clear, release, marker};
}

module.exports = {createUninstallLicense};
