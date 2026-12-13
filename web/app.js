'use strict';
const $ = (selector) => document.querySelector(selector);
let token = '', snapshot, deviceList = [], editingIngredient = null, editingChore = null, previewUrl, noticeTimer;
const categories = {grain:'谷薯主食',protein:'蛋白质',vegetable:'蔬菜',fruit:'水果',dairy:'乳制品',oil:'油脂',other:'其他'};
function notice(message, error = false) {
  $('#notice').textContent = message; $('#notice').classList.toggle('error', error); $('#notice').hidden = false;
  clearTimeout(noticeTimer); noticeTimer = setTimeout(() => $('#notice').hidden = true, error ? 8000 : 4000);
}
async function api(path, options = {}) {
  const response = await fetch('/api' + path, {...options, headers:{Authorization:'Bearer ' + token, ...(options.body ? {'Content-Type':'application/json'} : {})}});
  if (!response.ok) {
    let message = '请求失败 (' + response.status + ')';
    try { const data = await response.json(); message = data.error?.message || message; } catch {}
    if (response.status === 409) { await load(); message = '列表已刷新：这条记录已被修改，请重新点击“编辑”核对最新内容后再保存。'; }
    throw new Error(message);
  }
  if (response.status === 204) return null;
  if (response.headers.get('content-type')?.startsWith('image/')) return response.blob();
  return response.json();
}
function node(tag, text, className) { const el=document.createElement(tag); if(text !== undefined) el.textContent=text; if(className) el.className=className; return el; }
function button(text, action, id, className='quiet') { const el=node('button',text,className); el.type='button'; el.dataset.action=action; el.dataset.id=id; return el; }
function row(title, meta, actions) { const el=node('article',undefined,'item');const content=node('div');content.append(node('div',title,'item-title'),meta);el.append(content,actions);return el; }
function empty(target,title,description) { const el=node('div',undefined,'empty');el.append(node('strong',title),node('span',description));target.append(el); }
function addDays(date, amount) { const d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+amount);return d.toISOString().slice(0,10); }
function resetForm(kind) {
  const form=$('#'+kind+'-form');form.reset();
  if(kind==='ingredient'){editingIngredient=null;form.elements.purchased_on.value=snapshot.date;form.elements.expires_on.value=addDays(snapshot.date,3);$('#ingredient-form-title').textContent='＋ 记下一份食材';}
  else{editingChore=null;form.elements.due_on.value=snapshot.date;$('#chore-form-title').textContent='＋ 添加一件小事';}
}
function render() {
  $('#home-title').textContent=snapshot.config.title;$('#today').textContent=snapshot.date+' · 家里的每件小事，都有着落。';
  const deadline=addDays(snapshot.date,snapshot.config.expiring_days);
  $('#stat-stock').textContent=snapshot.ingredients.length;$('#stat-expiry').textContent=snapshot.ingredients.filter(i=>i.expires_on<=deadline).length;$('#stat-chores').textContent=snapshot.chores.filter(c=>!c.completed).length;
  const stock=$('#ingredients-list');stock.replaceChildren();
  for(const item of snapshot.ingredients) {
    const meta=node('div',undefined,'meta');const expired=item.expires_on<snapshot.date,soon=item.expires_on<=deadline;
    meta.append(node('span',expired?'已过期 · 勿食用':soon?'临期 · '+item.expires_on:'到期 '+item.expires_on,'badge '+(expired?'expired':soon?'':'fresh')),node('span',categories[item.category]+' · '+item.location));
    const actions=node('div',undefined,'actions');actions.append(button('编辑','edit-ingredient',item.id),button('移除','delete-ingredient',item.id,'quiet danger'));
    stock.append(row(item.name+' · '+item.quantity+item.unit,meta,actions));
  }
  if(!snapshot.ingredients.length) empty(stock,'给新鲜留个位置','在右侧添加食材，墨水屏会在下次拉取时更新。');
  const chores=$('#chores-list');chores.replaceChildren();
  for(const item of snapshot.chores) {
    const meta=node('div',item.assignee+' · '+item.due_on+(item.completed?' · 已完成':item.due_on<snapshot.date?' · 已逾期':''),'meta');
    const actions=node('div',undefined,'actions');actions.append(button(item.completed?'撤销':'完成','toggle-chore',item.id),button('编辑','edit-chore',item.id),button('删除','delete-chore',item.id,'quiet danger'));
    chores.append(row((item.completed?'✓ ':'○ ')+item.title,meta,actions));
  }
  if(!snapshot.chores.length) empty(chores,'今天，从容一点','添加家务，与家人一起分担。');
  const devices=$('#devices-list');devices.replaceChildren();
  for(const item of deviceList) {
    const meta=node('div',item.width+' × '+item.height+' · '+(item.config_override?'独立配置':'跟随家庭')+' · '+(item.last_seen?'最近拉取 '+new Date(item.last_seen).toLocaleString():'尚未拉取'),'meta');
    const actions=node('div',undefined,'actions');actions.append(button('预览','preview',item.id),button('移除','delete-device',item.id,'quiet danger'));
    devices.append(row(item.name,meta,actions));
  }
  if(!deviceList.length) empty(devices,'让日常跃然屏上','先注册 Kindle，再将凭证填入设备配置。');
  const select=$('#config-target'),selected=select.value;select.replaceChildren(new Option('家庭默认',''));
  deviceList.forEach(d=>select.add(new Option(d.name,d.id)));
  select.value=deviceList.some(d=>d.id===selected)?selected:'';loadConfig();
}
async function load() { [snapshot,deviceList]=await Promise.all([api('/dashboard'),api('/devices')]);render(); }
function loadConfig() {
  const id=$('#config-target').value,device=deviceList.find(d=>d.id===id);
  const config=device?.config_override?JSON.parse(device.config_override):snapshot.config;
  const form=$('#config-form');for(const key of ['title','refresh_seconds','expiring_days'])form.elements[key].value=config[key];
  $('#reset-config').hidden=!id;
}
function showTab(name) {
  document.querySelectorAll('.tab').forEach(b=>b.classList.toggle('active',b.dataset.tab===name));
  document.querySelectorAll('.panel').forEach(p=>p.hidden=p.id!=='panel-'+name);
}
function handleForm(selector, handler) {
  $(selector).addEventListener('submit', async event=>{
    event.preventDefault();const submit=event.target.querySelector('[type=submit]');submit.disabled=true;
    try{await handler(new FormData(event.target));}catch(error){notice(error.message,true);}finally{submit.disabled=false;}
  });
}
handleForm('#login-form',async()=>{
  token=$('#token').value.trim();await load();$('#token').value='';$('#login').hidden=true;$('#workspace').hidden=false;$('#logout').hidden=false;$('#connection').textContent='已连接我的家';$('#connection').classList.add('connected');resetForm('ingredient');resetForm('chore');
});
$('#logout').addEventListener('click',()=>location.reload());
$('#reload').addEventListener('click',()=>load().then(()=>notice('已更新')).catch(e=>notice(e.message,true)));
document.querySelectorAll('.tab').forEach(b=>b.addEventListener('click',()=>showTab(b.dataset.tab)));
document.querySelectorAll('.cancel-edit').forEach(b=>b.addEventListener('click',()=>resetForm(b.dataset.form)));
handleForm('#ingredient-form',async data=>{
  const body=Object.fromEntries(data);body.quantity=Number(body.quantity);if(editingIngredient)body.version=editingIngredient.version;
  await api('/ingredients'+(editingIngredient?'/'+editingIngredient.id:''),{method:editingIngredient?'PUT':'POST',body:JSON.stringify(body)});
  resetForm('ingredient');await load();notice('食材已保存，下次设备拉取时更新');
});
handleForm('#chore-form',async data=>{
  const body=Object.fromEntries(data);body.completed=editingChore?.completed||false;if(editingChore)body.version=editingChore.version;
  await api('/chores'+(editingChore?'/'+editingChore.id:''),{method:editingChore?'PUT':'POST',body:JSON.stringify(body)});
  resetForm('chore');await load();notice('待办已保存');
});
handleForm('#device-form',async data=>{
  const body=Object.fromEntries(data);body.width=Number(body.width);body.height=Number(body.height);
  const result=await api('/devices',{method:'POST',body:JSON.stringify(body)});
  $('#credentials').value='DEVICE_ID='+result.id+'\nDEVICE_TOKEN='+result.token+'\nFRAME_PATH='+result.frame_path;
  $('#credentials-wrap').hidden=false;await load();notice('设备已注册，请保存凭证');
});
handleForm('#config-form',async data=>{
  const body=Object.fromEntries(data);body.refresh_seconds=Number(body.refresh_seconds);body.expiring_days=Number(body.expiring_days);
  const target=$('#config-target').value;await api(target?'/devices/'+target+'/config':'/config',{method:'PUT',body:JSON.stringify(body)});await load();notice('显示设置已保存');
});
$('#config-target').addEventListener('change',loadConfig);
$('#reset-config').addEventListener('click',async()=>{
  try{await api('/devices/'+$('#config-target').value+'/config',{method:'DELETE'});await load();notice('已恢复跟随家庭默认');}catch(e){notice(e.message,true);}
});
document.addEventListener('click',async event=>{
  const b=event.target.closest('[data-action]');if(!b)return;const {action,id}=b.dataset;
  b.disabled=true;
  try{
    if(action==='edit-ingredient'||action==='edit-chore'){
      const kind=action==='edit-ingredient'?'ingredient':'chore',item=(kind==='ingredient'?snapshot.ingredients:snapshot.chores).find(i=>i.id===id);
      if(kind==='ingredient')editingIngredient=item;else editingChore=item;
      const form=$('#'+kind+'-form');for(const [k,v] of Object.entries(item))if(form.elements[k])form.elements[k].value=v;
      $('#'+kind+'-form-title').textContent='编辑 · '+(item.name||item.title);form.scrollIntoView({behavior:'smooth',block:'center'});
    }else if(action==='toggle-chore'){
      const item=snapshot.chores.find(i=>i.id===id);const {id:_,...body}=item;body.completed=!item.completed;
      await api('/chores/'+id,{method:'PUT',body:JSON.stringify(body)});await load();
    }else if(action.startsWith('delete-')){
      if(!confirm('确定移除这条记录？设备移除后，其令牌会立即失效。'))return;
      const type=action.slice(7),collection=type==='ingredient'?'ingredients':type==='chore'?'chores':'devices';
      const item=(collection==='devices'?deviceList:snapshot[collection]).find(i=>i.id===id);
      await api('/'+collection+'/'+id+(item.version?'?version='+item.version:''),{method:'DELETE'});
      if(editingIngredient?.id===id)resetForm('ingredient');if(editingChore?.id===id)resetForm('chore');await load();
    }else if(action==='preview'){
      const blob=await api('/devices/'+id+'/frame');if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=URL.createObjectURL(blob);
      $('#preview').src=previewUrl;$('#preview-wrap').hidden=false;$('#preview-wrap').scrollIntoView({behavior:'smooth',block:'start'});
    }
  }catch(e){notice(e.message,true);}finally{b.disabled=false;}
});
