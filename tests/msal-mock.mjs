// Test bundle only; never imported by the production build.
const key='atlas-e2e-account',mode=()=>localStorage.getItem('atlas-e2e-auth-mode');const count=name=>sessionStorage.setItem(name,String(Number(sessionStorage.getItem(name)||0)+1));const account=()=>({homeAccountId:localStorage.getItem(key)||'mock-account-a',username:localStorage.getItem(key)||'mock-account-a'});
export class PublicClientApplication{
 async initialize(){}
 async handleRedirectPromise(){const redirect=sessionStorage.getItem('atlas-e2e-redirect');if(!redirect)return null;sessionStorage.removeItem('atlas-e2e-redirect');if(redirect==='consent_required')throw {errorCode:'consent_required'};return {account:account()}}
 getAllAccounts(){return mode()==='cache-missing'?[]:[account()]}
 setActiveAccount(){}
 async ssoSilent({loginHint}){count('atlas-e2e-sso-count');sessionStorage.setItem('atlas-e2e-sso-hint',loginHint||'');if(mode()==='recover'||mode()==='blocked')throw {errorCode:'interaction_required'};if(mode()==='silent-recover')localStorage.removeItem('atlas-e2e-auth-mode');return {account:account(),accessToken:account().homeAccountId}}
 async acquireTokenSilent({account}){if(mode()==='recover'||mode()==='blocked'||mode()==='silent-recover')throw {errorCode:'interaction_required'};return {account,accessToken:account.homeAccountId}}
 async loginRedirect({prompt,loginHint}){count('atlas-e2e-login-count');sessionStorage.setItem('atlas-e2e-login-request',JSON.stringify({prompt,loginHint}));if(mode()==='recover'){if(prompt==='none'){sessionStorage.setItem('atlas-e2e-redirect','consent_required');location.reload();return}localStorage.removeItem('atlas-e2e-auth-mode')};if(prompt==='select_account')localStorage.setItem(key,'mock-account-b');sessionStorage.setItem('atlas-e2e-redirect','1');location.reload()}
 async logoutRedirect(){location.reload()}
}
export async function broadcastResponseToMainFrame(){}
