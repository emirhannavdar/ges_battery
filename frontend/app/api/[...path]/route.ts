import {NextRequest, NextResponse} from 'next/server';
import {refreshSession,sessionOptions,tokenLifetime,upstream} from '@/lib/backend';
import {daily} from '@/lib/contracts';

const options = sessionOptions;
const error = (status:number,detail:string) => NextResponse.json({detail},{
  status,headers:{'Cache-Control':'no-store'},
});
const uuid = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const localDate = '\\d{4}-\\d{2}-\\d{2}';
const timestamp = localDate + 'T\\d{2}:\\d{2}:\\d{2}(?:Z|[+-]\\d{2}:\\d{2})';
const paths = {
  read: [
    /^inverter\/simulations(?:\/(?:[1-9]\d*|compare))?$/,
    new RegExp('^inverter/sessions/' + uuid + '(?:/data)?$', 'i'),
    /^inverter\/(?:weather-readiness|sessions)$/,
    /^visual_crossing\/(?:controle\/past\/data|weather\/full)$/,
    new RegExp('^epias/PTF/(?:Summary/' + localDate + '|' + timestamp + '/' + timestamp + ')$'),
    /^health\/ready$/,
    /^inverter\/live\/(?:sessions|overview)$/,
    new RegExp('^inverter/live/sessions/' + uuid + '/readings$', 'i'),
  ],
  write: [
    /^auth\/(?:sign|reset\/password|update\/location)$/,
    /^inverter\/(?:daily|sessions)$/,
    new RegExp('^inverter/sessions/' + uuid + '/(?:start|step|reset|fault(?:/reset/inverter_[0-9]+)?)$', 'i'),
    /^epias\/(?:PTF|KPTF|token)$/,
    /^inverter\/live\/sessions$/,
    new RegExp('^inverter/live/sessions/' + uuid + '/stop$', 'i'),
  ],
};
const profilePatchPath = /^auth\/update\/user(?:\/[1-9]\d*)?$/;
const adminPasswordPath = /^auth\/reset\/password\/[1-9]\d*$/;
const adminPaths = {
  read: new Set(['auth/admin/roles', 'auth/admin/users']),
  write: new Set(['auth/update/role', 'auth/admin/users/location']),
};
type OpenApiSchema = {enum?:unknown[]; $ref?:string; properties?:Record<string,OpenApiSchema>};
type OpenApiDocument = {
  components?:{schemas?:Record<string,OpenApiSchema>};
  paths?:Record<string,{post?:{requestBody?:{content?:Record<string,{schema?:OpenApiSchema}>}}}>;
};

function resolveSchema(document:OpenApiDocument, schema?:OpenApiSchema) {
  if (!schema) return undefined;
  const prefix = '#/components/schemas/';
  return schema.$ref?.startsWith(prefix)
    ? document.components?.schemas?.[schema.$ref.slice(prefix.length)]
    : schema;
}

function getRoleOptions(document:OpenApiDocument) {
  const schemas = document.components?.schemas;
  const values = resolveSchema(document, schemas?.UpdateUserRole?.properties?.new_role)?.enum
    ?? resolveSchema(document, schemas?.SignUpForm?.properties?.role)?.enum;
  return Array.isArray(values) ? [...new Set(values.filter((value):value is string => typeof value === 'string' && value.trim() !== ''))] : [];
}

const jsonWrites = [
  /^auth\//,
  /^inverter\/(?:daily|sessions)$/,
  /\/(?:step|fault)$/,
  /^epias\/token$/,
  /^inverter\/live\/sessions$/,
];
const weatherImports = new Map([
  ['weather/import', '/visual_crossing'],
  ['weather/backfill', '/visual_crossing/past/data'],
]);
type Context = {params:Promise<{path:string[]}>};

