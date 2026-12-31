import test from 'node:test';
import assert from 'node:assert/strict';
import {Window} from 'happy-dom';
import {createRoute,endpoint} from '../image-route.js';
test('only HTTPS endpoints without embedded secrets',()=>{
 assert.equal(endpoint('https://relay.test'), 'https://relay.test/ai/generate-image');
 assert.equal(endpoint('https://relay.test/proxy/ai/'),'https://relay.test/proxy/ai/generate-image');
 assert.equal(endpoint('https://relay.test/custom'),'https://relay.test/custom');
 for(const s of ['http://bad.test','https://a:b@bad.test','https://bad.test/?key=a','https://bad.test/#token'])assert.throws(()=>endpoint(s));
});
test('two panels share only the selected route, never forward official token or reuse passwords across addresses',async()=>{
 const win=new Window();globalThis.document=win.document;globalThis.confirm=()=>true;
 let saved='',official=0;
 const calls=[];
 const options={storage:{get:async()=>saved,set:async v=>{saved=v},clear:async()=>{saved=''}},busy:()=>false,
 official:async()=>{official++;return 'official-secret'},fetcher:async(url,o)=>{calls.push([url,o]);return Response.json({image:'iVBORw0KGgoAAA=='})}};
 const service=await createRoute(options);
 const panels=[0,1].map(()=>{const node=document.createElement('div');document.body.append(node);service.mount(node);return node});
 const [address,password]=panels[0].querySelectorAll('input');
 const save=()=>panels[0].querySelector('button').onclick();
 const old=service.snapshot();
 address.value='https://relay.test';password.value='relay-secret';await save();
 assert.equal(password.value,'');assert.equal(panels[1].querySelector('input').value,'https://relay.test/ai/generate-image');
 await assert.rejects(old.image({}));assert.equal(calls.length,0);
 const again=await createRoute(options);
 await again.snapshot().image({input:'tags'});
 assert.equal(official,0);assert.equal(calls[0][1].headers.Authorization,'Bearer relay-secret');
 assert.equal(calls[0][1].redirect,'error');assert.equal(calls[0][1].credentials,'omit');
 address.value='https://other.test';await save();assert.equal(service.snapshot().url,'https://relay.test/ai/generate-image');
 await panels[1].querySelectorAll('button')[1].onclick();assert.equal(saved,'');
 await service.snapshot().image({input:'tags'});
 assert.equal(official,1);assert.equal(calls[1][0],'https://image.novelai.net/ai/generate-image');
 assert.equal(calls[1][1].headers.Authorization,'Bearer official-secret');
 win.close();
});
test('rejected relay never retries on official or echoes error body',async()=>{
 let calls=0;
 const service=await createRoute({storage:{get:async()=>JSON.stringify({url:'https://relay.test/ai/generate-image',password:'secret'})},
 official:async()=>assert.fail(),fetcher:async()=>{calls++;return new Response('secret',{status:401})}});
 await assert.rejects(service.snapshot().image({}),e=>e.message.includes('401')&&!e.message.includes('secret'));
 assert.equal(calls,1);
});
test('v1 requires explicit selection and reuses only the matching base password',async()=>{
 const win=new Window();globalThis.document=win.document;globalThis.confirm=()=>true;
 let saved=JSON.stringify({url:'https://relay.test/v1',password:'relay'}),calls=0;
 const options={storage:{get:async()=>saved,set:async v=>{saved=v}},busy:()=>false,
 fetcher:async(url,o)=>{
  calls++;assert.equal(url,'https://relay.test/v1/images/generations');
  assert.equal(o.headers.Authorization,'Bearer relay');
  assert.deepEqual(JSON.parse(o.body),{model:'demo',prompt:'a, b',size:'832x1216',n:1,response_format:'b64_json'});
  return Response.json({data:[{b64_json:'iVBORw0KGgoAAA=='}]});
 }};
 const service=await createRoute(options);
 await assert.rejects(service.snapshot().image({}),/v1/);assert.equal(calls,0);
 const host=document.body;service.mount(host);
 host.querySelector('select').value='images';host.querySelectorAll('input')[3].value='demo';
 await host.querySelector('button').onclick();
 const channel=(await createRoute(options)).snapshot();
 await assert.rejects(channel.image({parameters:{image:'x'}}),/参考图/);
 assert.equal(await channel.image({input:'a, b',parameters:{width:832,height:1216}}),'data:image/png;base64,iVBORw0KGgoAAA==');
 assert.equal(calls,1);win.close();
});
test('native base keeps v1, confirms actual destination and preserves original body',async()=>{
 const win=new Window();globalThis.document=win.document;
 const url='https://api.huamio.vip/v1',target=url+'/ai/generate-image';
 let saved=JSON.stringify({url,password:'test-only'}),confirmation='';
 globalThis.confirm=m=>{confirmation=m;return true};
 const body={action:'generate',input:'a, b',model:'demo',parameters:{negative_prompt:'c',steps:22}};
 const options={storage:{get:async()=>saved,set:async v=>{saved=v}},busy:()=>false,
 fetcher:async(dest,o)=>{
  assert.equal(dest,target);assert.equal(o.body,JSON.stringify(body));
  assert.equal(o.headers.Authorization,'Bearer test-only');
  return Response.json({image:'iVBORw0KGgoAAA=='});
 }};
 const service=await createRoute(options);
 service.mount(document.body);
 await document.querySelector('button').onclick();
 assert.ok(confirmation.includes(target));assert.equal(JSON.parse(saved).url,url);
 await (await createRoute(options)).snapshot().image(body);
 win.close();
});
