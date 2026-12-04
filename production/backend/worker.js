const VERSION = 'SOS Rider API 11.4.4-pricing-contract';
const V11_BATCH_FEATURE = true;
const WEATHER_FEE_EUR = 3;
let batchSchemaReady = false;
let weatherSchemaReady = false;

const ETA_MODEL = Object.freeze({
  ebikeKmh: 30,
  motoKmh: 35,
  autoKmh: 28,
  roadFactor: 1.22,
  legBufferMin: 1,
  pickupBufferMin: 2,
  dropoffBufferMin: 2,
  windowMin: 3
});

const DEFAULT_ORIGINS = [
  'https://sales403.github.io',
  'https://v11-dispatch-engine-sos-cassa.sales-3c8.workers.dev',
  'https://sos-rider-richiesta.marcello-marcellopo.chatgpt.site',
  'http://localhost:8000',
  'http://127.0.0.1:8000'
];

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    const cors = corsHeaders(origin, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    try {
      if (url.pathname === '/api/status' && request.method === 'GET') {
        return json({
          ok: true,
          version: VERSION,
          pricingVersion: 'sos-4band-20261118',
          capabilities: {
            address: true,
            route: true,
            quote: true,
            requests: !!env.DB,
            auth: authIsConfigured(env),
            telegram: !!(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID),
            availability: !!env.DB,
            eta: !!env.DB,
            etaEbikeKmh: ETA_MODEL.ebikeKmh,
            riderLocation: !!env.DB,
            dispatchDecision: !!env.DB,
            maxConcurrentOrders: 3,
            nativeTracker: !!(env.TRACKER_BASIC_USER && env.TRACKER_BASIC_PASSWORD),
            liveTracking: !!env.DB,
            whatsappQuote: !!env.DB,
            partnerPages: !!env.DB,
            batch: !!env.DB,
            weatherAdverse: !!env.DB,
            push: !!(env.DB && env.VAPID_PRIVATE_JWK),
            clientPush: !!(env.DB && env.VAPID_PRIVATE_JWK)
          }
        }, 200, cors);
      }

      // OwnTracks iOS: endpoint HTTPS con Basic Auth. Non viene esposto al cliente.
      if (url.pathname === '/api/tracker/owntracks' && request.method === 'POST') {
        requireDb(env);
        return await handleOwnTracks(request, env);
      }

      const liveMatch = url.pathname.match(/^\/api\/track\/([^/]+)$/);
      if (liveMatch && request.method === 'GET') {
        requireDb(env);
        return await getClientLivePosition(liveMatch[1], url, env, cors);
      }

      if (url.pathname === '/api/address' && request.method === 'GET') {
        return await handleAddress(url, cors);
      }

      if (url.pathname === '/api/route' && request.method === 'GET') {
        return await handleRoute(url, cors);
      }

      if (url.pathname === '/api/quote' && request.method === 'POST') {
        return await handleQuote(request, env, cors);
      }

      if (url.pathname === '/api/batch/quote' && request.method === 'POST') {
        requireDb(env);
        return await handleBatchQuote(request, env, cors);
      }

      if (url.pathname === '/api/requests/batch' && request.method === 'POST') {
        requireDb(env);
        return await createBatchRequest(request, env, ctx, cors);
      }

      const guestBatchMatch = url.pathname.match(/^\/api\/batches\/([^/]+)$/);
      if (guestBatchMatch && request.method === 'GET') {
        requireDb(env);
        return await getGuestBatch(guestBatchMatch[1], url, env, cors);
      }

      if (url.pathname === '/api/availability' && request.method === 'GET') {
        requireDb(env);
        return json({ ok: true, availability: await computeAvailability(env) }, 200, cors);
      }

      const partnerPageMatch = url.pathname.match(/^\/api\/partner\/([a-f0-9]{36})$/);
      if (partnerPageMatch && request.method === 'GET') {
        requireDb(env);
        return await getPartnerPage(partnerPageMatch[1], url, env, cors);
      }

      if (url.pathname === '/api/rider/partners' && ['GET','POST'].includes(request.method)) {
        requireDb(env);
        await requireRole(request, env, 'rider');
        return await (request.method === 'GET'
          ? listPartnerPages(env, cors)
          : createPartnerPage(request, env, cors));
      }

      const partnerRevokeMatch = url.pathname.match(/^\/api\/rider\/partners\/([a-f0-9]{36})$/);
      if (partnerRevokeMatch && request.method === 'DELETE') {
        requireDb(env);
        await requireRole(request, env, 'rider');
        return await revokePartnerPage(partnerRevokeMatch[1], env, cors);
      }

      if (url.pathname === '/api/me' && request.method === 'GET') {
        requireDb(env);
        const a = await requireAuth(request, env);
        return json({ ok: true, profile: publicProfile(a.profile) }, 200, cors);
      }

      if (url.pathname === '/api/me' && request.method === 'PATCH') {
        requireDb(env);
        const a = await requireAuth(request, env);
        return await updateMyProfile(request, env, a, cors);
      }

      if (url.pathname === '/api/requests' && request.method === 'POST') {
        requireDb(env);
        return await createRequest(request, env, ctx, cors);
      }

      const guestMatch = url.pathname.match(/^\/api\/requests\/([^/]+)$/);
      if (guestMatch && request.method === 'GET') {
        requireDb(env);
        return await getGuestRequest(guestMatch[1], url, env, cors);
      }

      if (url.pathname === '/api/client/requests' && request.method === 'GET') {
        requireDb(env);
        const a = await requireRole(request, env, 'client');
        return await listClientRequests(url, env, a, cors);
      }

      if (url.pathname === '/api/client/recipients' && request.method === 'GET') {
        requireDb(env); const a=await requireRole(request,env,'client');
        return await listSavedRecipients(env,a,cors);
      }
      if (url.pathname === '/api/client/recipients' && request.method === 'POST') {
        requireDb(env); const a=await requireRole(request,env,'client');
        return await saveRecipient(request,env,a,cors);
      }
      if (url.pathname === '/api/client/recipients' && request.method === 'DELETE') {
        requireDb(env); const a=await requireRole(request,env,'client');
        return await removeRecipient(request,env,a,cors);
      }

      const clientMatch = url.pathname.match(/^\/api\/client\/requests\/([^/]+)$/);
      if (clientMatch && request.method === 'GET') {
        requireDb(env);
        const a = await requireRole(request, env, 'client');
        return await getClientRequest(clientMatch[1], env, a, cors);
      }

      if (url.pathname === '/api/rider/whatsapp/quote' && request.method === 'POST') {
        requireDb(env);
        await requireRole(request, env, 'rider');
        return await quoteWhatsappRequest(request, env, cors);
      }

      if (url.pathname === '/api/rider/whatsapp/confirm' && request.method === 'POST') {
        requireDb(env);
        await requireRole(request, env, 'rider');
        return await confirmWhatsappRequest(request, env, ctx, cors);
      }

      if (url.pathname === '/api/rider/availability' && request.method === 'PATCH') {
        requireDb(env);
        await requireRole(request, env, 'rider');
        return await updateAvailability(request, env, cors);
      }

      if (url.pathname === '/api/rider/weather' && request.method === 'GET') {
        requireDb(env);
        await requireRole(request, env, 'rider');
        return json({ ok: true, weather: await getWeatherState(env) }, 200, cors);
      }

      if (url.pathname === '/api/rider/weather' && request.method === 'PATCH') {
        requireDb(env);
        await requireRole(request, env, 'rider');
        return await updateWeatherState(request, env, cors);
      }

      if (url.pathname === '/api/rider/location' && request.method === 'GET') {
        requireDb(env);
        await requireRole(request, env, 'rider');
        return json({ ok: true, location: await getRiderLocation(env) }, 200, cors);
      }

      if (url.pathname === '/api/rider/location' && (request.method === 'PATCH' || request.method === 'POST')) {
        requireDb(env);
        await requireRole(request, env, 'rider');
        return await updateRiderLocation(request, env, cors);
      }

      if (url.pathname === '/api/rider/requests' && request.method === 'GET') {
        requireDb(env);
        await requireRole(request, env, 'rider');
        return await listRiderRequests(url, env, cors);
      }

      const riderShareMatch = url.pathname.match(/^\/api\/rider\/requests\/([^/]+)\/share$/);
      if (riderShareMatch && request.method === 'GET') {
        requireDb(env);
        await requireRole(request, env, 'rider');
        return await getRiderRequestShare(riderShareMatch[1], env, cors);
      }

      if (url.pathname === '/api/client/push/subscribe' && request.method === 'POST') {
        requireDb(env); return await subscribeClientPush(request,env,cors);
      }
      if (url.pathname === '/api/client/push/status' && request.method === 'POST') {
        requireDb(env); return await getClientPushStatus(request,env,cors);
      }
      if (url.pathname === '/api/rider/push/subscribe' && request.method === 'POST') {
        requireDb(env);
        const a = await requireRole(request, env, 'rider');
        return await subscribePush(request, env, a, cors);
      }

      if (url.pathname === '/api/rider/push/test' && request.method === 'POST') {
        requireDb(env);
        await requireRole(request, env, 'rider');
        const result = await sendPushToAll(env);
        return json({ ok: true, ...result }, 200, cors);
      }

      const riderBatchMatch = url.pathname.match(/^\/api\/rider\/batches\/([^/]+)$/);
      if (riderBatchMatch && request.method === 'PATCH') {
        requireDb(env);
        await requireRole(request, env, 'rider');
        return await updateRiderBatch(riderBatchMatch[1], request, env, cors, ctx);
      }

      const riderMatch = url.pathname.match(/^\/api\/rider\/requests\/([^/]+)$/);
      if (riderMatch && request.method === 'PATCH') {
        requireDb(env);
        await requireRole(request, env, 'rider');
        return await updateRiderRequest(riderMatch[1], request, env, cors, ctx);
      }

      return json({ error: 'Not found' }, 404, cors);

    } catch (e) {
      const status = Number(e.status) || 500;
      console.error('SOS Rider worker error', e);

      return json({
        error: status === 500 ? 'Errore server' : e.message,
        detail: status === 500 ? String(e.message || e) : undefined
      }, status, cors);
    }
  },
  async scheduled(event,env,ctx){ctx.waitUntil(sendClientLocationUpdates(env).catch(e=>console.warn('Client GPS push',e)));}
};

function corsHeaders(origin, env) {
  const extra = String(env.ALLOWED_ORIGINS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);

  const allowed = new Set([...DEFAULT_ORIGINS, ...extra, 'https://sos-rider-v11-full-staging.sales-3c8.workers.dev']);

  const headers = {
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };

  if (!origin || allowed.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin || '*';
  }

  return headers;
}

function json(data, status = 200, extra = {}) {
  return new Response(
    JSON.stringify(data),
    {
      status,
      headers: {
        'Content-Type': 'application/json;charset=UTF-8',
        'Cache-Control': 'no-store',
        ...extra
      }
    }
  );
}

function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}

function requireDb(env) {
  if (!env.DB) fail('Database D1 non configurato', 503);
}

function cleanText(v, max = 220) {
  return String(v ?? '')
    .replace(/[\u0000-\u001F]/g, ' ')
    .trim()
    .slice(0, max);
}

function cleanPhone(v) {
  return String(v || '')
    .replace(/\D/g, '')
    .replace(/^39(?=3\d{8,9}$)/, '')
    .slice(0, 13);
}

function validCoord(lat, lon) {
  lat = Number(lat);
  lon = Number(lon);

  return Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= 35 &&
    lat <= 48 &&
    lon >= 6 &&
    lon <= 19;
}

function isLate(t) {
  const m = String(t || '').match(/^(\d{2}):(\d{2})$/);
  if (!m) return false;

  return Number(m[1]) * 60 + Number(m[2]) >= 22 * 60 + 30;
}

function roundHalf(n) {
  return Math.round(Number(n || 0) * 2) / 2;
}

function tariffFor(km, service, readyTime, weatherAdverse = false) {
  km = Number(km);
  if (!Number.isFinite(km) || km < 0) fail('Distanza stradale non valida');
  if (km > 8) fail('Per tratte oltre 8 km serve un preventivo personalizzato: contattaci su WhatsApp.', 422);
  const prices = {
    ebike: [4.50, 6.50, 8.50, 12.50],
    moto: [7.50, 9.50, 12.50, 16.50],
    auto: [10.50, 12.50, 15.50, 20.50]
  };
  if (!Object.hasOwn(prices, service)) fail('Servizio non valido');
  const base = prices[service][km <= 1 ? 0 : km <= 3 ? 1 : km <= 5 ? 2 : 3];
  const lateFee = isLate(readyTime) ? 2 : 0;
  const weatherFee = weatherAdverse ? WEATHER_FEE_EUR : 0;

  return {
    baseFee: base,
    lateFee,
    weatherFee,
    weatherAdverse: weatherFee > 0,
    totalFee: roundHalf(base + lateFee + weatherFee),
    microDelivery: service === 'ebike' && km <= 1
  };
}

