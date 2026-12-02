// Serve dist/holm/web on localhost:8421 first. The real editor runs with
// synthetic session responses; no identity provider or production data is used.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const origin='http://127.0.0.1:8421';
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
try {
  for (const [width,member] of [[1280,false],[390,false],[1280,true],[390,true]]) {
    const ctx=await browser.newContext({viewport:{width,height:820}});
    try {
      const page=await ctx.newPage(); page.setDefaultTimeout(12000);
      let signedIn=member, signOuts=0;
      await page.route('**/api/session',r=>r.fulfill({json:signedIn?{member:true,account:'/auth/account',logout:'/auth/logout'}:{member:false,login:'/auth/login?redirect=%2F'}}));
      await page.route('**/auth/login?*',r=>r.fulfill({body:'Local sign-in',contentType:'text/plain'}));
      await page.route('**/auth/logout',r=>{assert.equal(r.request().method(),'POST');signedIn=false;signOuts++;return r.fulfill({json:{}});});
      await page.goto(origin);await page.getByRole('button',{name:'Holm account'}).waitFor();
      await page.getByTestId('main-menu-trigger').click();
      const menu=page.locator('.dropdown-menu');
      assert.equal(await menu.getByText(/sign up|excalidraw\+/i).count(),0);
      const action=menu.getByText(member?'Sign out':'Sign in',{exact:true});await action.waitFor();
      assert.equal(await menu.getByText('Account',{exact:true}).count(),0);
      assert.equal(await menu.getByText(member?'Sign in':'Sign out',{exact:true}).count(),0);
      await action.click();
      if(member){
        await page.waitForFunction(()=>!document.querySelector('.dropdown-menu'));assert.equal(signOuts,1);
      }else{
        await page.waitForURL(origin+'/auth/login?redirect=%2F');assert.equal(ctx.pages().length,1);
      }
      console.log(`${width}px ${member?'member logout':'guest login'}: same-site account flow OK`);
    }finally{await ctx.close();}
  }
}finally{await browser.close();}
