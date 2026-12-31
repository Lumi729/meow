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

function nativeTarget(url){
 return url.endsWith('/v1')?url+'/ai/generate-image':url;
}

export function imageEndpoint(value){
 const base=endpoint(value);
 if(base.endsWith('/images/generations'))return base;
 if(!base.endsWith('/v1'))throw Error('请填写以 /v1 或 /images/generations 结尾的地址。');
 return base+'/images/generations';
}

async function compatibleImage(response){
 let result;
 try{result=await response.json()}catch{throw Error('兼容接口未返回 JSON，请检查生图地址。')}
 const item=result?.data?.[0];
 if(typeof item?.b64_json==='string')return item.b64_json.replace(/^data:image\/png;base64,/,'');
 if(item?.url)throw Error('服务只返回了链接，请确认支持 b64_json。可能已扣费，请先查看服务记录。');
 throw Error('没有收到图片，请确认模型支持图片生成和 b64_json。');
}

export async function createRoute({scope,official,busy,storage=tokenVault('relay:'+scope),fetcher=(...args)=>fetch(...args)}){
 let route=null,revision=0,saving=false,failed=false,persistent=true;
 try{
  const raw=await storage.get();
  if(raw){
   const saved=JSON.parse(raw);
   if(endpoint(saved.url)!==saved.url||typeof saved.password!=='string'||!saved.password)throw Error();
   if(saved.mode==='images'&&(imageEndpoint(saved.url)!==saved.url||!saved.model?.trim()))throw Error();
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
 async function change(value,password,remember,mode,model){
  if(saving||busy())throw Error('请等当前任务完成。');
  let next=null;
  if(value!==null){
   const url=mode==='images'?imageEndpoint(value):endpoint(value);
   if(mode==='images'&&!model)throw Error('请填写服务商提供的生图模型名。');
   const same=route?.url===url||(mode==='images'&&route?.url?.endsWith('/v1')&&imageEndpoint(route.url)===url);
   const key=password.trim().replace(/^Bearer\s+/i,'')||(same?route.password:'');
   if(!key||/[\r\n]/.test(key))throw Error('请填写该地址专用的第三方密码。');
   next={url,password:key};
   if(mode==='native'&&url.endsWith('/v1'))next.mode='native';
   if(mode==='images')Object.assign(next,{mode,model});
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
  function nativeUrl(){
   if(selected.url.endsWith('/v1')&&selected.mode!=='native')throw Error('请在第三方设置选择 NovelAI 原生并重新保存 /v1 地址。');
   return nativeTarget(selected.url);
  }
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
   if(!response.ok){
    const help={400:'检查模型名、尺寸和请求格式',401:'检查第三方 API Key',403:'检查密钥权限和模型权限',404:'检查生图路径和模型名',405:'检查生图路径',422:'检查模型参数',429:'检查额度或频率限制'};
    throw Error('第三方 HTTP '+response.status+'，'+(help[response.status]||'请检查服务状态')+'。');
   }
   if(response.headers.get('content-type')?.includes('text/html'))throw Error('收到网页，请检查是否填入了生图接口。');
   return response;
  }
  return Object.freeze({
   url:selected?.url||'',verify,
   async image(body,signal){
    verify();
    if(!selected){const token=await official();verify();return requestDirect(body,token,signal,fetcher)}
    let image;
    if(selected.mode==='images'){
     const p=body.parameters||{};
     if(p.reference_image_multiple?.length||p.director_reference_images?.length||p.image)
      throw Error('图片兼容模式不支持参考图，请关闭参考图或切换到 NovelAI 原生接口。');
     const data={model:selected.model,prompt:body.input,n:1,response_format:'b64_json'};
     if(p.width&&p.height)data.size=p.width+'x'+p.height;
     image=await compatibleImage(await post(selected.url,data,signal));
    }else{
     const response=await post(nativeUrl(),body,signal);
     try{image=await responsePng(response)}catch(e){if(signal?.aborted)throw e;throw Error('第三方未返回 NovelAI 图片，请核对接口格式。')}
    }
    if(!/^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(image))throw Error('第三方未返回有效的 PNG 图片。');
    return 'data:image/png;base64,'+image;
   },
   async encode(image,info,model,signal){
    verify();
    if(!selected){const token=await official();verify();return encodeVibe(image,info,model,token,signal)}
    if(!nativeUrl().endsWith('/ai/generate-image'))throw Error('自定义地址无法判断氛围编码接口，请使用已编码的参考图。');
    const r=await post(new URL('encode-vibe',nativeUrl()).href,{image:image.replace(/^data:[^,]+,/,''),information_extracted:info??1,model},signal);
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
  host.append(state);field('第三方 NovelAI 地址',url);field('第三方 Token / API Key',password);field('在本浏览器记住第三方设置',remember);
  const mode=node('select'),model=node('input'),note=node('small');
  for(const [value,label] of [['native','NovelAI 原生'],['images','OpenAI 图片兼容']]){
   const option=node('option',label);option.value=value;mode.append(option);
  }
  field('接口格式',mode);field('服务商生图模型名',model);host.append(note);
  function preview(){
   const images=mode.value==='images';
   model.parentElement.hidden=!images;
   note.textContent=images?'仅发送正向提示词、模型和尺寸，需支持 PNG 和 b64_json。负向词、采样及其他 NovelAI 专属参数不生效。':'画喵选原生，保留 /v1，填开放接口生成的完整 Token。根地址和 /v1 自动补 /ai/generate-image。';
   if(url.value)try{
    const target=images?imageEndpoint(url.value):endpoint(url.value);
    note.textContent+=' 生图地址 · '+nativeTarget(target);
   }catch{note.textContent+=' 请检查地址格式。'}
  }
  mode.onchange=url.oninput=preview;
  const ui={host,refresh(){
   state.textContent=failed?'无法读取配置，请重新设置':route?'第三方生图 · '+route.url:'官方 · 跟随猫猫直连或酒馆转发';
   url.value=route?.url||'';password.value='';remember.checked=persistent;hint.textContent='';
   mode.value=route?.mode||'native';model.value=route?.model||'';preview();
   password.placeholder=route?'已共用密码，原地址留空沿用':'第三方 Token / API Key / API Key';
  }};
  panels.add(ui);ui.refresh();
  function action(label,reset){
   const btn=node('button',label);btn.type='button';actions.append(btn);
   btn.onclick=async()=>{
    try{
     const target=reset?null:mode.value==='images'?imageEndpoint(url.value):endpoint(url.value);
     if(!reset&&mode.value==='images'&&!model.value.trim())throw Error('请填写服务商提供的生图模型名。');
     const destination=reset?'':nativeTarget(target);
     if(!confirm(reset?'清除第三方配置并恢复官方通道？':'猫猫、坏猫猫（含自动生图）与千梨镜将共用此地址。绘图提示词和启用的参考素材将发送到 '+destination+'，确认信任并启用？'))return;
     await change(target,password.value,remember.checked,mode.value,model.value.trim());
     hint.textContent=reset?'已恢复官方通道。':remember.checked?'已保存，两边同步生效。':'仅在本页生效，刷新后恢复官方。';
    }catch(e){hint.textContent=e instanceof TypeError?'请检查 HTTPS 地址格式。':e.message}
   };
  }
  action('保存并启用第三方',false);action('清除并恢复官方',true);
  host.append(actions,hint,node('small','密码按 Bearer 发送。不要填写官方 Token。浏览器本地记忆可被同站脚本读取。'));
  return ()=>{password.value='';panels.delete(ui)};
 }
 return Object.freeze({snapshot,mount});
}