async function ensureWeatherSchema(env) {
  if (weatherSchemaReady) return;

  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS operator_settings (
    id INTEGER PRIMARY KEY,
    weather_adverse INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  )`).run();

  await env.DB.prepare(
    `INSERT OR IGNORE INTO operator_settings(id,weather_adverse,updated_at) VALUES(1,0,?)`
  ).bind(new Date().toISOString()).run();

  const cols = await env.DB.prepare('PRAGMA table_info(requests)').all();
  const names = new Set((cols.results || []).map(x => String(x.name || '')));
  if (!names.has('weather_fee')) {
    await env.DB.prepare('ALTER TABLE requests ADD COLUMN weather_fee REAL NOT NULL DEFAULT 0').run();
  }

  const sCols = await env.DB.prepare('PRAGMA table_info(operator_settings)').all();
  if (!(sCols.results||[]).some(c=>c.name==='weather_mode')) {
    await env.DB.prepare("ALTER TABLE operator_settings ADD COLUMN weather_mode TEXT NOT NULL DEFAULT 'auto'").run();
  }
  weatherSchemaReady = true;
}


/* Automatic rain and adverse-condition surcharge. Forecast provider:
 * MET Norway Locationforecast (CC BY 4.0, commercial permitted; attribution required).
 * Default AUTO; optional manual FORCE ON or FORCE OFF override.
 */
const MET_SOURCE='MET Norway (api.met.no)';
async function automaticWeatherForecast(lat,lon,readyTime=''){
  const pointLat=Math.round(Number(lat)*100)/100,pointLon=Math.round(Number(lon)*100)/100;
  if(!validCoord(pointLat,pointLon))return {verified:false,adverse:false,reason:'coordinate mancanti'};
  const url='https://api.met.no/weatherapi/locationforecast/2.0/compact?lat='+pointLat+'&lon='+pointLon;
  try {
    const response=await fetch(url,{
      headers:{'User-Agent':'SOS-Rider-Carpi-Soliera/1.0 (https://sales403.github.io/-sos-cassa/site/)','Accept':'application/json'},
      cf:{cacheEverything:true,cacheTtl:900},
      signal:AbortSignal.timeout(6000)
    });
    if(!response.ok)throw Error('MET Norway HTTP '+response.status);
    const data=await response.json();
    const arr=data?.properties?.timeseries||[];
    if(!arr.length)throw Error('Previsioni mancanti');
    const localParts=(dt)=>Object.fromEntries(new Intl.DateTimeFormat('en-GB',{
      timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit',
      hour:'2-digit',minute:'2-digit',hourCycle:'h23'
    }).formatToParts(dt).filter(x=>x.type!=='literal').map(x=>[x.type,x.value]));
    const now=localParts(new Date());
    const hasReady=/^\d{2}:\d{2}$/.test(readyTime);
    const desiredMin=hasReady?Number(readyTime.slice(0,2))*60+Number(readyTime.slice(3)):Number(now.hour)*60+Number(now.minute);
    const nowMin=Number(now.hour)*60+Number(now.minute);
    const date=new Date(Date.UTC(Number(now.year),Number(now.month)-1,Number(now.day)+(hasReady&&desiredMin+120<nowMin?1:0)));
    const targetDay=date.toISOString().slice(0,10);
    const localDate=p=>p.year+'-'+p.month+'-'+p.day;
    const candidates=arr.map(x=>{
      const t=new Date(x.time),p=localParts(t);
      const min=Number(p.hour)*60+Number(p.minute);
      return {x,score:Math.abs(min-desiredMin)+ (localDate(p)===targetDay?0:10000)};
    }).sort((a,b)=>a.score-b.score);
    const forecast=candidates[0]?.x;
    if(!forecast||candidates[0].score>190)throw Error('Orario previsione non coperto');
    const rain=Number(forecast.data?.next_1_hours?.details?.precipitation_amount)||0;
    const prob=Number(forecast.data?.next_1_hours?.details?.probability_of_precipitation)||0;
    const symbol=String(forecast.data?.next_1_hours?.summary?.symbol_code||'');
    const wind=Number(forecast.data?.instant?.details?.wind_speed)||0;
    const gust=Number(forecast.data?.instant?.details?.wind_speed_of_gust)||0;
    // Flag only adverse precipitation or strong wind, not ordinary cloudiness.
    const adverse=rain>=0.2||prob>=65||/(rain|snow|sleet|thunder)/i.test(symbol)||wind>=12||gust>=16;
    return {verified:true,adverse,reason:adverse?'Previste precipitazioni o vento forte':'Nessun meteo avverso previsto',
      precipitationMm:rain,rainProbability:prob,windMs:wind,gustMs:gust,icon:symbol,
      forecastFor:forecast.time,source:MET_SOURCE,mode:'auto'};
  }catch(e){
    console.warn('MET forecast unavailable',e);
    return {verified:false,adverse:false,reason:'Previsioni non disponibili: controllare il meteo manualmente',source:MET_SOURCE,mode:'auto'};
  }
}
async function getWeatherState(env,lat=44.783,lon=10.884,readyTime='') {
  await ensureWeatherSchema(env);
  const row=await env.DB.prepare('SELECT weather_adverse,updated_at,weather_mode FROM operator_settings WHERE id=1').first();
  const mode=['auto','force_on','force_off'].includes(row?.weather_mode)?row.weather_mode:'auto';
  const forced=mode!=='auto';
  const forecast=forced
    ? {verified:true,source:'Manuale Rider',reason:mode==='force_on'?'Supplemento imposto dal Rider':'Supplemento escluso dal Rider'}
    : await automaticWeatherForecast(lat,lon,readyTime);
  const adverse=mode==='force_on'?true:mode==='force_off'?false:forecast.adverse===true;
  return {...forecast,mode,adverse,fee:adverse?WEATHER_FEE_EUR:0,
    verified:forced||forecast.verified===true,
    updatedAt:row?.updated_at||new Date().toISOString()};
}
async function updateWeatherState(request,env,cors) {
  const p=await request.json().catch(()=>fail('JSON non valido'));
  const mode=String(p.mode||'');
  if(!['auto','force_on','force_off'].includes(mode)){
    fail('Modalità meteo non valida: scegli AUTO, FORZA +3 oppure NO +3',400);
  }
  await ensureWeatherSchema(env);
  await env.DB.prepare('UPDATE operator_settings SET weather_mode=?,weather_adverse=?,updated_at=? WHERE id=1')
    .bind(mode,mode==='force_on'?1:0,new Date().toISOString()).run();
  return json({ok:true,weather:await getWeatherState(env)},200,cors);
}

// ---------- Auth Supabase ----------

function authIsConfigured(env) {
  return /^https:\/\/.+\.supabase\.co$/i.test(String(env.SUPABASE_URL || '')) &&
    String(env.SUPABASE_ANON_KEY || '').length > 20;
}

function riderEmailSet(env) {
  return new Set(
    String(env.RIDER_EMAILS || '')
      .split(',')
      .map(x => x.trim().toLowerCase())
      .filter(Boolean)
  );
}

async function requireAuth(request, env, optional = false) {
  const h = String(request.headers.get('Authorization') || '');
  const m = h.match(/^Bearer\s+(.+)$/i);

  if (!m) {
    if (optional) return null;
    fail('Accesso richiesto', 401);
  }

  if (!authIsConfigured(env)) {
    fail('Autenticazione Supabase non configurata sul Worker', 503);
  }

  const res = await fetch(
    String(env.SUPABASE_URL).replace(/\/+$/, '') + '/auth/v1/user',
    {
      headers: {
        apikey: env.SUPABASE_ANON_KEY,
        Authorization: 'Bearer ' + m[1]
      }
    }
  );

  if (!res.ok) {
    if (optional) return null;
    fail('Sessione non valida o scaduta', 401);
  }

  const user = await res.json();

  if (!user?.id) {
    if (optional) return null;
    fail('Utente non valido', 401);
  }

  if (!user.email_confirmed_at) {
    fail('Email account non confermata', 403);
  }

  const profile = await ensureProfile(env, user);

  return {
    user,
    profile,
    token: m[1]
  };
}

async function requireRole(request, env, role) {
  const a = await requireAuth(request, env);

  if (a.profile.role !== role) {
    fail('Accesso non autorizzato per questo profilo', 403);
  }

  return a;
}

async function ensureProfile(env, user) {
  const email = String(user.email || '').toLowerCase();
  const role = riderEmailSet(env).has(email) ? 'rider' : 'client';

  const existing = await env.DB
    .prepare('SELECT * FROM profiles WHERE user_id=?')
    .bind(user.id)
    .first();

  const meta = user.user_metadata || {};

  const displayName = cleanText(
    existing?.display_name ||
    meta.display_name ||
    meta.full_name ||
    '',
    80
  );

  const phone = cleanPhone(
    existing?.phone ||
    meta.phone ||
    ''
  );

  const now = new Date().toISOString();

  if (!existing) {
    await env.DB.prepare(
      'INSERT INTO profiles(user_id,email,role,display_name,phone,pickup_address,pickup_lat,pickup_lon,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)'
    ).bind(
      user.id,
      email,
      role,
      displayName,
      phone,
      '',
      null,
      null,
      now,
      now
    ).run();

  } else if (existing.role !== role || existing.email !== email) {
    await env.DB.prepare(
      'UPDATE profiles SET email=?,role=?,updated_at=? WHERE user_id=?'
    ).bind(
      email,
      role,
      now,
      user.id
    ).run();
  }

  return env.DB
    .prepare('SELECT * FROM profiles WHERE user_id=?')
    .bind(user.id)
    .first();
}

function publicProfile(p) {
  return {
    userId: p.user_id,
    email: p.email,
    role: p.role,
    displayName: p.display_name || '',
    phone: p.phone || '',
    pickupAddress: p.pickup_address || '',
    pickupLat: p.pickup_lat == null ? null : Number(p.pickup_lat),
    pickupLon: p.pickup_lon == null ? null : Number(p.pickup_lon),
    createdAt: p.created_at,
    updatedAt: p.updated_at
  };
}

async function updateMyProfile(request, env, a, cors) {
  if (a.profile.role !== 'client') {
    fail('Il profilo Rider non viene modificato dal portale cliente', 403);
  }

  const p = await request.json().catch(() => fail('JSON non valido'));

  const displayName = cleanText(p.displayName, 80);
  const phone = cleanPhone(p.phone);
  const pickupAddress = cleanText(p.pickupAddress, 180);

  let pickupLat = p.pickupLat == null ? null : Number(p.pickupLat);
  let pickupLon = p.pickupLon == null ? null : Number(p.pickupLon);

  if (displayName && displayName.length < 2) {
    fail('Nome profilo non valido');
  }

  if (phone && phone.length < 9) {
    fail('Telefono non valido');
  }

  if (pickupAddress && (!validCoord(pickupLat, pickupLon))) {
    fail('Indirizzo profilo non verificato');
  }

  if (!pickupAddress) {
    pickupLat = a.profile.pickup_lat;
    pickupLon = a.profile.pickup_lon;
  }

  await env.DB.prepare(
    'UPDATE profiles SET display_name=?,phone=?,pickup_address=?,pickup_lat=?,pickup_lon=?,updated_at=? WHERE user_id=?'
  ).bind(
    displayName || a.profile.display_name || '',
    phone || a.profile.phone || '',
    pickupAddress || a.profile.pickup_address || '',
    pickupAddress ? pickupLat : (a.profile.pickup_lat ?? null),
    pickupAddress ? pickupLon : (a.profile.pickup_lon ?? null),
    new Date().toISOString(),
    a.user.id
  ).run();

  const profile = await env.DB
    .prepare('SELECT * FROM profiles WHERE user_id=?')
    .bind(a.user.id)
    .first();

  return json({
    ok: true,
    profile: publicProfile(profile)
  }, 200, cors);
}

// ---------- Indirizzi / route ----------

async function handleAddress(url, cors) {
  const q = cleanText(url.searchParams.get('q'), 160);

  if (q.length < 3) {
    return json({ features: [] }, 200, cors);
  }

  const u = new URL('https://photon.komoot.io/api/');
  u.searchParams.set('q', q);
  u.searchParams.set('limit', '10');
  u.searchParams.set('lat', '44.783');
  u.searchParams.set('lon', '10.884');

  const res = await fetch(
    u.toString(),
    {
      headers: {
        'User-Agent': 'SOS-Rider-Carpi-Soliera/10.0'
      }
    }
  );

  if (!res.ok) {
    fail('Servizio indirizzi non disponibile', 502);
  }

  const d = await res.json();

  const features = (d.features || [])
    .filter(f => {
      const p = f.properties || {};
      const cc = String(p.countrycode || '').toUpperCase();
      return !cc || cc === 'IT';
    })
    .sort((a, b) => localScore(b) - localScore(a))
    .slice(0, 7);

  return json({ features }, 200, cors);
}

function localScore(f) {
  const p = f.properties || {};

  const txt = [
    p.city,
    p.locality,
    p.district,
    p.county,
    p.state
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  let s = 0;

  if (/carpi/.test(txt)) s += 10;
  if (/soliera/.test(txt)) s += 10;
  if (/limidi|sozzigalli|cortile/.test(txt)) s += 12;
  if (/modena/.test(txt)) s += 5;
  if (/emilia/.test(txt)) s += 2;

  return s;
}

function parsePoint(s) {
  const p = String(s || '')
    .split(',')
    .map(Number);

  if (p.length !== 2) return null;

  const [lon, lat] = p;

  if (!validCoord(lat, lon)) return null;

  return { lat, lon };
}


async function routeData(from,to,service) {
  const a=parsePoint(from),b=parsePoint(to);
  if(!a||!b)fail('Coordinate percorso non valide',400);
  if(!['ebike','moto','auto'].includes(service))fail('Seleziona prima il veicolo',400);
  // V11.3 staging: separate OSM costings, not driving for bicycles.
  // Demo Valhalla provider is for validation only, not guaranteed production SLA.
  const profile=service==='ebike'?'bicycle':service==='moto'?'motorcycle':'auto';
  const base='https://valhalla1.openstreetmap.de/route';
  const payload={locations:[{lat:a.lat,lon:a.lon},{lat:b.lat,lon:b.lon}],
    costing:profile,units:'km',language:'it'};
  const res=await fetch(base,{
    method:'POST',
    headers:{'Content-Type':'application/json','Accept':'application/json',
      'X-Client-Id':'sos-rider-carpi-soliera'},
    body:JSON.stringify(payload),signal:AbortSignal.timeout(9500)
  });
  if(!res.ok)fail('Routing '+service+' temporaneamente non disponibile ('+res.status+')',502);
  const d=await res.json();
  const summary=d?.trip?.summary;
  const km=Number(summary?.length),duration=Number(summary?.time);
  if(!Number.isFinite(km)||km<=0||!Number.isFinite(duration))fail('Percorso '+service+' non calcolabile',422);
  return {
    distanceKm:km,
    durationMin:Math.max(1,Math.round(duration/60)),
    etaTravelMin:travelMinutes(km,service),
    etaSpeedKmh:etaSpeedKmh(service),
    source:'valhalla-'+profile,
    profile
  };
}

async function handleRoute(url, cors) {
  const service =
    ['ebike', 'moto', 'auto'].includes(url.searchParams.get('mode'))
      ? url.searchParams.get('mode')
      : 'ebike';

  return json(
    await routeData(
      url.searchParams.get('from'),
      url.searchParams.get('to'),
      service
    ),
    200,
    cors
  );
}

async function handleQuote(request, env, cors) {
  const p = await request.json().catch(() => fail('JSON non valido'));

  const service = cleanText(p.service, 10);
  const readyTime = cleanText(p.readyTime, 5);

  if (!['ebike', 'moto', 'auto'].includes(service)) {
    fail('Servizio non valido');
  }

  if (!/^\d{2}:\d{2}$/.test(readyTime)) {
    fail('Orario non valido');
  }

  const a = {
    lat: Number(p.pickupLat),
    lon: Number(p.pickupLon)
  };

  const b = {
    lat: Number(p.deliveryLat),
    lon: Number(p.deliveryLon)
  };

  if (!validCoord(a.lat, a.lon) || !validCoord(b.lat, b.lon)) {
    fail('Indirizzi non verificati');
  }

  const route = await routeData(
    a.lon + ',' + a.lat,
    b.lon + ',' + b.lat,
    service
  );

  const weather = env.DB ? await getWeatherState(env,a.lat,a.lon,readyTime) : { adverse: false, fee: 0 };
  const fee = tariffFor(
    route.distanceKm,
    service,
    readyTime,
    weather.adverse
  );

  const availability =
    env.DB
      ? await computeAvailability(env)
      : null;

  const pickupAvailability =
    env.DB
      ? await buildPickupAvailabilityPreview(env, {
          pickupLat: a.lat,
          pickupLon: a.lon,
          service,
          readyTime
        })
      : null;

  return json({
    ok: true,
    quote: {
      ...route,
      ...fee
    },
    availability,
    pickupAvailability
  }, 200, cors);
}


// ---------- V11_BATCH_FEATURE: giri multi-consegna (2 stop) ----------
async function ensureBatchSchema(env) {
  if (batchSchemaReady) return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS request_batches (
    batch_id TEXT PRIMARY KEY,
    submission_id TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL DEFAULT '',
    client_token TEXT NOT NULL,
    requester_name TEXT NOT NULL,
    requester_phone TEXT NOT NULL,
    pickup_address TEXT NOT NULL,
    pickup_lat REAL NOT NULL,
    pickup_lon REAL NOT NULL,
    ready_time TEXT NOT NULL,
    service TEXT NOT NULL,
    total_distance_km REAL NOT NULL DEFAULT 0,
    total_duration_min INTEGER NOT NULL DEFAULT 0,
    base_fee REAL NOT NULL DEFAULT 0,
    extra_stop_fee REAL NOT NULL DEFAULT 3.5,
    late_fee REAL NOT NULL DEFAULT 0,
    weather_fee REAL NOT NULL DEFAULT 0,
    total_fee REAL NOT NULL DEFAULT 0,
    route_order TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'new',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`).run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS request_batch_items (
    batch_id TEXT NOT NULL,
    code TEXT NOT NULL UNIQUE,
    stop_index INTEGER NOT NULL,
    fee_share REAL NOT NULL DEFAULT 0,
    PRIMARY KEY(batch_id, code)
  )`).run();
  const batchCols = await env.DB.prepare('PRAGMA table_info(request_batches)').all();
  const batchNames = new Set((batchCols.results || []).map(x => String(x.name || '')));
  if (!batchNames.has('weather_fee')) {
    await env.DB.prepare('ALTER TABLE request_batches ADD COLUMN weather_fee REAL NOT NULL DEFAULT 0').run();
  }
  await ensureWeatherSchema(env);
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_batch_items_batch_stop ON request_batch_items(batch_id, stop_index)').run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_batches_created ON request_batches(created_at DESC)').run();
  batchSchemaReady = true;
}

function makeBatchId() {
  const d = new Date();
  const day = String(d.getUTCDate()).padStart(2, '0');
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  const rnd = Math.random().toString(36).slice(2, 6).toUpperCase();
  return 'BG-' + mo + day + '-' + rnd;
}

function validateBatchBase(p, { requireContacts = true } = {}) {
  const d = {
    requesterName: cleanText(p.requesterName, 80),
    requesterPhone: cleanPhone(p.requesterPhone),
    pickupAddress: cleanText(p.pickupAddress, 180),
    pickupLat: Number(p.pickupLat),
    pickupLon: Number(p.pickupLon),
    readyTime: cleanText(p.readyTime, 5),
    service: cleanText(p.service, 10)
  };
  if (requireContacts && (!d.requesterName || d.requesterPhone.length < 9)) fail('Dati richiedente incompleti');
  if (!d.pickupAddress || !validCoord(d.pickupLat, d.pickupLon)) fail('Indirizzo ritiro non verificato');
  if (!/^\d{2}:\d{2}$/.test(d.readyTime)) fail('Orario pronto non valido');
  if (!['ebike','moto','auto'].includes(d.service)) fail('Servizio non valido');
  return d;
}

function validateBatchStop(x, index, { requireContacts = true, requireCashAmount = true } = {}) {
  const d = {
    recipientName: cleanText(x?.recipientName, 80),
    recipientPhone: cleanPhone(x?.recipientPhone),
    deliveryAddress: cleanText(x?.deliveryAddress, 180),
    deliveryLat: Number(x?.deliveryLat),
    deliveryLon: Number(x?.deliveryLon),
    payment: cleanText(x?.payment, 10),
    orderTotal: Number(x?.orderTotal) || 0,
    notes: cleanText(x?.notes, 400),
    originalIndex: index
  };
  if (requireContacts && (!d.recipientName || d.recipientPhone.length < 9)) fail('Dati destinatario ' + (index + 1) + ' incompleti');
  if (!d.deliveryAddress || !validCoord(d.deliveryLat, d.deliveryLon)) fail('Indirizzo consegna ' + (index + 1) + ' non verificato');
  if (!['paid','cash','pos'].includes(d.payment)) fail('Pagamento consegna ' + (index + 1) + ' non valido');
  if (requireCashAmount && d.payment === 'cash' && d.orderTotal <= 0) fail('Importo da incassare consegna ' + (index + 1) + ' non valido');
  return d;
}

async function calculateBatchData(env, p, opts = {}) {
  const base = validateBatchBase(p, opts);
  const inputStops = Array.isArray(p.deliveries) ? p.deliveries : [];
  if (inputStops.length !== 2) fail('Il giro multiplo supporta esattamente 2 consegne');
  const stops = inputStops.map((stop, index) => validateBatchStop(stop, index, opts));

  const pickupPoint = base.pickupLon + ',' + base.pickupLat;
  const aPoint = stops[0].deliveryLon + ',' + stops[0].deliveryLat;
  const bPoint = stops[1].deliveryLon + ',' + stops[1].deliveryLat;
  const [pA, pB, aB, bA] = await Promise.all([
    routeData(pickupPoint, aPoint, base.service),
    routeData(pickupPoint, bPoint, base.service),
    routeData(aPoint, bPoint, base.service),
    routeData(bPoint, aPoint, base.service)
  ]);

  const abKm = pA.distanceKm + aB.distanceKm;
  const baKm = pB.distanceKm + bA.distanceKm;
  const useAB = abKm <= baKm;
  const ordered = useAB ? [stops[0], stops[1]] : [stops[1], stops[0]];
  const firstLeg = useAB ? pA : pB;
  const secondLeg = useAB ? aB : bA;
  const totalDistanceKm = firstLeg.distanceKm + secondLeg.distanceKm;
  const totalDurationMin = firstLeg.durationMin + secondLeg.durationMin;
  const weather = await getWeatherState(env,base.pickupLat,base.pickupLon,base.readyTime);
  if (totalDistanceKm > 8) fail('Per giri oltre 8 km serve un preventivo personalizzato: contattaci su WhatsApp.', 422);
  // Due consegne = somma delle tariffe base delle due tratte percorse.
  // Solo meteo e fascia serale sono supplementi, applicati una volta al giro.
  const firstFee = tariffFor(firstLeg.distanceKm, base.service, base.readyTime);
  const secondFee = tariffFor(secondLeg.distanceKm, base.service, base.readyTime);
  const baseFee = firstFee.baseFee + secondFee.baseFee;
  const lateFee = firstFee.lateFee;
  const weatherFee = weather.adverse ? WEATHER_FEE_EUR : 0;
  const extraStopFee = 0; // Campo mantenuto per compatibilità con D1 e client esistenti.
  const totalFee = roundHalf(baseFee + lateFee + weatherFee);

  const singleRoutes = [pA, pB];
  const singleFees = singleRoutes.map(r => tariffFor(r.distanceKm, base.service, base.readyTime).totalFee);
  const weightTotal = Math.max(0.5, singleFees[0] + singleFees[1]);
  let share0 = roundHalf(totalFee * singleFees[0] / weightTotal);
  share0 = Math.max(0.5, Math.min(totalFee - 0.5, share0));
  const share1 = roundHalf(totalFee - share0);
  const sharesByOriginal = [share0, share1];

  const pickupAvailability = await buildPickupAvailabilityPreview(env, {
    pickupLat: base.pickupLat,
    pickupLon: base.pickupLon,
    service: base.service,
    readyTime: base.readyTime
  });
  const activeNow = Number(pickupAvailability?.active) || 0;
  if (pickupAvailability?.enabled && activeNow + 2 > MAX_ACTIVE_ORDERS) {
    pickupAvailability.level = 'red';
    pickupAvailability.title = 'Giro da 2 consegne · capacità momentaneamente piena';
    pickupAvailability.text = 'Per accettare questo giro servono 2 slot liberi. Completa prima la consegna attiva.';
    pickupAvailability.canAcceptNow = false;
  } else if (pickupAvailability) {
    pickupAvailability.canAcceptNow = !!pickupAvailability.enabled;
  }

  const pickupMin = Math.max(1, Number(pickupAvailability?.pickupEtaMin) || 1);
  const firstDeliveryMin = pickupMin + ETA_MODEL.pickupBufferMin + travelMinutes(firstLeg.distanceKm, base.service);
  const secondDeliveryMin = firstDeliveryMin + ETA_MODEL.dropoffBufferMin + travelMinutes(secondLeg.distanceKm, base.service);
  const stopEtaByOriginal = {};
  stopEtaByOriginal[ordered[0].originalIndex] = etaWindow(firstDeliveryMin);
  stopEtaByOriginal[ordered[1].originalIndex] = etaWindow(secondDeliveryMin);

  return {
    base,
    stops,
    ordered,
    routeOrder: ordered.map(x => x.originalIndex),
    firstLeg,
    secondLeg,
    singleRoutes,
    sharesByOriginal,
    totalDistanceKm,
    totalDurationMin,
    baseFee,
    lateFee,
    weatherFee,
    weatherAdverse: weatherFee > 0,
    extraStopFee,
    totalFee,
    pickupAvailability,
    stopEtaByOriginal
  };
}

function batchQuotePublic(x) {
  return {
    batch: true,
    service: x.base.service,
    totalDistanceKm: Math.round(x.totalDistanceKm * 10) / 10,
    totalDurationMin: x.totalDurationMin,
    baseFee: x.baseFee,
    extraStopFee: x.extraStopFee,
    lateFee: x.lateFee,
    weatherFee: x.weatherFee,
    weatherAdverse: x.weatherAdverse,
    totalFee: x.totalFee,
    routeOrder: x.routeOrder,
    pickupAvailability: x.pickupAvailability,
    stops: x.routeOrder.map((originalIndex, pos) => ({
      originalIndex,
      stopIndex: pos + 1,
      recipientName: x.stops[originalIndex].recipientName,
      deliveryAddress: x.stops[originalIndex].deliveryAddress,
      eta: x.stopEtaByOriginal[originalIndex]
    }))
  };
}

async function handleBatchQuote(request, env, cors) {
  await ensureBatchSchema(env);
  const p = await request.json().catch(() => fail('JSON non valido'));
  const x = await calculateBatchData(env, p, { requireContacts: false, requireCashAmount: false });
  return json({ ok: true, quote: batchQuotePublic(x), availability: x.pickupAvailability }, 200, cors);
}

async function loadBatchMetaMap(env) {
  await ensureBatchSchema(env);
  const r = await env.DB.prepare(`SELECT i.code,i.batch_id,i.stop_index,i.fee_share,
    b.total_fee AS batch_total_fee,b.extra_stop_fee,b.weather_fee AS batch_weather_fee,b.total_distance_km,b.route_order,b.status AS batch_status,
    b.pickup_address AS batch_pickup_address,b.pickup_lat AS batch_pickup_lat,b.pickup_lon AS batch_pickup_lon
    FROM request_batch_items i JOIN request_batches b ON b.batch_id=i.batch_id
    WHERE b.created_at >= datetime('now','-30 day')`).all();
  const m = new Map();
  for (const row of (r.results || [])) m.set(row.code, row);
  return m;
}

function attachBatchMeta(obj, meta, size=2) {
  if (!meta) return obj;
  return {
    ...obj,
    batchId: meta.batch_id,
    batchStopIndex: Number(meta.stop_index) || 1,
    batchSize: size,
    batchTotalFee: Number(meta.batch_total_fee) || 0,
    batchExtraStopFee: Number(meta.extra_stop_fee) || 0,
    batchWeatherFee: Number(meta.batch_weather_fee) || 0,
    batchTotalDistanceKm: Number(meta.total_distance_km) || 0,
    batchRouteOrder: meta.route_order || '',
    batchStatus: meta.batch_status || 'new',
    batchPickupAddress: meta.batch_pickup_address || obj.pickupAddress,
    batchPickupLat: Number(meta.batch_pickup_lat),
    batchPickupLon: Number(meta.batch_pickup_lon)
  };
}

async function createBatchRequest(request, env, ctx, cors) {
  await ensureBatchSchema(env);
  const p = await request.json().catch(() => fail('JSON non valido'));
  if (p.hp || p.websiteUrl) fail('Richiesta non valida');
  const submissionId = cleanText(p.submissionId, 80);
  if (!/^[A-Za-z0-9_-]{10,80}$/.test(submissionId)) fail('Identificativo invio non valido');

  const auth = await requireAuth(request, env, true);
  if (auth?.profile?.role === 'rider') fail('L’account Rider non può creare richieste cliente', 403);
  const userId = auth?.profile?.role === 'client' ? auth.user.id : '';

  const existing = await env.DB.prepare('SELECT * FROM request_batches WHERE submission_id=?').bind(submissionId).first();
  if (existing) {
    if (userId && existing.user_id !== userId) fail('Identificativo invio già utilizzato', 409);
    return json({ ok: true, idempotent: true, ...(await getBatchPayload(env, existing.batch_id, false)) }, 200, cors);
  }

  const availability = await computeAvailability(env);
  if (availability.mode === 'offline' || availability.mode === 'full') fail('Rider non disponibile: OFF o limite di 3 consegne raggiunto.', 409);
  const x = await calculateBatchData(env, p);
  if (Number.isFinite(Number(p.quotedTotal)) && Math.abs(Number(p.quotedTotal)-x.totalFee)>0.001) {
    fail('Preventivo giro aggiornato: il locale deve accettare il nuovo prezzo',409);
  }
  const batchId = makeBatchId();
  const clientToken = token();
  const codes = [makeCode(), makeCode()];
  if (codes[0] === codes[1]) codes[1] = makeCode();
  const now = new Date().toISOString();

  const stopIndexByOriginal = {};
  x.routeOrder.forEach((originalIndex, i) => { stopIndexByOriginal[originalIndex] = i + 1; });

  const statements = [];
  statements.push(env.DB.prepare(`INSERT INTO request_batches(
    batch_id,submission_id,user_id,client_token,requester_name,requester_phone,pickup_address,pickup_lat,pickup_lon,
    ready_time,service,total_distance_km,total_duration_min,base_fee,extra_stop_fee,late_fee,weather_fee,total_fee,route_order,status,created_at,updated_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(
    batchId,submissionId,userId,clientToken,x.base.requesterName,x.base.requesterPhone,x.base.pickupAddress,x.base.pickupLat,x.base.pickupLon,
    x.base.readyTime,x.base.service,x.totalDistanceKm,x.totalDurationMin,x.baseFee,x.extraStopFee,x.lateFee,x.weatherFee,x.totalFee,
    x.routeOrder.join(','),'new',now,now
  ));

  for (let originalIndex = 0; originalIndex < 2; originalIndex++) {
    const s = x.stops[originalIndex];
    const direct = x.singleRoutes[originalIndex];
    const share = x.sharesByOriginal[originalIndex];
    statements.push(env.DB.prepare(`INSERT INTO requests(
      code,client_token,submission_id,user_id,created_at,updated_at,status,requester_name,requester_phone,pickup_address,pickup_lat,pickup_lon,
      ready_time,recipient_name,recipient_phone,delivery_address,delivery_lat,delivery_lon,service,payment,order_total,notes,
      distance_km,duration_min,route_source,base_fee,late_fee,weather_fee,total_fee,micro_delivery,rejection_reason
    ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(
      codes[originalIndex],clientToken,submissionId + '_' + (originalIndex + 1),userId,now,now,'new',x.base.requesterName,x.base.requesterPhone,
      x.base.pickupAddress,x.base.pickupLat,x.base.pickupLon,x.base.readyTime,s.recipientName,s.recipientPhone,s.deliveryAddress,s.deliveryLat,s.deliveryLon,
      x.base.service,s.payment,s.orderTotal,s.notes,direct.distanceKm,direct.durationMin,direct.source,share,0,0,share,
      (x.base.service === 'ebike' && direct.distanceKm <= 1) ? 1 : 0,''
    ));
    statements.push(env.DB.prepare('INSERT INTO request_batch_items(batch_id,code,stop_index,fee_share) VALUES(?,?,?,?)').bind(
      batchId,codes[originalIndex],stopIndexByOriginal[originalIndex],share
    ));
    statements.push(env.DB.prepare('INSERT OR IGNORE INTO request_sources(code,channel,external_id,created_at) VALUES(?,?,?,?)').bind(
      codes[originalIndex],'app-batch',submissionId,now
    ));
  }
  await env.DB.batch(statements);

  if (auth?.profile?.role === 'client') {
    await env.DB.prepare('UPDATE profiles SET display_name=?,phone=?,pickup_address=?,pickup_lat=?,pickup_lon=?,updated_at=? WHERE user_id=?').bind(
      x.base.requesterName,x.base.requesterPhone,x.base.pickupAddress,x.base.pickupLat,x.base.pickupLon,now,auth.user.id
    ).run();
  }
  if (userId) for(const stop of x.stops) await rememberRecipientAfterOrder(env,userId,stop);
  for (const code of codes) await safeLogEvent(env, code, 'request_created', '', 'new', 'app-batch', { batchId, batchSize: 2 });

  const notify = async () => { await Promise.allSettled([sendPushToAll(env)]); };
  if (ctx?.waitUntil) ctx.waitUntil(notify()); else notify().catch(() => {});
  return json({ ok: true, ...(await getBatchPayload(env, batchId, false)) }, 201, cors);
}

async function getBatchRows(env, batchId) {
  await ensureBatchSchema(env);
  const batch = await env.DB.prepare('SELECT * FROM request_batches WHERE batch_id=?').bind(batchId).first();
  if (!batch) return { batch: null, rows: [] };
  const q = await env.DB.prepare(`SELECT r.*,i.stop_index,i.fee_share FROM request_batch_items i
    JOIN requests r ON r.code=i.code WHERE i.batch_id=? ORDER BY i.stop_index ASC`).bind(batchId).all();
  return { batch, rows: q.results || [] };
}

function deriveBatchStatus(rows) {
  if (!rows.length) return 'new';
  if (rows.every(r => r.status === 'delivered')) return 'delivered';
  if (rows.every(r => ['rejected','cancelled'].includes(r.status))) return rows.some(r => r.status === 'rejected') ? 'rejected' : 'cancelled';
  if (rows.some(r => ['picked','arrived','delivered'].includes(r.status))) return 'picked';
  if (rows.some(r => r.status === 'accepted')) return 'accepted';
  return 'new';
}

async function syncBatchStatus(env, batchId) {
  if (!batchId) return;
  const x = await getBatchRows(env, batchId);
  if (!x.batch) return;
  const status = deriveBatchStatus(x.rows);
  await env.DB.prepare('UPDATE request_batches SET status=?,updated_at=? WHERE batch_id=?').bind(status,new Date().toISOString(),batchId).run();
}

async function syncBatchStatusForCode(env, code) {
  await ensureBatchSchema(env);
  const item = await env.DB.prepare('SELECT batch_id FROM request_batch_items WHERE code=?').bind(code).first();
  if (item?.batch_id) await syncBatchStatus(env, item.batch_id);
}

async function getBatchPayload(env, batchId, safe=true) {
  const x = await getBatchRows(env, batchId);
  if (!x.batch) fail('Giro non trovato', 404);
  const etaState = await buildEtaState(env);
  const status = deriveBatchStatus(x.rows);
  const deliveredCount = x.rows.filter(r => r.status === 'delivered').length;
  const items = x.rows.map(r => ({
    ...(safe ? rowClientSafe(r) : rowPublic(r)),
    batchId,
    batchStopIndex: Number(r.stop_index),
    batchSize: x.rows.length,
    batchTotalFee: Number(x.batch.total_fee) || 0,
    batchExtraStopFee: Number(x.batch.extra_stop_fee) || 0,
    batchTotalDistanceKm: Number(x.batch.total_distance_km) || 0,
    batchPickupAddress: x.batch.pickup_address || r.pickup_address,
    batchPickupLat: Number(x.batch.pickup_lat),
    batchPickupLon: Number(x.batch.pickup_lon),
    eta: etaState.etaByCode[r.code] || null
  }));
  return {
    batch: {
      batchId,
      status,
      createdAt: x.batch.created_at,
      updatedAt: x.batch.updated_at,
      requesterName: x.batch.requester_name,
      pickupAddress: x.batch.pickup_address,
      readyTime: x.batch.ready_time,
      service: x.batch.service,
      totalDistanceKm: Number(x.batch.total_distance_km) || 0,
      totalDurationMin: Number(x.batch.total_duration_min) || 0,
      baseFee: Number(x.batch.base_fee) || 0,
      extraStopFee: Number(x.batch.extra_stop_fee) || 0,
      lateFee: Number(x.batch.late_fee) || 0,
      weatherFee: Number(x.batch.weather_fee) || 0,
      weatherAdverse: Number(x.batch.weather_fee) > 0,
      totalFee: Number(x.batch.total_fee) || 0,
      deliveredCount,
      totalStops: items.length,
      items
    },
    clientToken: x.batch.client_token,
    availability: etaState.availability
  };
}

async function getGuestBatch(batchId, url, env, cors) {
  await ensureBatchSchema(env);
  const t = String(url.searchParams.get('token') || '');
  const row = await env.DB.prepare('SELECT client_token FROM request_batches WHERE batch_id=?').bind(batchId).first();
  if (!row) fail('Giro non trovato', 404);
  if (!t || t !== row.client_token) fail('Token giro non valido', 403);
  const data = await getBatchPayload(env, batchId, true);
  const grouped = await Promise.all((data.batch?.items || []).map(async item =>
    (await publicRequestTimeline(env, item.code)).map(event => ({ ...event, stopIndex: item.batchStopIndex }))
  ));
  const events = grouped.flat().sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  return json({ ok: true, ...data, events }, 200, cors);
}

async function updateRiderBatch(batchId, request, env, cors, ctx) {
  await ensureBatchSchema(env);
  const p = await request.json().catch(() => fail('JSON non valido'));
  const status = cleanText(p.status, 20);
  if (!['accepted','picked','rejected','cancelled'].includes(status)) fail('Stato giro non valido');
  const x = await getBatchRows(env, batchId);
  if (!x.batch) fail('Giro non trovato', 404);
  const rows = x.rows;
  const now = new Date().toISOString();

  if (status === 'accepted') {
    if (!rows.every(r => r.status === 'new')) fail('Il giro non è più completamente in attesa', 409);
    const codes = new Set(rows.map(r => r.code));
    const q = await env.DB.prepare("SELECT code FROM requests WHERE status IN ('accepted','picked','arrived')").all();
    const activeOther = (q.results || []).filter(r => !codes.has(r.code)).length;
    if (activeOther + rows.length > MAX_ACTIVE_ORDERS) fail('Limite sicurezza: il giro richiede 2 slot liberi.', 409);
    // Group reservation is atomic: both slots are taken or none.
    const applied=await env.DB.prepare(
      "UPDATE requests SET status='accepted',updated_at=? WHERE code IN (?,?) AND status='new' AND (SELECT COUNT(*) FROM requests WHERE status IN ('accepted','picked','arrived')) <= ?"
    ).bind(now,rows[0].code,rows[1].code,MAX_ACTIVE_ORDERS-rows.length).run();
    if(Number(applied.meta?.changes)!==rows.length)fail('Spazio non disponibile per il giro: nessun ordine accettato',409);
  } else if (status === 'picked') {
    if (!rows.every(r => ['accepted','picked'].includes(r.status))) fail('Accetta prima il giro completo', 409);
    await env.DB.batch(rows.map(r => env.DB.prepare("UPDATE requests SET status='picked',updated_at=? WHERE code=? AND status='accepted'").bind(now,r.code)));
  } else if (status === 'rejected') {
    await env.DB.batch(rows.filter(r => r.status === 'new').map(r => env.DB.prepare("UPDATE requests SET status='rejected',rejection_reason='Giro non accettato',updated_at=? WHERE code=?").bind(now,r.code)));
  } else if (status === 'cancelled') {
    await env.DB.batch(rows.filter(r => !['delivered','rejected','cancelled'].includes(r.status)).map(r => env.DB.prepare("UPDATE requests SET status='cancelled',updated_at=? WHERE code=?").bind(now,r.code)));
  }
  await syncBatchStatus(env, batchId);
  for (const r of rows) await safeLogEvent(env, r.code, 'batch_status_changed', r.status, status, 'rider', { batchId });
  if(ctx?.waitUntil)ctx.waitUntil(Promise.allSettled(rows.filter(r=>r.status!==status).map(r=>sendClientStatusPush(env,r.code,status))));
  return json({ ok: true, ...(await getBatchPayload(env, batchId, false)) }, 200, cors);
}

// ---------- Disponibilità + ETA automatici ----------

function etaSpeedKmh(service) {
  if (service === 'moto') return ETA_MODEL.motoKmh;
  if (service === 'auto') return ETA_MODEL.autoKmh;
  return ETA_MODEL.ebikeKmh;
}

function travelMinutes(km, service = 'ebike') {
  km = Math.max(0, Number(km) || 0);
  if (!km) return 1;
  return Math.max(
    1,
    Math.ceil((km / etaSpeedKmh(service)) * 60 + ETA_MODEL.legBufferMin)
  );
}

function haversineKm(lat1, lon1, lat2, lon2) {
  lat1 = Number(lat1); lon1 = Number(lon1);
  lat2 = Number(lat2); lon2 = Number(lon2);
  if (![lat1, lon1, lat2, lon2].every(Number.isFinite)) return 0;
  const toRad = d => d * Math.PI / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function estimatedRoadKm(aLat, aLon, bLat, bLon) {
  return haversineKm(aLat, aLon, bLat, bLon) * ETA_MODEL.roadFactor;
}

function isoPlusMinutes(min) {
  return new Date(Date.now() + Math.max(0, Number(min) || 0) * 60000).toISOString();
}

function etaWindow(min) {
  min = Math.max(0, Math.ceil(Number(min) || 0));
  return {
    min,
    at: isoPlusMinutes(min),
    windowStart: isoPlusMinutes(min),
    windowEnd: isoPlusMinutes(min + ETA_MODEL.windowMin)
  };
}

function etaPayload({ queuePosition, stage, pickupMin = null, deliveryMin = null, previewPickupMin = null, service = 'ebike' }) {
  const out = {
    automatic: true,
    model: 'distance-speed-queue-v1',
    queuePosition: queuePosition || null,
    stage,
    speedKmh: etaSpeedKmh(service),
    updatedAt: new Date().toISOString()
  };
  if (pickupMin != null) out.pickup = etaWindow(pickupMin);
  if (deliveryMin != null) out.delivery = etaWindow(deliveryMin);
  if (previewPickupMin != null) out.previewPickup = etaWindow(previewPickupMin);
  return out;
}

async function ensurePresence(env) {
  const row = await env.DB
    .prepare('SELECT * FROM rider_presence WHERE id=1')
    .first();

  if (row) return row;

  const now = new Date().toISOString();

  await env.DB.prepare(
    'INSERT INTO rider_presence(id,enabled,eta_per_job,updated_at) VALUES(1,0,5,?)'
  ).bind(now).run();

  return env.DB
    .prepare('SELECT * FROM rider_presence WHERE id=1')
    .first();
}

async function buildEtaState(env) {
  const p = await ensurePresence(env);
  const enabled = Number(p.enabled) === 1;
  const firstPickupEtaMin = Math.max(5, Math.min(60, Number(p.eta_per_job) || 5));
  const liveLocation = await getRiderLocation(env);
  await ensureBatchSchema(env);
  const batchMap = await loadBatchMetaMap(env);

  const q = await env.DB.prepare("SELECT * FROM requests WHERE status IN ('new','accepted','picked','arrived') ORDER BY created_at ASC").all();
  const rows = (q.results || []).map(r => ({ ...r, _batch: batchMap.get(r.code) || null }));
  const pendingRows = rows.filter(r => r.status === 'new');
  const activeRows = rows.filter(r => ['accepted','picked','arrived'].includes(r.status));

  const etaByCode = {};
  const decisionByCode = {};
  let cursorMin = 0;
  let lastPoint = null;
  let queuePosition = 1;

  const unitsFrom = list => {
    const map = new Map();
    for (const r of list) {
      const key = r._batch?.batch_id ? 'B:' + r._batch.batch_id : 'R:' + r.code;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(r);
    }
    return [...map.values()].map(unit => unit.sort((a,b) => {
      const ai = Number(a._batch?.stop_index) || 1, bi = Number(b._batch?.stop_index) || 1;
      return ai - bi;
    }));
  };

  const activeUnits = unitsFrom(activeRows).sort((a,b) => {
    const am = a.some(r => ['picked','arrived'].includes(r.status)) ? 0 : 1;
    const bm = b.some(r => ['picked','arrived'].includes(r.status)) ? 0 : 1;
    if (am !== bm) return am - bm;
    return String(a[0].updated_at || a[0].created_at).localeCompare(String(b[0].updated_at || b[0].created_at));
  });

  for (const unit of activeUnits) {
    const isBatch = !!unit[0]._batch?.batch_id;
    if (!isBatch) {
      const r = unit[0];
      if (r.status === 'picked' || r.status === 'arrived') {
        let deliveryMin = cursorMin;
        if (r.status !== 'arrived') {
          if (cursorMin === 0 && liveLocation?.fresh) {
            deliveryMin += travelMinutes(estimatedRoadKm(liveLocation.lat, liveLocation.lon, Number(r.delivery_lat), Number(r.delivery_lon)), r.service);
          } else if (lastPoint && validCoord(lastPoint.lat,lastPoint.lon)) {
            deliveryMin += travelMinutes(estimatedRoadKm(lastPoint.lat,lastPoint.lon, Number(r.delivery_lat), Number(r.delivery_lon)), r.service);
          } else {
            const totalTrip = travelMinutes(r.distance_km, r.service);
            const stageStarted = Date.parse(r.updated_at || '') || Date.now();
            const elapsedMin = Math.max(0, (Date.now() - stageStarted) / 60000);
            deliveryMin += Math.max(1, Math.ceil(totalTrip - elapsedMin));
          }
        }
        etaByCode[r.code] = etaPayload({ queuePosition, stage:r.status==='arrived'?'arrived':'in_delivery', pickupMin:0, deliveryMin, service:r.service });
        cursorMin = deliveryMin + ETA_MODEL.dropoffBufferMin;
        lastPoint = { lat:Number(r.delivery_lat), lon:Number(r.delivery_lon) };
      } else {
        let pickupMin = cursorMin;
        if (lastPoint && validCoord(lastPoint.lat,lastPoint.lon)) pickupMin += travelMinutes(estimatedRoadKm(lastPoint.lat,lastPoint.lon,Number(r.pickup_lat),Number(r.pickup_lon)),r.service);
        else if (cursorMin === 0 && liveLocation?.fresh) pickupMin += travelMinutes(estimatedRoadKm(liveLocation.lat,liveLocation.lon,Number(r.pickup_lat),Number(r.pickup_lon)),r.service);
        else pickupMin += firstPickupEtaMin;
        const deliveryMin = pickupMin + ETA_MODEL.pickupBufferMin + travelMinutes(r.distance_km,r.service);
        etaByCode[r.code] = etaPayload({ queuePosition, stage:queuePosition===1?'to_pickup':'queued', pickupMin, deliveryMin, service:r.service });
        cursorMin = deliveryMin + ETA_MODEL.dropoffBufferMin;
        lastPoint = { lat:Number(r.delivery_lat), lon:Number(r.delivery_lon) };
      }
      queuePosition++;
      continue;
    }

    const service = unit[0].service;
    const allAccepted = unit.every(r => r.status === 'accepted');
    let pickupMin = null;
    let point = lastPoint;
    if (allAccepted) {
      pickupMin = cursorMin;
      const pLat = Number(unit[0]._batch.batch_pickup_lat), pLon = Number(unit[0]._batch.batch_pickup_lon);
      if (point && validCoord(point.lat,point.lon)) pickupMin += travelMinutes(estimatedRoadKm(point.lat,point.lon,pLat,pLon),service);
      else if (cursorMin === 0 && liveLocation?.fresh) pickupMin += travelMinutes(estimatedRoadKm(liveLocation.lat,liveLocation.lon,pLat,pLon),service);
      else pickupMin += firstPickupEtaMin;
      cursorMin = pickupMin + ETA_MODEL.pickupBufferMin;
      point = { lat:pLat, lon:pLon };
    } else if (cursorMin === 0 && liveLocation?.fresh) {
      point = { lat:liveLocation.lat, lon:liveLocation.lon };
    }

    for (const r of unit) {
      let deliveryMin = cursorMin;
      if (r.status !== 'arrived') {
        if (point && validCoord(point.lat,point.lon)) deliveryMin += travelMinutes(estimatedRoadKm(point.lat,point.lon,Number(r.delivery_lat),Number(r.delivery_lon)),service);
        else deliveryMin += travelMinutes(r.distance_km,service);
      }
      etaByCode[r.code] = etaPayload({
        queuePosition,
        stage: allAccepted ? (queuePosition===1?'to_pickup':'queued') : (r.status==='arrived'?'arrived':'in_delivery'),
        pickupMin: allAccepted ? pickupMin : 0,
        deliveryMin,
        service
      });
      cursorMin = deliveryMin + ETA_MODEL.dropoffBufferMin;
      point = { lat:Number(r.delivery_lat), lon:Number(r.delivery_lon) };
      lastPoint = point;
      queuePosition++;
    }
  }

  const active = activeRows.length;
  const carryingFood = activeRows.some(r => r.status === 'picked');
  const pendingUnits = unitsFrom(pendingRows);
  for (const unit of pendingUnits) {
    const first = unit[0];
    const requestedSlots = unit.length;
    let previewPickupMin = cursorMin;
    let transferKm = null;
    const pLat = Number(first._batch?.batch_pickup_lat ?? first.pickup_lat);
    const pLon = Number(first._batch?.batch_pickup_lon ?? first.pickup_lon);
    if (lastPoint && validCoord(lastPoint.lat,lastPoint.lon)) {
      transferKm = estimatedRoadKm(lastPoint.lat,lastPoint.lon,pLat,pLon);
      previewPickupMin += travelMinutes(transferKm,first.service);
    } else if (liveLocation?.fresh) {
      transferKm = estimatedRoadKm(liveLocation.lat,liveLocation.lon,pLat,pLon);
      previewPickupMin += travelMinutes(transferKm,first.service);
    } else previewPickupMin += firstPickupEtaMin;

    for (const r of unit) {
      etaByCode[r.code] = etaPayload({ queuePosition:null, stage:'pending', previewPickupMin, service:r.service });
      decisionByCode[r.code] = buildDispatchDecision(r, { activeCount:active, requestedSlots, pickupMin:previewPickupMin, transferKm, liveLocation, carryingFood });
    }
  }

  const pending = pendingRows.length;
  const nextFreeMin = active ? Math.max(1,Math.ceil(cursorMin)) : 0;
  const publicLocation = liveLocation ? { fresh:!!liveLocation.fresh, ageSec:liveLocation.ageSec, capturedAt:liveLocation.capturedAt, accuracyM:liveLocation.accuracyM } : null;
  const availability = !enabled ? {
    mode:'offline',enabled:false,pending,active,firstPickupEtaMin,etaMin:null,nextAvailableAt:null,availableEtaMin:5,availableEtaMax:10,location:publicLocation,
    etaModel:{automatic:true,ebikeKmh:ETA_MODEL.ebikeKmh,windowMin:ETA_MODEL.windowMin},updatedAt:p.updated_at
  } : active >= MAX_ACTIVE_ORDERS ? {
    mode:'full',enabled:true,pending,active,firstPickupEtaMin,
    etaMin:nextFreeMin,nextAvailableAt:isoPlusMinutes(nextFreeMin),availableEtaMin:5,availableEtaMax:10,location:publicLocation,
    etaModel:{automatic:true,ebikeKmh:ETA_MODEL.ebikeKmh,windowMin:ETA_MODEL.windowMin},updatedAt:p.updated_at
  } : active ? {
    mode:'busy',enabled:true,pending,active,firstPickupEtaMin,etaMin:nextFreeMin,nextAvailableAt:isoPlusMinutes(nextFreeMin),availableEtaMin:5,availableEtaMax:10,location:publicLocation,
    etaModel:{automatic:true,ebikeKmh:ETA_MODEL.ebikeKmh,windowMin:ETA_MODEL.windowMin},updatedAt:p.updated_at
  } : {
    mode:'available',enabled:true,pending,active:0,firstPickupEtaMin,etaMin:0,nextAvailableAt:new Date().toISOString(),availableEtaMin:5,availableEtaMax:10,location:publicLocation,
    etaModel:{automatic:true,ebikeKmh:ETA_MODEL.ebikeKmh,windowMin:ETA_MODEL.windowMin},updatedAt:p.updated_at
  };
  return { availability, etaByCode, decisionByCode, liveLocation, queueContext:{active,pending,cursorMin:Math.max(0,Math.ceil(cursorMin)),lastPoint,carryingFood} };
}

async function computeAvailability(env) {
  return (await buildEtaState(env)).availability;
}

// Link permanenti dei locali: token casuali, nessun account cliente e nessun
// dettaglio sulle consegne altrui o sulle coordinate esatte del rider.
let partnerPagesSchemaReady = false;
async function ensurePartnerPagesSchema(env) {
  if (partnerPagesSchemaReady) return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS partner_pages (
    token TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    pickup_address TEXT NOT NULL,
    pickup_lat REAL NOT NULL,
    pickup_lon REAL NOT NULL,
    created_at TEXT NOT NULL
  )`).run();
  partnerPagesSchemaReady = true;
}

async function createPartnerPage(request, env, cors) {
  const p = await request.json().catch(() => fail('Dati locale non validi'));
  const name = cleanText(p.name, 80);
  const address = cleanText(p.pickupAddress, 180);
  const lat = Number(p.pickupLat), lon = Number(p.pickupLon);
  if (name.length < 2 || !address || !validCoord(lat, lon)) {
    fail('Indica nome e indirizzo verificato del locale');
  }
  await ensurePartnerPagesSchema(env);
  const key = token();
  const createdAt = new Date().toISOString();
  await env.DB.prepare('INSERT INTO partner_pages(token,name,pickup_address,pickup_lat,pickup_lon,created_at) VALUES(?,?,?,?,?,?)')
    .bind(key,name,address,lat,lon,createdAt).run();
  return json({ ok:true, partner:{ token:key, name, pickupAddress:address, createdAt } }, 201, cors);
}

async function listPartnerPages(env, cors) {
  await ensurePartnerPagesSchema(env);
  const rows = await env.DB.prepare('SELECT token,name,pickup_address,created_at FROM partner_pages ORDER BY created_at DESC LIMIT 100').all();
  return json({ ok:true, partners:(rows.results || []).map(p => ({
    token:p.token, name:p.name, pickupAddress:p.pickup_address, createdAt:p.created_at
  })) }, 200, cors);
}

async function revokePartnerPage(key, env, cors) {
  await ensurePartnerPagesSchema(env);
  const deleted = await env.DB.prepare('DELETE FROM partner_pages WHERE token=?').bind(key).run();
  if (!Number(deleted.meta?.changes)) fail('Link non trovato',404);
  return json({ok:true,revoked:true},200,cors);
}

async function getPartnerPage(key, url, env, cors) {
  await ensurePartnerPagesSchema(env);
  const row = await env.DB.prepare('SELECT name,pickup_address,pickup_lat,pickup_lon FROM partner_pages WHERE token=?').bind(key).first();
  if (!row) fail('Link partner non trovato',404);
  const service = ['ebike','moto','auto'].includes(url.searchParams.get('service'))
    ? url.searchParams.get('service') : 'ebike';
  const pickupAvailability = await buildPickupAvailabilityPreview(env,{
    pickupLat:Number(row.pickup_lat), pickupLon:Number(row.pickup_lon),
    service, readyTime:''
  });
  // Non esporre la distanza precisa rider-locale: il pubblico vede solo ETA.
  const { transferKm, ...safeAvailability } = pickupAvailability;
  return json({ ok:true, partner:{ name:row.name, pickupAddress:row.pickup_address },
    service, availability:safeAvailability }, 200, cors);
}

async function buildPickupAvailabilityPreview(env, input) {
  const state = await buildEtaState(env);
  const a = state.availability;
  const ctx = state.queueContext;
  const pickupLat = Number(input.pickupLat);
  const pickupLon = Number(input.pickupLon);
  const service = ['ebike','moto','auto'].includes(input.service) ? input.service : 'ebike';

  if (!validCoord(pickupLat, pickupLon)) {
    return {
      mode: 'unknown',
      enabled: !!a?.enabled,
      canSubmit: !!a?.enabled,
      level: 'yellow',
      title: 'Disponibilità da verificare',
      text: 'Indirizzo di ritiro non verificato.',
      active: Number(ctx.active) || 0
    };
  }

  if (!a?.enabled) {
    return {
      mode: 'offline',
      enabled: false,
      manualOffline: true,
      canSubmit: false,
      level: 'red',
      title: 'Rider non disponibile',
      text: 'Marcello ha impostato manualmente il servizio come non disponibile.',
      active: Number(ctx.active) || 0,
      pending: Number(ctx.pending) || 0,
      pickupEta: null,
      pickupEtaMin: null,
      queueAhead: Number(ctx.active) || 0,
      locationFresh: !!state.liveLocation?.fresh,
      updatedAt: a?.updatedAt || new Date().toISOString()
    };
  }

  if (a?.mode === 'full') {
    // Stima prudente di quando si potrà raggiungere il locale dopo la coda;
    // NON autorizza a prenotare uno slot già occupato.
    let tentativeMin = Math.max(0, Number(ctx.cursorMin) || 0);
    if (ctx.lastPoint && validCoord(ctx.lastPoint.lat, ctx.lastPoint.lon)) {
      tentativeMin += travelMinutes(estimatedRoadKm(ctx.lastPoint.lat, ctx.lastPoint.lon,pickupLat,pickupLon),service);
    } else if (state.liveLocation?.fresh) {
      tentativeMin += travelMinutes(estimatedRoadKm(state.liveLocation.lat,state.liveLocation.lon,pickupLat,pickupLon),service);
    } else tentativeMin += Math.max(5,Number(a?.firstPickupEtaMin)||5);
    return {mode:'full',enabled:true,canSubmit:false,level:'red',
      title:'Rider al completo',text:'3 consegne attive: nessuna nuova richiesta fino a quando si libera un posto.',
      active:Number(ctx.active)||3,pending:Number(ctx.pending)||0,queueAhead:Number(ctx.active)||3,
      pickupEta:null,pickupEtaMin:null,tentativePickupEta:etaWindow(tentativeMin),locationFresh:!!state.liveLocation?.fresh,
      updatedAt:new Date().toISOString()};
  }

  let pickupMin = Math.max(0, Number(ctx.cursorMin) || 0);
  let transferKm = null;

  if (ctx.lastPoint && validCoord(ctx.lastPoint.lat, ctx.lastPoint.lon)) {
    transferKm = estimatedRoadKm(
      ctx.lastPoint.lat,
      ctx.lastPoint.lon,
      pickupLat,
      pickupLon
    );
    pickupMin += travelMinutes(transferKm, service);
  } else if (state.liveLocation?.fresh && validCoord(state.liveLocation.lat, state.liveLocation.lon)) {
    transferKm = estimatedRoadKm(
      state.liveLocation.lat,
      state.liveLocation.lon,
      pickupLat,
      pickupLon
    );
    pickupMin += travelMinutes(transferKm, service);
  } else {
    pickupMin += Math.max(5, Number(a?.firstPickupEtaMin) || 5);
  }

  pickupMin = Math.max(1, Math.ceil(pickupMin));
  const active = Number(ctx.active) || 0;
  const readyInMin = minutesUntilReadyLocal(input.readyTime);
  const lateByMin = Math.max(0, pickupMin - readyInMin);

  let level = active > 0 ? 'yellow' : 'green';
  let title = active > 0
    ? `Rider impegnato · ${active} consegna${active === 1 ? '' : 'e'} prima della tua`
    : 'Rider disponibile';

  let text = active > 0
    ? 'ETA calcolato completando prima le consegne già prese in carico.'
    : 'ETA calcolato dalla posizione attuale del rider.';

  if (lateByMin > 12) {
    level = 'red';
    text = 'L’arrivo stimato è sensibilmente successivo all’orario in cui l’ordine sarà pronto.';
  } else if (lateByMin > 5) {
    level = 'yellow';
    text = 'L’arrivo stimato potrebbe essere qualche minuto dopo l’orario pronto.';
  } else if (readyInMin > pickupMin) {
    text = active > 0
      ? 'La coda attuale è compatibile con l’orario di preparazione.'
      : 'Arrivo previsto in linea con l’orario di preparazione.';
  }

  return {
    mode: active > 0 ? 'busy' : 'available',
    enabled: true,
    manualOffline: false,
    canSubmit: true,
    level,
    title,
    text,
    active,
    pending: Number(ctx.pending) || 0,
    queueAhead: active,
    pickupEta: etaWindow(pickupMin),
    pickupEtaMin: pickupMin,
    readyInMin,
    lateByMin,
    transferKm: transferKm == null ? null : Math.round(transferKm * 10) / 10,
    locationFresh: !!state.liveLocation?.fresh,
    updatedAt: new Date().toISOString()
  };
}

function attachEta(row, etaByCode, safe = false) {
  const base = safe ? rowClientSafe(row) : rowPublic(row);
  return {
    ...base,
    eta: etaByCode?.[row.code] || null
  };
}

async function updateAvailability(request, env, cors) {
  const p = await request.json().catch(() => fail('JSON non valido'));
  const enabled = !!p.enabled;

  // This value is now ONLY the anchor for the very first pickup when the app
  // does not know Marcello's live position. Queue legs are calculated automatically.
  const eta = Math.max(
    5,
    Math.min(
      60,
      Number(p.etaPerJob) || 5
    )
  );

  await ensurePresence(env);

  await env.DB.prepare(
    'UPDATE rider_presence SET enabled=?,eta_per_job=?,updated_at=? WHERE id=1'
  ).bind(
    enabled ? 1 : 0,
    eta,
    new Date().toISOString()
  ).run();

  return json({
    ok: true,
    availability: await computeAvailability(env)
  }, 200, cors);
}


const RIDER_LOCATION_MAX_AGE_SEC = 90;
const MAX_ACTIVE_ORDERS = 3;


/* SOS Rider native location: OwnTracks iOS app HTTP output */
async function handleOwnTracks(request, env) {
  const expectedUser = String(env.TRACKER_BASIC_USER || '');
  const expectedPass = String(env.TRACKER_BASIC_PASSWORD || '');
  if (!expectedUser || expectedPass.length < 20) fail('Tracker non configurato', 503);
  const header = String(request.headers.get('Authorization') || '');
  const token = header.match(/^Basic\s+(.+)$/i);
  if (!token) fail('Autenticazione tracker richiesta', 401);
  let credential = '';
  try { credential = atob(token[1]); } catch { fail('Credenziali tracker non valide', 401); }
  if (credential !== expectedUser + ':' + expectedPass) fail('Credenziali tracker non valide', 403);
  const body = await request.text();
  if (!body.trim()) return new Response('[]', {status:200,headers:{'Content-Type':'application/json'}});
  if (body.length > 5000) fail('Payload tracker eccessivo', 413);
  let p;
  try { p = JSON.parse(body); } catch { fail('GPS JSON non valido', 400); }
  if (p?._type !== 'location') return new Response('[]', {status:200,headers:{'Content-Type':'application/json'}});
  const lat=Number(p.lat), lon=Number(p.lon), accuracy=Number(p.acc);
  if (!validCoord(lat,lon)) fail('Coordinate non valide',400);
  if (Number.isFinite(accuracy) && accuracy > 250) return new Response('[]', {status:200,headers:{'Content-Type':'application/json'}});
  const tst=Number(p.tst);
  const captured=Number.isFinite(tst) ? new Date(tst*1000) : new Date();
  if (Math.abs(Date.now()-captured.getTime()) > 10*60*1000) {
    // Dati arretrati durante assenza di rete: non sovrascrivere il live.
    return new Response('[]', {status:200,headers:{'Content-Type':'application/json'}});
  }
  const prior=await getRiderLocation(env);
  if (prior && Date.parse(prior.capturedAt)>captured.getTime()) return new Response('[]',{status:200,headers:{'Content-Type':'application/json'}});
  const now=new Date().toISOString();
  await env.DB.prepare(`INSERT INTO rider_location(id,lat,lon,accuracy_m,speed_mps,heading_deg,source,captured_at,updated_at)
    VALUES(1,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
    lat=excluded.lat,lon=excluded.lon,accuracy_m=excluded.accuracy_m,
    speed_mps=excluded.speed_mps,heading_deg=excluded.heading_deg,source=excluded.source,
    captured_at=excluded.captured_at,updated_at=excluded.updated_at`)
    .bind(lat,lon,Number.isFinite(accuracy)?accuracy:null,Number.isFinite(Number(p.vel))?Number(p.vel)/3.6:null,
      Number.isFinite(Number(p.cog))?Number(p.cog):null,'owntracks-ios',captured.toISOString(),now).run();
  return new Response('[]', {status:200,headers:{'Content-Type':'application/json'}});
}

/* Position limited to confirmed, still-active order and holder of order token. */
async function getClientLivePosition(code,url,env,cors) {
  const t=String(url.searchParams.get('token')||'');
  if (!t || t.length<15) fail('Token tracking richiesto',403);
  const row=await getByCode(env,code);
  if (!row || row.client_token!==t) fail('Tracking non trovato',404);
  if (!['accepted','picked','arrived'].includes(row.status)) {
    return json({ok:true,sharing:false,reason:row.status==='delivered'?'completed':'not_accepted'},200,cors);
  }
  const presence=await ensurePresence(env);
  if (!Number(presence.enabled)) return json({ok:true,sharing:false,reason:'rider_offline'},200,cors);
  const loc=await getRiderLocation(env);
  if (!loc || !loc.fresh || (loc.accuracyM && loc.accuracyM>150)) {
    return json({ok:true,sharing:true,fresh:false,updatedAt:loc?.capturedAt||null},200,cors);
  }
  return json({ok:true,sharing:true,fresh:true,lat:loc.lat,lon:loc.lon,
    accuracyM:loc.accuracyM,updatedAt:loc.capturedAt},200,cors);
}

async function getRiderLocation(env) {
  try {
    const row = await env.DB.prepare('SELECT * FROM rider_location WHERE id=1').first();
    if (!row) return null;
    const capturedAt = row.captured_at || row.updated_at || '';
    const ms = Date.parse(capturedAt);
    const ageSec = Number.isFinite(ms) ? Math.max(0, Math.floor((Date.now() - ms) / 1000)) : null;
    return {
      lat: Number(row.lat),
      lon: Number(row.lon),
      accuracyM: Number(row.accuracy_m) || null,
      speedMps: Number.isFinite(Number(row.speed_mps)) ? Number(row.speed_mps) : null,
      headingDeg: Number.isFinite(Number(row.heading_deg)) ? Number(row.heading_deg) : null,
      source: row.source || 'pwa',
      capturedAt,
      ageSec,
      fresh: ageSec != null && ageSec <= RIDER_LOCATION_MAX_AGE_SEC
    };
  } catch (e) {
    console.warn('rider_location unavailable', e);
    return null;
  }
}

async function updateRiderLocation(request, env, cors) {
  const p = await request.json().catch(() => fail('JSON non valido'));
  const lat = Number(p.lat);
  const lon = Number(p.lon);
  if (!validCoord(lat, lon)) fail('Posizione rider non valida');

  const accuracy = Number.isFinite(Number(p.accuracyM)) ? Math.max(0, Number(p.accuracyM)) : null;
  const speed = Number.isFinite(Number(p.speedMps)) ? Math.max(0, Number(p.speedMps)) : null;
  const heading = Number.isFinite(Number(p.headingDeg)) ? Number(p.headingDeg) : null;
  const source = cleanText(p.source || 'pwa', 30) || 'pwa';
  let capturedAt = cleanText(p.capturedAt, 40);
  const capturedMs = Date.parse(capturedAt);
  if (!Number.isFinite(capturedMs) || capturedMs > Date.now() + 120000 || capturedMs < Date.now() - 3600000) {
    capturedAt = new Date().toISOString();
  }
  const previous=await getRiderLocation(env);
  if(previous && Date.parse(previous.capturedAt)>Date.parse(capturedAt)) {
    return json({ok:true,location:previous,staleUpdateIgnored:true},200,cors);
  }
  const now = new Date().toISOString();

  await env.DB.prepare(
    `INSERT INTO rider_location(id,lat,lon,accuracy_m,speed_mps,heading_deg,source,captured_at,updated_at)
     VALUES(1,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET
       lat=excluded.lat,
       lon=excluded.lon,
       accuracy_m=excluded.accuracy_m,
       speed_mps=excluded.speed_mps,
       heading_deg=excluded.heading_deg,
       source=excluded.source,
       captured_at=excluded.captured_at,
       updated_at=excluded.updated_at`
  ).bind(lat, lon, accuracy, speed, heading, source, capturedAt, now).run();

  return json({ ok: true, location: await getRiderLocation(env) }, 200, cors);
}

let requestEventsSchemaReady = false;
async function ensureRequestEventsSchema(env) {
  if (requestEventsSchemaReady) return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS request_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL,
    event_type TEXT NOT NULL,
    status_from TEXT NOT NULL DEFAULT '',
    status_to TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'system',
    payload_json TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  )`).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_request_events_code_created ON request_events(code, created_at DESC)').run();
  requestEventsSchemaReady = true;
}

async function safeLogEvent(env, code, eventType, statusFrom='', statusTo='', source='system', payload={}) {
  try {
    await ensureRequestEventsSchema(env);
    await env.DB.prepare(
      'INSERT INTO request_events(code,event_type,status_from,status_to,source,payload_json,created_at) VALUES(?,?,?,?,?,?,?)'
    ).bind(
      cleanText(code, 40),
      cleanText(eventType, 40),
      cleanText(statusFrom, 20),
      cleanText(statusTo, 20),
      cleanText(source, 20),
      JSON.stringify(payload || {}).slice(0, 3000),
      new Date().toISOString()
    ).run();
  } catch (e) {
    console.warn('request_events unavailable', e);
  }
}

// Store all transitions in D1; guests see only their own order with the
// existing client token, and account holders only orders they own.
async function publicRequestTimeline(env, code) {
  try {
    await ensureRequestEventsSchema(env);
    const result = await env.DB.prepare(
      'SELECT event_type,status_to,created_at FROM request_events WHERE code=? ORDER BY id ASC LIMIT 100'
    ).bind(code).all();
    const allowed = new Set(['request_created', 'status_changed', 'batch_status_changed']);
    return (result.results || []).filter(e => allowed.has(e.event_type)).map(e => ({
      eventType: e.event_type,
      status: e.status_to,
      createdAt: e.created_at
    }));
  } catch (e) {
    console.warn('Timeline richiesta non disponibile', e);
    return [];
  }
}

function minutesUntilReadyLocal(hhmm) {
  const m = String(hhmm || '').match(/^(\d{2}):(\d{2})$/);
  if (!m) return 0;

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Rome',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(new Date());

  const hour = Number(parts.find(p => p.type === 'hour')?.value || 0);
  const minute = Number(parts.find(p => p.type === 'minute')?.value || 0);
  const nowMin = hour * 60 + minute;
  let targetMin = Number(m[1]) * 60 + Number(m[2]);

  // Se l'orario è appena dopo mezzanotte rispetto a "ora", trattalo come giorno successivo.
  if (targetMin < nowMin - 12 * 60) targetMin += 24 * 60;

  return Math.max(0, targetMin - nowMin);
}

function buildDispatchDecision(r, ctx) {
  const active = Number(ctx.activeCount) || 0;
  const pickupMin = Math.max(0, Math.ceil(Number(ctx.pickupMin) || 0));
  const transferKm = Number.isFinite(Number(ctx.transferKm)) ? Math.max(0, Number(ctx.transferKm)) : null;
  const location = ctx.liveLocation || null;
  const carryingFood = !!ctx.carryingFood;
  const requestedSlots = Math.max(1, Number(ctx.requestedSlots) || 1);
  const readyInMin = minutesUntilReadyLocal(r.ready_time);
  const lateByMin = Math.max(0, pickupMin - readyInMin);

  let level = 'green';
  let label = 'ACCETTABILE';
  let reason = active
    ? 'Inseribile in coda senza interferire con le consegne già attive.'
    : 'Primo ordine: ETA compatibile con l’orario di preparazione.';
  let recommendation = active
    ? 'Completa prima la missione in corso, poi vai al nuovo ritiro.'
    : 'Puoi dirigerti verso il ritiro.';

  if (active + requestedSlots > MAX_ACTIVE_ORDERS) {
    level = 'red';
    label = 'NON ACCETTARE';
    reason = requestedSlots > 1 ? 'Il giro richiede 2 slot liberi e supererebbe il limite operativo.' : 'Hai già raggiunto il limite operativo di 3 ordini attivi.';
    recommendation = 'Completa almeno una consegna prima di accettarne un’altra.';
  } else if (active === 0 && (!location || !location.fresh)) {
    level = 'yellow';
    label = 'VALUTA';
    reason = 'La posizione live non è aggiornata: l’ETA usa ancora il tempo manuale per il primo ritiro.';
    recommendation = 'Aggiorna il GPS prima di confermare il tempo al locale.';
  } else if (active === 0) {
    if (lateByMin > 12) {
      level = 'red';
      label = 'NON CONSIGLIATO';
      reason = 'Da dove sei ora arriveresti troppo tardi rispetto all’orario in cui l’ordine sarà pronto.';
      recommendation = 'Accetta solo se il locale conferma che può attendere.';
    } else if (lateByMin > 5) {
      level = 'yellow';
      label = 'VALUTA';
      reason = 'Il ritiro è raggiungibile, ma rischi qualche minuto di ritardo rispetto all’orario pronto.';
      recommendation = 'Conferma al locale l’ETA prima di accettare.';
    } else {
      level = 'green';
      label = 'ACCETTABILE';
      reason = readyInMin > pickupMin
        ? 'Arrivi in linea con l’orario di preparazione, senza altre consegne attive.'
        : 'Nessuna coda attiva e arrivo previsto compatibile con il ritiro.';
      recommendation = 'Puoi accettare e dirigerti verso il ritiro.';
    }
  } else if (pickupMin > 25 || (transferKm != null && transferKm > 6)) {
    level = 'red';
    label = 'NON CONSIGLIATO';
    reason = 'Il nuovo ritiro è troppo lontano rispetto alle consegne già attive.';
    recommendation = 'Accetta solo se il locale conferma che può attendere.';
  } else if (pickupMin > 15 || (transferKm != null && transferKm > 3)) {
    level = 'yellow';
    label = 'VALUTA';
    reason = 'Compatibile, ma con attesa o trasferimento non trascurabile rispetto alla coda attiva.';
    recommendation = carryingFood
      ? 'Consegna prima il cibo già ritirato; poi valuta il nuovo ritiro.'
      : 'Controlla l’orario “pronto” prima di accettare.';
  }

  if (carryingFood && active < MAX_ACTIVE_ORDERS && level === 'green') {
    reason = 'Compatibile solo in coda: il cibo già ritirato mantiene priorità assoluta.';
    recommendation = 'Consegna prima l’ordine che hai nello zaino, poi vai al nuovo ritiro.';
  }

  return {
    level,
    label,
    reason,
    recommendation,
    pickupEtaMin: pickupMin,
    readyInMin,
    lateByMin,
    incrementalKm: transferKm == null ? null : Math.round(transferKm * 10) / 10,
    activeOrders: active,
    requestedSlots,
    maxActiveOrders: MAX_ACTIVE_ORDERS,
    carryingFood,
    locationFresh: !!location?.fresh,
    locationAgeSec: location?.ageSec ?? null,
    calculatedAt: new Date().toISOString()
  };
}

// ---------- Web Push ----------

function b64url(bytes) {
  const a = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (const b of a) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function b64urlText(text) {
  return b64url(new TextEncoder().encode(text));
}

function jwkPublicKeyB64(jwk) {
  const dec = s => {
    s = String(s || '').replace(/-/g, '+').replace(/_/g, '/');
    s += '='.repeat((4 - s.length % 4) % 4);
    const raw = atob(s);
    return Uint8Array.from(raw, c => c.charCodeAt(0));
  };

  const x = dec(jwk.x);
  const y = dec(jwk.y);

  const pub = new Uint8Array(65);
  pub[0] = 4;
  pub.set(x, 1);
  pub.set(y, 33);

  return b64url(pub);
}

async function vapidHeaders(endpoint, env) {
  if (!env.VAPID_PRIVATE_JWK) fail('Web Push non configurata', 503);

  let jwk;
  try {
    jwk = JSON.parse(env.VAPID_PRIVATE_JWK);
  } catch {
    fail('VAPID_PRIVATE_JWK non valida', 503);
  }

  const aud = new URL(endpoint).origin;
  const exp = Math.floor(Date.now() / 1000) + 60 * 60 * 12;

  const header = b64urlText(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const payload = b64urlText(JSON.stringify({
    aud,
    exp,
    sub: 'mailto:marcello.marcellopo@gmail.com'
  }));

  const unsigned = header + '.' + payload;

  const key = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );

  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    new TextEncoder().encode(unsigned)
  );

  const jwt = unsigned + '.' + b64url(sig);
  const publicKey = jwkPublicKeyB64(jwk);

  return {
    Authorization: 'vapid t=' + jwt + ', k=' + publicKey,
    TTL: '60',
    Urgency: 'high'
  };
}

async function subscribePush(request, env, a, cors) {
  const body = await request.json().catch(() => fail('JSON non valido'));
  const sub = body?.subscription || {};
  const endpoint = cleanText(sub.endpoint, 1500);
  const p256dh = cleanText(sub.keys?.p256dh, 500);
  const auth = cleanText(sub.keys?.auth, 500);
  const device = cleanText(body.device, 220);

  if (!/^https:\/\//i.test(endpoint)) {
    fail('Subscription push non valida');
  }

  const now = new Date().toISOString();

  await env.DB.prepare(
    `INSERT INTO push_subscriptions(user_id,endpoint,p256dh,auth,device,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?)
     ON CONFLICT(endpoint) DO UPDATE SET
       user_id=excluded.user_id,
       p256dh=excluded.p256dh,
       auth=excluded.auth,
       device=excluded.device,
       updated_at=excluded.updated_at`
  ).bind(
    a.user.id,
    endpoint,
    p256dh,
    auth,
    device,
    now,
    now
  ).run();

  return json({ ok: true, push: true }, 200, cors);
}

async function sendPushToAll(env) {
  if (!env.DB || !env.VAPID_PRIVATE_JWK) return { sent: 0, failed: 0 };

  const rows = await env.DB
    .prepare('SELECT id,endpoint FROM push_subscriptions ORDER BY updated_at DESC LIMIT 50')
    .all();

  const list = rows.results || [];

  let sent = 0;
  let failed = 0;

  for (const row of list) {
    try {
      const headers = await vapidHeaders(row.endpoint, env);

      const res = await fetch(row.endpoint, {
        method: 'POST',
        headers
      });

      if (res.status === 404 || res.status === 410) {
        await env.DB.prepare('DELETE FROM push_subscriptions WHERE id=?').bind(row.id).run();
        failed++;
        continue;
      }

      if (res.ok || res.status === 201 || res.status === 202) {
        sent++;
      } else {
        failed++;
        console.warn('Push HTTP', res.status);
      }
    } catch (e) {
      failed++;
      console.warn('Push failed', e);
    }
  }

  return { sent, failed };
}


const CLIENT_PUSH_LABELS={accepted:'Marcello ha accettato la richiesta.',picked:'Ordine ritirato, rider in consegna.',arrived:'Il rider è arrivato dal cliente.',delivered:'Consegna completata.',rejected:'Richiesta non accettata.',cancelled:'Richiesta annullata.'};
async function ensureClientPushSchema(env){
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS client_push_subscriptions(code TEXT NOT NULL,endpoint TEXT NOT NULL,p256dh TEXT NOT NULL,auth TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,last_location_sent_at TEXT NOT NULL,PRIMARY KEY(code,endpoint))").run();
  await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_client_push_code ON client_push_subscriptions(code)").run();
}
async function authorizedClientPushOrders(env,p){
  const token=String(p.token||'');
  if(token.length<15)fail('Token ordine richiesto',403);
  if(p.batchId){
    const b=await getBatchRows(env,cleanText(p.batchId,80));
    if(!b.batch||b.batch.client_token!==token)fail('Giro non autorizzato',403);
    return b.rows.map(x=>x.code);
  }
  const code=cleanText(p.code,60),row=await getByCode(env,code);
  if(!row||row.client_token!==token)fail('Ordine non autorizzato',403);
  return [code];
}
async function subscribeClientPush(req,env,cors){
  if(!env.VAPID_PRIVATE_JWK)fail('Web Push non configurata',503);
  const p=await req.json().catch(()=>fail('JSON non valido'));
  const codes=await authorizedClientPushOrders(env,p),s=p.subscription||{},
    ep=cleanText(s.endpoint,1500),pub=cleanText(s.keys?.p256dh,180),auth=cleanText(s.keys?.auth,180);
  if(!/^https:\/\//.test(ep)||!pub||!auth)fail('Subscription non valida');
  await ensureClientPushSchema(env);const now=new Date().toISOString();
  for(const code of codes){
    const count=await env.DB.prepare("SELECT COUNT(*) AS n FROM client_push_subscriptions WHERE code=?").bind(code).first();
    const exist=await env.DB.prepare("SELECT 1 AS yes FROM client_push_subscriptions WHERE code=? AND endpoint=?").bind(code,ep).first();
    if(Number(count?.n)>=10&&!exist)fail('Troppi dispositivi per ordine',429);
    await env.DB.prepare("INSERT INTO client_push_subscriptions(code,endpoint,p256dh,auth,created_at,updated_at,last_location_sent_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(code,endpoint) DO UPDATE SET p256dh=excluded.p256dh,auth=excluded.auth,updated_at=excluded.updated_at")
      .bind(code,ep,pub,auth,now,now,now).run();
  }
  return json({ok:true,push:true,orders:codes.length},200,cors);
}
async function getClientPushStatus(req,env,cors){
  const p=await req.json().catch(()=>fail('JSON non valido'));
  const codes=await authorizedClientPushOrders(env,p);
  await ensureClientPushSchema(env);
  const ep=cleanText(p.endpoint,1500);
  const r=await env.DB.prepare("SELECT COUNT(*) AS n FROM client_push_subscriptions WHERE endpoint=? AND code IN ("+codes.map(()=>'?').join(',')+")").bind(ep,...codes).first();
  return json({ok:true,registered:Number(r?.n)===codes.length},200,cors);
}
const pb=s=>new TextEncoder().encode(s);
const pc=(...a)=>{const o=new Uint8Array(a.reduce((n,x)=>n+x.length,0));let i=0;for(const x of a){o.set(x,i);i+=x.length}return o};
const pdec=s=>{const v=String(s||'').replace(/-/g,'+').replace(/_/g,'/');return Uint8Array.from(atob(v+'='.repeat((4-v.length%4)%4)),c=>c.charCodeAt(0))};
async function phkdf(v,salt,info,n){const k=await crypto.subtle.importKey('raw',v,'HKDF',false,['deriveBits']);return new Uint8Array(await crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt,info},k,n*8))}
async function encryptPushForClient(data,p256dh,auth){
  const up=pdec(p256dh),ua=pdec(auth);if(up.length!==65||ua.length<12)throw Error('Push client key invalid');
  const ep=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
  const uk=await crypto.subtle.importKey('raw',up,{name:'ECDH',namedCurve:'P-256'},false,[]);
  const sp=new Uint8Array(await crypto.subtle.exportKey('raw',ep.publicKey));
  const shared=new Uint8Array(await crypto.subtle.deriveBits({name:'ECDH',public:uk},ep.privateKey,256));
  const ikm=await phkdf(shared,ua,pc(pb('WebPush: info\0'),up,sp),32);
  const salt=crypto.getRandomValues(new Uint8Array(16));
  const cek=await phkdf(ikm,salt,pb('Content-Encoding: aes128gcm\0'),16);
  const nonce=await phkdf(ikm,salt,pb('Content-Encoding: nonce\0'),12);
  const key=await crypto.subtle.importKey('raw',cek,'AES-GCM',false,['encrypt']);
  const ciphertext=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce},key,pc(pb(JSON.stringify(data)),new Uint8Array([2]))));
  return pc(salt,new Uint8Array([0,0,16,0,sp.length]),sp,ciphertext);
}
async function sendClientPushRow(env,row,data){
  const headers=await vapidHeaders(row.endpoint,env),body=await encryptPushForClient(data,row.p256dh,row.auth);
  const r=await fetch(row.endpoint,{method:'POST',headers:{...headers,'Content-Encoding':'aes128gcm','Content-Type':'application/octet-stream',TTL:'300'},body});
  if([404,410].includes(r.status))await env.DB.prepare('DELETE FROM client_push_subscriptions WHERE code=? AND endpoint=?').bind(row.code,row.endpoint).run();
  return r.ok;
}
async function sendClientStatusPush(env,code,status){
  if(!CLIENT_PUSH_LABELS[status]||!env.VAPID_PRIVATE_JWK)return 0;
  await ensureClientPushSchema(env);
  const q=await env.DB.prepare('SELECT * FROM client_push_subscriptions WHERE code=? LIMIT 10').bind(code).all();
  const results=await Promise.allSettled((q.results||[]).map(r=>sendClientPushRow(env,r,{
    title:'SOS Rider · Aggiornamento',body:CLIENT_PUSH_LABELS[status],tag:'sos-client-'+code+'-'+status,url:'./?hub=client'})));
  return results.filter(x=>x.status==='fulfilled'&&x.value).length;
}
async function sendClientLocationUpdates(env){
  if(!env.DB||!env.VAPID_PRIVATE_JWK)return 0;
  const loc=await getRiderLocation(env),presence=await ensurePresence(env);
  if(!loc?.fresh||(loc.accuracyM&&loc.accuracyM>150)||!Number(presence?.enabled))return 0;
  await ensureClientPushSchema(env);
  const q=await env.DB.prepare("SELECT s.* FROM client_push_subscriptions s JOIN requests r ON r.code=s.code WHERE r.status IN ('accepted','picked','arrived') AND datetime(s.last_location_sent_at)<=datetime('now','-8 minutes') LIMIT 50").all();
  let sent=0;
  for(const row of(q.results||[])){
    try{
      const ok=await sendClientPushRow(env,row,{title:'SOS Rider · Posizione',body:'Il rider è in viaggio: apri il tracking per vedere il GPS aggiornato.',tag:'sos-client-gps-'+row.code,url:'./?hub=client'});
      if(ok){sent++;await env.DB.prepare('UPDATE client_push_subscriptions SET last_location_sent_at=? WHERE code=? AND endpoint=?').bind(new Date().toISOString(),row.code,row.endpoint).run()}
    }catch(e){console.warn('Client GPS push failed',e)}
  }
  await env.DB.prepare("DELETE FROM client_push_subscriptions WHERE updated_at < datetime('now','-30 day')").run();
  return sent;
}

// ---------- Richieste ----------

function makeCode() {
  const d = new Date();
  const day = String(d.getUTCDate()).padStart(2, '0');
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');

  const rnd = Math.random()
    .toString(36)
    .slice(2, 6)
    .toUpperCase();

  return 'SR-' + mo + day + '-' + rnd;
}

function token() {
  const a = new Uint8Array(18);
  crypto.getRandomValues(a);

  return Array.from(
    a,
    b => b.toString(16).padStart(2, '0')
  ).join('');
}

function validatePayload(p, { requireContacts = true, requireCashAmount = true } = {}) {
  const d = {
    requesterName: cleanText(p.requesterName, 80),
    requesterPhone: cleanPhone(p.requesterPhone),
    pickupAddress: cleanText(p.pickupAddress, 180),
    pickupLat: Number(p.pickupLat),
    pickupLon: Number(p.pickupLon),
    readyTime: cleanText(p.readyTime, 5),
    recipientName: cleanText(p.recipientName, 80),
    recipientPhone: cleanPhone(p.recipientPhone),
    deliveryAddress: cleanText(p.deliveryAddress, 180),
    deliveryLat: Number(p.deliveryLat),
    deliveryLon: Number(p.deliveryLon),
    service: cleanText(p.service, 10),
    payment: cleanText(p.payment, 10),
    orderTotal: Number(p.orderTotal) || 0,
    notes: cleanText(p.notes, 400)
  };

  if (requireContacts && (!d.requesterName || d.requesterPhone.length < 9)) {
    fail('Dati richiedente incompleti');
  }

  if (!d.pickupAddress || !validCoord(d.pickupLat, d.pickupLon)) {
    fail('Indirizzo ritiro non verificato');
  }

  if (!/^\d{2}:\d{2}$/.test(d.readyTime)) {
    fail('Orario pronto non valido');
  }

  if (requireContacts && (!d.recipientName || d.recipientPhone.length < 9)) {
    fail('Dati destinatario incompleti');
  }

  if (!d.deliveryAddress || !validCoord(d.deliveryLat, d.deliveryLon)) {
    fail('Indirizzo consegna non verificato');
  }

  if (!['ebike', 'moto', 'auto'].includes(d.service)) {
    fail('Servizio non valido');
  }

  if (!['paid', 'cash', 'pos'].includes(d.payment)) {
    fail('Pagamento non valido');
  }

  if (requireCashAmount && d.payment === 'cash' && d.orderTotal <= 0) {
    fail('Importo ordine da incassare non valido');
  }

  return d;
}


/* WhatsApp manual import: SAME D1 requests engine, no fake local-only orders. */
async function ensureWhatsappQuotes(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS whatsapp_quotes (
    quote_id TEXT PRIMARY KEY,
    source TEXT NOT NULL DEFAULT 'whatsapp',
    payload_json TEXT NOT NULL,
    quote_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'awaiting_confirmation',
    request_code TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    confirmed_at TEXT
  )`).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_wa_quotes_status ON whatsapp_quotes(status,created_at DESC)').run();
}

