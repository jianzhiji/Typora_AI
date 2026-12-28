import {apiGet, apiPost, apiUpload} from './api.js';
import {openModal, showContextMenu, toast} from './ui.js';

// Excel 在剪贴板中以制表符分列，含换行的单元格用双引号包围。
export function sheetMarkdown(text) {
  if (!text.includes('\t')) return '';
  text = text.replace(/\r\n?/g,'\n').replace(/\n$/,'');
  const rows = [[]];
  let cell = '', quoted = false;
  for (let i=0; i<=text.length; i++) {
    const ch = text[i];
    if (quoted && ch==='"') {
      if (text[i+1]==='"') { cell+='"'; i++; }
      else quoted=false;
    } else if (!quoted && !cell && ch==='"') quoted=true;
    else if (!quoted && (ch==='\t' || ch==='\n' || !ch)) {
      rows.at(-1).push(cell.replace(/\\/g,'\\\\').replace(/\|/g,'\\|').replace(/\n/g,'<br>'));
      cell='';
      if (ch==='\n') rows.push([]);
    } else cell+=ch;
  }
  const n = rows[0].length;
  if (quoted || n<2 || !rows.every(r=>r.length===n)) return '';
  rows.splice(1,0,Array(n).fill('---'));
  return '\n\n'+rows.map(row=>'| '+row.join(' | ')+' |').join('\n')+'\n\n';
}

