import {tokenVault} from './credentials.js';
import {requestDirect} from './advanced.js';
import {encodeVibe,responsePng,toBase64} from './nai-tools.js';

export function endpoint(value){
 const url=new URL(value.trim());
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)
  throw Error('请用 HTTPS 地址，不要在地址里填写密码、参数或片段。');
 const path=url.pathname.replace(/\/+$/,'');
 url.pathname=!path?'/ai/generate-image':path.endsWith('/ai')?path+'/generate-image':path;
 return url.href;
}

export async function createRoute({scope,official,busy,storage=tokenVault('relay:'+scope),fetcher=(...args)=>fetch(...args)}){
 let route=null,revision=0,saving=false,failed=false,persistent=true;
 try{
  const raw=await storage.get();
  if(raw){
   const saved=JSON.parse(raw);
   if(endpoint(saved.url)!==saved.url||typeof saved.password!=='string'||!saved.password)throw Error();
   route=saved;
  }
 }catch{failed=true}
 const panels=new Set();
 function refresh(){
  for(const panel of panels){
   if(!panel.host.isConnected){panels.delete(panel);continue}
   panel.refresh();
  }
 }
 async function change(value,password,remember){
  if(saving||busy())throw Error('请等当前任务完成。');
  let next=null;
  if(value!==null){
   const url=endpoint(value);
   const key=password.trim().replace(/^Bearer\s+/i,'')||(route?.url===url?route.password:'');
   if(!key||/[\r\n]/.test(key))throw Error('请填写该地址专用的第三方密码。');
   next={url,password:key};
  }
  saving=true;
  try{
   if(next&&remember)await storage.set(JSON.stringify(next));
   else await storage.clear();
   route=next;persistent=!next||remember;failed=false;revision++;refresh();
  }finally{saving=false}
 }
 function snapshot(){
  if(saving||failed)throw Error('请先在 NovelAI 设置中重新保存第三方配置或切回官方。');
  const selected=route,version=revision;
  function verify(){
   if(saving||version!==revision)throw Error('生图地址已切换，请确认后重新生成。');
  }
  async function post(url,data,signal){
   verify();
   let response;
   try{
    response=await fetcher(url,{method:'POST',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
     headers:{Authorization:'Bearer '+selected.password,'Content-Type':'application/json',Accept:'application/json, image/png, application/zip'},
     body:JSON.stringify(data),signal});
   }catch(e){if(signal?.aborted)throw e;throw Error('第三方直连失败，请检查网络、跨域或重定向。')}
   if(!response.ok)throw Error('第三方接口返回 HTTP '+response.status+'，请检查服务地址、密码与额度。');
   return response;
  }
  return Object.freeze({
   url:selected?.url||'',verify,
   async image(body,signal){
    verify();
    if(!selected){const token=await official();verify();return requestDirect(body,token,signal,fetcher)}
    const response=await post(selected.url,body,signal);
    const image=await responsePng(response);
    if(!/^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(image))throw Error('第三方未返回有效的 PNG 图片。');
    return 'data:image/png;base64,'+image;
   },
   async encode(image,info,model,signal){
    verify();
    if(!selected){const token=await official();verify();return encodeVibe(image,info,model,token,signal)}
    if(!selected.url.endsWith('/ai/generate-image'))throw Error('自定义地址无法判断氛围编码接口，请使用已编码的参考图。');
    const r=await post(new URL('encode-vibe',selected.url).href,{image:image.replace(/^data:[^,]+,/,''),information_extracted:info??1,model},signal);
    return toBase64(new Uint8Array(await r.arrayBuffer()));
   }
  });
 }
 function mount(host){
  host.replaceChildren();
  const node=(tag,text)=>{const n=document.createElement(tag);n.textContent=text||'';return n};
  const state=node('p'),url=node('input'),password=node('input'),remember=node('input'),hint=node('small'),actions=node('div');
  state.setAttribute('role','status');url.type='url';url.placeholder='https://… 或完整生图 URL';
  password.type='password';password.autocomplete='new-password';password.placeholder='第三方密码 / API Key';
  remember.type='checkbox';remember.checked=true;
  const field=(name,input)=>{const label=node('label',name);label.className='field';label.append(input);host.append(label)};
  host.append(state);field('第三方 NovelAI 地址',url);field('第三方专用密码',password);field('在本浏览器记住第三方设置',remember);
  const ui={host,refresh(){
   state.textContent=failed?'无法读取配置，请重新设置':route?'第三方生图 · '+route.url:'官方 · 跟随猫猫直连或酒馆转发';
   url.value=route?.url||'';password.value='';remember.checked=persistent;hint.textContent='';
   password.placeholder=route?'已共用密码，原地址留空沿用':'第三方专用密码 / API Key';
  }};
  panels.add(ui);ui.refresh();
  function action(label,reset){
   const btn=node('button',label);btn.type='button';actions.append(btn);
   btn.onclick=async()=>{
    try{
     const target=reset?null:endpoint(url.value);
     if(!confirm(reset?'清除第三方配置并恢复官方通道？':'猫猫、坏猫猫（含自动生图）与千梨镜将共用此地址。绘图提示词和启用的参考素材将发送到 '+target+'，确认信任并启用？'))return;
     await change(target,password.value,remember.checked);
     hint.textContent=reset?'已恢复官方通道。':remember.checked?'已保存，两边同步生效。':'仅在本页生效，刷新后恢复官方。';
    }catch(e){hint.textContent=e instanceof TypeError?'请检查 HTTPS 地址格式。':e.message}
   };
  }
  action('保存并启用第三方',false);action('清除并恢复官方',true);
  host.append(actions,hint,node('small','仅支持 NovelAI 兼容接口，密码按 Bearer 发送。根地址自动补 /ai/generate-image，其他路径请填完整。不要填写官方 Token。浏览器本地记忆可被同站脚本读取。'));
  return ()=>{password.value='';panels.delete(ui)};
 }
 return Object.freeze({snapshot,mount});
}