async function pricedWhatsappData(env,d) {
  const route=await routeData(d.pickupLon+','+d.pickupLat,d.deliveryLon+','+d.deliveryLat,d.service);
  const weather=await getWeatherState(env,d.pickupLat,d.pickupLon,d.readyTime);
  const fees=tariffFor(route.distanceKm,d.service,d.readyTime,weather.adverse);
  const pickupAvailability=await buildPickupAvailabilityPreview(env,d);
  return {...route,...fees,weather, pickupAvailability,
    orderTotal:d.orderTotal,service:d.service,readyTime:d.readyTime,
    source:'whatsapp'};
}

async function quoteWhatsappRequest(request,env,cors) {
  const p=await request.json().catch(()=>fail('JSON non valido'));
  const d=validatePayload(p,{requireContacts:false,requireCashAmount:false});
  const quote=await pricedWhatsappData(env,d);
  await ensureWhatsappQuotes(env);
  const quoteId='WQ-'+token().slice(0,18).toUpperCase();
  const now=new Date();
  const expires=new Date(now.getTime()+45*60000).toISOString();
  await env.DB.prepare(`INSERT INTO whatsapp_quotes
    (quote_id,payload_json,quote_json,status,created_at,expires_at)
    VALUES(?,?,?,'awaiting_confirmation',?,?)`)
    .bind(quoteId,JSON.stringify(d),JSON.stringify(quote),now.toISOString(),expires).run();
  return json({ok:true,quoteId,status:'awaiting_confirmation',quote,expiresAt:expires},201,cors);
}

