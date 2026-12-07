import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync,mkdirSync} from 'node:fs';
import {createServer} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import puppeteer from 'puppeteer-core';

const hour = {
  hour:'12:00', irradiance_w_m2:700, ambient_temperature_c:24, inverter_power_kw:810,
  grid_power_kw:800, transformer_loss_kw:10, ekk_limit_exceeded:false,
};
const hours = Array.from({length:24},(_,index)=>{
  const irradiance = Math.max(0,Math.sin((index-6)/12*Math.PI))*850;
  const available = irradiance*2.4;
  const power = Math.min(available,810);
  return {
    ...hour,hour:String(index).padStart(2,'0')+':00',
    irradiance_w_m2:irradiance,ambient_temperature_c:18+irradiance/100,
    inverter_power_kw:power,grid_power_kw:power*.988,
    transformer_loss_kw:power*.012,available_active_power_kw:available,
    curtailed_power_kw:available-power,curtailed_energy_kwh:available-power,
  };
});
const rows = [2,1].map(id=>({
  id, simulation_date:'2026-04-0'+id, created_at:'2026-04-04T12:00:00',
  inverter_count:3, processed_hours:24, total_inverter_energy_kwh:9000+id,
  total_grid_energy_kwh:8000+id, total_transformer_loss_kwh:1000,
}));
const details = rows.map(row=>({
  ...row, total_curtailed_energy_kwh:200, inverter_ac_rated_kw:900, inverter_dc_rated_kw:1000,
  ekk_active_power_limit_kw:800, transformer_efficiency:.988, hourly_results:hours,
}));
const authToken = 'smoke-test-token';
const refreshToken = 'smoke-refresh-token';
let currentAccessToken = authToken;
let refreshAllowed = true;
let refreshUnavailable = false;
let denyPermission = false;
let refreshCount = 0;
let dailyWrites = 0;
let rotateAfterComparison = false;
let allowToken = true;
let role = 'operator';
let locationId = 1;
let configuredPassword = 'test-only';
let publicAccount;
let managedRole = 'viewer';
let ownProfile = {id:1,username:'operator',full_name:'Test Operatörü',email:'test@example.test',disabled:false};
let managedProfile = {id:27,username:'managed',full_name:'Test Kullanıcısı',email:'managed@example.test',disabled:false};
const profileWrites = [];
const adminPasswordWrites = [];
let selfLocationAvailable = false;
const adminLocationWrites = [];
let auditRows = [
  {id:5,actor_user_id:1,target_user_id:27,action:'update_location',created_at:'2026-04-02T10:10:00Z',
    details:{message:'Kullanıcının çalışma konumu güncellendi.'}},
  {id:4,actor_user_id:1,target_user_id:27,action:'password_reset',created_at:'2026-04-02T10:00:00Z',
    details:{message:'Yönetici seçili hesabın parolasını sıfırladı.'}},
  {id:3,actor_user_id:1,target_user_id:35,action:'role_changed',created_at:'2026-04-02T09:50:00Z',
    details:{message:'Rol operatör olarak değiştirildi.'}},
];
let managedLocation = {il:'Ankara',ilce:'Çankaya'};
let sessionStatus = 'created';
let overviewConnected = true;
let weatherRefreshStatus = null;
let liveWeatherUsable = true;
let overviewMinute = 540;
let overviewOffset = 0;
let overviewTime = Date.now();
let hasFault = false;
let stepped = false;
const sessionId = '2f3b7b4a-5b20-40bf-a956-5e4bc57c103a';
const session = () => ({id:sessionId,inverter_count:3,status:sessionStatus});
const weather = {address:'Ankara',timezone:'Europe/Istanbul',days:[{datetime:'2026-04-02',hours:[{datetime:'11:00:00',temp:18,solarradiation:500,solarenergy:1.8,cloudcover:25}]}]};
const paths = new Set();
const fixture = createServer(async (request,response)=>{
  const url = new URL(request.url,'http://localhost');
  const path = url.pathname;
  paths.add(path);
  const send = (status,body)=>response.writeHead(status,{'Content-Type':'application/json'}).end(JSON.stringify(body));
  const ok = data=>send(200,{success:true,data});
  assert.equal(request.headers.cookie,undefined,'Browser cookies must not be forwarded to FastAPI');
  const chunks = [];
  for await(const chunk of request) chunks.push(chunk);
  const body = Buffer.concat(chunks).toString();
  if(path === '/openapi.json') return send(200,{
    components:{schemas:{
      SignUpForm:{properties:{role:{enum:['admin','operator','viewer','analyst']}}},
    }},
  });
  if(path === '/auth/register'){
    assert.equal(request.headers.authorization,undefined);
    const values = JSON.parse(body);
    assert.equal(values.role,undefined);
    assert.equal(values.confirm_password,undefined);
    publicAccount = values;
    return send(201,{message:'Hesabınız oluşturuldu.'});
  }
  if(path === '/auth/token'){
    const form = new URLSearchParams(body);
    if(publicAccount && form.get('username') === publicAccount.username && form.get('password') === publicAccount.password){
      role = 'viewer';
      return send(200,{access_token:currentAccessToken,refresh_token:refreshToken,token_type:'bearer'});
    }
    return request.headers['content-type']?.startsWith('application/x-www-form-urlencoded') && form.get('username')==='operator' && form.get('password')===configuredPassword
      ? send(200,{access_token:currentAccessToken,refresh_token:refreshToken,username:'operator',token_type:'bearer'})
      : send(401,{error_description:'Şifre yanlış'});
  }
  if(path === '/auth/refresh-access-token'){
    refreshCount++;
    await delay(50);
    if(refreshUnavailable) return send(503,{detail:'Geçici servis hatası'});
    if(!refreshAllowed || request.headers['x-refresh-token'] !== refreshToken) return send(401,{detail:'Refresh token geçersiz'});
    return send(200,{access_token:currentAccessToken,token_type:'bearer'});
  }
  if(path === '/auth/logout') return request.headers['x-refresh-token'] === refreshToken ? ok(null) : send(401,{detail:'Oturum geçersiz'});
  if(!allowToken || request.headers.authorization !== 'Bearer '+currentAccessToken) return send(401,{detail:'Oturum geçersiz'});
  if(denyPermission) return send(403,{detail:'Yetkiniz yok'});
  if(path === '/auth/users/me') return send(200,{...ownProfile,role,location_id:locationId,access_token:authToken});
  if(path === '/auth/admin/audit-logs'){
    assert.equal(role,'admin');
    assert.equal(request.method,'GET');
    assert.equal(url.searchParams.get('limit'),'100');
    return ok(auditRows);
  }
  if(path === '/auth/admin/users'){
    assert.equal(role,'admin');
    return send(200,{users:[{...managedProfile,role:managedRole,...managedLocation}]});
  }
  if(path === '/auth/update/user' || path === '/auth/update/user/27'){
    assert.equal(request.method,'PATCH');
    if(path.endsWith('/27')) assert.equal(role,'admin');
    const values = JSON.parse(body);
    profileWrites.push({path,values});
    if(path.endsWith('/27')){
      managedProfile = {...managedProfile,...values};
      return send(200,{success:true,data:managedProfile,warnings:[]});
    }
    assert.equal(values.disabled,undefined);
    ownProfile = {...ownProfile,...values};
    return send(200,{success:true,data:ownProfile,warnings:[
      {field:'profile',code:'TEST_WARNING',message:'Profil yanıtındaki örnek uyarı.'},
    ]});
  }
  if(path === '/auth/update/role'){
    assert.equal(role,'admin');
    const values = JSON.parse(body);
    assert.equal(values.email,'managed@example.test');
    assert.equal(values.new_role,'analyst');
    managedRole = values.new_role;
    return send(200,{success:true,new_role:managedRole});
  }
  if(path === '/auth/sign'){
    if(role !== 'admin') return send(403,{detail:'Yetkiniz yok'});
    const values = JSON.parse(body);
    assert.equal(values.role,'viewer');
    assert.equal(values.ilce,'Çankaya');
    return send(201,{username:values.username,message:'Hesap oluşturuldu.'});
  }
  if(path === '/auth/update/location/27' || path === '/auth/update/location/1'){
    assert.equal(role,'admin');
    assert.equal(request.method,'POST');
    const values = JSON.parse(body);
    assert.deepEqual(Object.keys(values).sort(),['il','ilce']);
    adminLocationWrites.push({path,values});
    if(path.endsWith('/27')) managedLocation = {il:values.il,ilce:values.ilce};
    else locationId = 8;
    return send(200,{success:true,new_location:values.il,new_location_id:8});
  }
  if(path === '/auth/update/location'){
    if(!selfLocationAvailable) return send(404,{detail:'Not Found'});
    const values = JSON.parse(body);
    assert.equal(values.il,'Ankara');
    locationId = 7;
    return send(200,{success:true,new_location:'Ankara',new_location_id:locationId});
  }
  if(path === '/auth/reset/password/27' || path === '/auth/reset/password/1'){
    assert.equal(role,'admin');
    assert.equal(request.method,'PUT');
    const values = JSON.parse(body);
    const account = path.endsWith('/27') ? managedProfile : ownProfile;
    assert.equal(values.email,account.email);
    assert.equal(values.new_password,values.new_password_2);
    assert.equal(values.past_password,undefined);
    if(values.new_password === 'simpletestpassword123'){
      return send(422,{success:false,message:'Yeni parola en az bir özel karakter içermelidir.'});
    }
    adminPasswordWrites.push({id:account.id,email:account.email});
    return send(200,{success:true,data:account.email,message:'Şifre değiştirildi'});
  }
  if(path === '/auth/reset/password'){
    const values = JSON.parse(body);
    if(values.past_password !== configuredPassword) return send(403,{detail:'Mevcut parolanızı kontrol edin.'});
    assert.equal(values.new_password,values.new_password_2);
    configuredPassword = values.new_password;
    return send(200,{success:true,message:'Parola değiştirildi.'});
  }
  if(path === '/health/ready') return send(503,{status:'degraded',checks:{postgres:'ok',redis:'unavailable'}});
  if(path === '/visual_crossing' || path === '/visual_crossing/weather/full' || path === '/visual_crossing/past/data'){
    assert.equal(request.method,'GET');
    return ok(weather);
  }
  if(path === '/visual_crossing/controle/past/data') return ok({eksik_tarihler:[],eksik_saatler:[{tarih:'2026-04-02',saatler:['04:00']}]});
  if(path === '/epias/PTF' || path === '/epias/KPTF') {
    assert.equal(request.method,'POST');
    return ok({items:[{date:'2026-04-02T00:00:00+03:00',hour:'00:00',price:500,marketTradePrice:450}]});
  }
  if(path === '/epias/token') return ok('test-only-epias-ticket');
  if(path.startsWith('/epias/PTF/Summary/')) return send(200,{count:1,min_price:500,average_price:500,max_price:500});
  if(path.startsWith('/epias/PTF/')){
    assert.match(decodeURIComponent(path),/2026-04-02T00:00:00\+03:00/);
    return ok({items:[{measurement_time:'2026-04-02T00:00:00+03:00',price:url.searchParams.has('cursor') ? 400 : 500,hour:'00:00'}],
      next_cursor:url.searchParams.has('cursor') ? null : '2026-04-02T00:00:00+03:00'});
  }
  if(path === '/inverter/weather-readiness'){
    const date = url.searchParams.get('simulation_date');
    return send(200,{simulation_date:date,location_id:locationId,available_hours:date === '2026-04-02' ? 24 : 23,missing_hours:date === '2026-04-02' ? [] : ['00:00']});
  }
  if(path === '/inverter/sessions'){
    return request.method === 'POST' ? send(201,{simulation_id:sessionId,status:sessionStatus}) : send(200,{sessions:[session()]});
  }
  if(path === '/inverter/sessions/' + sessionId) return send(200,session());
  if(path.startsWith('/inverter/sessions/' + sessionId + '/')){
    const op = path.slice(('/inverter/sessions/' + sessionId + '/').length);
    switch(op){
      case 'data': return send(200,{status:sessionStatus,current_time:stepped ? '2026-04-02T11:00:00' : null,data:{
        inverter_1:{status:hasFault ? 'fault' : 'running',dc_power_kw:300,ac_power_kw:290,reactive_power_kvar:0,energy_kwh:290},
      }});
      case 'start': sessionStatus = 'running'; return ok(null);
      case 'step':
        assert.equal(JSON.parse(body).saat_kac,'11:00:00');
        stepped = true;
        return ok({simulation:{current_time:'2026-04-02T11:00:00'},total:{active_power_kw:300,reactive_power_kvar:0},
          transformer:{output_power_kw:292,loss_kw:8},curtailment:{curtailed_power_kw:15,curtailed_energy_kwh:15}});
      case 'fault': hasFault = true; return ok(null);
      case 'fault/reset/inverter_1': hasFault = false; return ok(null);
      case 'reset': sessionStatus = 'created'; stepped = false; return ok(null);
      default: return send(404,{detail:'Bilinmeyen oturum işlemi'});
    }
  }
  if(path === '/inverter/live/overview') {
    const today = [{minute:540,kwh:10.2}];
    if(overviewMinute === 541) today.push({minute:541,kwh:21.4});
    return send(200,{
      connected:overviewConnected,active:true,weather_refresh_status:weatherRefreshStatus,
      site:{inverter_count:10,inverter_ac_rated_kw:100},
      weather:{
        il:locationId === 7 ? 'Ankara' : 'İzmir',ilce:locationId === 7 ? 'Çankaya' : 'Konak',
        hour_start:'2026-04-02T06:00:00Z',temperature_c:locationId === 7 ? null : 18.4,
        cloud_cover_pct:locationId === 7 ? null : 35,
        irradiance_w_m2:locationId === 7 || !liveWeatherUsable ? null : 422,
        usable:locationId !== 7 && liveWeatherUsable,
        last_updated_at:locationId === 7 ? null : '2026-04-02T05:00:00Z',
      },
      latest:{minute_at:new Date(overviewTime - overviewOffset * 60000).toISOString(),
        grid_power_kw:overviewMinute === 540 ? 612.5 : 672.3,
        inverter_power_kw:overviewMinute === 540 ? 618.69 : 679.09,
        inverters:Object.fromEntries(Array.from({length:10},(_,i)=>[
          'inverter_'+(i+1),i === 1 ? 0 : (overviewMinute === 540 ? 61.869 : 67.909) * (i === 0 ? 1 : 1.125),
        ])),
        inverter_telemetry:{
          inverter_1:{status:'running',energy_kwh:2.159,cell_temperature_c:27.5},
          inverter_2:{status:'fault',fault_reason:'DC giriş arızası',energy_kwh:0,cell_temperature_c:26.5},
        },
      },
      today:{date:'2026-04-02',points:today,inverter_kwh:overviewMinute === 540 ? 10.3115 : 21.6297},
      yesterday:{date:'2026-04-01',points:[{minute:539,kwh:9.4},{minute:540,kwh:19.2},{minute:541,kwh:28.7}]},
    });
  }
  if(path === '/inverter/simulations') {
    const search = url.searchParams.get('search');
    const limit = Number(url.searchParams.get('limit') ?? rows.length);
    const simulations = rows.filter(row => !search || String(row.id).includes(search)).slice(0,limit);
    return ok({count:simulations.length,simulations,next_offset:null});
  }
  if(path === '/inverter/simulations/compare') {
    if(url.searchParams.get('simulation_id_1')!=='1' || url.searchParams.get('simulation_id_2')!=='2') return send(422,{detail:'Beklenmeyen senaryo'});
    if(rotateAfterComparison) {
      rotateAfterComparison = false;
      currentAccessToken = 'parallel-access-token';
    }
    return ok({scenario_1:{id:1},scenario_2:{id:2},comparison:{grid_energy_difference_kwh:1,grid_energy_change_percent:.01,same_weather_date:false}});
  }
  if(path === '/inverter/daily'){
    const values = JSON.parse(body);
    if(values.simulation_date === '2026-04-03') return send(422,{detail:{message:'24 saatlik veri eksik.',missing_hours:['00:00']}});
    if(values.simulation_date !== '2026-04-02' || values.inverter_count !== 3 || values.inverter_ac_rated_kw !== 900 || values.inverter_dc_rated_kw !== 1000 || values.ekk_active_power_limit_kw !== 800) return send(422,{detail:'Beklenmeyen parametre'});
    dailyWrites++;
    return ok({simulation_id:2,hourly_results:[{...hour,available_active_power_kw:950,curtailed_power_kw:140}]});
  }
  const found = details.find(row=>path==='/inverter/simulations/'+row.id);
  return found ? ok(found) : send(404,{detail:'Kayıt bulunamadı'});
});

