const UPGRADE_MESSAGE='Upgrade to Premium';
function createFreePlan(profile,hasLicense,now){
  const quota=require('./daily.cjs')(profile,hasLicense,now);
  async function checkCaption(theme, included) {
    if (theme && theme !== 'none' && !included.includes(theme) && !(await hasLicense())) {
      throw new Error(`This caption style is locked. ${UPGRADE_MESSAGE}.`);
    }
  }

  async function checkPreviewEditor() {
    if (!(await hasLicense())) throw new Error(`Preview editor is locked. ${UPGRADE_MESSAGE}.`);
  }

  return {...quota,useLink:quota.consume,checkCaption,checkPreviewEditor};
}
module.exports={createFreePlan};
