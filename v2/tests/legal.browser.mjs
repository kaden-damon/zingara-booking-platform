import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

// Release baselines for title, summary and ordered sections. Reconcile against
// the signed-off source before changing these independent regression values.
export const expectedLegal=[
  ['terms-and-conditions','Terms & Conditions','3254aad745400bbaf7810ae9f70eb7922bdd79ab1d9a3c92f5e7bfd2ca3647e1'],
  ['booking-terms','Booking Terms','8b66a02559165db9b51309e00767bc9385ebfa69e4943c718b97fbf8e850e04b'],
  ['booking-and-cancellation-policy','Booking & Cancellation Policy','34df228f9399b7fbf1f263aacda761ce92f1c1ffc485e7465bcfda17de7d93af'],
  ['payment-terms','Payment Terms','d1c95a54e29da7e5b2f1acf463175c399e5226e04740a36740f7bdd58763bde3'],
  ['privacy-policy','Privacy Policy','838d395ea55107fb23c3811e342f7c77c78d788f18ca75d2f0be2f5f91eb1424'],
  ['cookie-policy','Cookie Policy','b4adb49580651b7636870888c52909ef96d2c90abef8681b8ea019773525fc0e'],
  ['access-to-information-paia','Access to Information (PAIA)','e60ce2fbced27f55c8e57dca7737964a4fe7893fff8b42930b6e5f856ae5c072'],
  ['security','Security','ba6e6333fa5359f99569816daf804203b1c6c1371e1e803a8c4e2364e3110c13'],
  ['contact-and-company-information','Contact & Company Information','ed8c88a035936c1962d9e93d790a44fe7ca58c8f5cd998d2b6ef99adea92778c'],
];
export const legalDigest=content=>createHash('sha256').update(JSON.stringify(content)).digest('hex');

export async function legalCheck(page) {
  assert.equal(process.env.Z2_QA,'1');
  const origin='http://localhost:4270';
  const main=page.getByRole('main');
  const title=name=>main.getByRole('heading',{level:1,name,exact:true}).waitFor();
  const link=name=>main.getByRole('link',{name,exact:true});
  const viewport=page.viewportSize();
  const brands=async label=>{
    await main.getByText(label,{exact:true}).waitFor();
    const images=main.locator('article footer img');
    assert.equal(await images.count(),7);
    assert.ok(await images.evaluateAll(nodes=>Promise.all(nodes.map(async img=>{
      await img.decode();
      return img.naturalWidth>0 && img.getAttribute('src').startsWith('/brand/payment/');
    })).then(values=>values.every(Boolean))));
  };
  try {
    const initial=await page.goto(origin+'/book?policy=all');
    assert.equal(initial.headers()['x-z2-qa'],'1');
    await title('Legal Centre');
    await brands('Accepted Online Payment Methods');
    const index=main.getByRole('navigation',{name:'Royal Decrees'});
    assert.equal(await index.getByRole('link').count(),9);
    const summaries=await index.locator('small').allTextContents();
    await page.setViewportSize({width:390,height:844});
    for (const [i,[slug,name,digest]] of expectedLegal.entries()) {
      const href='/book?policy='+slug;
      assert.equal(await link(name).getAttribute('href'),href);
      await link(name).press('Enter');
      await title(name);
      assert.equal(page.url(),origin+href);
      const actual=await main.locator('article').evaluate(article=>({
        title:article.querySelector('h1').textContent,
        summary:article.querySelector('header p').textContent,
        sections:[...article.querySelectorAll('section')].map(section=>({
          heading:section.querySelector('h2').textContent,
          body:[...section.querySelectorAll('p')].map(p=>p.textContent),
          items:section.querySelector('ul')?[...section.querySelectorAll('li')].map(li=>li.textContent):undefined,
        })),
      }));
      assert.equal(actual.summary,summaries[i]);
      assert.equal(legalDigest(actual),digest,name);
      assert.ok(await main.locator('article a').evaluateAll(nodes=>nodes.every(a=>a.origin===location.origin)));
      if(slug==='payment-terms')await brands('PayFast-Approved Payment Branding');
      else assert.equal(await main.locator('article footer').count(),0);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name);
      await link('Back To Royal Decrees').press('Enter');
      await title('Legal Centre');
    }
    await link('Book your evening').press('Enter');
    await title('Book your evening');
    assert.equal(await link('Legal Centre').getAttribute('href'),'/book?policy=all');
  } finally { if(viewport)await page.setViewportSize(viewport); }
}
