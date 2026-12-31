import { recoverChatGallery } from './gallery-recovery.js';
import { galleryForChat, chatOwner, normalizeChatKey } from './gallery-context.js';
import { panelThemeCSS } from './story-theme.js';
import { mountCorners } from './corners.js';
import { mountAutoPending } from './auto-pending.js';
import { mountTypography } from './typography.js';
import { mountTagEditor } from './tag-editor.js';
import { receiveTagStream } from './tag-stream.js';
import { retryAuto } from './auto-retry.js';
import { mountCamera } from './camera.js';
import { tokenVault } from './credentials.js';
import { scanAppearance, appearanceScope, mergeAppearanceScan, pruneAppearanceScan, formatAppearanceProfiles } from './appearance.js';
import { mountInline, migrateLegacy, bindSwipe, stripInline, anchorEnd } from './inline.js';
import { mountExcerptBridge, excerptPart } from './excerpt-bridge.js';
import { mountGift } from './gift.js';
import { saveSettings } from '../../../../script.js';
import * as scriptModule from '../../../../script.js';
import { mountAutoDraw, captureAutoContext, mountAutoExclusions } from './auto-draw.js';
import { mountRecovery } from './recovery.js';
import { updateSelf, checkUpdate } from './updater.js';
import { mountTools } from './tools-ui.js';
import { foldAll, foldHints } from './fold.js';
import { isV5 } from './nai-tools.js';
import { validateCharacters, characterParameters } from './characters.js';
import { createRoute } from './image-route.js';
import { directRequest } from './advanced.js';
import { DEFAULTS, MODELS, SAMPLERS, SAMPLER_LABELS, SCHEDULERS, buildRequest, requestImage, cleanPreset, numberIn, combine } from './core.js';
import { mountPanel } from './panel.js';
import { galleryStore } from './storage.js';
import { DEFAULT_RULES, TAG_PRESET, captureContext, parseTagPreset, parseScenes, apiBase, buildTagRequest, sceneAnchor, sceneQuoteOptions, buildReverseRequest } from './context.js';
import { SECRET_KEYS, secret_state, writeSecret, findSecret } from '../../../secrets.js';
import * as secretsModule from '../../../secrets.js';
import { saveBase64AsFile } from '../../../utils.js';
const ctx=()=>SillyTavern.getContext();
const folder=new URL('.',import.meta.url).pathname.split('/').filter(Boolean).slice(-2).join('/');

