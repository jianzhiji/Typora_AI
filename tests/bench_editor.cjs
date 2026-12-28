// Run from project root with Node, Playwright and Microsoft Edge installed.
// All documents and API responses are synthetic. The test never writes user files.
const {chromium} = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '../app/web');
const markdown = Array.from({length:400}, (_,i)=>
  '## 标题 '+i+'\n\n'+'这是长文档测试 **内容**，包括 English 和中文段落。'.repeat(4)+
  '\n\n'+(i%20 ? '' : '\x60\x60\x60\nfoo()\n\x60\x60\x60\n\n')).join('');

async function checkContextMenus(page) {
  await page.setViewportSize({width:1000,height:620});
  await page.evaluate(()=>bench.openFile('C:/menu.md'));
  const menu = label=>page.locator('#ctxmenu-root').getByText(label,{exact:true});
  const right = node=>node.click({button:'right',position:{x:2,y:8}});
  const text = label=>page.locator('.vditor-ir').getByText(label,{exact:true});
  const image = i=>page.locator('.vditor-ir img').nth(i);
  const markdown = ()=>page.evaluate(()=>__vditor.getValue());
  const zoom = async (i,n)=>{
    await right(image(i));
    await menu('缩放图片').hover();
    await menu(n).click();
  };
  await zoom(0,'33%');
  await zoom(1,'自定义比例…');
  await page.locator('.modal-body input').fill('42');
  await page.keyboard.press('Enter');
  await page.waitForFunction(()=>__vditor.getValue().includes('zoom:42%;'));
  assert.match(await markdown(),/title="title" style="zoom:33%;"/);
  assert.ok(Math.abs((await image(0).boundingBox()).width-66)<1);
  assert.ok(Math.abs((await image(1).boundingBox()).width-84)<1);
  await right(image(0));
  await menu('恢复原始大小').click();
  assert.doesNotMatch(await markdown(),/zoom:33%/);
  assert.match(await markdown(),/zoom:42%/);

  for (const [word,label] of [['甲','有序列表'],['乙','二级标题'],['丙','任务列表']]) {
    await right(text(word));
    await menu(label).click();
  }
  await right(text('丁'));
  const last=await menu('全选').boundingBox();
  assert.ok(last.y+last.height<=620);
  await menu('插入序列…').click();
  await page.locator('.sequence-form [name=first]').fill('3');
  await page.locator('.sequence-form [name=step]').fill('2');
  await page.locator('.sequence-form [name=count]').fill('3');
  await page.locator('.modal-footer .primary').click();
  const result = await markdown();
  assert.match(result,/1\. 甲\n\n## 乙\n\n\* \[ \] +丙/);
  assert.match(result,/3、\n\n5、\n\n7、\n\n丁/);
}

async function run() {
  const browser = await chromium.launch({channel:'msedge',headless:true});
  try {
    const page = await browser.newPage();
    const errors = [];
    let restore = false;
    page.on('pageerror',error=>errors.push(String(error)));
    await page.route('**/*',async route=>{
      const url = new URL(route.request().url());
      if (url.hostname!=='localhost') return route.abort();
      const p = url.pathname;
      if (p.endsWith('/sample.svg')) return route.fulfill({contentType:'image/svg+xml',
        body:'<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100"/></svg>'});
      if (restore && p.includes('/themes/')) await new Promise(resolve=>setTimeout(resolve,150));
      if (restore && p==='/api/session' && route.request().method()==='GET') {
        return route.fulfill({json:{sessionActive:0,sessionTabs:[
          {path:'C:/restore.md',name:'restore.md',view:{mode:'ir',top:2017}},
        ]}});
      }
      if (p.startsWith('/api/')) {
        const file = url.searchParams.get('path') || '';
        return route.fulfill({json:{
          ok:true, path:file, name:file.split('/').pop(),
          settings:{theme:restore?'dark':'light',sidebarTab:'outline',sidebarVisible:true,editorWidth:860,
            autoSave:false,codeThemeLight:'github'},
          recent:[], children:[], content:file.endsWith('long.md') ? markdown :
            file.endsWith('menu.md') ? '![a](sample.svg "title")\n\n图 ![b](sample.svg) 说明\n\n甲\n\n乙\n\n丙\n\n丁\n' :
            file.endsWith('restore.md') ? 'text\n\n'.repeat(120) : '短文档\n',
        }});
      }
      const file = path.join(root,p==='/'?'index.html':p);
      if (!fs.existsSync(file)) return route.fulfill({status:404});
      if (p==='/js/app.js') {
        return route.fulfill({contentType:'application/javascript',
          body:fs.readFileSync(file,'utf8')+
            '\nwindow.bench={activeTab,openFile,activateTab,state,find:()=>findBar};'});
      }
      return route.fulfill({path:file});
    });
    await page.goto('http://localhost/?nobridge&debug&open=C:/long.md');
    await page.waitForFunction(()=>window.bench?.activeTab() && window.__vditor);
    await page.waitForTimeout(1000);
    await page.evaluate(()=>bench.openFile('C:/short.md'));
    const toggle = ()=>page.evaluate(()=>{
      const other = bench.state.tabs.find(t=>t!==bench.activeTab());
      const start = performance.now();
      bench.activateTab(other.id);
      __vditor.vditor.ir.element.getBoundingClientRect();
      return Math.round(performance.now()-start);
    });
    const switches = [];
    for (let i=0;i<7;i++) {
      if (i) await toggle();
      switches.push(await toggle());
      await page.waitForTimeout(60);
    }
    assert.equal(await page.locator('.outline-item').count(),400);
    const searches = await page.evaluate(()=>Array.from({length:6},()=>{
      const start = performance.now();
      const count = bench.find().collectIr(/English/g).length;
      return {count,ms:+(performance.now()-start).toFixed(1)};
    }));
    assert.ok(searches.every(r=>r.count===1600));
    await page.locator('.vditor-ir p').nth(210).click();
    await page.keyboard.press('End');
    await page.waitForTimeout(650);
    const start = Date.now();
    await page.keyboard.type('abcdefghijklmnop',{delay:125});
    const typing = Date.now()-start;
    await page.waitForFunction(()=>bench.activeTab().content.includes('abcdefghijklmnop'));
    await toggle();
    await toggle();
    assert.equal(await page.evaluate(()=>bench.find().collectIr(/abcdefghijklmnop/g).length),1);
    assert.deepEqual(await page.evaluate(()=>window.__errs),[]);
    // A late theme must not shift a restored document through scroll anchoring.
    restore = true;
    await page.goto('http://localhost/?nobridge&debug');
    await page.waitForFunction(()=>window.bench?.activeTab()?.name==='restore.md' &&
      document.getElementById('vditorContentTheme')?.sheet);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    assert.equal(await page.evaluate(()=>__vditor.vditor.ir.element.scrollTop),2017);
    await checkContextMenus(page);
    assert.deepEqual(await page.evaluate(()=>window.__errs),[]);
    assert.deepEqual(errors,[]);
    console.log({characters:markdown.length, switchMs:switches, findMs:searches.map(r=>r.ms),
      typingIncludingDelayMs:typing});
  } finally {
    await browser.close();
  }
}

run().catch(err=>{console.error(err); process.exitCode=1;});