const wikiPattern = /\[\[([^\]\n]+)\]\]/g;
const stem = name=>name.replace(/\.(md|markdown|mdown|mkd|mdx|txt)$/i,'');
const pathOf = tab=>tab.path.slice(0,Math.max(tab.path.lastIndexOf('/'),tab.path.lastIndexOf('\\')));
const imageSelector = '[data-type="img"] img, [data-type="html-block"] img, [data-type="html-inline"] img';
const imgPattern = /^ {0,3}(\x60{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1\s*$|\x60[^\x60\n]+\x60|!\[([^\]\n]*)\]\(\s*(?:<([^>\n]+)>|((?:[^\s()]|\([^()\n]*\))+))(?:\s+("[^"\n]*"|'[^'\n]*'))?\s*\)|(<img\b(?:[^>"']|"[^"]*"|'[^']*')*>)/gim;

function parseImage(tag) {
  // 模板内容不会挂入页面。行内预览只复制图片地址、文字和尺寸。
  const template=document.createElement('template');
  template.innerHTML=tag;
  return template.content.querySelector('img[src]');
}

export function previewInlineImage(code) {
  const tag=code.textContent.trim();
  const old=code.parentElement.querySelector('img.inline-picture');
  const source=/^<img\s/i.test(tag) && parseImage(tag);
  if (!source) return old?.remove();
  const img=new Image();
  img.className='vditor-ir__preview inline-picture';
  img.contentEditable='false';
  img.alt=source.alt;
  img.title=source.title;
  img.style.zoom=source.style.zoom;
  if (source.hasAttribute('width')) img.width=source.width;
  img.src=source.getAttribute('src');
  if (old) old.replaceWith(img);
  else code.after(img);
}

function imageZoom(img) {
  const zoom=img.style.zoom;
  if (!zoom) return null;
  return Math.round(parseFloat(zoom)*(zoom.endsWith('%') ? 1 : 100)) || null;
}

export function setupExtras({vditor,state,activeTab,getEditorMarkdown,applyText,openFile,copyText,insertSnippet,
                             escapeHtml,handleLinkClick,restoreImagePaths}) {
  const host = document.querySelector('#editor-host');
  const ir = vditor.vditor.ir.element;
  const report = e=>toast(e.message || String(e),4000);
  const run = fn=>()=>Promise.resolve().then(fn).catch(report);
  const root = ()=>state.workspace || pathOf(activeTab());
  const files = async()=>root() ? (await apiGet('/api/files',{path:root(),limit:20000})).files : [];
  const targets = (items,name)=>items.filter(f=>
    [stem(f.name),stem(f.rel)].some(n=>n.toLowerCase()===stem(name.trim()).toLowerCase()));

  async function follow(name) {
    const list = targets(await files(),name);
    if (!list.length) return toast('未找到文档：'+name+'，请检查当前文件夹');
    if (list.length===1) return openFile(list[0].path);
    const body = document.createElement('div');
    const modal = openModal({title:'选择同名文档',body,footer:[{label:'取消'}]});
    for (const f of list) linkButton(body,f.rel,()=>{modal.close();openFile(f.path);});
  }

  function linkButton(parent,label,click) {
    const btn = document.createElement('button');
    btn.className = 'link-row';
    btn.textContent = label;
    btn.onclick = click;
    parent.append(btn);
  }

  async function wikiDialog() {
    if (!root()) return toast('请先保存文档或打开工作文件夹');
    const tab = activeTab();
    const refs = new Set(Array.from(getEditorMarkdown().matchAll(wikiPattern),m=>m[1]));
    const name = stem(tab.name);
    const [list,res] = await Promise.all([files(),tab.path ?
      apiGet('/api/search',{path:root(),q:'[['+name+']]',limit:1000}) : {results:[]}]);
    if (activeTab()!==tab) return;
    const back = new Map(res.results.map(r=>[r.path,r.rel]));
    for (const t of state.tabs) {
      if (t.path && t.dirty) {
        back.delete(t.path);
        if (t.content.includes('[['+name+']]')) back.set(t.path,t.name);
      }
    }
    back.delete(tab.path);
    const body = document.createElement('div');
    body.innerHTML = '<strong>当前文档链接</strong><div></div><strong>引用此文档</strong><div></div><strong>插入链接</strong><input class="field-input" placeholder="筛选文件名"><div class="link-options"></div>';
    const [out,incoming,options] = body.querySelectorAll('div');
    const input = body.querySelector('input');
    const modal = openModal({title:'双向链接 · Ctrl + 单击 [[文档名]] 跳转',body,footer:[{label:'关闭'}]});
    if (!refs.size) out.textContent = '暂无';
    for (const n of refs) linkButton(out,n+(targets(list,n).length?'':'（缺失）'),()=>{modal.close();follow(n).catch(report);});
    if (!back.size) incoming.textContent = '暂无';
    for (const [path,label] of back) linkButton(incoming,label,()=>{modal.close();openFile(path);});
    input.oninput=()=>{
      options.replaceChildren();
      const q=input.value.toLowerCase();
      for (const f of list.filter(f=>f.path!==tab.path && f.rel.toLowerCase().includes(q)).slice(0,50))
        linkButton(options,f.rel,()=>{
          modal.close();
          insertSnippet('[['+stem(f.name)+']]');
        });
    };
    input.oninput();
    input.focus();
  }

  async function manageImages() {
    const tab=activeTab();
    if (!tab?.path) return toast('请先保存文档');
    const args={path:tab.path,content:getEditorMarkdown(),folder:state.settings.imageFolder};
    const res=await apiPost('/api/images',args);
    const body=document.createElement('pre');
    body.className='version-preview';
    body.textContent='有效本地图片 '+res.count+' 张\n\n失效引用 · '+res.missing.length+'\n'+res.missing.join('\n')+
      '\n\n图片目录中本文未引用 · '+res.unused.length+'\n'+res.unused.join('\n')+
      '\n\n整理将复制相对路径引用的图片到文档图片目录，更新链接并保留原文件。';
    openModal({title:'图片资源管理 · '+tab.name,body,width:640,footer:[
      {label:'关闭'},{label:'整理并同步图片',className:'primary',onClick:async()=>{
        try {
          const data=await apiPost('/api/images',{...args,collect:true});
          if (activeTab()!==tab || getEditorMarkdown()!==args.content) return toast('文档已变化，请重新整理');
          if (data.content===args.content) return toast('无需更新图片路径');
          applyText(data.content);
          toast('已同步图片路径');
        } catch(e) {report(e);return false;}
      }}
    ]});
  }

  function locateImage(img) {
    const md=getEditorMarkdown();
    const normalize=src=>(src||'').replace(/^file:\/\/\//i,'').replace(/\\/g,'/').replace(/ /g,'%20');
    const source=n=>normalize(n.dataset.rawSrc || restoreImagePaths(n.getAttribute('src')));
    const path=source(img);
    const images=Array.from(ir.querySelectorAll(imageSelector)).filter(n=>source(n)===path);
    const tokens=[];
    for (const token of md.matchAll(imgPattern)) {
      if (!token[3] && !token[4] && !token[6]) continue;
      const html=token[6] && parseImage(token[6]);
      const url=html ? html.getAttribute('src') : (token[3]||token[4]||'').replace(/&amp;/g,'&');
      if (normalize(url)===path) tokens.push({md,token,html,url});
    }
    const item=tokens[images.indexOf(img)];
    if (item && images.length===tokens.length) return item;
    toast('无法准确定位图片，请在源码中修改');
  }

  function changeImage(img,patch) {
    const item=locateImage(img);
    if (!item) return;
    const {md,token,html,url}=item;
    let replacement;
    if (patch.src && !html) {
      const start=token[0].indexOf('](')+2;
      replacement=token[0].slice(0,start)+token[0].slice(start).replace(token[3]||token[4],()=>patch.src);
    } else {
      const tag=html || parseImage('<img src="'+escapeHtml(url)+'" alt="'+escapeHtml(token[2])+'">');
      if (!html && token[5]) tag.title=token[5].slice(1,-1);
      if (patch.src) tag.setAttribute('src',patch.src);
      else {
        // 固定宽度与缩放互斥，避免拖拽后再次叠加比例。
        for (const name of ['width','height','zoom']) {
          tag.removeAttribute(name);
          tag.style.removeProperty(name);
        }
        if (patch.width) tag.width=patch.width;
        const style=tag.style.cssText+(patch.zoom ? 'zoom:'+patch.zoom+'%;' : '');
        if (style) tag.setAttribute('style',style);
        else tag.removeAttribute('style');
      }
      replacement=tag.outerHTML.replace(/>$/,' />');
    }
    applyText(md.slice(0,token.index)+replacement+md.slice(token.index+token[0].length));
  }

  function customZoom(img) {
    const form=document.createElement('form');
    form.innerHTML='<label>相对原图的比例（1% – 500%）<input class="field-input" type="number" min="1" max="500" required></label>';
    const input=form.querySelector('input');
    input.value=imageZoom(img) || 100;
    const apply=()=>{
      if (!form.reportValidity()) return false;
      changeImage(img,{zoom:input.valueAsNumber});
    };
    const modal=openModal({title:'自定义图片缩放',body:form,width:360,footer:[
      {label:'取消'},{label:'应用',className:'primary',onClick:apply}
    ]});
    form.onsubmit=e=>{e.preventDefault();if (apply()!==false) modal.close();};
    input.focus(); input.select();
  }

  function replaceImage(img) {
    const tab=activeTab();
    if (!tab.path) return toast('请先保存文档');
    const input=document.createElement('input');
    input.type='file'; input.accept='image/*';
    input.onchange=run(async()=>{
      if (!input.files.length) return;
      const data=await apiUpload(tab.path,input.files[0],state.settings.imageFolder);
      if (activeTab()===tab) changeImage(img,{src:data.path.split('/').map(s=>encodeURIComponent(s).replace(/\(/g,'%28').replace(/\)/g,'%29')).join('/')});
    });
    input.click();
  }

  async function copyImage(img) {
    try {
      const canvas=document.createElement('canvas');
      canvas.width=img.naturalWidth;
      canvas.height=img.naturalHeight;
      canvas.getContext('2d').drawImage(img,0,0);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve));
      await navigator.clipboard.write([new ClipboardItem({'image/png':blob})]);
      toast('已复制图片');
    } catch {toast('无法复制图片，请检查剪贴板权限或改用复制路径');}
  }

  function preview(img) {
    const body=new Image();
    body.src=img.currentSrc || img.src;
    body.className='picture-preview';
    openModal({title:img.alt || '图片预览',body,width:960,footer:[{label:'关闭'}]});
    body.onclick=()=>body.classList.toggle('original');
  }

  const grip=document.createElement('button');
  grip.className='image-grip hidden';
  grip.title='拖动调整图片宽度';
  document.body.append(grip);
  let target,drag;
  const hide=()=>{if (!drag) grip.classList.add('hidden');};
  document.addEventListener('scroll',hide,true);
  document.addEventListener('mousemove',e=>{
    if (drag || e.target===grip) return;
    if (!e.target.matches(imageSelector) || !ir.contains(e.target)) return hide();
    target=e.target;
    const r=target.getBoundingClientRect();
    Object.assign(grip.style,{left:r.right-14+'px',top:r.bottom-14+'px'});
    grip.classList.remove('hidden');
  });
  grip.onpointerdown=e=>{
    e.preventDefault();
    const r=target.getBoundingClientRect();
    drag={x:e.clientX,width:r.width,style:target.style.width,zoom:target.style.zoom};
    grip.setPointerCapture(e.pointerId);
  };
  grip.onpointermove=e=>{
    if (!drag) return;
    drag.next=Math.max(24,Math.min(ir.clientWidth,Math.round(drag.width+e.clientX-drag.x)));
    target.style.zoom='1';
    target.style.width=drag.next+'px';
    const r=target.getBoundingClientRect();
    grip.style.left=r.right-14+'px';
    grip.style.top=r.bottom-14+'px';
  };
  grip.onpointercancel=grip.onpointerup=e=>{
    if (!drag) return;
    target.style.width=drag.style;
    target.style.zoom=drag.zoom;
    if (drag.next && e.type==='pointerup') changeImage(target,{width:drag.next});
    drag=null;hide();
  };

  host.addEventListener('contextmenu',e=>{
    const img=e.target;
    if (!img.matches(imageSelector)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    hide();
    const zoom=imageZoom(img);
    showContextMenu(e.clientX,e.clientY,[
      {label:'预览图片',action:()=>preview(img)},
      {type:'submenu',label:'缩放图片',accel:zoom ? zoom+'%' : '',items:[
        ...[25,33,50,67,75,100,125,150,200].map(n=>({
          type:'check',label:n+'%',checked:zoom===n,action:()=>changeImage(img,{zoom:n})
        })),
        {type:'sep'},
        {label:'自定义比例…',action:()=>customZoom(img)}
      ]},
      {label:'恢复原始大小',action:()=>changeImage(img,{zoom:null}),
        enabled:!!(zoom || img.hasAttribute('width') || img.hasAttribute('height') || img.style.width || img.style.height)},
      {label:'替换图片…',action:()=>replaceImage(img)},
      {type:'sep'},
      {label:'复制图片',action:()=>copyImage(img)},
      {label:'复制图片路径',action:()=>copyText(restoreImagePaths(img.getAttribute('src')))},
      {label:'复制图片标记',action:()=>{const item=locateImage(img);if (item) copyText(item.token[0]);}},
      {type:'sep'},
      {label:'图片资源管理…',action:run(manageImages)}
    ]);
  },true);
  host.addEventListener('dblclick',e=>{
    if (e.target.matches(imageSelector)) {e.preventDefault(); e.stopImmediatePropagation();preview(e.target);}
  },true);
  host.addEventListener('click',e=>{
    const href=e.target.closest('.vditor-ir__link')?.parentElement.querySelector('.vditor-ir__marker--link')?.textContent;
    if (href?.startsWith('#')) {
      e.preventDefault();e.stopImmediatePropagation();
      handleLinkClick({getAttribute:()=>href});
      return;
    }
    if (!(e.ctrlKey||e.metaKey)) return;
    const range=document.caretRangeFromPoint(e.clientX,e.clientY);
    if (!range || !ir.contains(range.startContainer)) return;
    for (const match of range.startContainer.textContent.matchAll(wikiPattern)) {
      if (match.index<=range.startOffset && match.index+match[0].length>=range.startOffset) {
        e.preventDefault(); e.stopImmediatePropagation();
        follow(match[1]).catch(report);
        return;
      }
    }
  },true);

  host.addEventListener('paste',e=>{
    if (!e.clipboardData || e.target.closest('input,[data-type="code-block"]') ||
        window.getSelection()?.anchorNode?.parentElement?.closest('code')) return;
    const md=sheetMarkdown(e.clipboardData.getData('text/plain'));
    if (!md) return;
    e.preventDefault();e.stopImmediatePropagation();
    insertSnippet(md);
  },true);

  return {wikiDialog:run(wikiDialog),manageImages:run(manageImages)};
}