async function handle(request:NextRequest, context:Context) {
  const path = (await context.params).path.join('/');
  const post = request.method === 'POST';
  const patch = request.method === 'PATCH';
  const put = request.method === 'PUT';
  const get = request.method === 'GET';
  const origin = process.env.FRONTEND_ORIGIN || request.nextUrl.protocol + '//' + request.headers.get('host');
  const secure = process.env.SESSION_COOKIE_SECURE === 'true' || origin.startsWith('https://');
  if((post || patch || put) && request.headers.get('origin') !== origin) {
    return error(403,'İstek kaynağı doğrulanamadı.');
  }
  // Remove the previous implementation's cookie during migration.
  function clearLegacyCookie(response:NextResponse) {
    response.cookies.set('ges_session','',{...options,secure,maxAge:0});
    return response;
  }

  const clientIp = request.headers.get('x-forwarded-for');

  function backend(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);

    if (clientIp) {
      headers.set('X-Forwarded-For', clientIp);
    }

    return upstream(path, {
      ...init,
      headers,
    });
  }

  try {
    if(post && path === 'session/logout') {
      const token = request.cookies.get(refreshSession)?.value;

      if (token) {
        const response = await backend('/auth/logout', {
          method: 'POST',
          headers: {'X-Refresh-Token': token},
        });

        if (!response.ok && response.status !== 401) {
          return error(502, "Çıkış tamamlanamadı. Lütfen tekrar deneyiniz.");
        }
      }
      const result = clearLegacyCookie(
          NextResponse.json(
              {success: true},
              {headers: {'Cache-Control': 'no-store'}},
          ),
      );

      result.cookies.set(refreshSession, '', {...options, secure, maxAge: 0});

      return result
    }

    if(post && path === 'session/login') {
      const form = await request.formData().catch(()=>null);
      if(!form) return error(422,'Giriş isteği form biçiminde olmalı.');
      const username = form.get('username');
      const password = form.get('password');
      if(typeof username !== 'string' || !username || typeof password !== 'string' || !password) {
        return error(422,'Kullanıcı adı ve parola gerekli.');
      }
      const response = await backend('/auth/token',{method:'POST',body:new URLSearchParams({username,password})});
      const body = await response.json();
      if(!response.ok) return error(response.status,body.error_description ?? body.detail ?? body.message ?? 'Giriş yapılamadı.');
      if(typeof body.access_token !== 'string' || !body.access_token || typeof body.refresh_token !== 'string' || !body.refresh_token) {
        return error(502,'Giriş yanıtı geçersiz.');
      }
      const result = clearLegacyCookie(NextResponse.json({
        access_token:body.access_token,token_type:'bearer',
      },{headers:{'Cache-Control':'no-store'}}));
      result.cookies.set(refreshSession,body.refresh_token,{
        ...options,secure,maxAge:tokenLifetime(body.refresh_token,7*24*60*60),
      });
      return result;
    }
    if(post && path === 'session/refresh') {
      const token = request.cookies.get(refreshSession)?.value;
      if(!token) return clearLegacyCookie(error(401,'Oturumunuz sona erdi.'));
      const response = await backend('/auth/refresh-access-token',{
        method:'POST',headers:{'X-Refresh-Token':token},
      });
      if(!response.ok) {
        const expired = response.status === 401 || response.status === 403;
        const result = clearLegacyCookie(error(expired?401:response.status,
          expired?'Oturumunuz sona erdi. Yeniden giriş yapın.':'Oturum yenilenemedi. Lütfen tekrar deneyin.'));
        if(expired) result.cookies.set(refreshSession,'',{...options,secure,maxAge:0});
        return result;
      }
      const body = await response.json();
      if(typeof body.access_token !== 'string' || !body.access_token) return error(502,'Token yenileme yanıtı geçersiz.');
      return clearLegacyCookie(NextResponse.json({
        access_token:body.access_token,token_type:'bearer',
      },{headers:{'Cache-Control':'no-store'}}));
    }
    const weatherTarget = post ? weatherImports.get(path) : undefined;
    const profile = get && path === 'session/user';
    const registration = post && path === 'session/register';
    const profilePatch = patch && profilePatchPath.test(path);
    const adminPasswordReset = put && adminPasswordPath.test(path);
    const adminRequest = adminPasswordReset || (patch ? profilePatch && path !== 'auth/update/user'
      : !put && adminPaths[post ? 'write' : 'read'].has(path));
    const adminLocation = post && path === 'auth/admin/users/location';
    const allowed = put ? adminPasswordReset : patch ? profilePatch
      : adminRequest || registration || profile || weatherTarget
        || paths[post ? 'write' : 'read'].some(pattern => pattern.test(path));
    if (!allowed) return error(404, 'İşlem bulunamadı.');
    if ((patch || put) && request.nextUrl.search) return error(422, 'Güncellenecek hesabı istek yolunda belirtin.');

    const authorization = request.headers.get('authorization');
    if (!registration && (!authorization || !/^Bearer\s+\S+$/i.test(authorization))) {
      return error(401, 'Access token gerekli.');
    }

    const headers = new Headers();
    if (!registration && authorization) headers.set('Authorization', authorization);

    let resetsOwnPassword = false;
    if (adminRequest) {
      const identity = await backend('/auth/users/me', {headers});
      if (!identity.ok) return error(identity.status, 'Yönetici oturumu doğrulanamadı.');
      const user = await identity.json();
      if (user.role !== 'admin') return error(403, 'Bu işlem için yönetici yetkisi gerekir.');
      resetsOwnPassword = adminPasswordReset && String(user.id) === path.split('/').at(-1);
      if (path === 'auth/admin/roles' || adminLocation) {
        const spec = await backend('/openapi.json');
        if (!spec.ok) return error(502, 'FastAPI şeması okunamadı.');
        const document:OpenApiDocument = await spec.json();
        if (path === 'auth/admin/roles') {
          const roles = getRoleOptions(document);
          if (!roles.length) return error(502, 'FastAPI şemasında geçerli rol listesi bulunamadı.');
          return NextResponse.json({roles}, {headers:{'Cache-Control':'no-store'}});
        }

        // The older API updates the signed-in account, even if its body contains an extra email.
        const locationBody = document.paths?.['/auth/update/location']?.post?.requestBody?.content?.['application/json']?.schema;
        if (!resolveSchema(document, locationBody)?.properties?.email) {
          return error(501, 'Başka bir kullanıcının konumunu kaydetmek için konum API’sinin hedef e-postayı kabul etmesi gerekir.');
        }
      }
    }

    const init: RequestInit = {headers, method: weatherTarget ? 'GET' : request.method};
    if (profilePatch || adminPasswordReset || (post && !weatherTarget && (registration || jsonWrites.some(pattern => pattern.test(path))))) {
      let body: unknown = await request.json().catch(() => null);
      if (!body || typeof body !== 'object' || Array.isArray(body)) return error(422, 'Geçerli bir form gönderin.');
      if (adminLocation && (!('email' in body) || typeof body.email !== 'string' || !body.email.trim())) {
        return error(422, 'Konumu güncellenecek kullanıcının e-postasını seçin.');
      }
      if (path === 'inverter/daily') {
        const parsed = daily.safeParse(body);
        if (!parsed.success) return error(422, parsed.error.issues.map(issue => issue.message).join(' '));
        body = parsed.data;
      }
      headers.set('Content-Type', 'application/json');
      init.body = JSON.stringify(body);
    }

    // Next decodes route segments. Encode each one before constructing the upstream URL.
    const target = registration ? '/auth/register' : profile ? '/auth/users/me' : adminLocation ? '/auth/update/location'
      : (weatherTarget || '/' + path.split('/').map(encodeURIComponent).join('/')) + request.nextUrl.search;
    const response = await backend(target, init);
    let body = await response.json().catch(() => null);
    if (body === null) return error(502, 'Sunucudan geçerli yanıt alınamadı.');
    if (profile && response.ok) {
      const {id, username, full_name, email, role, location_id} = body;
      body = {id, username, full_name, email, role, location_id};
    }
    if (Array.isArray(body.detail)) {
      body.detail = body.detail.map(({loc, msg}: {loc: unknown; msg: unknown}) => ({loc, msg}));
    }
    const result = NextResponse.json(body, {status: response.status, headers: {'Cache-Control': 'no-store'}});
    if (response.ok && ((post && path === 'auth/reset/password') || (resetsOwnPassword && body.success === true))) {
      result.cookies.set(refreshSession, '', {...options, secure, maxAge: 0});
      return clearLegacyCookie(result);
    }
    return result;
  } catch {
    return error(502,'FastAPI bağlantısı kurulamadı veya yanıt zaman aşımına uğradı.');
  }
}
export {handle as GET, handle as POST, handle as PATCH, handle as PUT};