export async function init(){
 if(document.getElementById('meow-panel'))return;
 const ext=ctx().extensionSettings;
 const saved=ext.meow||{};
 ext.meow={...DEFAULTS,...saved};
 const settings=ext.meow;
 ext.meow_ui??={enabled:true,size:64,normal_image:'',bad_image:''};
 ext.meow_secondary??={url:'',model:'',secret_id:'',preset:TAG_PRESET,context_count:5,image_count:1,rules:JSON.stringify(DEFAULT_RULES,null,2),output:'journal'};
 ext.meow_presets??=[];ext.meow_gallery_scope??=crypto.randomUUID();
 ext.meow_advanced??={transport:'bridge',model:'',parameters:'{}'};
 const advanced=ext.meow_advanced; const vault=tokenVault(ext.meow_gallery_scope);let directToken='',tokenStorageError='';if(ext.meow_remember_token!==false){try{directToken=await vault.get();}catch(e){tokenStorageError=e.message;}}
 const secondary=ext.meow_secondary,ui=ext.meow_ui;
 ui.normal_size??=ui.size||64;ui.bad_size??=ui.size||64;ui.top_image??='';ui.message_button_enabled??=true;
 const save=()=>ctx().saveSettingsDebounced();save();
 const panel=mountPanel(await ctx().renderExtensionTemplateAsync(folder,'settings'),ui,save);
 const root=document.getElementById('meow-panel'),el=id=>root.querySelector(`#meow-${id}`);
 const status=message=>{el('status').textContent=message;el('tags-status').textContent=message;};
 let galleryState='loading',galleryError='',galleryReading=false;
 const store=galleryStore(ext.meow_gallery_scope);let images=[],parts=[],scenes=[],capture=null,captureTarget=null,busy=false,controller=null,stopping=false;
 const guard=fn=>async(...args)=>{try{await fn(...args);}catch(e){status(e.name==='AbortError'?'已停止等待；已发送的任务仍可能计费，请勿立即重复提交。':e.message||'操作失败。');}};
 const on=(id,fn,event='click')=>el(id).addEventListener(event,guard(fn));
 const textNode=(tag,text,className)=>{const e=document.createElement(tag);e.textContent=text;if(className)e.className=className;return e;};
 const button=(text,fn)=>{const b=textNode('button',text);b.type='button';b.addEventListener('click',guard(fn));return b;};
 const chatKey=()=>JSON.stringify([ctx().groupId??null,ctx().characterId??null,ctx().getCurrentChatId()??null]);
 const checkChat=()=>{if(!capture||capture.key!==chatKey())throw new Error('聊天已切换，请重新捕捉上下文。');};
 const page=name=>{root.querySelectorAll('[data-view]').forEach(e=>e.hidden=e.dataset.view!==name);root.querySelectorAll('[data-page]').forEach(e=>e.setAttribute('aria-pressed',String(e.dataset.page===name)));panel.setMode(name);if(name==='gallery')renderGallery();};
 root.querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>page(b.dataset.page)));
 for(const [value,label] of Object.entries(MODELS))el('model').add(new Option(label,value));
 SAMPLERS.forEach(v=>el('sampler').add(new Option(SAMPLER_LABELS[v]||v,v)));SCHEDULERS.forEach(v=>el('scheduler').add(new Option(v,v)));
 const drawFields=()=>Object.entries(DEFAULTS).forEach(([k,v])=>{if(typeof v==='boolean')el(k).checked=!!settings[k];else el(k).value=String(settings[k]);});
 drawFields();
 for(const [key,defaultValue] of Object.entries(DEFAULTS))on(key,()=>{settings[key]=typeof defaultValue==='boolean'?el(key).checked:typeof defaultValue==='number'?Number(el(key).value):el(key).value;save();},'input');
 on('size',()=>{const [w,h]=el('size').value.split('x').map(Number);if(w&&h){settings.width=w;settings.height=h;drawFields();save();}},'change');
 const config=()=>Object.fromEntries(Object.entries(DEFAULTS).map(([key,v])=>[key,typeof v==='boolean'?el(key).checked:typeof v==='number'?Number(el(key).value):el(key).value]));
 const download=(name,data,type='application/json')=>{const blob=new Blob([data],{type});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);};
 const advancedPreset=()=>({transport:advanced.transport,model:advanced.model,parameters:advanced.parameters});
 const restoreAdvanced=value=>{if(!value||typeof value!=='object')return;advanced.transport=value.transport==='direct'?'direct':'bridge';advanced.model=typeof value.model==='string'?value.model:'';advanced.parameters=typeof value.parameters==='string'?value.parameters:'{}';for(const [id,k] of [['transport','transport'],['direct-model','model'],['direct-params','parameters']])el(id).value=advanced[k];};
 const presets=()=>{el('preset-list').replaceChildren(new Option('当前配置',''));ext.meow_presets.forEach(p=>el('preset-list').add(new Option(p.name,p.id)));const last=ext.meow_presets.find(p=>p.id===ext.meow_last_preset);if(last){el('preset-list').value=last.id;el('preset-name').value=last.name;}};presets();
 on('preset-save',()=>{const name=el('preset-name').value.trim();if(!name)throw new Error('先给配置起个名字。');if(name.length>80)throw new Error('配置名称请控制在 80 字内。');let p=ext.meow_presets.find(p=>p.name===name);if(!p){p={id:crypto.randomUUID(),name};ext.meow_presets.push(p);}p.settings=cleanPreset(config());p.advanced=advancedPreset();ext.meow_last_preset=p.id;presets();save();status('配置已保存，包括固定正负面和参数。');});
 on('preset-list',()=>{const p=ext.meow_presets.find(p=>p.id===el('preset-list').value);ext.meow_last_preset=p?.id||'';if(p){Object.assign(settings,cleanPreset(p.settings));restoreAdvanced(p.advanced);drawFields();el('preset-name').value=p.name;}save();},'change');
 on('preset-delete',()=>{const id=el('preset-list').value;if(!id)return;ext.meow_presets=ext.meow_presets.filter(p=>p.id!==id);if(ext.meow_last_preset===id){ext.meow_last_preset='';el('preset-name').value='';}presets();save();status('配置已删除。');});
 on('preset-export',()=>download('meow-preset.json',JSON.stringify({version:1,name:el('preset-name').value||'猫猫配置',settings:cleanPreset(config()),advanced:advancedPreset()},null,2)));
 on('preset-import',async()=>{const file=el('preset-import').files[0];if(!file)return;if(file.size>200000)throw new Error('配置文件太大。');const raw=JSON.parse(await file.text());Object.assign(settings,cleanPreset(raw));restoreAdvanced(raw.advanced);drawFields();el('preset-name').value=String(raw.name||'导入配置').slice(0,80);el('preset-import').value='';save();status('配置已导入，点击保存配置可加入列表。');},'change');
 const keyStatus=()=>{el('key-status').textContent=(secret_state[SECRET_KEYS.NOVEL]?'酒馆服务器：已配置 NovelAI Token。':'酒馆服务器：尚未配置 NovelAI Token。')+(directToken?' 当前页面：直连 Token 可用。':' 当前页面：没有可用的直连 Token。')+(tokenStorageError?` 浏览器存储：${tokenStorageError}`:'');el('secondary-state').textContent=secondary.secret_id?'副 API 已绑定本地密钥 ID':'尚未绑定副 API 密钥';};keyStatus();
 ctx().eventSource.on(ctx().event_types.SECRET_WRITTEN,keyStatus);ctx().eventSource.on(ctx().event_types.SECRET_DELETED,keyStatus);
 const rememberToken=async()=>{try{await saveSettings();await vault.set(directToken);tokenStorageError='';}catch(e){tokenStorageError=e.message;throw e;}finally{keyStatus();}};
 on('save-token',async()=>{if(busy)throw new Error('请等待当前任务完成。');const value=el('token').value.trim();if(!value)throw new Error('请先填写 Token。');el('save-token').disabled=true;try{
  directToken=value;
  const id=await writeSecret(SECRET_KEYS.NOVEL,value,'Meow NovelAI');
  if(el('remember-token').checked)await rememberToken();else await vault.clear();
  keyStatus();status(id?(el('remember-token').checked?'NovelAI Token 已保存到酒馆和本浏览器，并通过浏览器读回校验。':'NovelAI Token 已保存到酒馆；浏览器记忆已关闭，直连仅本次页面可用。'):'浏览器直连 Token 可用，但酒馆服务器保存失败，请检查酒馆连接。');
 }finally{el('token').value='';el('save-token').disabled=false;keyStatus();}});
 el('remember-token').checked=ext.meow_remember_token!==false;on('remember-token',async()=>{ext.meow_remember_token=el('remember-token').checked;await saveSettings();if(!ext.meow_remember_token)await vault.clear();else if(directToken)await rememberToken();keyStatus();},'change');
 on('forget-token',async()=>{await vault.clear();directToken='';tokenStorageError='';keyStatus();status('已清除本浏览器的直连 Token；酒馆服务器保存的密钥仍保留。');});
 const fields=[['secondary-url','url'],['secondary-model','model'],['tag-preset','preset'],['context-count','context_count'],['rules','rules'],['output','output']];
 el('character-mode').checked=!!secondary.character_mode;on('character-mode',()=>{secondary.character_mode=el('character-mode').checked;save();selectionPreview();},'change');
 const destination=()=>{let url;try{url=apiBase(secondary.url);}catch{url='尚未配置副 API 地址';}el('destination').textContent=`发送目标：${url} · 模型：${secondary.model||'未填写'}`;};
 fields.forEach(([id,k])=>{el(id).value=secondary[k];on(id,()=>{secondary[k]=el(id).value;save();destination();},'input');});destination();

 // Keep named tag instructions separate from connection profiles and the current draft.
 if(!Array.isArray(ext.meow_tag_profiles)){
  ext.meow_tag_profiles=secondary.preset?.trim()?[{id:crypto.randomUUID(),name:'原来的生图预设',preset:secondary.preset}]:[];
  ext.meow_tag_profile_id=ext.meow_tag_profiles[0]?.id||'';save();
 }
 const renderTagProfiles=()=>{const list=el('tag-profile-list');list.replaceChildren(new Option('当前编辑内容',''));for(const p of ext.meow_tag_profiles)list.add(new Option(p.name,p.id));list.value=ext.meow_tag_profile_id||'';el('tag-profile-delete').disabled=!list.value;};
 renderTagProfiles();el('tag-profile-name').value=ext.meow_tag_profiles.find(p=>p.id===ext.meow_tag_profile_id)?.name||'';
 on('tag-profile-save',()=>{
  if(busy)throw new Error('请等待当前任务完成。');
  const name=el('tag-profile-name').value.trim(),preset=el('tag-preset').value;
  if(!name||name.length>80)throw new Error('请填写 1–80 字的预设名字。');
  if(!preset.trim())throw new Error('请先填写预设内容。');
  let p=ext.meow_tag_profiles.find(p=>p.name===name);
  if(p&&!confirm(`覆盖生图预设“${name}”？`))return;
  if(!p){p={id:crypto.randomUUID(),name};ext.meow_tag_profiles.push(p);}
  p.preset=preset;secondary.preset=preset;ext.meow_tag_profile_id=p.id;save();renderTagProfiles();status('生图 tags 预设已保存。');
 });
 on('tag-profile-list',()=>{
  const id=el('tag-profile-list').value,p=ext.meow_tag_profiles.find(p=>p.id===id);
  if(busy){renderTagProfiles();throw new Error('请等待当前任务完成。');}
  if(!p){ext.meow_tag_profile_id='';el('tag-profile-name').value='';save();renderTagProfiles();return;}
  const old=ext.meow_tag_profiles.find(p=>p.id===ext.meow_tag_profile_id);
  if(el('tag-preset').value!==p.preset&&(!old||el('tag-preset').value!==old.preset)&&!confirm('切换生图预设？当前未存入预设的修改将被替换。')){renderTagProfiles();return;}
  secondary.preset=p.preset;el('tag-preset').value=p.preset;el('tag-profile-name').value=p.name;ext.meow_tag_profile_id=p.id;save();renderTagProfiles();status(`已切换生图预设：${p.name}`);
 },'change');
 on('tag-profile-delete',()=>{
  if(busy)throw new Error('请等待当前任务完成。');
  const p=ext.meow_tag_profiles.find(p=>p.id===el('tag-profile-list').value);
  if(!p||!confirm(`删除生图预设“${p.name}”？当前编辑内容会保留。`))return;
  ext.meow_tag_profiles=ext.meow_tag_profiles.filter(item=>item.id!==p.id);ext.meow_tag_profile_id='';el('tag-profile-name').value='';save();renderTagProfiles();status('预设已删除，当前编辑内容仍保留。');
 });

 // Connection profiles store only server secret IDs, never plaintext keys.
 if(!Array.isArray(ext.meow_secondary_profiles)){ext.meow_secondary_profiles=secondary.url?[{id:crypto.randomUUID(),name:'原来的副 API',url:secondary.url,model:secondary.model,secret_id:secondary.secret_id}]:[];save();}
 const connectionSnapshot=()=>({url:secondary.url,model:secondary.model,secret_id:secondary.secret_id});
 const renderConnections=()=>{const list=el('secondary-profile-list');list.replaceChildren(new Option('选择已保存的副 API',''));for(const p of ext.meow_secondary_profiles)list.add(new Option(p.name,p.id));list.value=ext.meow_secondary_profile_id||'';el('secondary-profile-delete').disabled=!list.value;};
 renderConnections();el('secondary-profile-name').value=ext.meow_secondary_profiles.find(p=>p.id===ext.meow_secondary_profile_id)?.name||'';
 on('secondary-profile-save',()=>{if(busy)throw new Error('请等待当前任务完成。');if(el('secondary-key').value.trim())throw new Error('请先点“保存副 API 密钥”，再保存配置。');const name=el('secondary-profile-name').value.trim().slice(0,80);if(!name)throw new Error('请填写配置名字。');apiBase(secondary.url);if(!secondary.model.trim()||!secondary.secret_id)throw new Error('请填写模型并保存副 API 密钥。');let p=ext.meow_secondary_profiles.find(p=>p.name===name);if(p&&!confirm(`覆盖副 API 配置“${name}”？`))return;if(!p){p={id:crypto.randomUUID(),name};ext.meow_secondary_profiles.push(p);}Object.assign(p,connectionSnapshot());ext.meow_secondary_profile_id=p.id;save();renderConnections();status('副 API 配置已保存。');});
 on('secondary-profile-list',()=>{const p=ext.meow_secondary_profiles.find(p=>p.id===el('secondary-profile-list').value);if(!p){renderConnections();return;}if(busy){renderConnections();throw new Error('请等待当前任务完成。');}const old=ext.meow_secondary_profiles.find(p=>p.id===ext.meow_secondary_profile_id);if((el('secondary-key').value.trim()||!old||Object.keys(connectionSnapshot()).some(k=>old[k]!==secondary[k]))&&!confirm('切换副 API？当前未存入配置的修改将被替换。')){renderConnections();return;}Object.assign(secondary,{url:p.url,model:p.model,secret_id:p.secret_id});ext.meow_secondary_profile_id=p.id;el('secondary-profile-name').value=p.name;el('secondary-url').value=p.url;el('secondary-model').value=p.model;el('secondary-key').value='';el('secondary-model-list').replaceChildren(new Option('拉取后选择模型',''));el('models-state').textContent='已切换配置，可重新拉取模型。';save();renderConnections();destination();keyStatus();status(`已切换副 API：${p.name}`);},'change');
 on('secondary-profile-delete',()=>{if(busy)throw new Error('请等待当前任务完成。');const id=el('secondary-profile-list').value,p=ext.meow_secondary_profiles.find(p=>p.id===id);if(!p||!confirm(`删除配置“${p.name}”？当前连接和已保存密钥会保留。`))return;ext.meow_secondary_profiles=ext.meow_secondary_profiles.filter(p=>p.id!==id);ext.meow_secondary_profile_id='';save();renderConnections();status('已删除配置；当前连接仍可使用。');});
 let modelsLoading=false;
 on('secondary-model-list',()=>{const value=el('secondary-model-list').value;if(value){el('secondary-model').value=value;secondary.model=value;save();destination();}},'change');
 on('fetch-models',async()=>{
  if(modelsLoading)return;
  const url=apiBase(secondary.url),key=secondary.secret_id;
  if(!key)throw new Error('请先保存副 API 密钥，再拉取模型。');
  modelsLoading=true;el('fetch-models').disabled=true;el('models-state').textContent='正在拉取模型…';
  const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),30000);
  try{
   const response=await fetch('/api/backends/chat-completions/status',{method:'POST',headers:ctx().getRequestHeaders(),signal:abort.signal,body:JSON.stringify({chat_completion_source:'custom',custom_url:url,secret_id:key})});
   if(!response.ok)throw new Error(`拉取模型失败（HTTP ${response.status}），可手动填写模型。`);
   const data=await response.json();
   if(data.error||!Array.isArray(data.data))throw new Error('服务商未返回模型列表，请检查地址和密钥，或手动填写模型。');
   if(url!==apiBase(secondary.url)||key!==secondary.secret_id)throw new Error('地址或密钥已变化，请重新拉取模型。');
   const ids=[...new Set(data.data.map(x=>x?.id).filter(x=>typeof x==='string'&&x.trim()))].sort();
   el('secondary-model-list').replaceChildren(new Option('请选择模型',''),...ids.map(id=>new Option(id,id)));
   if(ids.includes(secondary.model))el('secondary-model-list').value=secondary.model;
   el('models-state').textContent=ids.length?`已拉取 ${ids.length} 个模型，请选择；也可手动填写。`:'模型列表为空，可手动填写。';
  }catch(error){el('models-state').textContent=error.name==='AbortError'?'拉取超时，请重试或手动填写模型。':error.message;}
  finally{clearTimeout(timer);modelsLoading=false;el('fetch-models').disabled=false;}
 });
 const activeCustomId=()=>{const list=secret_state[SECRET_KEYS.CUSTOM];return Array.isArray(list)?(list.find(x=>x?.active)?.id||''):'';};
 const restoreCustom=async id=>{if(typeof secretsModule.rotateSecret==='function'){await secretsModule.rotateSecret(SECRET_KEYS.CUSTOM,id);return activeCustomId()?activeCustomId()===id:true;}const r=await fetch('/api/secrets/rotate',{method:'POST',headers:ctx().getRequestHeaders(),body:JSON.stringify({key:SECRET_KEYS.CUSTOM,id})});return r.ok;};
 on('save-secondary',async()=>{if(busy)throw new Error('请等待当前任务完成。');apiBase(secondary.url);const value=el('secondary-key').value.trim();if(!value)throw new Error('请填写副 API 密钥。');el('save-secondary').disabled=true;try{const previous=activeCustomId();const id=await writeSecret(SECRET_KEYS.CUSTOM,value,'Meow secondary');if(!id)throw new Error('副 API 密钥保存失败。');secondary.secret_id=id;save();let kept=true;if(previous&&previous!==id){try{kept=await restoreCustom(previous);}catch{kept=false;}}keyStatus();status(kept?'副 API 密钥已单独保存，酒馆主 API 密钥保持不变。':'副 API 密钥已保存，但没能切回酒馆原来的主密钥：请在酒馆「API 连接配置」点钥匙图标，手动选回原来的密钥。');}finally{el('secondary-key').value='';el('save-secondary').disabled=false;}});
 on('tag-import',async()=>{const f=el('tag-import').files[0];if(!f)return;if(f.size>200000)throw new Error('预设文件太大。');const imported=parseTagPreset(await f.text(),f.name);if(!imported.trim())throw new Error('预设没有可用文本。');secondary.preset=imported;el('tag-preset').value=imported;ext.meow_tag_profile_id='';el('tag-profile-name').value=f.name.replace(/\.(txt|json)$/i,'').slice(0,80);renderTagProfiles();save();el('tag-import').value='';status('tags 预设已导入，点击保存预设可加入下拉列表。');},'change');
 on('tag-export',()=>download('meow-tags-preset.json',JSON.stringify({system_prompt:secondary.preset},null,2)));
 for(const [id,k] of [['transport','transport'],['direct-model','model'],['direct-params','parameters']]){el(id).value=advanced[k];on(id,()=>{advanced[k]=el(id).value;save();},'input');}
 on('advanced-example',()=>{advanced.parameters=JSON.stringify({cfg_rescale:0,v4_prompt:{caption:{char_captions:[{char_caption:'1girl, white hair, pink dress',centers:[{x:0.5,y:0.5}]}]},use_coords:true,use_order:true},v4_negative_prompt:{caption:{char_captions:[]}}},null,2);el('direct-params').value=advanced.parameters;save();});
 on('advanced-import',async()=>{const f=el('advanced-import').files[0];if(!f)return;if(f.size>10000000)throw new Error('请求 JSON 太大。');const raw=JSON.parse(await f.text());if(raw.action&&raw.action!=='generate')throw new Error('当前直连仅支持 generate 文生图请求。');const params=raw.parameters??raw;directRequest(buildRequest({...config(),prompt:'validation',upscale_ratio:1,variety_boost:false}),JSON.stringify(params));advanced.parameters=JSON.stringify(params,null,2);if(typeof raw.model==='string')advanced.model=raw.model;if(typeof raw.input==='string')settings.prompt=raw.input;for(const key of ['width','height','steps','scale','cfg_rescale','seed','sampler'])if(typeof params[key]===typeof DEFAULTS[key])settings[key]=params[key];if(typeof params.noise_schedule==='string')settings.scheduler=params.noise_schedule;if(typeof params.negative_prompt==='string')settings.extra_negative=params.negative_prompt;el('direct-params').value=advanced.parameters;el('direct-model').value=advanced.model;drawFields();save();el('advanced-import').value='';status('已导入 parameters；顶层凭证和地址不会导入。');},'change');
 const launcherFields=[['message-button-enabled','message_button_enabled','check'],['top-enabled','top_enabled','check'],['floating-enabled','enabled','check'],['floating-size','normal_size','number'],['bad-size','bad_size','number'],['top-image','top_image','text'],['normal-image','normal_image','text'],['bad-image','bad_image','text']];
 const launcherValues=()=>{launcherFields.forEach(([id,k,t])=>{if(t==='check')el(id).checked=ui[k]!==false;else el(id).value=ui[k]??'';});el('size-output').textContent=`${ui.normal_size||64}px`;el('bad-size-output').textContent=`${ui.bad_size||64}px`;};launcherValues();
 launcherFields.forEach(([id,k,t])=>on(id,()=>{if(t==='text'&&el(id).value.trim()&&!el(id).value.startsWith('https://'))throw new Error('图片链接需以 https:// 开头。');ui[k]=t==='check'?el(id).checked:t==='number'?Number(el(id).value):el(id).value.trim();save();panel.refresh();launcherValues();if(k==='message_button_enabled')inline.decorate();},t==='text'?'change':'input'));
 // Global theme: {name, css}; the CSS is layered after Meow's own stylesheet and follows every page and dialog.
 ext.meow_theme??={name:'',css:''};
 const THEME_SAMPLE=`/* 猫猫星绘 常用选择器（删掉不需要的，改颜色即可） */
#meow-dialog { background:#fff8fb; }              /* 整个面板外框 */
#meow-panel { background:#fff8fb; color:#674350; } /* 面板底色、文字 */
#meow-panel .meow-tabs button { }                  /* 顶部标签 */
#meow-panel .meow-tabs button[aria-pressed=true] { } /* 当前标签 */
#meow-panel button { }                             /* 所有按钮 */
#meow-panel .meow-primary { }                      /* 主按钮（开始画画等） */
#meow-panel input, #meow-panel select, #meow-panel textarea { } /* 输入框 */
#meow-panel details.meow-fold { }                  /* 折叠框 */
#meow-panel .meow-hint-dot { }                     /* 小圆「!」 */
#meow-panel small { }                              /* 说明文字 */
#meow-viewer { }                                   /* 大图查看 */
#meow-gallery-picker, #meow-mask-editor { }        /* 选图 / 画蒙版窗口 */
#meow-floating { }                                 /* 悬浮按钮 */
/* 正文按钮跟随酒馆美化，不应用猫猫美化。 */
`;
 const themeStyle=document.getElementById('meow-theme-style')||Object.assign(document.createElement('style'),{id:'meow-theme-style'});document.head.append(themeStyle);
 const cleanCss=css=>{css=String(css??'');if(css.length>500000)throw new Error('CSS 太大（上限 500 KB）。');if(/<\/?style|<script/i.test(css))throw new Error('CSS 里不能有 <style> 或 <script> 标签。');return css;};
 // Migrate the existing theme once; deleting a preset must not recreate it on reload.
 if(!Array.isArray(ext.meow_themes)){ext.meow_themes=ext.meow_theme.css?[{id:crypto.randomUUID(),name:ext.meow_theme.name||'原来的美化',css:ext.meow_theme.css}]:[];save();}
 const renderThemes=()=>{
  const select=el('theme-select');select.replaceChildren(new Option('选择已保存的美化',''));
  for(const t of ext.meow_themes)select.add(new Option(t.name,t.id));
  select.value=ext.meow_theme_id||'';el('theme-delete').disabled=!select.value;
 };
 const applyTheme=()=>{themeStyle.textContent=panelThemeCSS(document,ext.meow_theme.css);el('theme-title').value=ext.meow_theme.name||'';el('theme-css').value=ext.meow_theme.css||'';el('theme-state').textContent=ext.meow_theme.css?`当前美化：${ext.meow_theme.name||'未命名'}`:'当前是默认样式';renderThemes();};
 const setTheme=(name,css,id='')=>{ext.meow_theme={name:String(name||'').slice(0,80),css:cleanCss(css)};ext.meow_theme_id=id;save();applyTheme();};
 const keepTheme=(name,css,imported=false)=>{
  name=String(name||'').trim().slice(0,80);css=cleanCss(css);
  if(!name)throw new Error('请先填写美化名字。');
  let existing=ext.meow_themes.find(t=>t.name===name);
  if(imported&&existing){const base=name;let n=2;while(ext.meow_themes.some(t=>t.name===name))name=`${base.slice(0,70)} (${n++})`;existing=null;}
  if(existing&&!confirm(`已保存“${name}”，要覆盖它吗？`))return false;
  const theme={id:existing?.id||crypto.randomUUID(),name,css};
  if(existing)ext.meow_themes[ext.meow_themes.indexOf(existing)]=theme;else ext.meow_themes.push(theme);
  setTheme(name,css,theme.id);return true;
 };
 const discardThemeDraft=()=>el('theme-title').value===(ext.meow_theme.name||'')&&el('theme-css').value===(ext.meow_theme.css||'')||confirm('编辑框中有尚未应用或保存的修改，确定放弃这些修改吗？');
 applyTheme();
 mountTypography(document,ext,save);
 mountCorners(document,ext,save);
 on('theme-save',()=>{if(keepTheme(el('theme-title').value,el('theme-css').value))status('美化已保存并应用，下次可直接选择。');});
 on('theme-select',()=>{const t=ext.meow_themes.find(t=>t.id===el('theme-select').value);if(!t||!discardThemeDraft()){renderThemes();return;}setTheme(t.name,t.css,t.id);status(`已切换美化：${t.name}`);},'change');
 on('theme-delete',()=>{const id=el('theme-select').value,t=ext.meow_themes.find(t=>t.id===id);if(!t||!confirm(`删除已保存的“${t.name}”？当前外观会保留。`))return;ext.meow_themes=ext.meow_themes.filter(t=>t.id!==id);ext.meow_theme_id='';save();renderThemes();status('已删除收藏，当前外观保留。');});
 on('theme-apply',()=>{setTheme(el('theme-title').value.trim(),el('theme-css').value);status('美化已应用；点击“保存美化”可加入选择列表。');});
 on('theme-sample',()=>{if(el('theme-css').value.trim()&&!confirm('把选择器示例加到现在的 CSS 后面？'))return;el('theme-css').value=`${el('theme-css').value.trim()?`${el('theme-css').value.trim()}\n\n`:''}${THEME_SAMPLE}`;status('示例已填入，改好后点“应用 CSS”。');});
 on('theme-reset',()=>{if(!confirm('恢复默认样式？已保存的美化仍会保留。'))return;setTheme('','');status('已恢复默认样式。');});
 on('theme-export',()=>{const name=el('theme-title').value.trim()||ext.meow_theme.name||'猫猫星绘美化';download(`${name}.json`,JSON.stringify({name,css:el('theme-css').value},null,2));});
 on('theme-import',async()=>{const f=el('theme-import').files[0];if(!f)return;if(f.size>600000)throw new Error('美化文件太大（上限 500 KB）。');const text=await f.text();let name=f.name.replace(/\.[^.]+$/,''),css=text;
  if(/\.json$/i.test(f.name)){let raw;try{raw=JSON.parse(text);}catch{throw new Error('美化文件不是有效的 JSON。');}if(!raw||typeof raw.css!=='string')throw new Error('美化文件里要有 css 字段：{"name":"名字","css":"…"}');name=typeof raw.name==='string'&&raw.name.trim()?raw.name.trim():name;css=raw.css;}
  keepTheme(name,css,true);el('theme-import').value='';status(`已导入、保存并应用美化：${ext.meow_theme.name}`);},'change');
 on('launcher-reset',()=>{panel.reset();launcherValues();status('已恢复小动物手机和爱字图片，悬浮按钮回到右侧。');});
 ext.meow_people??={};ext.meow_cast_profiles??={};
 const archive=ext.meow_people;
 const appearanceKey=()=>appearanceScope(ctx());
 const castProfiles=()=>ext.meow_cast_profiles[appearanceKey()]??={ids:[],scanned:false};
 let editingProfile='',profileDrafts=new Map();
 const rememberDraft=()=>{if(editingProfile)profileDrafts.set(editingProfile,{name:el('appearance-name').value,text:el('appearance-text').value});};
 const loadProfile=id=>{editingProfile=id;const draft=profileDrafts.get(id),p=archive[id];el('appearance-name').value=draft?.name??p?.name??'';el('appearance-text').value=draft?.text??p?.text??'';el('appearance-use').checked=castProfiles().ids.includes(id);el('appearance-use').disabled=!p;el('appearance-source').textContent=p?.source||'填写姓名与外貌后，点击保存人物档案。';};
 const showAppearance=()=>{const state=castProfiles(),legacy=ext.meow_appearance?.[chatKey()];if(!state.scanned&&!state.ids.length&&legacy?.text){const id=`legacy:${appearanceKey()}`;archive[id]??={id,name:'旧版合并资料（可拆分）',text:legacy.text,source:'从旧版已保存资料迁移'};state.ids=[id];state.scanned=true;state.summary='旧版修改已保留。可以扫描并拆分为各个人物档案。';save();}const list=el('appearance-profile'),ids=Object.keys(archive),preferred=castProfiles().ids.find(id=>archive[id]?.text?.trim())||castProfiles().ids.find(id=>archive[id]);list.replaceChildren(new Option('＋ 新建人物档案',''),...ids.map(id=>new Option(`${castProfiles().ids.includes(id)?'✓ ':''}${archive[id].name}`,id)));const id=archive[editingProfile]?editingProfile:preferred||'';list.value=id;loadProfile(id);el('appearance-state').textContent=castProfiles().summary||'首次生成 tags 前会扫描；已保存档案跨聊天复用，不自动覆盖你的修改。';el('appearance-preview').value=formatAppearanceProfiles(archive,castProfiles().ids);};
 const refreshAppearance=async()=>{rememberDraft();const key=appearanceKey();let settings={};try{const module=await import('../../../world-info.js');settings=module.getWorldInfoSettings();}catch{}let persona={};try{const module=await import('../../../personas.js');persona={avatar:module.user_avatar};}catch{}const result=await scanAppearance(ctx(),settings,persona);if(key!==appearanceKey())throw new Error('扫描时切换了人物，请重新扫描。');const state=castProfiles(),known=new Set(Object.keys(archive)),ids=mergeAppearanceScan(archive,result.records);for(const id of ids)if(!known.has(id)||!state.scanned)if(!state.ids.includes(id))state.ids.push(id);const removed=pruneAppearanceScan(archive,ext.meow_cast_profiles,state,ids);state.scanned=true;state.summary=result.summary+(removed.length?` 已移除 ${removed.length} 个旧的非人物条目。`:'')+' 已有档案保持不变；可选择档案检查、修改并保存。';save();showAppearance();return formatAppearanceProfiles(archive,state.ids);};
 const getAppearance=async()=>{if(!el('appearance-enabled').checked)return '';rememberDraft();if([...profileDrafts].some(([id,d])=>castProfiles().ids.includes(id)&&(d.text!==archive[id]?.text||d.name!==archive[id]?.name)))throw new Error('人物档案有未保存修改，请先点“保存人物档案”。');if(!castProfiles().scanned)await refreshAppearance();const text=formatAppearanceProfiles(archive,castProfiles().ids);if(text.length>80000)throw new Error('人物资料超过 8 万字，请减少勾选档案或删减内容。');return text;};
 el('appearance-enabled').checked=secondary.appearance_enabled!==false;showAppearance();
 on('appearance-enabled',()=>{secondary.appearance_enabled=el('appearance-enabled').checked;save();},'change');
 on('appearance-scan',()=>run(refreshAppearance));
 on('appearance-profile',()=>{rememberDraft();loadProfile(el('appearance-profile').value);},'change');
 on('appearance-save',()=>{const name=el('appearance-name').value.trim(),text=el('appearance-text').value.trim();if(!name||!text)throw new Error('请填写人物姓名与外貌资料。');const id=editingProfile||`manual:${crypto.randomUUID()}`;archive[id]={...archive[id],id,name,text,edited:true,updated:Date.now()};if(!editingProfile||el('appearance-use').checked){if(!castProfiles().ids.includes(id))castProfiles().ids.push(id);}editingProfile=id;profileDrafts.delete(id);save();showAppearance();status('人物档案已保存；同一人物在新聊天中可直接复用。');});
 on('appearance-use',()=>{const state=castProfiles();state.ids=el('appearance-use').checked?[...new Set([...state.ids,editingProfile])]:state.ids.filter(id=>id!==editingProfile);save();el('appearance-preview').value=formatAppearanceProfiles(archive,state.ids);},'change');
 on('appearance-new',()=>{rememberDraft();el('appearance-profile').value='';loadProfile('');});
 on('appearance-latest',()=>{const p=archive[editingProfile];if(!p?.scannedText)throw new Error('此档案没有扫描候选，请先重新扫描。');el('appearance-text').value=p.scannedText;status('已载入扫描候选，检查后点“保存人物档案”才会覆盖。');});
 on('appearance-delete',()=>{const id=editingProfile;if(!archive[id])return;if(!confirm('删除此人物档案？其他聊天也不再使用它。'))return;delete archive[id];profileDrafts.delete(id);for(const state of Object.values(ext.meow_cast_profiles))state.ids=state.ids.filter(x=>x!==id);editingProfile='';save();showAppearance();});
 const setBusy=value=>{busy=value;for(const id of ['generate','tags','bad-generate','capture','save-token','save-secondary','update-self','auto-resend'])el(id).disabled=value;el('stop').hidden=!value;el('tags').textContent=value?'正在处理，请稍候…':'② 只发送勾选内容，生成 tags';root.setAttribute('aria-busy',String(value));};
 const run=async fn=>{if(busy)throw new Error('猫猫正在忙，请等待当前任务完成。');stopping=false;controller=new AbortController();setBusy(true);try{await fn(controller.signal);}finally{setBusy(false);controller=null;}};
 on('repair-inline',()=>run(async()=>{let changed=false;for(const message of ctx().chat)changed=migrateLegacy(message)||changed;if(changed){await ctx().saveChat();window.location.reload();}else status('当前聊天没有旧版插图标记，无需修复。');}));
 on('update-self',()=>run(async()=>{if(modelsLoading)throw new Error('请等待模型列表拉取完成。');status('正在更新 Meow，成功后自动刷新酒馆…');await updateSelf(folder,ctx().getRequestHeaders(),saveSettings,()=>window.location.reload());}));
 on('stop',()=>{stopping=true;controller?.abort();status('已停止后续任务；已经发出的请求仍可能计费。');});
 let lastTiming=null;
 const seconds=ms=>(ms/1000).toFixed(1);
 const timing=message=>{el('generation-timing').textContent=message;};
 const getToken=async()=>{
  if(!directToken&&el('remember-token').checked){try{directToken=await vault.get();tokenStorageError='';}catch(e){tokenStorageError=e.message;}}
  if(!directToken&&typeof secretsModule.canViewSecrets==='function'&&await secretsModule.canViewSecrets()){
   directToken=await findSecret(SECRET_KEYS.NOVEL)||'';
   if(directToken&&el('remember-token').checked){try{await rememberToken();}catch{/* Keep the usable in-memory token; status shows the persistence error. */}}
  }
  keyStatus();
  if(!directToken){page('config');el('config-novelai').open=true;el('token').focus();throw new Error('浏览器没有可用的 NovelAI 直连 Token。酒馆已保存的密钥不一定允许浏览器读取；请填写一次并保存，确认显示浏览器读回校验成功。'+(tokenStorageError?` ${tokenStorageError}`:''));}
  return directToken;
 };
 const imageRoute=await createRoute({scope:ext.meow_gallery_scope,official:getToken,busy:()=>busy});
 imageRoute.mount(el('shared-route'));
 root.meowImageRoute=imageRoute;
 const png=async(payload,signal,automatic=false)=>{
 const channel=imageRoute.snapshot();
 const directBody=payload.direct||(channel.url?directRequest(payload,advanced.parameters,advanced.model):null);
 if(!directBody&&!secret_state[SECRET_KEYS.NOVEL])throw new Error('请先在设置里配置 NovelAI Token。');
 const started=performance.now(),route=channel.url?'第三方直连':directBody?'浏览器直连':'酒馆服务器转发';let stage='等待图片返回';
 const show=()=>timing(`${route} · ${stage} · 已用 ${seconds(performance.now()-started)} 秒`);show();
 const interval=setInterval(show,500),timeout=automatic?null:setTimeout(()=>controller?.abort(),180000);
 try{
 const src=directBody?await channel.image(directBody,signal):await requestImage(payload,ctx().getRequestHeaders(),signal);
 const received=performance.now();stage='图片已返回，正在解码';show();
 const check=new Image();check.src=src;await check.decode();
 lastTiming={requestMs:received-started,decodeMs:performance.now()-received,route};
 timing(`${route} · 请求及下载 ${seconds(lastTiming.requestMs)} 秒 · 解码 ${seconds(lastTiming.decodeMs)} 秒`);return src;
 }catch(error){timing(`${route} · 未完成 · 已用 ${seconds(performance.now()-started)} 秒`);throw error;}
 finally{clearTimeout(timeout);clearInterval(interval);}
 };

 const prepare=cfg=>{const payload=buildRequest(cfg);if(advanced.transport==='direct'||isV5(payload.model)||payload.cfg_rescale!==0||payload.variety_boost||advanced.model.trim()||Object.keys(JSON.parse(advanced.parameters||'{}')).length)payload.direct=directRequest(payload,advanced.parameters,advanced.model);return payload;};
 const addImage=async entry=>{
 images.unshift(entry);
 // Show the returned image immediately; persistence must not delay its preview.
 previewIds[entry.bad?'bad':'draw']=entry.id;renderPreviews();save();
 const started=performance.now(),measured=lastTiming?{...lastTiming}:null;
 try{await store.put(entry);}catch{entry.unsaved=true;status('图片已生成，但浏览器存储失败，请立即下载保存。');}
 const saved=performance.now();renderGallery();
 if(measured)timing(`${measured.route} · 请求及下载 ${seconds(measured.requestMs)} 秒 · 解码 ${seconds(measured.decodeMs)} 秒 · 保存 ${seconds(saved-started)} 秒${entry.unsaved?'（失败，请下载）':''}`);
 };

 const makeEntry=(src,payload,source=[],title='星绘',key=chatKey(),owner=chatOwner(ctx()))=>({id:crypto.randomUUID(),created:Date.now(),src,payload:structuredClone(payload),source:structuredClone(source),title,chatKey:key,...(owner?{chatOwner:owner}:{}),bad:source.length>0});
 el('draw-count').value=ext.meow_draw_count||1;
 on('draw-count',()=>{ext.meow_draw_count=numberIn(el('draw-count').value,1,20,'图片数');save();},'change');
 on('generate',()=>run(async signal=>{
  const count=numberIn(el('draw-count').value,1,20,'图片数'),base=config(),key=chatKey();let completed=0;
  for(let i=0;i<count;i++){
   if(stopping||signal.aborted)break;
   if(key!==chatKey())throw new Error('聊天已切换，已停止后续图片；完成的图片保留在图库。');
   const payload=prepare(base);await tools.withTools(payload,signal,{parameters:advanced.parameters,model:advanced.model});status(`猫猫正在画第 ${i+1}/${count} 张…`);
   const src=await png(payload,signal);const title={img2img:'图生图',infill:'局部重绘'}[payload.direct?.action]||'星绘';const entry=makeEntry(src,payload,[],count>1?`${title} ${i+1}/${count}`:title,key);await addImage(entry);completed++;if(entry.unsaved)return;
  }
  status(`已完成 ${completed}/${count} 张，图片已保存到图库。`);
 }));
 const previewIds=ext.meow_preview??={};let viewerOrigin=null;
 const previewList=mode=>mode==='bad'?galleryForChat(images,ctx().chat,chatKey()).filter(x=>x.bad):images.filter(x=>!x.bad);
 function movePreview(mode,delta){const list=previewList(mode);if(!list.length)return;const i=list.findIndex(x=>x.id===previewIds[mode]);previewIds[mode]=list[(Math.max(0,i)+delta+list.length)%list.length].id;renderPreviews();save();}
 function renderPreviews(){for(const mode of ['draw','bad']){const box=el(mode==='draw'?'latest':'bad-latest'),list=previewList(mode);box.replaceChildren();if(!list.length){box.append(textNode('small',galleryState==='loading'?'正在读取图库…':galleryState==='error'?'图库暂未读取成功，请到图库页重试或找回。':'还没有图片，生成后会显示在这里。'));continue;}const item=list.find(x=>x.id===previewIds[mode])||list[0];previewIds[mode]=item.id;const b=button('',()=>{if(!b.dataset.meowSwiped)showImage(item.id,mode);});b.className='meow-thumb';b.setAttribute('aria-label','放大当前图片');const img=new Image();img.src=item.src;img.alt=item.title;b.append(img);bindSwipe(b,delta=>movePreview(mode,delta));const row=textNode('div','','meow-row');row.append(button('‹',()=>movePreview(mode,-1)),textNode('span',`${list.indexOf(item)+1} / ${list.length}`),button('›',()=>movePreview(mode,1)));box.append(b,row);}}
 const filtered=()=>el('gallery-filter').value==='chat'?galleryForChat(images,ctx().chat,chatKey()):images.filter(x=>el('gallery-filter').value==='bad'?x.bad:true);
 const thumbnail=entry=>{const b=button('',()=>showImage(entry.id));b.className='meow-thumb';b.setAttribute('aria-label',`放大预览 ${entry.title}`);const img=new Image();img.src=entry.src;img.alt=entry.title;img.loading='lazy';b.append(img);return b;};
 function renderGallery(){const grid=el('gallery');grid.replaceChildren();const list=filtered();if(!list.length)grid.append(textNode('p',galleryState==='loading'?'正在读取图库，请稍候…':galleryState==='error'?'图库读取未完成，不能据此判断图片丢失。请刷新图库，或从当前聊天找回图片。':images.length?'当前筛选没有匹配图片。':'图库中暂未找到图片；正文里仍有图片时可从当前聊天找回。'));for(const entry of list){const card=document.createElement('article');card.append(thumbnail(entry),textNode('p',`${entry.title}${entry.unsaved?'（未持久保存）':''}`),textNode('small',new Date(entry.created).toLocaleString()));grid.append(card);}}
 const mergeGallery=entries=>{const map=new Map(images.map(entry=>[entry.id,entry]));for(const entry of entries)if(!map.get(entry.id)?.unsaved)map.set(entry.id,entry);images=[...map.values()].sort((a,b)=>b.created-a.created);};
 const loadGallery=async()=>{
  if(galleryReading)return;galleryReading=true;galleryState='loading';galleryError='';el('gallery-refresh').disabled=true;renderGallery();
  el('gallery-state').textContent='正在逐条读取图库；图片多时需要更久，请不要清除浏览器数据。';
  try{const entries=await store.list({onProgress:(partial,scanned)=>{mergeGallery(partial);renderGallery();renderPreviews();el('gallery-state').textContent=`正在读取：已扫描 ${scanned} 条记录，找到 ${partial.length} 张图片…`;}});mergeGallery(entries);galleryState='ready';el('gallery-state').textContent=`图库读取完成，共 ${images.length} 张图片。`;}
  catch(error){galleryState='error';galleryError=error.message;el('gallery-state').textContent=`${galleryError} 当前仍显示已读到的 ${images.length} 张；读取失败不代表图片被删除。`;}
  finally{galleryReading=false;el('gallery-refresh').disabled=false;renderGallery();renderPreviews();}
 };
 on('gallery-filter',renderGallery,'change');on('gallery-refresh',loadGallery);
 on('gallery-recover-chat',()=>run(async signal=>{
  if(galleryReading)throw new Error('图库仍在读取，请等读取完成或报错后再找回。');
  const key=chatKey();if(!ctx().getCurrentChatId())throw new Error('请先打开正文里仍有图片的聊天。');
  const check=()=>{if(key!==chatKey())throw new DOMException('聊天已切换，已停止恢复；已找回的图片保留。','AbortError');};
  el('gallery-recover-chat').disabled=true;
  try{const result=await recoverChatGallery({chat:ctx().chat,key,store,signal,check,onEntry:entry=>{mergeGallery([entry]);renderGallery();renderPreviews();},onProgress:count=>{el('gallery-state').textContent=`正在从当前聊天找回：新增 ${count.restored} 张，已有 ${count.existing} 张，失败 ${count.failed} 张，共 ${count.total} 张。`;}});
   el('gallery-state').textContent=result.total?`从当前聊天找回完成：新增 ${result.restored} 张，已有 ${result.existing} 张，失败 ${result.failed} 张。${result.errors.join('；')}`:'当前聊天没有可恢复的猫猫插图记录。请打开仍能看到猫猫图片的聊天再试。';
   status('找回过程未删除或覆盖旧图库，也没有重新生图。');
  }finally{el('gallery-recover-chat').disabled=false;}
 }));
 const viewer=document.createElement('dialog');viewer.id='meow-viewer';viewer.setAttribute('aria-label','图片大图预览');document.body.append(viewer);let viewing=null,zoom=false;
 const viewerList=()=>{if(viewerOrigin==='camera'){const key=images.find(x=>x.id===viewing)?.cameraKey;return images.filter(x=>x.cameraKey&&x.cameraKey===key);}return viewerOrigin?previewList(viewerOrigin):filtered();};
 function showImage(id,origin=null){const entry=images.find(x=>x.id===id);if(!entry)return;viewing=id;viewerOrigin=origin;if(origin&&origin!=='camera'){previewIds[origin]=id;renderPreviews();save();}zoom=false;renderViewer(entry);if(!viewer.open)viewer.showModal();}
 const escapeText=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const reseed=entry=>{const payload=structuredClone(entry.payload);payload.seed=crypto.getRandomValues(new Uint32Array(1))[0];if(payload.direct)payload.direct.parameters.seed=payload.seed;return payload;};
 async function redrawEntry(entry,signal){if(entry.payload.director)throw new Error('导演工具的结果不能重绘，请对原图再用一次工具。');const payload=entry.bad||entry.scene?await redrawPayload(entry,signal):reseed(entry);status('正在重绘…');const src=await png(payload,signal);const next=makeEntry(src,payload,entry.source,entry.title,entry.chatKey,entry.chatOwner??null);next.insertionSource=entry.insertionSource;next.cameraKey=entry.cameraKey;next.scene=entry.scene||(entry.bad?guessScene(entry.payload):null)||undefined;await addImage(next);camera?.notify(next);status('重绘完成，已存入图库。');return next;}
 async function removeEntry(entry){const list=viewer.open&&viewing===entry.id?viewerList().filter(x=>x.id!==entry.id):null;await store.remove(entry.id);images=images.filter(x=>x.id!==entry.id);renderGallery();renderPreviews();if(list){if(list.length)showImage(list[0].id,viewerOrigin);else viewer.close();}camera?.notify(entry);}
 let camera=null,tools=null;
 const inline=mountInline({showMessageButton:()=>ui.message_button_enabled!==false,context:ctx,chatKey,report:status,editTags:(variant,source,key)=>openImageTagEditor(images.find(x=>x.id===variant.id)||{...variant,source:[source],insertionSource:source,chatKey:key,src:variant.path},source,key),upload:entry=>saveBase64AsFile(entry.src.split(',')[1],'meow',entry.id,'png'),generate:index=>{if(busy)throw new Error('猫猫正在忙，请稍后再生成。');secondary.output='chat';el('output').value='chat';save();captureTarget=index;panel.open();document.querySelector('[data-page="bad"]').click();el('capture').click();},redraw:async(variant,source,key)=>{let result;await run(async signal=>{const original=images.find(x=>x.id===variant.id)||variant;const payload=await redrawPayload(original,signal);const src=await png(payload,signal);result=makeEntry(src,payload,[source],original.title||variant.title,key);result.scene=original.scene||guessScene(original.payload)||undefined;await addImage(result);});return result;}});
 async function insert(entry){return inline.insert(entry);}

 function renderViewer(entry){viewer.replaceChildren();const photo=new Image();photo.src=entry.src;photo.alt=entry.title;photo.className='meow-full-image';photo.addEventListener('click',()=>{zoom=!zoom;photo.classList.toggle('zoomed',zoom);});let touch;
 photo.addEventListener('touchstart',e=>{if(e.touches.length===1)touch={x:e.touches[0].clientX,y:e.touches[0].clientY};},{passive:true});photo.addEventListener('touchend',e=>{if(!touch||zoom)return;const dx=e.changedTouches[0].clientX-touch.x,dy=e.changedTouches[0].clientY-touch.y;if(Math.abs(dx)>60&&Math.abs(dx)>Math.abs(dy))moveImage(dx<0?1:-1);touch=null;},{passive:true});
 const row=textNode('div','','meow-row');row.append(button('‹ 上一张',()=>moveImage(-1)),button('下一张 ›',()=>moveImage(1)),button('关闭',()=>viewer.close()));
 const actions=textNode('div','','meow-row');const link=document.createElement('a');link.textContent='下载 PNG';link.href=entry.src;link.download=`meow-${entry.payload.seed}.png`;const linked=(entry.insertionSource||entry.source[0])&&Number.isInteger((entry.insertionSource||entry.source[0]).messageIndex);
 actions.append(link,button('修改 tags',()=>openImageTagEditor(entry)),...(entry.payload.director?[]:[button('重绘（新种子）',()=>run(async signal=>{const next=await redrawEntry(entry,signal);showImage(next.id,viewerOrigin);}))]),...(linked?[button('插入对应原文',()=>insert(entry))]:[]),button('删除图片',async()=>{if(!confirm('删除图库中的这张图片和对应记录？已插入聊天的副本不会删除。'))return;await removeEntry(entry);}));
 const use=textNode('details','','meow-use');use.append(textNode('summary','用这张图…（图生图 / 局部重绘 / 氛围 / 精确参考 / 反推 tags / 读信息 / 导演工具）'));const useRow=textNode('div','','meow-row');for(const [kind,label] of [['img2img','图生图'],['inpaint','局部重绘'],['vibe','氛围参考'],['reference','精确参考'],['reverse','看图反推 tags'],['meta','读原图信息'],['director','导演工具 / 放大']])useRow.append(button(label,()=>tools.useImage(entry.src,kind)));use.append(useRow);
 viewer.append(row,photo,textNode('h3',entry.title),actions,use,textNode('small',`Seed ${entry.payload.seed} · ${entry.payload.model}`));
 const prompt=textNode('details','');prompt.append(textNode('summary','实际正负提示词'),textNode('pre',`正面：${entry.payload.prompt}\n\n负面：${entry.payload.negative_prompt}`));viewer.append(prompt);
 if(entry.source.length){const where=s=>Number.isInteger(s.messageIndex)?`${s.name} · 第 ${s.messageIndex+1} 条 · ${s.part}`:`${s.name} · ${s.part}`;const main=entry.insertionSource||entry.source[0];const quote=entry.insertionSource?.anchorText||(entry.cameraKey?main.text:'');
 viewer.append(textNode('h4','这张图来自这句原文'),textNode('small',where(main)),textNode('pre',quote||(main.text.length>160?main.text.slice(0,160)+'…':main.text)));
 const full=textNode('details','');full.append(textNode('summary','查看完整原文'));entry.source.forEach(s=>full.append(textNode('small',where(s)),textNode('pre',s.text)));viewer.append(full);}}
 function moveImage(delta){const list=viewerList();if(!list.length)return;const i=list.findIndex(x=>x.id===viewing);showImage(list[(Math.max(0,i)+delta+list.length)%list.length].id,viewerOrigin);}
 viewer.addEventListener('keydown',e=>{if(e.key==='ArrowRight'){e.preventDefault();moveImage(1);}if(e.key==='ArrowLeft'){e.preventDefault();moveImage(-1);}});
 const selected=()=>parts.filter(p=>p.selected&&p.text.trim());
 let manualPreview=false,draftTimer=0,draftKey=null,draftError=false;
 const DRAFTS='meow-bad-drafts';
 const readDrafts=()=>{try{return JSON.parse(localStorage.getItem(DRAFTS)||'{}')||{};}catch{return {};}};
 // Captured text, typed preview and returned tags survive closing the panel, switching apps or reloading.
 const flushDraft=()=>{clearTimeout(draftTimer);draftTimer=0;const key=draftKey;if(!key)return;try{const all=readDrafts(),preview=el('send-preview').value;if(!parts.length&&!scenes.length&&!preview.trim())delete all[key];else all[key]={at:Date.now(),parts,scenes,manual:manualPreview,preview,raw:el('raw-tags').value};for(const k of Object.keys(all).sort((a,b)=>all[b].at-all[a].at).slice(8))delete all[k];localStorage.setItem(DRAFTS,JSON.stringify(all));draftError=false;}catch{if(!draftError)status('坏猫猫草稿保存失败（浏览器存储可能已满），刷新后可能丢失；请先复制 tags 或清理浏览器空间。');draftError=true;}};
 const saveDraft=()=>{draftKey??=chatKey();clearTimeout(draftTimer);draftTimer=setTimeout(flushDraft,300);};
 document.addEventListener('visibilitychange',()=>{if(document.hidden&&draftTimer)flushDraft();});
 const loadDraft=()=>{draftKey=chatKey();const d=readDrafts()[draftKey];parts=Array.isArray(d?.parts)?d.parts:[];scenes=Array.isArray(d?.scenes)?d.scenes:[];manualPreview=!!d?.manual;capture=parts.length||manualPreview?{key:chatKey()}:null;renderParts();el('context-summary').textContent=parts.length?`已捕捉 ${parts.length} 段 · 已选 ${selected().length} 段`:'还没有捕捉';el('send-preview').value=d?.preview??'';el('raw-tags').value=d?.raw??'';renderScenes();if(scenes.length||parts.length)status(scenes.length?'已恢复上次的 tags，可直接生成图片。':'已恢复上次捕捉的原文。');};
 const selectionPreview=()=>{manualPreview=false;el('context-summary').textContent=parts.length?`已捕捉 ${parts.length} 段 · 已选 ${selected().length} 段`:'还没有捕捉';el('send-preview').value=selected().map(p=>`[${p.id}] ${p.name} · ${p.part}\n${p.text}`).join('\n\n');if(scenes.length)status('已保留已有 tags。原文或模式的修改用于下一次请求，直接生图仍使用已有 tags。');saveDraft();};
 el('image-count').value=secondary.image_count;
 on('image-count',()=>{secondary.image_count=el('image-count').value;saveDraft();flushDraft();save();if(scenes.length)status(`已保留 ${scenes.length} 组 tags；新数量用于下一次请求，直接生图仍使用已有 tags。`);},'input');
 on('context-select-all',()=>{if(!parts.length){status('请先捕捉聊天内容，再点全选。');return;}parts.forEach(p=>p.selected=true);el('context-list').querySelectorAll('input[type=checkbox]').forEach(input=>input.checked=true);selectionPreview();});
 el('send-preview').addEventListener('input',()=>{manualPreview=!!el('send-preview').value.trim();saveDraft();});
 el('scenes').addEventListener('input',saveDraft);el('scenes').addEventListener('change',saveDraft);
 function renderParts(){const originals=new Map();for(const p of parts)if(!originals.has(p.messageIndex))originals.set(p.messageIndex,p.messageSnapshot??ctx().chat?.[p.messageIndex]?.mes??'');el('capture-original').value=[...originals].map(([i,text])=>`第 ${i+1} 条原始回复\n${text}`).join('\n\n');el('context-box').open=false;el('context-list').replaceChildren();for(const p of parts){const card=textNode('div','','meow-source');const label=document.createElement('label');const input=document.createElement('input');input.type='checkbox';input.checked=p.selected;input.addEventListener('change',()=>{p.selected=input.checked;selectionPreview();});label.append(input,document.createTextNode(`${p.name} · 第 ${p.messageIndex+1} 条 · ${p.part}`));const body=document.createElement('textarea');body.value=p.text;body.rows=4;body.setAttribute('aria-label',`${p.id} 待发送原文`);const originalAnchor=p.originalAnchor??=p.anchorText,originalStart=p.originalStart??=p.anchorStart;body.addEventListener('input',()=>{p.text=body.value;const chosen=p.text.trim(),at=originalAnchor.indexOf(chosen);if(chosen&&at>=0&&originalAnchor.indexOf(chosen,at+1)<0){p.anchorText=chosen;p.anchorStart=originalStart+at;}else{p.anchorText=originalAnchor;p.anchorStart=originalStart;}selectionPreview();});card.append(label,body);el('context-list').append(card);}}
 const readCaptureRules=()=>{let rules;try{rules=JSON.parse(secondary.rules);}catch{throw new Error('分区规则不是有效 JSON。');}if(!Array.isArray(rules)||rules.length>20||rules.some(r=>!r||typeof r.name!=='string'||typeof r.start!=='string'||typeof r.end!=='string'))throw new Error('每条规则需要 name、start 和 end，最多 20 条。');return rules;};
 on('capture',()=>{const target=captureTarget;try{if(!ctx().getCurrentChatId())throw new Error('请先打开一个聊天。');const count=numberIn(secondary.context_count,1,50,'上下文条数');const rules=readCaptureRules();
  // A reply button only needs that one reply parsed, not the whole chat.
  parts=target===null?captureContext(ctx().chat,count,rules):captureContext(ctx().chat.slice(0,target+1),1,rules).filter(p=>p.messageIndex===target);}finally{captureTarget=null;}capture={key:chatKey()};renderParts();selectionPreview();status(parts.length?'已捕捉。请勾选要发送的部分；可在框内删去不想发送的文字。':'没有可用原文。');});
 const runTags=async(signal,countOverride,originalContext='')=>{const typed=el('send-preview').value.trim(),manual=manualPreview&&!!typed;if(manual)capture={key:chatKey()};else if(!capture)throw new Error('请先点①捕捉聊天，或直接在「将发送的原文预览」里写内容。');checkChat();if(!secondary.secret_id)throw new Error('请先配置副 API 密钥。');const count=numberIn(countOverride??secondary.image_count,1,20,'图片数');const withCharacters=!!secondary.character_mode;
 const chosen=manual?[{id:'manual',messageIndex:null,name:'手写',part:'预览框内容',text:typed}]:structuredClone(selected());const request=buildTagRequest({...secondary,appearance:await getAppearance(),original_context:originalContext},chosen,count);if(JSON.stringify(request).length>150000)throw new Error('选中上下文太长，请减少条数或删减内容（最多 150 KB）。');status('正在把勾选原文发给副 API…');const timeout=setTimeout(()=>controller?.abort(),120000);let data;try{const r=await fetch('/api/backends/chat-completions/generate',{method:'POST',headers:ctx().getRequestHeaders(),body:JSON.stringify(request),signal});if(!r.ok)throw new Error(`副 API 失败（HTTP ${r.status}），请检查地址、密钥和模型。`);data=await r.json();}finally{clearTimeout(timeout);}const raw=data.choices?.[0]?.message?.content;if(data.choices?.[0]?.finish_reason==='length'){el('raw-tags').value=typeof raw==='string'?raw:'';throw new Error('副 API 输出被截断，JSON 不完整。请减少本轮图片数或缩短预设要求后重试。');}if(typeof raw!=='string')throw new Error('副 API 返回缺少 choices[0].message.content。');el('raw-tags').value=raw;checkChat();scenes=parseScenes(raw,chosen.map(p=>p.id),count,withCharacters).map(s=>({...s,source:chosen.filter(p=>s.source_ids.includes(p.id))}));renderScenes();saveDraft();status(manual?'tags 已返回。预览框手写内容生成的图会放进图文相册，不插入正文。':'tags 已返回，检查或修改后再点生成图片。');};
 on('tags',()=>run(signal=>runTags(signal)));
 function renderScenes(){el('scenes').replaceChildren();scenes.forEach((s,i)=>{const box=textNode('div','','meow-scene');box.append(textNode('h4',`${i+1}. ${s.title}`));const positive=document.createElement('textarea');positive.value=s.prompt;positive.rows=4;positive.setAttribute('aria-label',`第 ${i+1} 幅 tags`);positive.addEventListener('input',()=>s.prompt=positive.value);const negative=document.createElement('textarea');negative.value=s.negative_prompt;negative.rows=2;negative.setAttribute('aria-label',`第 ${i+1} 幅补充负面`);negative.addEventListener('input',()=>s.negative_prompt=negative.value);box.append(positive,negative,textNode('small',`引用原文：${s.source_ids.join(', ')}`));const linked=s.source.some(p=>Number.isInteger(p.messageIndex));const anchorLabel=textNode('label','插图跟在哪一句后（逐字原文）');const anchorInput=document.createElement('textarea');anchorInput.value=s.anchor_quote;anchorInput.rows=2;anchorInput.addEventListener('input',()=>{s.anchor_quote=anchorInput.value;s.anchor_occurrence=1;});const anchorSelect=document.createElement('select');s.source.forEach(p=>anchorSelect.add(new Option(p.id+' · '+p.part,p.id)));anchorSelect.value=s.anchor_source_id||s.source_ids[0];s.anchor_source_id=anchorSelect.value;anchorSelect.addEventListener('change',()=>{s.anchor_source_id=anchorSelect.value;s.anchor_occurrence=1;});anchorLabel.append(anchorSelect,anchorInput);if(linked){
 const choices=sceneQuoteOptions(s.source),picker=document.createElement('select');picker.setAttribute('aria-label',`第 ${i+1} 幅从原文选择插图句子`);picker.add(new Option('从原文选择插图句子（不重新请求 tags）',''));
 choices.forEach((item,j)=>picker.add(new Option(`${item.sourceId} · ${item.quote.length>70?item.quote.slice(0,70)+'…':item.quote}`,String(j))));
 picker.addEventListener('change',()=>{if(picker.value==='')return;const item=choices[Number(picker.value)];s.anchor_source_id=item.sourceId;s.anchor_quote=item.quote;s.anchor_occurrence=item.occurrence;anchorSelect.value=item.sourceId;anchorInput.value=item.quote;saveDraft();});
 box.append(anchorLabel,picker);
 }if(s.characters){
 box.append(textNode('h4','角色 tags 与位置（左上 0,0；右下 1,1）'));
 s.characters.forEach((c,j)=>{const card=textNode('div','','meow-source');card.append(textNode('h4',c.name||`角色 ${j+1}`));
 for(const [key,title] of [['prompt','角色正面'],['negative_prompt','角色负面'],['x','横向位置 x'],['y','纵向位置 y']]){const label=textNode('label',title);const input=document.createElement(key==='x'||key==='y'?'input':'textarea');if(key==='x'||key==='y'){input.type='number';input.min='0';input.max='1';input.step='0.05';}else input.rows=2;input.value=c[key];input.setAttribute('aria-label',`角色 ${j+1} ${title}`);input.addEventListener('input',()=>c[key]=key==='x'||key==='y'?(input.value===''?NaN:Number(input.value)):input.value);label.append(input);card.append(label);}
 card.append(button('删除此角色',()=>{s.characters.splice(j,1);renderScenes();saveDraft();}));box.append(card);});
 box.append(button('添加角色',()=>{if(s.characters.length>=6)throw new Error('最多 6 个角色。');s.characters.push({name:`角色 ${s.characters.length+1}`,prompt:'',negative_prompt:'',x:0.5,y:0.5});renderScenes();saveDraft();}));
 }el('scenes').append(box);});}
 // A scene = the tags written for one picture. Its payload is always rebuilt from the current 星绘 config
 // (fixed positive / negative, model, size, sampler…), so redraws follow whatever config is in use now.
 const scenePayload=(scene,base=config())=>{if(scene.full_prompt)base={...base,fixed_positive:'',negative_prompt:'',extra_negative:''};const cfg={...base,prompt:scene.prompt,extra_negative:combine(base.extra_negative,scene.negative_prompt)};if(!scene.characters?.length)return prepare(cfg);
  const characters=validateCharacters(scene.characters),payload=buildRequest(cfg);const extra=JSON.parse(advanced.parameters||'{}');if(!extra||typeof extra!=='object'||Array.isArray(extra))throw new Error('高级 parameters 必须是对象。');payload.direct=directRequest(payload,JSON.stringify({...extra,...characterParameters(characters,advanced.model||payload.model)}),advanced.model);return payload;};
 // Pictures made before scenes were saved: peel the fixed prompts they were made with (current config or any saved preset).
 const guessScene=(payload,allowFull=false)=>{const peel=(text,list)=>{text=String(text||'');for(const f of [...new Set(list.map(x=>String(x||'').trim()).filter(Boolean))].sort((a,b)=>b.length-a.length)){if(text===f)return '';if(text.startsWith(`${f}, `))return text.slice(f.length+2);}return null;};
  const fixed=[settings.fixed_positive,...ext.meow_presets.map(p=>p.settings?.fixed_positive)],negs=[settings.negative_prompt,...ext.meow_presets.map(p=>p.settings?.negative_prompt)];
  const prompt=peel(payload.prompt,fixed);if(prompt===null&&!allowFull)return null;
  const chars=payload.direct?.parameters?.v4_prompt?.caption?.char_captions||[],negChars=payload.direct?.parameters?.v4_negative_prompt?.caption?.char_captions||[];
  return {prompt:prompt??payload.prompt,negative_prompt:prompt===null?payload.negative_prompt:(peel(payload.negative_prompt,negs)??''),...(prompt===null?{full_prompt:true}:{}),characters:chars.filter(c=>c.char_caption).map((c,i)=>({name:`角色 ${i+1}`,prompt:c.char_caption,negative_prompt:negChars[i]?.char_caption||'',x:c.centers?.[0]?.x??0.5,y:c.centers?.[0]?.y??0.5}))};};
 const imageTagEditor=mountTagEditor(document);
 function openImageTagEditor(entry,inlineSource=null,inlineKey=null){
  const originalOrigin=viewerOrigin,wasInGallery=images.some(x=>x.id===entry.id);
  const extracted=entry.scene||guessScene(entry.payload,true)||{prompt:entry.payload.prompt||'',negative_prompt:entry.payload.negative_prompt||'',characters:null,full_prompt:true};
  const scene={...structuredClone(extracted),title:entry.title||'未命名场景'};
  const ensureSource=()=>{
   if(!inlineSource)return;
   if(normalizeChatKey(inlineKey)!==normalizeChatKey(chatKey()))throw new Error('聊天已切换，请回到原图后再修改。');
   const message=ctx().chat[inlineSource.messageIndex];if(!message)throw new Error('来源消息已删除。');anchorEnd(message,inlineSource);
  };
  imageTagEditor.open({scene,onStop:()=>{stopping=true;controller?.abort();},
   onSave:async edited=>{
    if(busy)throw new Error('猫猫正在忙，请等当前任务结束后保存 tags。');ensureSource();
    const current=images.find(x=>x.id===entry.id);
    if(wasInGallery&&!current)throw new Error('这张图片已从图库删除，请重新打开图片。');
    if(current){const next={...current,title:edited.title,scene:structuredClone(edited)};await store.put(next);Object.assign(current,next);entry=current;}
    const synced=await inline.updateTags(entry.id,edited,entry.chatKey,entry.chatOwner);
    if(!current&&!synced)throw new Error('找不到这张图片的记录，未保存。');
    entry.scene=structuredClone(edited);entry.title=edited.title;
    renderGallery();renderPreviews();if(viewer.open&&viewing===entry.id)renderViewer(entry);camera?.notify(entry);
   },
   onRedraw:entry.payload.director?null:()=>run(async signal=>{
    ensureSource();const next=await redrawEntry(entry,signal);
    if(inlineSource){ensureSource();await inline.insert(next,[inlineSource]);inline.refresh();}
    else showImage(next.id,originalOrigin);
   })
  });
 }
 const freshSeed=payload=>{payload.seed=crypto.getRandomValues(new Uint32Array(1))[0];if(payload.direct)payload.direct.parameters.seed=payload.seed;return payload;};
 async function redrawPayload(item,signal){const scene=item.scene||guessScene(item.payload);if(!scene)return reseed(item);const payload=freshSeed(scenePayload(scene));await tools.withTools(payload,signal,{forBad:true,parameters:advanced.parameters,model:advanced.model});return payload;}
 const runBadGenerate=async (signal,automatic=null)=>{
  const check=automatic?.check||checkChat,items=automatic?.items||scenes;check();
  if(!items.length)throw new Error('请先捕捉原文并生成 tags。');
  const output=secondary.output,needsAnchor=!!automatic||output==='chat';
  const batch=structuredClone(items).map(s=>{let insertionSource=null;if(s.source.some(p=>Number.isInteger(p.messageIndex))){if(needsAnchor)insertionSource=sceneAnchor(s,s.source);else{try{insertionSource=sceneAnchor(s,s.source);}catch{}}}return {...s,insertionSource};}),base=config(),key=automatic?.key||capture.key;
  const payloads=batch.map(s=>scenePayload(s,base));
  for(const p of payloads)await tools.withTools(p,signal,{forBad:true,parameters:advanced.parameters,model:advanced.model});
  check();
  const slots=automatic?.slots||(automatic?batch.map((s,i)=>s.insertionSource?inline.placeholder(s.insertionSource,key,s.title||`第 ${i+1} 张图片`):null):[]);
  const readyEntries=new Map();
  const sourceSwipes=batch.map(s=>ctx().chat[s.insertionSource?.messageIndex]?.swipe_id??0);
  const retryPicture=i=>run(async retrySignal=>{
   const source=batch[i].insertionSource;
   const verify=()=>{const message=ctx().chat[source?.messageIndex];if(retrySignal.aborted||stopping||key!==chatKey()||!message||stripInline(message.mes)!==source.messageSnapshot||(message.swipe_id??0)!==sourceSwipes[i])throw new DOMException('原文或聊天已变化，已停止','AbortError');};
   try{
    verify();slots[i]?.update('正在重新生成这张图…');
    let entry=readyEntries.get(i);
    if(!entry){
     const src=await png(payloads[i],retrySignal);
     entry=makeEntry(src,payloads[i],batch[i].source,batch[i].title,key);entry.insertionSource=source;
     entry.scene={prompt:batch[i].prompt,negative_prompt:batch[i].negative_prompt||'',characters:batch[i].characters||null};
     readyEntries.set(i,entry);await addImage(entry);
    }
    verify();await insert(entry);slots[i]?.remove();status('这张图已完成，其他图片未重新生成。');
   }catch(error){slots[i]?.update(error.name==='AbortError'?'已停止，可在原文未变化时重试。':`这张图未完成：${error.message}，可再次重试。`);throw error;}
  });
  let completed=0;
  try{
   for(let i=0;i<batch.length;i++){
    if(stopping){check();break;}check();
    const progress=text=>{status(text);slots[i]?.update(text);};
    progress(`${automatic?'自动生图':'坏猫猫'}正在画第 ${automatic?.ordinal??i+1}/${automatic?.total??batch.length} 张…`);
    const src=automatic?await retryAuto(attemptSignal=>png(payloads[i],attemptSignal,true),{...automatic.retry,signal,check,report:progress,label:`第 ${i+1} 张生图`,timeout:180000}):await png(payloads[i],signal);
    const entry=makeEntry(src,payloads[i],batch[i].source,batch[i].title,key);entry.insertionSource=batch[i].insertionSource;
    entry.scene={prompt:batch[i].prompt,negative_prompt:batch[i].negative_prompt||'',characters:batch[i].characters||null};readyEntries.set(i,entry);await addImage(entry);automatic?.onEntry?.(entry);
    if(automatic)check();
    if((automatic||output==='chat')&&entry.insertionSource){if(key!==chatKey())throw new Error('聊天已切换，图片已保留在图库。');await insert(entry);}
    slots[i]?.remove();completed=i+1;
    if(entry.unsaved)throw new Error('图片已返回，但图库保存失败，请及时下载。');
   }
  }catch(error){for(let i=completed;i<slots.length;i++){slots[i]?.update(error.name==='AbortError'?'已取消生成。':`未完成：${error.message}（已有图片可在图库查看）`);slots[i]?.retry(()=>retryPicture(i));}throw error;}
  status(stopping?'已停止后续图片。':'本轮完成，图片已保存到图库。');
 };
 on('bad-generate',()=>run(runBadGenerate));
 mountAutoExclusions({root,settings:secondary,save,context:ctx});
 secondary.auto_image_count??=1;el('auto-image-count').value=secondary.auto_image_count;
 on('auto-image-count',()=>{const count=Number(el('auto-image-count').value);if(!Number.isInteger(count)||count<1||count>20){el('auto-image-count').value=secondary.auto_image_count;throw new Error('自动生图数量请填写 1–20 的整数。');}secondary.auto_image_count=count;save();},'change');
 secondary.auto_retries??=2;el('auto-retries').value=secondary.auto_retries;
 on('auto-retries',()=>{secondary.auto_retries=numberIn(el('auto-retries').value,0,5,'自动重试次数');save();},'change');
 const autoToggle=el('auto-draw');autoToggle.checked=!!secondary.auto_draw;
 const autoStatus=message=>{el('auto-draw-status').textContent=message;status(message);};
 let autoImagePause=0;
 secondary.auto_generate_images??=true;
 el('auto-generate-images').checked=secondary.auto_generate_images;
 on('auto-generate-images',()=>{secondary.auto_generate_images=el('auto-generate-images').checked;if(!secondary.auto_generate_images)autoImagePause++;save();autoStatus(secondary.auto_generate_images?'后续自动任务收到 tags 后会排队生图；已有待生成按钮仍需手动点击。':'收到 tags 后先保留，点击正文里的“生成这张图”才发图片请求；已发出的请求继续完成。');},'change');
 const autoPending=mountAutoPending({inline,root,scope:ext.meow_gallery_scope,context:ctx,chatKey,isBusy:()=>busy,editTags:options=>imageTagEditor.open(options),report:autoStatus,
  generate:(record,verify,onEntry)=>run(async signal=>{
   const check=()=>{signal.throwIfAborted();if(stopping)throw new DOMException('已停止','AbortError');verify();};check();
   const anchor=sceneAnchor(record.item,record.item.source),existing=record.entryId&&images.find(entry=>entry.id===record.entryId);
   if(existing){await inline.insert({...existing,chatKey:record.key,chatOwner:record.owner},[anchor]);check();return;}
   if(record.entryId)throw new Error('已生成图片不在图库中；请先保存 tags，再重新生成这一张。');
   await runBadGenerate(signal,{items:[record.item],key:record.key,check,retry:{retries:numberIn(secondary.auto_retries,0,5,'自动重试次数')},ordinal:record.ordinal,total:record.total,slots:[null],onEntry});
  })});
 const autoTargets=new Map();
 const autoDraw=mountAutoDraw({context:ctx,enabled:()=>!!secondary.auto_draw,isBusy:()=>busy,
  cancel:()=>{stopping=true;controller?.abort();},report:autoStatus,
  generate:async(index,message,valid)=>run(async signal=>{
   const check=()=>{if(signal.aborted||stopping||!valid())throw new DOMException('自动生图已取消','AbortError');};
   autoTargets.set(chatKey(),{index,text:stripInline(message.mes),swipe:message.swipe_id??0});
   el('auto-raw').value='';el('auto-request').value='';
   check();if(!secondary.secret_id)throw new Error('请先配置副 API 密钥。');
   const snapshot=stripInline(message.mes),key=chatKey(),sourceSwipe=message.swipe_id??0,imagePause=autoImagePause,drawAutomatically=secondary.auto_generate_images!==false;
   const shouldDraw=()=>drawAutomatically&&secondary.auto_generate_images!==false&&imagePause===autoImagePause;
   const chosen=captureAutoContext(ctx().chat,index,readCaptureRules(),secondary.auto_exclusions);
   if(!chosen.length){autoStatus('本条回复屏蔽后没有可用正文，已跳过生图。');return;}
   const count=numberIn(secondary.auto_image_count,1,20,'自动生图数量'),withCharacters=!!secondary.character_mode;
   const request={...buildTagRequest({...secondary,appearance:await getAppearance()},chosen,count),stream:true};check();
   el('auto-request').value=JSON.stringify({model:request.model,stream:request.stream,max_tokens:request.max_tokens,messages:request.messages},null,2);
   if(JSON.stringify(request).length>150000)throw new Error('本条回复太长（请求上限 150 KB），请手动选择部分正文。');
   autoStatus('自动生图：正在把本条完整回复发送给副 API…');
   const retry={retries:numberIn(secondary.auto_retries,0,5,'自动重试次数')};
   let accepted=0,received=0,completed=0,waiting=0,queue=Promise.resolve(),tagError=null;
   const failures=[];
   const skipped=(error,sceneIndex)=>{
    check();received=Math.max(received,sceneIndex+1);
    failures.push(`第 ${sceneIndex+1} 张：${error.message}`);
    autoStatus(`已跳过第 ${sceneIndex+1} 张，继续处理后续场景。原因：${error.message}`);
   };
   const enqueue=(scene,sceneIndex)=>{
    check();received=Math.max(received,sceneIndex+1);
    const item={...scene,source:chosen.filter(p=>scene.source_ids.includes(p.id))};
    let anchor;
    try { anchor=sceneAnchor(item,item.source); } // Validate before spending on an image.
    catch(error){autoPending.add({item,key,index,snapshot,swipe:sourceSwipe,ordinal:sceneIndex+1,total:count,reason:error.message});throw error;}
    const ordinal=sceneIndex+1;
    const pending=autoPending.add({item,key,index,snapshot,swipe:sourceSwipe,ordinal,total:count,inline:true,reason:'tags 已保存，等待生成。'});
    const slot=autoPending.slot(pending);
    accepted++;
    const retryOne=()=>autoPending.resume(pending);
    queue=queue.then(async()=>{
     try{
      check();
      if(!shouldDraw()){waiting++;slot?.update(`第 ${ordinal}/${count} 张：tags 已就绪，等待手动生成。`);slot?.retry(retryOne,'生成这张图');return;}
      await runBadGenerate(signal,{items:[item],key,check,valid,retry,ordinal,total:count,slots:[slot],onEntry:entry=>autoPending.entry(pending,entry)});autoPending.remove(pending);completed++;
     }
     catch(error){
      if(signal.aborted||stopping||!valid())return;
      skipped(error,sceneIndex);
      slot?.update(`这张图未完成：${error.message}`);
      // Use the persisted record, including any already-saved image, for retries.
      slot?.retry(retryOne);
     }
    });
    autoStatus(`自动 tags：已接收 ${accepted}/${count} 个完整场景，${shouldDraw()?'图片正在排队生成':'只接收 tags，等待手动生图'}…`);
   };
   try{
    await retryAuto(attemptSignal=>receiveTagStream({request,headers:ctx().getRequestHeaders(),signal:attemptSignal,
     sourceIds:chosen.map(p=>p.id),count,withCharacters,onScene:enqueue,onSceneError:skipped,onText:text=>{el('auto-raw').value=text;}
    }),{...retry,signal,check,report:autoStatus,label:'自动 tags',timeout:0,shouldRetry:()=>received===0});
   }catch(error){tagError=error;}
   // A tags failure must not cancel valid pictures already queued or in flight.
   await queue;check();
   const waitingInfo=waiting?`另有 ${waiting} 张 tags 已就绪，点击正文里的“生成这张图”可手动生成。`:'';
   const skippedInfo=failures.length?`跳过 ${failures.length} 张（${failures.join('；')}）。`:'';
   if(tagError)throw new Error(`${tagError.message}。已保留 ${accepted}/${count} 个场景，已完成 ${completed} 张；${skippedInfo}${waitingInfo}成功图片不会重画。`);
   if(failures.length){autoStatus(`本轮处理结束：已完成 ${completed} 张，${skippedInfo}${waitingInfo}生图失败的占位框可单独重试；定位失败的 tags 已保留在本页“未完成场景”，可修改位置后单独生成。`);return;}
   if(waiting){autoStatus(`自动 tags 接收完成，已生成 ${completed} 张图片。${waitingInfo}`);return;}
   autoStatus('本条回复自动生图完成，图片已保存到图库。');
  })});
 const resendLatest=()=>{
  if(scriptModule.isGenerating?.())throw new Error('请等正文生成结束后再重新生图。');
  const target=autoTargets.get(chatKey());
  if(target){const message=ctx().chat?.[target.index];if(!message||stripInline(message.mes)!==target.text||(message.swipe_id??0)!==target.swipe)throw new Error('上次自动任务的正文已变化，请等待新的自动任务。');}
  const index=target?.index??ctx().chat?.findLastIndex(message=>!message.is_user&&!message.is_system&&!message.extra?.meow&&message.mes?.trim());
  if(!Number.isInteger(index)||index<0)throw new Error('当前聊天没有可生图的角色回复。');
  autoDraw.resend(index);
 };
 on('auto-resend',resendLatest);
 on('auto-draw',()=>{secondary.auto_draw=autoToggle.checked;if(!autoToggle.checked)autoDraw.reset();save();autoStatus(autoToggle.checked?'已开启：从下一条完整回复开始自动写 tags，是否自动生图由下方开关决定。':'自动生图已关闭。');},'change');

 // 书摘 bridge: selected / highlighted text → 坏猫猫 → tags → picture, after asking where the picture goes.
 const pick=document.createElement('dialog');pick.id='meow-selection-dialog';pick.setAttribute('aria-label','用猫猫星绘画这段');document.body.append(pick);
 const selectionPart=(text,index)=>excerptPart(text,index,Number.isInteger(index)?ctx().chat[index]:null);
 async function drawSelection({text,messageIndex}){
  if(!text)throw new Error('没有读到选中的文字，请重新选一下再点「画图」。');
  if(busy)throw new Error('猫猫正在忙，请等当前任务完成。');
  const part=selectionPart(text,messageIndex),linked=!!part,selectionKey=chatKey(),sourceMessage=Number.isInteger(messageIndex)?ctx().chat[messageIndex]:null,sourceSnapshot=sourceMessage&&!sourceMessage.is_system?sourceMessage.mes:null,originalContext=sourceSnapshot?stripInline(sourceSnapshot):'';
  pick.replaceChildren();
  const title=textNode('h3','ฅ 把这段画出来'),quote=textNode('pre',text.length>300?`${text.slice(0,300)}…`:text);
  const where=textNode('label','生成后放在哪里'),select=document.createElement('select');select.add(new Option('只放进图库（坏猫猫图文相册）','journal'));const insertOpt=new Option(linked?'图库 + 插入原文这句后面':'图库 + 插入原文（这段在原文里找不到，不能插入）','chat');insertOpt.disabled=!linked;select.add(insertOpt);select.value=linked&&secondary.output==='chat'?'chat':'journal';where.append(select);
  const countLabel=textNode('label','画几张'),count=document.createElement('input');count.type='number';count.min=1;count.max=20;count.value=1;countLabel.append(count);
  const row=textNode('div','','meow-row'),go=textNode('button','开始：生成 tags 再画图'),cancel=textNode('button','取消');go.type=cancel.type='button';row.append(go,cancel);
  pick.append(title,quote,where,countLabel,row,textNode('small',originalContext?'会发送划线内容及所在消息的完整原文，使用坏猫猫预设生成 tags；以当前场景的服装为准。':'未定位到来源消息，只发送划线内容，使用坏猫猫预设生成 tags。'));
  const choice=await new Promise(resolve=>{go.onclick=()=>resolve({output:select.value,count:Number(count.value)||1});cancel.onclick=()=>resolve(null);pick.onclose=()=>resolve(null);pick.showModal();});
  if(pick.open)pick.close();if(!choice)return;if(selectionKey!==chatKey()||(sourceSnapshot!==null&&ctx().chat[messageIndex]?.mes!==sourceSnapshot))throw new Error('来源聊天或正文已变化，请重新划线。');
  secondary.output=choice.output;el('output').value=choice.output;save();
  capture={key:chatKey()};
  if(part){parts=[part];renderParts();selectionPreview();}else{parts=[];renderParts();selectionPreview();el('send-preview').value=text;manualPreview=true;saveDraft();}
  panel.open();page('bad');
  await run(async signal=>{await runTags(signal,Math.min(20,Math.max(1,choice.count)),originalContext);status('tags 写好了，开始画图…');await runBadGenerate(signal);});
 }
 mountExcerptBridge(document,info=>guard(drawSelection)(info));
 camera=mountCamera({root,context:ctx,chatKey,panel,page,secondary,run,isBusy:()=>busy,config,prepare,png,makeEntry,addImage,listImages:()=>images,getAppearance,stop:()=>{stopping=true;controller?.abort();},redrawEntry,removeEntry,viewEntry:id=>showImage(id,'camera')});
 ctx().eventSource.on(ctx().event_types.CHAT_CHANGED,()=>{autoPending.render();rememberDraft();editingProfile='';showAppearance();renderPreviews();if(draftKey!==chatKey()){if(draftTimer)flushDraft();capture=null;loadDraft();}renderGallery();});
 const reverseTags=async(image,instruction,signal)=>{if(!secondary.secret_id)throw new Error('请先在设置里保存副 API 密钥。');const timeout=setTimeout(()=>controller?.abort(),120000);try{const r=await fetch('/api/backends/chat-completions/generate',{method:'POST',headers:ctx().getRequestHeaders(),body:JSON.stringify(buildReverseRequest(secondary,image,instruction)),signal});if(!r.ok)throw new Error(`副 API 失败（HTTP ${r.status}）。请确认模型能看图，并检查地址和密钥。`);const data=await r.json();const text=data.choices?.[0]?.message?.content;if(typeof text!=='string')throw new Error('副 API 没有返回文字。');return text;}finally{clearTimeout(timeout);}};
 tools=mountTools({imageRoute,root,el,store:galleryStore(`${ext.meow_gallery_scope}:tools`),settings,secondary,advanced,drawFields,save,status,run,getToken,makeEntry,addImage,reverseTags,listImages:()=>images,openTools:section=>{if(viewer.open)viewer.close();panel.open();page('tools');const target=el(`sec-${section}`);if(target){target.open=true;target.scrollIntoView?.({block:'start'});}}});
 on('tools-generate',()=>{page('draw');el('generate').click();});
 foldAll(root);foldHints(root);
 Promise.resolve().then(()=>fetch(new URL('manifest.json',import.meta.url))).then(r=>r.json()).then(m=>{if(m.version)el('version').textContent=m.version;}).catch(()=>{});
 // Checks the repository through SillyTavern (git fetch): on load, every time Settings opens (at most once a minute), every 30 minutes, and on demand.
 let updateChecked=0,updateBusy=false,announced=false;
 const updateCheck=async(force=false)=>{if(updateBusy||(!force&&Date.now()-updateChecked<60000))return;updateBusy=true;updateChecked=Date.now();el('update-state').textContent='正在检查仓库有没有新版本…';
  try{const r=await checkUpdate(folder,ctx().getRequestHeaders());const at=new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
   if(!r.known){el('update-state').textContent=`暂时查不到有没有新版本（${at}，网络或酒馆没回应），可以直接点更新。`;return;}
   el('update-dot').hidden=r.upToDate;el('update-state').textContent=r.upToDate?`已经是最新版 ♡（${at} 检查${r.commit?` · ${r.commit}`:''}）`:`发现新版本${r.latest?` ${r.latest}`:''}！点下面「更新 Meow 并刷新酒馆」就能装上。（${at} 检查）`;
   if(!r.upToDate&&!announced){announced=true;status(`猫猫有新版本${r.latest?` ${r.latest}`:''}，去「设置」点更新吧。`);}
  }finally{updateBusy=false;}};
 setTimeout(()=>updateCheck(true).catch(()=>{}),4000);setInterval(()=>updateCheck(true).catch(()=>{}),1800000);
 root.querySelector('[data-page="config"]').addEventListener('click',()=>updateCheck().catch(()=>{}));
 on('check-update',()=>updateCheck(true));
 const gift=mountGift({root,ext,save});new (window.MutationObserver)(()=>{if(panel.dialog.open)gift.firstOpen();}).observe(panel.dialog,{attributes:true,attributeFilter:['open']});if(panel.dialog.open)gift.firstOpen();
 mountRecovery({root,context:ctx,isBusy:()=>busy||modelsLoading,isGenerating:scriptModule.isGenerating,save});
 loadDraft();
 await loadGallery();
}
ctx().eventSource.on(ctx().event_types.APP_READY,()=>init().catch(error=>{console.error('Meow initialization failed:',error);const target=document.querySelector('#meow-status')||document.querySelector('#extensions_settings2');if(target){const message=document.createElement('p');message.textContent='猫猫星绘初始化失败，请更新扩展并刷新；若仍失败，请提供浏览器控制台错误。';target.append(message);}}));

