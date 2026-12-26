import {apiPost} from './api.js';
import {openModal, toast} from './ui.js';

function confirmUpload(info, dirty) {
  return new Promise(resolve=>{
    const body = document.createElement('div');
    body.className = 'blog-preview';
    const fields = document.createElement('dl');
    const row = (label, value)=>{
      const dt = document.createElement('dt'), dd = document.createElement('dd');
      dt.textContent = label;
      dd.textContent = value;
      fields.append(dt,dd);
    };
    row('博客园', info.blog);
    row('文章标题', info.title);
    row('上传方式', info.update ? '更新同名文章，保留原摘要和标签' : '新建文章（最近 99 篇中无同名文章）');
    if (info.categories?.length) row('分类',info.categories.join('、'));
    row('文档内容',dirty ? '包含本次未保存的编辑' : '当前已保存版本');
    body.append(fields);
    if (info.images.length) {
      const details = document.createElement('details');
      const summary = document.createElement('summary'), list = document.createElement('pre');
      summary.textContent = '同时上传 '+info.images.length+' 张本地图片';
      list.textContent = info.images.join('\n');
      details.append(summary,list);
      body.append(details);
    }
    const label = document.createElement('label'), publish = document.createElement('input');
    publish.type = 'checkbox';
    publish.checked = info.publish;
    label.append(publish,info.update?'公开更新这篇文章':'立即公开发布');
    const note = document.createElement('div');
    note.className = 'blog-note';
    body.append(label,note);
    let decision = null;
    const dialog = openModal({
      title:'上传博客', body, width:490,
      footer:[
        {label:'取消'},
        {label:'上传',className:'primary',onClick:()=>{decision=publish.checked;}}
      ],
      onClose:()=>resolve(decision)
    });
    const submit = dialog.footerEl.lastChild;
    publish.onchange = ()=>{
      submit.disabled = info.published && !publish.checked;
      note.classList.toggle('public',publish.checked || info.published);
      note.textContent = publish.checked ? '提交后读者即可看到本文内容。' :
        info.published ? '同名文章已公开。如需更新，请勾选公开更新。' : '仅保存到博客园草稿，原文和本地图片不会被改写。';
      submit.textContent = publish.checked ? (info.update?'确认公开更新':'确认发布') :
        (info.update?'更新草稿':'上传草稿');
    };
    publish.onchange();
  });
}

export function setupBlog(button, editor) {
  let target;
  button.onpointerdown = ()=>{target = editor.current();};
  button.onclick = async e=>{
    if (button.disabled) return;
    const tab = e.detail && target ? target : editor.current();
    target = null;
    if (!tab) return;
    const label = button.querySelector('span');
    button.disabled = true;
    try {
      if (!editor.content(tab).trim()) return toast('请先输入文档内容');
      if (!tab.path && !await editor.saveTab(tab)) return;
      label.textContent = '检查博客…';
      const data = {path:tab.path,content:editor.content(tab)};
      const dirty = tab.dirty;
      const info = await apiPost('/api/blog/prepare',data);
      const ticket = info.ticket;
      if (document.querySelector('#modal-root.open') || !editor.isVisible(tab) ||
          tab.path!==data.path || editor.content(tab)!==data.content) {
        await apiPost('/api/blog/cancel',{ticket});
        return toast('文档或窗口状态已变更，请重新点击上传博客');
      }
      label.textContent = '等待确认';
      const publish = await confirmUpload(info,dirty);
      if (publish===null) {
        await apiPost('/api/blog/cancel',{ticket});
        return;
      }
      label.textContent = '上传中…';
      const result = await apiPost('/api/blog/send',{ticket,publish});
      const status = result.published ? (result.updated?'已公开更新':'已发布') :
        (result.updated?'已更新草稿':'已上传为草稿');
      toast('《'+info.title+'》'+status+'。'+result.warning,5500);
    } catch (error) {
      const body = document.createElement('div');
      body.textContent = error.message || '无法连接到博客园，请检查网络。';
      if (document.querySelector('#modal-root.open')) toast(body.textContent,6000);
      else openModal({title:'博客上传未完成',body,footer:[{label:'关闭'}]});
    } finally {
      button.disabled = false;
      label.textContent = '上传博客';
    }
  };
}