const chrome = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
assert.ok(existsSync(chrome),'Set CHROME_PATH to an installed Chrome or Chromium executable');
await new Promise(resolve=>fixture.listen(0,'127.0.0.1',resolve));
const origin = 'http://127.0.0.1:'+(process.env.SMOKE_PORT || '3219');
const app = spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',new URL(origin).port],{
  stdio:'inherit',env:{...process.env,BACKEND_URL:'http://127.0.0.1:'+fixture.address().port,NEXT_TELEMETRY_DISABLED:'1'},
});
let browser;
try {
  let ready = false;
  for(let attempt=0;attempt<60 && !ready;attempt++){
    ready = await fetch(origin+'/giris').then(response=>response.ok).catch(()=>false);
    if(!ready) await delay(500);
  }
  assert.ok(ready,'Production server failed to start');
  browser = await puppeteer.launch({executablePath:chrome,headless:true});
  const page = await browser.newPage();
  await page.setViewport({width:1440,height:850});
  const errors = [];
  let browserSentBearer = false;
  page.on('request',request=>{
    if(request.url().includes('/api/inverter/') && request.headers().authorization?.startsWith('Bearer ')) browserSentBearer = true;
  });
  page.on('pageerror',error=>errors.push(error.message));
  const contains = async text=>{
    try {
      await page.waitForFunction(value=>document.body.innerText.includes(value),{timeout:10000},text);
    } catch(error) {
      const visible = await page.evaluate(()=>document.body.innerText.slice(0,500));
      throw new Error('Expected '+text+' at '+page.url()+', got '+visible,{cause:error});
    }
  };
  const go = route=>page.goto(origin+route);
  const setValue = (name,value) => page.$eval('[name="'+name+'"]',(input,next)=>{
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,next);
    input.dispatchEvent(new Event('input',{bubbles:true}));
    input.dispatchEvent(new Event('change',{bubbles:true}));
  },value);
  const click = async label => {
    const button = await page.waitForFunction(text=>Array.from(document.querySelectorAll('button')).find(button=>button.matches(':enabled') && button.innerText.trim()===text),{},label);
    await button.asElement().click();
  };
  const post = (path,body)=>page.evaluate(async (path,body)=>{
    const response=await fetch('/api/'+path,{method:'POST',body});
    return {status:response.status,body:await response.json()};
  },path,body);
  await go('/');
  await page.waitForSelector('.login-form');
  assert.equal(new URL(page.url()).pathname,'/giris');
  await page.type('[name=username]','operator');
  await page.type('[name=password]','wrong');
  await page.click('.login-form .primary');
  await contains('Şifre yanlış');
  await page.$eval('[name=password]',input=>{input.value='';});
  await page.type('[name=password]','test-only');
  await Promise.all([page.waitForNavigation(),page.click('.login-form .primary')]);
  await contains('Test Operatörü');
  await contains('612,5');
  await contains('Şebekeye verilen birikimli enerji');
  await page.waitForSelector('.chart-panel canvas');
  assert.ok(browserSentBearer,'Protected browser requests must use Authorization');
  assert.equal(await page.evaluate(()=>document.cookie.includes('ges_session')),false);
  assert.ok(!(await browser.defaultBrowserContext().cookies()).some(item=>item.name==='ges_session'));
  const refreshCookie = (await browser.defaultBrowserContext().cookies()).find(item=>item.name==='ges_refresh');
  assert.ok(refreshCookie?.httpOnly);
  assert.equal(refreshCookie.sameSite,'Lax');
  assert.equal(await page.evaluate(()=>document.cookie.includes('ges_refresh')),false);
  assert.equal(await page.evaluate(()=>fetch('/api/inverter/simulations').then(response=>response.status)),401);
  assert.equal(refreshCount,0);
  await page.click('a[href="/gunluk-ozet"]');
  await contains('8.002');
  currentAccessToken = 'rotated-access-token';
  await page.click('nav a[href="/gecmis"]');
  await contains('8.001');
  assert.equal(refreshCount,1);
  assert.ok(!(await browser.defaultBrowserContext().cookies()).some(item=>item.name==='ges_session'));
  // A full reload loses the in-memory token and restores it using refresh.
  const beforeReload = refreshCount;
  await go('/yeni');
  await contains('Yapılandırma özeti');
  assert.equal(refreshCount,beforeReload+1);
  assert.equal(new URL(page.url()).pathname,'/yeni');
  refreshUnavailable = true;
  await go('/yeni');
  await contains('Oturum yenilenemedi.');
  assert.equal(new URL(page.url()).pathname,'/yeni');
  assert.ok((await browser.defaultBrowserContext().cookies()).some(item=>item.name==='ges_refresh'));
  refreshUnavailable = false;
  await page.click('button.secondary');
  await contains('Yapılandırma özeti');
  denyPermission = true;
  const beforeForbidden = refreshCount;
  await page.click('nav a[href="/gecmis"]');
  await contains('Yetkiniz yok');
  assert.equal(refreshCount,beforeForbidden);
  assert.equal(new URL(page.url()).pathname,'/gecmis');
  denyPermission = false;
  await go('/');
  await contains('612,5');
  await contains('Sahada 10 invertör');
  assert.equal(await page.$$eval('.production-inverter-card',cards=>cards.length),10);
  const inverterOne = '.production-inverter-card:first-child';
  assert.match(await page.$eval(inverterOne,element=>element.textContent),/İnvertör 1.*61,869 kW.*Üretimde.*2,159 kWh.*27,5 °C/);
  await page.waitForSelector(inverterOne+'[data-state="live"] .lucide-arrow-up');
  assert.match(await page.$eval('.production-inverter-card:nth-child(2)[data-state="error"]',element=>element.textContent),/DC giriş arızası.*0 kWh/);
  assert.match(await page.$eval('#production-power-heading + dl',element=>element.textContent),/618,69 kW/);
  assert.match(await page.$eval('#production-energy-heading + dl',element=>element.textContent),/10,312 kWh/);
  const weatherSummary = '.production-head .production-weather';
  assert.match(await page.$eval(weatherSummary,element=>element.textContent), /Konak, İzmir.*18,4 °C.*%35.*422 W\/m²/);
  overviewMinute = 541;
  await contains('672,3');
  assert.match(await page.$eval(inverterOne,element=>element.textContent),/67,909 kW/);
  overviewConnected = false;
  await contains('Simülatöre ulaşılamıyor');
  assert.match(await page.$eval(inverterOne,element=>element.textContent),/67,909 kW.*Bağlantı kesildi/);
  await contains('672,3');

  overviewOffset = 5;
  await page.waitForSelector(inverterOne+'[data-state="warning"]');
  assert.match(await page.$eval(inverterOne,element=>element.textContent),/67,909 kW.*5 dakikadır veri yok/);
  overviewOffset = 30;
  await page.waitForSelector(inverterOne+'[data-state="error"]');
  assert.match(await page.$eval(inverterOne,element=>element.textContent),/AC çıkışı—.*İletişim hatası.*Oturum enerjisi—.*Panel hücresi—/);
  assert.equal(await page.$(inverterOne+' meter'),null);
  await contains('DC giriş arızası');

  overviewOffset = 0;
  overviewTime = Date.now();
  overviewConnected = true;
  await page.waitForSelector(inverterOne+'[data-state="live"]');

  weatherRefreshStatus = 'rate_limited';
  const weatherNotice = '.production-weather-notice';
  await contains('Kayıtlı hava verisi kullanılıyor');
  assert.match(await page.$eval(weatherNotice,element=>element.textContent),/istek sınırına ulaşıldı.*Son kayıt güncellemesi/);
  assert.match(await page.$eval(inverterOne,element=>element.textContent),/67,909 kW/);

  liveWeatherUsable = false;
  overviewOffset = 30;
  await page.waitForSelector(weatherNotice+'[data-tone="missing"]');
  assert.match(await page.$eval(inverterOne,element=>element.textContent),/AC çıkışı—.*Hava verisi bekleniyor/);

  liveWeatherUsable = true;
  overviewOffset = 0;
  overviewTime = Date.now();
  weatherRefreshStatus = null;
  await page.waitForSelector(inverterOne+'[data-state="live"]');
  assert.equal(await page.$(weatherNotice),null);
  assert.equal(await page.evaluate(()=>Object.values(localStorage).some(value=>value.includes('access-token') || value.includes('smoke-test-token'))),false);
  for(const width of [375,768,1440]){
    await page.setViewport({width,height:850});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
    if(width === 375){
      await page.click('button[aria-label="Menüyü aç"]');
      await contains('Adımlı simülasyon');
      await page.click('button[aria-label="Menüyü kapat"]');
    }
    if(process.env.CAPTURE_UI){
      mkdirSync('.qa',{recursive:true});
      await delay(600);
      await page.screenshot({path:'.qa/live-production-'+width+'.png',fullPage:true});
    }
  }
  await page.click('nav a[href="/gecmis"]');
  await contains('8.001');
  await page.type('.search input','1');
  await click('Filtrele');
  await page.waitForFunction(()=>document.querySelectorAll('tbody tr').length===1);
  await go('/karsilastir');
  await page.waitForSelector('[name=a]');
  await page.select('[name=a]','1');
  await page.select('[name=b]','2');
  const beforeParallel = refreshCount;
  rotateAfterComparison = true;
  await page.click('form button');
  await contains('Senaryo özeti');
  assert.equal(refreshCount,beforeParallel+1,'Parallel failures must share a renewal');
  await contains('Simülasyon tarihleri farklı.');
  await go('/yeni');
  await page.waitForSelector('[name=inverter_count]');
  await page.focus('[name=inverter_count]');
  await page.keyboard.down('Control');
  await page.keyboard.press('A');
  await page.keyboard.up('Control');
  await page.keyboard.type('5');
  await contains('4.500');
  await page.focus('[name=inverter_count]');
  await page.keyboard.down('Control');
  await page.keyboard.press('A');
  await page.keyboard.up('Control');
  await page.keyboard.type('3');
  await setValue('simulation_date','2026-04-03');
  await contains('23/24 saat hazır');
  assert.ok(await page.$eval('.form-footer button',button=>button.disabled));
  await setValue('simulation_date','2026-04-02');
  await contains('24/24 saat hazır');
  // Renew and retry a POST without creating duplicate simulation records.
  currentAccessToken = 'post-renewed-access-token';
  await page.click('form button');
  await contains('Kullanılabilir ve kısılan güç');
  assert.equal(new URL(page.url()).pathname,'/sonuclar/2');
  assert.equal(dailyWrites,1);
  const download = await page.waitForSelector('button.secondary');
  await download.click();
  if(process.env.CAPTURE_UI){
    await page.screenshot({path:'.qa/results.png',fullPage:true});
    await go('/yeni');
    await page.waitForSelector('.simulation-form');
    await page.screenshot({path:'.qa/new-simulation.png',fullPage:true});
  }
  await go('/hava');
  await click('Tahmini al ve kaydet');
  await contains('Hava kayıtları');
  assert.equal(await page.$eval('tbody tr',row=>row.cells[0].innerText),'11:00');
  await go('/hava?islem=kontrol');
  await page.waitForSelector('[name=start]');
  await setValue('start','2026-04-02');
  await click('Kayıtları kontrol et');
  await contains('04:00');
  await go('/hava?islem=gecmis');
  await page.waitForSelector('[name=start]');
  await setValue('start','2026-04-02');
  await setValue('end','2026-04-02');
  await click('Eksik veriyi al');
  await contains('Son alınan gün');
  await go('/servisler');
  await contains('Kısıtlı çalışıyor');
  await go('/oturumlar');
  await click('Oturumu oluştur');
  await contains('Oturum bilgisi');
  await click('Oturumu başlat');
  await page.waitForSelector('[name=date]');
  await setValue('date','2026-04-02');
  await click('Adımı çalıştır');
  await contains('Simülasyon saati ilerletildi.');
  await page.waitForSelector('[name=reason]:enabled');
  await page.type('[name=reason]','Test arızası');
  await click('Arıza uygula');
  await click('Arızayı temizle');
  await contains('İnvertör arızası temizlendi.');
  await click('Oturumu sıfırla');
  await click('Sıfırlamayı onayla');
  await contains('Oturum sıfırlandı.');

  await go('/hesap');
  await page.waitForSelector('[name=il]');
  assert.equal(await page.$('a[href="/hesap?islem=yeni"]'),null);
  await page.type('[name=il]','Ankara');
  await page.type('[name=ilce]','Çankaya');
  await click('Konumu kaydet');
  await contains('Kendi çalışma konumunuzu güncelleme işlemi API’de henüz kullanılamıyor.');
  selfLocationAvailable = true;
  await click('Konumu kaydet');
  await contains('#7');
  await setValue('full_name','Güncel Operatör');
  await click('Profil değişikliklerini kaydet');
  await contains('Profil değişiklikleri kaydedildi.');
  await contains('Profil yanıtındaki örnek uyarı.');
  await contains('Güncel Operatör');
  assert.deepEqual(profileWrites.at(-1),{path:'/auth/update/user',values:{full_name:'Güncel Operatör'}});
  assert.equal(await page.$('[name=disabled]'),null);
  if(process.env.CAPTURE_UI) await page.screenshot({path:'.qa/profile-edit.png',fullPage:true});
  await go('/');
  await contains('Bu saat için hava verisi yok');
  assert.match(await page.$eval(weatherSummary,element=>element.textContent), /Çankaya, Ankara/);

  role = 'viewer';
  await go('/yeni');
  await contains('Bu sayfaya erişiminiz yok');
  assert.equal(await page.$('nav a[href="/piyasa"]'),null);
  await go('/hesap?islem=yeni');
  await contains('Yeni hesap oluşturmak için yönetici yetkisi gerekir.');
  assert.equal(await page.$$eval('main button',buttons=>buttons.some(button=>button.textContent.includes('Hesabı oluştur'))),false);
  await go('/hesap?islem=kullanicilar');
  await contains('Kullanıcı yönetimi için yönetici yetkisi gerekir.');
  const directoryDenied = await fetch(origin+'/api/auth/admin/users',{headers:{Authorization:'Bearer '+currentAccessToken}});
  assert.equal(directoryDenied.status,403);
  assert.equal(await page.$('a[href="/hesap?islem=gecmis"]'),null);
  await go('/hesap?islem=gecmis');
  await contains('İşlem geçmişini görmek için yönetici yetkisi gerekir.');
  assert.equal((await fetch(origin+'/api/auth/admin/audit-logs?limit=100',{
    headers:{Authorization:'Bearer '+currentAccessToken},
  })).status,403);
  assert.equal((await fetch(origin+'/api/auth/update/location/27',{
    method:'POST',body:'{}',headers:{Origin:origin,Authorization:'Bearer '+currentAccessToken,'Content-Type':'application/json'},
  })).status,403);
  const patchRequest = {method:'PATCH',body:'{}',headers:{Origin:origin,Authorization:'Bearer '+currentAccessToken,'Content-Type':'application/json'}};
  assert.equal((await fetch(origin+'/api/auth/update/user/27',patchRequest)).status,403);
  assert.equal((await fetch(origin+'/api/auth/update/user?target_user_id=27',patchRequest)).status,422);
  assert.equal((await fetch(origin+'/api/auth/update/user',{
    ...patchRequest,headers:{...patchRequest.headers,Origin:'http://localhost:9999'},
  })).status,403);
  assert.equal((await fetch(origin+'/api/auth/update/role',patchRequest)).status,404);
  assert.equal(profileWrites.length,1);
  assert.equal(await page.$('[name=new_password]'),null);
  const resetRequest = {...patchRequest,method:'PUT'};
  assert.equal((await fetch(origin+'/api/auth/reset/password/27',resetRequest)).status,403);
  assert.equal(adminPasswordWrites.length,0);


  role = 'admin';
  await go('/hesap?islem=yeni');
  await page.waitForSelector('[name=full_name]');
  await page.type('[name=full_name]','Test Hesabı');
  await page.type('[name=username]','new-viewer');
  await page.type('[name=email]','viewer@example.test');
  await page.type('[name=il]','Ankara');
  await page.type('[name=ilce]','Çankaya');
  await page.type('[name=password]','test-password-new!');
  await click('Hesabı oluştur');
  await contains('new-viewer hesabı oluşturuldu.');

  await go('/hesap?islem=kullanicilar');
  await page.waitForSelector('select');
  await page.select('select','27');
  await page.waitForSelector('select[name="disabled"]');
  assert.match(await page.$eval('.account-status',element=>element.textContent),/Aktif/);
  assert.equal(await page.$eval('[name=username]',element=>element.value),'managed');
  await page.waitForSelector('select[name="new_role"] option[value="analyst"]',{visible:false});
  await page.select('select[name="new_role"]','analyst');
  await click('Rolü kaydet');
  await contains('Yeni rol kaydedildi: analyst.');
  await setValue('email','managed-updated@example.test');
  await page.select('select[name="disabled"]','true');
  await click('Profil değişikliklerini kaydet');
  await contains('Profil değişiklikleri kaydedildi.');
  assert.match(await page.$eval('.account-status',element=>element.textContent),/Pasif/);
  assert.deepEqual(profileWrites.at(-1),{
    path:'/auth/update/user/27',values:{email:'managed-updated@example.test',disabled:true},
  });
  assert.equal(await page.$eval('select',element=>element.value),'27');
  assert.match(await page.$eval('select option:checked',element=>element.textContent),/managed-updated@example.test/);
  assert.equal((await fetch(origin+'/api/auth/reset/password/27',{
    ...resetRequest,headers:{...resetRequest.headers,Origin:'http://localhost:9999'},
  })).status,403);
  assert.equal((await fetch(origin+'/api/auth/reset/password',resetRequest)).status,404);

  await page.waitForSelector('[name=new_password_2]');
  await setValue('new_password','fixture-password-2026!');
  await setValue('new_password_2','fixture-password-2026?');
  await click('Kullanıcı parolasını sıfırla');
  await contains('Yeni parolalar eşleşmiyor.');
  assert.equal(adminPasswordWrites.length,0);

  await setValue('new_password','simpletestpassword123');
  await setValue('new_password_2','simpletestpassword123');
  await click('Kullanıcı parolasını sıfırla');
  await contains('Yeni parola en az bir özel karakter içermelidir.');

  await setValue('new_password','fixture-password-2026!');
  await setValue('new_password_2','fixture-password-2026!');
  await click('Kullanıcı parolasını sıfırla');
  await contains('Kullanıcının parolası sıfırlandı.');
  assert.deepEqual(adminPasswordWrites,[{id:27,email:'managed-updated@example.test'}]);
  assert.equal(await page.$eval('[name=new_password]',input=>input.value),'');
  assert.equal(await page.$eval('[name=new_password_2]',input=>input.value),'');
  assert.ok((await browser.defaultBrowserContext().cookies()).some(item=>item.name==='ges_refresh'));

  const resetOwn = await fetch(origin+'/api/auth/reset/password/1',{
    ...resetRequest,body:JSON.stringify({
      email:ownProfile.email,new_password:'fixture-password-2026!',new_password_2:'fixture-password-2026!',
    }),
  });
  assert.equal(resetOwn.status,200);
  assert.match(resetOwn.headers.get('set-cookie'),/ges_refresh=;.*Max-Age=0/i);
  for(const width of [375,1440]){
    await page.setViewport({width,height:850});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth));
    assert.ok(await page.$eval('select[name="disabled"]',element=>element.getBoundingClientRect().width > 0));
    if(process.env.CAPTURE_UI) await page.screenshot({path:'.qa/admin-profile-edit-'+width+'.png',fullPage:true});
  }
  await page.select('select[name="disabled"]','false');
  await click('Profil değişikliklerini kaydet');
  await page.waitForFunction(()=>document.querySelector('.account-status strong')?.textContent==='Aktif');
  assert.deepEqual(profileWrites.at(-1),{path:'/auth/update/user/27',values:{disabled:false}});
  await setValue('il','İzmir');
  await setValue('ilce','Konak');
  await click('Kullanıcı konumunu kaydet');
  await contains('Kullanıcının çalışma konumu güncellendi.');
  assert.deepEqual(managedLocation,{il:'İzmir',ilce:'Konak'});
  assert.deepEqual(adminLocationWrites.at(-1),{path:'/auth/update/location/27',values:{il:'İzmir',ilce:'Konak'}});

  await go('/hesap');
  await page.waitForSelector('[name=il]');
  await page.type('[name=il]','Bursa');
  await page.type('[name=ilce]','Nilüfer');
  await click('Konumu kaydet');
  await contains('#8');
  assert.deepEqual(adminLocationWrites.at(-1),{path:'/auth/update/location/1',values:{il:'Bursa',ilce:'Nilüfer'}});

  await page.click('a[href="/hesap?islem=gecmis"]');
  await contains('Yönetici işlem geçmişi');
  await contains('Yönetici seçili hesabın parolasını sıfırladı.');
  assert.equal(await page.$$eval('.admin-audit tbody tr',rows=>rows.length),3);
  assert.match(await page.$eval('.admin-audit tbody tr:first-child',row=>row.textContent),/13:10:00.*#1.*#27.*Çalışma konumu değiştirildi/);
  await page.type('.audit-filters input','27');
  assert.equal(await page.$$eval('.admin-audit tbody tr',rows=>rows.length),2);
  await page.select('.audit-filters select','password_reset');
  assert.equal(await page.$$eval('.admin-audit tbody tr',rows=>rows.length),1);
  await page.select('.audit-filters select','role_changed');
  await contains('Filtreye uyan işlem bulunamadı.');
  await page.select('.audit-filters select','');
  await page.$eval('.audit-filters input',input=>{
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'');
    input.dispatchEvent(new Event('input',{bubbles:true}));
  });
  const savedAuditRows = auditRows;
  auditRows = [];
  await click('Kayıtları yenile');
  await contains('Henüz yönetici işlemi kaydedilmemiş.');
  auditRows = savedAuditRows;
  await click('Kayıtları yenile');
  await contains('Rol operatör olarak değiştirildi.');
  for(const width of [375,1440]){
    await page.setViewport({width,height:850});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth));
    if(process.env.CAPTURE_UI) await page.screenshot({path:'.qa/admin-audit-'+width+'.png',fullPage:true});
  }


  await go('/hava?islem=ayrinti');
  await click('Ayrıntılı veriyi getir');
  await contains('Hava kayıtları');
  await go('/piyasa');
  await page.waitForSelector('[name=start]');
  await setValue('start','2026-04-02T00:00');
  await setValue('end','2026-04-02T23:00');
  await click('PTF al ve kaydet');
  await contains('Aktarılan PTF kayıtları');
  await go('/piyasa?islem=gecmis');
  await page.waitForSelector('[name=start]');
  await setValue('start','2026-04-02T00:00');
  await setValue('end','2026-04-02T23:00');
  await click('Kayıtları getir');
  await contains('Sayfa 1');
  await click('Sonraki sayfa');
  await contains('Sayfa 2');
  await click('Önceki sayfa');
  await contains('Sayfa 1');
  if(process.env.CAPTURE_UI) await page.screenshot({path:'.qa/market.png',fullPage:true});
  await go('/piyasa?islem=ozet');
  await page.waitForSelector('[name=date]');
  await setValue('date','2026-04-02');
  await click('Özeti getir');
  await contains('500 TL/MWh');
  await go('/piyasa?islem=kptf');
  await page.waitForSelector('[name=date]');
  await setValue('date','2026-04-02');
  await click('KPTF getir');
  await contains('KPTF kayıtları');
  await go('/piyasa?islem=tgt');
  await page.waitForSelector('[name=username]');
  await page.type('[name=username]','test-epias');
  await page.type('[name=password]','test-epias-only');
  await click('Erişim bileti al');
  await click('Bileti göster');
  await contains('test-only-epias-ticket');

  await go('/hesap?islem=parola');
  await page.waitForSelector('[name=past_password]');
  if(process.env.CAPTURE_UI) await page.screenshot({path:'.qa/account.png',fullPage:true});
  await page.type('[name=past_password]','test-only');
  await page.type('[name=new_password]','changed-password!');
  await page.type('[name=new_password_2]','changed-password!');
  await click('Parolayı güncelle');
  await contains('Parola değiştirildi. Yeni parolanızla giriş yapın.');
  assert.ok(!(await browser.defaultBrowserContext().cookies()).some(item=>item.name==='ges_refresh'));
  role = 'operator';
  await page.type('[name=username]','operator');
  await page.type('[name=password]',configuredPassword);
  await Promise.all([page.waitForNavigation(),page.click('.login-form .primary')]);
  await contains('672,3');
  await page.click('button[aria-label="Çıkış yap"]');
  await page.waitForSelector('.login-form');
  assert.ok(!(await browser.defaultBrowserContext().cookies()).some(item=>item.name==='ges_refresh'));
  assert.equal((await post('inverter/daily','{}')).status,401);
  assert.ok(paths.has('/inverter/daily'));
  const login = await post('session/login','username=operator&password=test-only');
  // The login route requires a form content type, so log in again through the UI.
  assert.notEqual(login.status,200);
  await page.click('.login-account-link a[href="/giris?islem=yeni-hesap"]');
  await page.waitForSelector('.register-form');
  await page.type('[name=full_name]','Test Kayıt');
  await page.type('[name=username]','registered-viewer');
  await page.type('[name=email]','viewer-register@example.test');
  await page.type('[name=password]','fixture-signup-password!');
  await page.type('[name=confirm_password]','fixture-signup-password!');
  await click('Hesap oluştur');
  await contains('Hesabınız oluşturuldu. Giriş yapabilirsiniz.');
  assert.equal(publicAccount.username,'registered-viewer');
  assert.ok(!(await browser.defaultBrowserContext().cookies()).some(item=>item.name==='ges_refresh'));
  await page.type('[name=username]',publicAccount.username);
  await page.type('[name=password]',publicAccount.password);
  await click('Giriş yap');
  await contains('Görüntüleyici');
  assert.equal(await page.$('nav a[href="/yeni"]'),null);
  allowToken = false;
  refreshAllowed = false;
  await go('/hesap');
  await page.waitForSelector('.login-form');
  const session = (await browser.defaultBrowserContext().cookies()).find(item=>item.name==='ges_session');
  assert.equal(session,undefined);
  assert.ok(!(await browser.defaultBrowserContext().cookies()).some(item=>item.name==='ges_refresh'));
  assert.deepEqual(errors,[]);
  console.log('Smoke passed: session renewal, daily readiness, public registration, account, admin user management, weather, market, service health and inverter sessions.');
} finally {
  await browser?.close();
  app.kill();
  fixture.close();
}