async function confirmWhatsappRequest(request,env,ctx,cors) {
  const p=await request.json().catch(()=>fail('JSON non valido'));
  const quoteId=cleanText(p.quoteId,40);
  if (!/^WQ-[A-Z0-9]{18}$/.test(quoteId)) fail('Identificativo preventivo non valido',400);
  await ensureWhatsappQuotes(env);
  const saved=await env.DB.prepare('SELECT * FROM whatsapp_quotes WHERE quote_id=?').bind(quoteId).first();
  if (!saved) fail('Preventivo WhatsApp non trovato',404);
  if (saved.status==='confirmed') {
    const row=await getByCode(env,saved.request_code);
    if (!row) fail('Consegna confermata non trovata',500);
    return json({ok:true,idempotent:true,request:rowPublic(row),clientToken:row.client_token},200,cors);
  }
  if (saved.status!=='awaiting_confirmation') fail('Preventivo non confermabile',409);
  if (Date.now()>Date.parse(saved.expires_at)) fail('Preventivo scaduto: ricalcola',409);
  const av=await computeAvailability(env);
  if (av.mode==='offline' || av.mode==='full') fail('Rider non disponibile: OFF manuale o 3 ordini attivi',409);
  const d=validatePayload(JSON.parse(saved.payload_json),{requireContacts:false,requireCashAmount:true});
  const old=JSON.parse(saved.quote_json);
  const current=await pricedWhatsappData(env,d);
  if (Math.abs(Number(current.totalFee)-Number(old.totalFee))>.001 ||
      Math.abs(Number(current.distanceKm)-Number(old.distanceKm))>.25) {
    fail('Prezzo o percorso cambiato: ricalcola e invia il nuovo preventivo prima della conferma',409);
  }
  const id=makeCode(),clientToken=token(),now=new Date().toISOString();
  const insert=env.DB.prepare(`INSERT INTO requests (
    code,client_token,submission_id,user_id,created_at,updated_at,status,
    requester_name,requester_phone,pickup_address,pickup_lat,pickup_lon,
    ready_time,recipient_name,recipient_phone,delivery_address,delivery_lat,delivery_lon,
    service,payment,order_total,notes,distance_km,duration_min,route_source,
    base_fee,late_fee,weather_fee,total_fee,micro_delivery,rejection_reason
  ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
  .bind(id,clientToken,quoteId,'',now,now,'new',
    d.requesterName,d.requesterPhone,d.pickupAddress,d.pickupLat,d.pickupLon,
    d.readyTime,d.recipientName,d.recipientPhone,d.deliveryAddress,d.deliveryLat,d.deliveryLon,
    d.service,d.payment,d.orderTotal,d.notes,current.distanceKm,current.durationMin,current.source,
    current.baseFee,current.lateFee,current.weatherFee,current.totalFee,current.microDelivery?1:0,'');
  // D1 batch is atomic: status and order cannot diverge.
  await env.DB.batch([
    env.DB.prepare(`UPDATE whatsapp_quotes SET status='confirmed',request_code=?,confirmed_at=?
      WHERE quote_id=? AND status='awaiting_confirmation'`).bind(id,now,quoteId),
    insert,
    env.DB.prepare('INSERT OR IGNORE INTO request_sources(code,channel,external_id,created_at) VALUES(?,?,?,?)')
      .bind(id,'whatsapp',quoteId,now)
  ]);
  await safeLogEvent(env,id,'request_created','','new','whatsapp',{quoteId,totalFee:current.totalFee});
  const row=await getByCode(env,id);
  if(ctx?.waitUntil)ctx.waitUntil(Promise.allSettled([sendPushToAll(env),sendTelegramNewOrder(env,row)]));
  return json({ok:true,request:rowPublic(row),clientToken,quoteId},201,cors);
}

async function createRequest(request, env, ctx, cors) {
  const p = await request.json().catch(() => fail('JSON non valido'));

  if (p.hp || p.websiteUrl) {
    fail('Richiesta non valida');
  }

  const d = validatePayload(p);

  const submissionId = cleanText(
    p.submissionId,
    80
  );

  if (!/^[A-Za-z0-9_-]{10,80}$/.test(submissionId)) {
    fail('Identificativo invio non valido');
  }

  const auth = await requireAuth(
    request,
    env,
    true
  );

  if (auth?.profile?.role === 'rider') {
    fail('L’account Rider non può creare richieste cliente', 403);
  }

  const userId =
    auth?.profile?.role === 'client'
      ? auth.user.id
      : '';

  const existing = await env.DB.prepare(
    'SELECT * FROM requests WHERE submission_id=?'
  ).bind(submissionId).first();

  if (existing) {
    const sameOwner =
      userId
        ? existing.user_id === userId
        : (
          !existing.user_id &&
          existing.requester_phone === d.requesterPhone
        );

    if (!sameOwner) {
      fail('Identificativo invio già utilizzato', 409);
    }

    return json({
      ok: true,
      idempotent: true,
      request: rowPublic(existing),
      clientToken: existing.client_token,
      availability: await computeAvailability(env)
    }, 200, cors);
  }

  const availability = await computeAvailability(env);

  if (availability.mode === 'offline' || availability.mode === 'full') {
    fail(
      'Rider non disponibile in questo momento. Usa WhatsApp per richieste particolari.',
      409
    );
  }

  const route = await routeData(
    d.pickupLon + ',' + d.pickupLat,
    d.deliveryLon + ',' + d.deliveryLat,
    d.service
  );

  const weather = await getWeatherState(env,d.pickupLat,d.pickupLon,d.readyTime);
  const fee = tariffFor(
    route.distanceKm,
    d.service,
    d.readyTime,
    weather.adverse
  );
  if (p.clientQuote && Number.isFinite(Number(p.clientQuote.total)) &&
      Math.abs(Number(p.clientQuote.total)-fee.totalFee)>0.001) {
    fail('Preventivo aggiornato: il cliente deve approvare il nuovo prezzo',409);
  }

  const clientToken = token();

  let code = '';
  let ok = false;

  for (let i = 0; i < 5 && !ok; i++) {
    code = makeCode();

    try {
      await env.DB.prepare(
        `INSERT INTO requests(
          code,
          client_token,
          submission_id,
          user_id,
          created_at,
          updated_at,
          status,
          requester_name,
          requester_phone,
          pickup_address,
          pickup_lat,
          pickup_lon,
          ready_time,
          recipient_name,
          recipient_phone,
          delivery_address,
          delivery_lat,
          delivery_lon,
          service,
          payment,
          order_total,
          notes,
          distance_km,
          duration_min,
          route_source,
          base_fee,
          late_fee,
          weather_fee,
          total_fee,
          micro_delivery,
          rejection_reason
        ) VALUES(
          ?,?,?,?,?,?,?,?,?,?,
          ?,?,?,?,?,?,?,?,?,?,
          ?,?,?,?,?,?,?,?,?,?,?
        )`
      ).bind(
        code,
        clientToken,
        submissionId,
        userId,
        new Date().toISOString(),
        new Date().toISOString(),
        'new',
        d.requesterName,
        d.requesterPhone,
        d.pickupAddress,
        d.pickupLat,
        d.pickupLon,
        d.readyTime,
        d.recipientName,
        d.recipientPhone,
        d.deliveryAddress,
        d.deliveryLat,
        d.deliveryLon,
        d.service,
        d.payment,
        d.orderTotal,
        d.notes,
        route.distanceKm,
        route.durationMin,
        route.source,
        fee.baseFee,
        fee.lateFee,
        fee.weatherFee,
        fee.totalFee,
        fee.microDelivery ? 1 : 0,
        ''
      ).run();

      ok = true;

    } catch (e) {
      if (
        !String(e)
          .toLowerCase()
          .includes('unique')
      ) {
        throw e;
      }
    }
  }

  if (!ok) {
    fail('Impossibile creare codice richiesta', 500);
  }

  if (auth?.profile?.role === 'client') {
    await env.DB.prepare(
      'UPDATE profiles SET display_name=?,phone=?,pickup_address=?,pickup_lat=?,pickup_lon=?,updated_at=? WHERE user_id=?'
    ).bind(
      d.requesterName,
      d.requesterPhone,
      d.pickupAddress,
      d.pickupLat,
      d.pickupLon,
      new Date().toISOString(),
      auth.user.id
    ).run();
  }

  if(userId) await rememberRecipientAfterOrder(env,userId,d);
  const row = await getByCode(
    env,
    code
  );

  await safeLogEvent(env, code, 'request_created', '', 'new', 'app', {
    requesterName: d.requesterName,
    service: d.service,
    distanceKm: route.distanceKm,
    totalFee: fee.totalFee
  });
  try {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO request_sources(code,channel,external_id,created_at) VALUES(?,?,?,?)"
    ).bind(code, 'app', submissionId, new Date().toISOString()).run();
  } catch (e) {
    console.warn('request_sources unavailable', e);
  }

  const notify = async () => {
    await Promise.allSettled([
      sendTelegramNewOrder(env, row),
      sendPushToAll(env)
    ]);
  };

  if (ctx?.waitUntil) {
    ctx.waitUntil(notify());
  } else {
    notify().catch(() => {});
  }

  const etaState = await buildEtaState(env);
  return json({
    ok: true,
    request: attachEta(row, etaState.etaByCode),
    clientToken,
    availability: etaState.availability
  }, 201, cors);
}

async function getByCode(env, code) {
  return env.DB.prepare(
    'SELECT * FROM requests WHERE code=?'
  ).bind(code).first();
}

async function getRiderRequestShare(code, env, cors) {
  const row = await getByCode(env, cleanText(code, 50));
  if (!row) fail('Ordine non trovato', 404);
  if (!/^[a-f0-9]{36}$/i.test(String(row.client_token || ''))) fail('Link tracking non disponibile', 409);
  return json({ok:true, code:row.code, clientToken:row.client_token}, 200, cors);
}

async function getGuestRequest(code, url, env, cors) {
  const t = String(
    url.searchParams.get('token') || ''
  );

  const row = await getByCode(
    env,
    code
  );

  if (!row) {
    fail('Richiesta non trovata', 404);
  }

  if (!t || t !== row.client_token) {
    fail('Token richiesta non valido', 403);
  }

  const etaState = await buildEtaState(env);
  return json({
    ok: true,
    request: attachEta(row, etaState.etaByCode, true),
    events: await publicRequestTimeline(env, row.code)
  }, 200, cors);
}

async function getClientRequest(code, env, a, cors) {
  const row = await getByCode(
    env,
    code
  );

  if (!row) {
    fail('Richiesta non trovata', 404);
  }

  if (row.user_id !== a.user.id) {
    fail(
      'Questa richiesta non appartiene al tuo account',
      403
    );
  }

  const etaState = await buildEtaState(env);
  return json({
    ok: true,
    request: { ...rowOwner(row), eta: etaState.etaByCode[row.code] || null },
    events: await publicRequestTimeline(env, row.code)
  }, 200, cors);
}


/* Rubrica destinazioni riservata al singolo locale autenticato. */
async function ensureRecipients(env){
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS client_recipients (id TEXT PRIMARY KEY,user_id TEXT NOT NULL,recipient_name TEXT NOT NULL,recipient_phone TEXT NOT NULL,delivery_address TEXT NOT NULL,delivery_lat REAL NOT NULL,delivery_lon REAL NOT NULL,notes TEXT NOT NULL DEFAULT \'\',last_used_at TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL)').run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_client_recipient_user ON client_recipients(user_id,last_used_at DESC)').run();
}
function recipientPublic(r){
  return {id:r.id,recipientName:r.recipient_name,recipientPhone:r.recipient_phone,
    deliveryAddress:r.delivery_address,deliveryLat:Number(r.delivery_lat),deliveryLon:Number(r.delivery_lon),
    notes:r.notes,lastUsedAt:r.last_used_at};
}

async function rememberRecipientAfterOrder(env,userId,data){
  if(!userId)return;
  try{
    await ensureRecipients(env);
    const name=cleanText(data.recipientName,80),phone=cleanPhone(data.recipientPhone);
    const addr=cleanText(data.deliveryAddress,180),lat=Number(data.deliveryLat),lon=Number(data.deliveryLon);
    if(!name||phone.length<9||!addr||!validCoord(lat,lon))return;
    const old=await env.DB.prepare('SELECT id FROM client_recipients WHERE user_id=? AND recipient_phone=? ORDER BY last_used_at DESC LIMIT 1')
      .bind(userId,phone).first();
    const id=old?.id||'RCP-'+token().slice(0,14),now=new Date().toISOString();
    await env.DB.prepare('INSERT INTO client_recipients (id,user_id,recipient_name,recipient_phone,delivery_address,delivery_lat,delivery_lon,notes,last_used_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET recipient_name=excluded.recipient_name,recipient_phone=excluded.recipient_phone,delivery_address=excluded.delivery_address,delivery_lat=excluded.delivery_lat,delivery_lon=excluded.delivery_lon,notes=excluded.notes,last_used_at=excluded.last_used_at,updated_at=excluded.updated_at')
      .bind(id,userId,name,phone,addr,lat,lon,cleanText(data.notes,400),now,now,now).run();
  }catch(e){console.warn('Unable to save recipient after order',e);}
}

async function listSavedRecipients(env,a,cors){
  await ensureRecipients(env);
  const q=await env.DB.prepare('SELECT * FROM client_recipients WHERE user_id=? ORDER BY last_used_at DESC LIMIT 100')
    .bind(a.user.id).all();
  return json({ok:true,recipients:(q.results||[]).map(recipientPublic)},200,cors);
}
async function saveRecipient(request,env,a,cors){
  const p=await request.json().catch(()=>fail('JSON non valido'));
  const id=cleanText(p.id,50)||'RCP-'+token().slice(0,14);
  const name=cleanText(p.recipientName,80),phone=cleanPhone(p.recipientPhone),address=cleanText(p.deliveryAddress,180),
    lat=Number(p.deliveryLat),lon=Number(p.deliveryLon),notes=cleanText(p.notes,400);
  if(!name||phone.length<9||!address||!validCoord(lat,lon))fail('Completa destinatario e indirizzo verificato',400);
  await ensureRecipients(env);
  const existing=await env.DB.prepare('SELECT user_id FROM client_recipients WHERE id=?').bind(id).first();
  if(existing && existing.user_id!==a.user.id)fail('Destinatario non autorizzato',403);
  const now=new Date().toISOString();
  await env.DB.prepare('INSERT INTO client_recipients (id,user_id,recipient_name,recipient_phone,delivery_address,delivery_lat,delivery_lon,notes,last_used_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET recipient_name=excluded.recipient_name,recipient_phone=excluded.recipient_phone,delivery_address=excluded.delivery_address,delivery_lat=excluded.delivery_lat,delivery_lon=excluded.delivery_lon,notes=excluded.notes,last_used_at=excluded.last_used_at,updated_at=excluded.updated_at')
    .bind(id,a.user.id,name,phone,address,lat,lon,notes,now,now,now).run();
  return json({ok:true,id},200,cors);
}
async function removeRecipient(request,env,a,cors){
  const p=await request.json().catch(()=>fail('JSON non valido'));
  await ensureRecipients(env);
  await env.DB.prepare('DELETE FROM client_recipients WHERE id=? AND user_id=?')
    .bind(cleanText(p.id,50),a.user.id).run();
  return json({ok:true},200,cors);
}

async function listClientRequests(url, env, a, cors) {
  const limit = Math.min(
    50,
    Math.max(
      1,
      Number(url.searchParams.get('limit')) || 10
    )
  );

  const r = await env.DB.prepare(
    'SELECT * FROM requests WHERE user_id=? ORDER BY created_at DESC LIMIT ?'
  ).bind(
    a.user.id,
    limit
  ).all();

  const etaState = await buildEtaState(env);
  return json({
    ok: true,
    requests: (r.results || []).map(row => ({
      ...rowOwner(row),
      eta: etaState.etaByCode[row.code] || null
    }))
  }, 200, cors);
}

async function listRiderRequests(url, env, cors) {
  const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit')) || 100));
  const status = url.searchParams.get('status');
  let r;
  if (status) r = await env.DB.prepare('SELECT * FROM requests WHERE status=? ORDER BY created_at DESC LIMIT ?').bind(status,limit).all();
  else r = await env.DB.prepare("SELECT * FROM requests WHERE created_at >= datetime('now','-30 day') ORDER BY created_at DESC LIMIT ?").bind(limit).all();
  const etaState = await buildEtaState(env);
  const batchMap = await loadBatchMetaMap(env);
  return json({
    ok:true,
    requests:(r.results||[]).map(row => attachBatchMeta({ ...attachEta(row,etaState.etaByCode), dispatch:etaState.decisionByCode?.[row.code]||null }, batchMap.get(row.code))),
    riderLocation:etaState.liveLocation
  },200,cors);
}

const TRANSITIONS = {
  new: new Set([
    'accepted',
    'rejected',
    'cancelled'
  ]),
  accepted: new Set([
    'picked',
    'cancelled'
  ]),
  picked: new Set([
    'arrived',
    'delivered',
    'cancelled'
  ]),
  arrived: new Set([
    'delivered',
    'cancelled'
  ]),
  delivered: new Set(),
  rejected: new Set(),
  cancelled: new Set()
};

async function updateRiderRequest(code, request, env, cors, ctx) {
  const p = await request.json().catch(() => fail('JSON non valido'));

  const status = cleanText(
    p.status,
    20
  );

  if (![
    'new',
    'accepted',
    'picked',
    'arrived',
    'delivered',
    'rejected',
    'cancelled'
  ].includes(status)) {
    fail('Stato non valido');
  }

  const reason = cleanText(
    p.rejectionReason,
    220
  );

  const row = await getByCode(
    env,
    code
  );

  if (!row) {
    fail('Richiesta non trovata', 404);
  }

  if (
    status !== row.status &&
    !TRANSITIONS[row.status]?.has(status)
  ) {
    fail(
      'Transizione non valida: ' + row.status + ' → ' + status,
      409
    );
  }

  if (status === row.status) {
    const etaState = await buildEtaState(env);
    return json({
      ok: true,
      request: attachEta(row, etaState.etaByCode),
      availability: etaState.availability
    }, 200, cors);
  }

  if (row.status==='new' && status==='accepted') {
    // One atomic D1 statement reserves a slot, even with simultaneous acceptances.
    const applied=await env.DB.prepare(
      "UPDATE requests SET status='accepted',rejection_reason=?,updated_at=? WHERE code=? AND status='new' AND (SELECT COUNT(*) FROM requests WHERE status IN ('accepted','picked','arrived')) < ?"
    ).bind(reason||'',new Date().toISOString(),code,MAX_ACTIVE_ORDERS).run();
    if(Number(applied.meta?.changes)!==1)fail('3 slot già occupati: accettazione non confermata',409);
  } else {
    const applied=await env.DB.prepare(
      'UPDATE requests SET status=?,rejection_reason=?,updated_at=? WHERE code=? AND status=?'
    ).bind(status,reason||row.rejection_reason||'',new Date().toISOString(),code,row.status).run();
    if(Number(applied.meta?.changes)!==1)fail('La consegna è stata modificata: aggiorna e riprova',409);
  }

  await safeLogEvent(env, code, 'status_changed', row.status, status, 'rider', { rejectionReason: reason || '' });
  await syncBatchStatusForCode(env, code);
  const updatedRow = await getByCode(env, code);
  if(ctx?.waitUntil)ctx.waitUntil(sendClientStatusPush(env,code,status).catch(e=>console.warn('Client push',e)));
  const etaState = await buildEtaState(env);
  return json({
    ok: true,
    request: attachEta(updatedRow, etaState.etaByCode),
    availability: etaState.availability
  }, 200, cors);
}

function rowBase(r) {
  return {
    code: r.code,
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    requesterName: r.requester_name,
    requesterPhone: r.requester_phone,
    pickupAddress: r.pickup_address,
    pickupLat: r.pickup_lat,
    pickupLon: r.pickup_lon,
    readyTime: r.ready_time,
    recipientName: r.recipient_name,
    recipientPhone: r.recipient_phone,
    deliveryAddress: r.delivery_address,
    deliveryLat: r.delivery_lat,
    deliveryLon: r.delivery_lon,
    service: r.service,
    payment: r.payment,
    orderTotal: r.order_total,
    notes: r.notes,
    distanceKm: r.distance_km,
    durationMin: r.duration_min,
    routeSource: r.route_source,
    baseFee: r.base_fee,
    lateFee: r.late_fee,
    weatherFee: Number(r.weather_fee) || 0,
    weatherAdverse: Number(r.weather_fee) > 0,
    totalFee: r.total_fee,
    microDelivery: Number(r.micro_delivery) === 1,
    rejectionReason: r.rejection_reason || ''
  };
}

function rowPublic(r) {
  return rowBase(r);
}

function rowOwner(r) {
  return rowBase(r);
}

function rowClientSafe(r) {
  const x = rowBase(r);

  delete x.requesterPhone;
  delete x.recipientPhone;
  delete x.pickupLat;
  delete x.pickupLon;
  delete x.deliveryLat;
  delete x.deliveryLon;

  return x;
}

// ---------- Telegram ----------

function htmlEscape(s) {
  return String(s ?? '').replace(
    /[&<>]/g,
    c =>
      c === '&'
        ? '&amp;'
        : c === '<'
          ? '&lt;'
          : '&gt;'
  );
}

async function sendTelegramNewOrder(env, row) {
  if (
    !env.TELEGRAM_BOT_TOKEN ||
    !env.TELEGRAM_CHAT_ID
  ) {
    return false;
  }

  const service =
    row.micro_delivery
      ? 'MICRO E-BIKE'
      : row.service === 'moto'
        ? 'MOTO EXPRESS'
        : row.service === 'auto'
          ? 'AUTO CARGO'
          : 'ECONOMY E-BIKE';

  const text =
`⚡ <b>NUOVA SOS RIDER</b>
<b>${htmlEscape(row.code)}</b>

🏪 ${htmlEscape(row.requester_name)}
📍 ${htmlEscape(row.pickup_address)}
🏁 ${htmlEscape(row.delivery_address)}
🕐 Pronto: <b>${htmlEscape(row.ready_time)}</b>
🚚 ${service}
💶 Tariffa: <b>€ ${Number(row.total_fee).toFixed(2).replace('.', ',')}</b>
📏 ${Number(row.distance_km).toFixed(1).replace('.', ',')} km`;

  const res = await fetch(
    'https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/sendMessage',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        chat_id: env.TELEGRAM_CHAT_ID,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true
      })
    }
  );

  if (!res.ok) {
    throw new Error('Telegram HTTP ' + res.status);
  }

  return true;
}