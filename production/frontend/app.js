(() => {
'use strict';

const APP_VERSION = '11.5.20-production';
const KEY = 'sosRiderUnifiedV10';
const V9_KEY = 'sosRiderUnifiedV9';
const OLD_KEY = 'sosRiderGestV7';
const CLIENT_DRAFT_KEY = 'sosRiderClientDraftV10';
const CLIENT_ACTIVE_KEY = 'sosRiderClientActiveV10';
const CLIENT_HISTORY_KEY = 'sosRiderClientHistoryV10';
const CLIENT_HIDDEN_KEY = 'sosRiderClientHiddenV115';
let currentClientIdentity = null;
// Never mix drafts, history or tracking tokens between different local accounts.
function clientScopedKey(base){ return base+':'+(authProfile?.role==='client'&&authUser?.id?'user:'+authUser.id:'guest'); }
const PUBLIC_CONFIG = window.SOS_RIDER_CONFIG || {};
const DEFAULT_API = PUBLIC_CONFIG.apiBase || 'https://sosrider.sales-3c8.workers.dev';
const SOS_WHATSAPP = '393495153092';

const $ = id => document.getElementById(id);
const money = n => new Intl.NumberFormat('it-IT', {style:'currency', currency:'EUR'}).format(Number(n)||0);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const digits = s => String(s || '').replace(/\D/g, '');
const icon = (name, cls='ui-icon') => `<svg class="${cls}" aria-hidden="true"><use href="icons.svg#icon-${name}"></use></svg>`;
const num = v => { const n = Number(String(v ?? '').replace(',','.')); return Number.isFinite(n) && n >= 0 ? n : 0; };
const nowIso = () => new Date().toISOString();
const uid = p => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,8)}`;
const fmtDateTime = iso => iso ? new Date(iso).toLocaleString('it-IT',{dateStyle:'short',timeStyle:'short'}) : '—';
const roundHalf = n => Math.round(Number(n||0)*2)/2;
const clampText = (s,max=220) => String(s||'').trim().slice(0,max);

let state = defaultState();
let deferredInstall = null;
let clientVehicle = 'ebike';
let clientPickup = null;
let clientDelivery = null;
let clientQuote = null;
let clientSubmissionId = null;
let clientPolling = null;
let riderPolling = null;
let remoteRequests = [];
let analyticsPeriod = '7d';
let clientAnalyticsPeriod = '30d';
let supabaseClient = null;
let authSession = null;
let authUser = null;
let authProfile = null;
let currentAvailability = null;
let availabilityPolling = null;
let recentClientItems = [];
let lastClientStatus = null;
let clientAudioCtx = null;
let alarmAudioCtx = null;
let alarmTimer = null;
let alarmActiveCode = null;
let alarmEnabled = localStorage.getItem('sosRiderAlarmEnabledV10') === '1';
let alarmUiText = '';
let riderPushRegistered = false;
let lastRemoteNewCodes = new Set();
let riderGeoWatchId = null;
let riderLocation = null;
let serverRiderLocation = null;
let riderLocationLastSentAt = 0;
let riderLocationError = '';
const RIDER_LOCATION_SEND_MS = 15000;
const searchSlots = new Map();

function defaultState(){
  return {
    version: 10,
    settings: {
      apiBase: DEFAULT_API,
      restaurantAddresses: {},
      clientProfile: {}
    },
    currentShiftId: null,
    shifts: [],
    orders: []
  };
}

function saveState(){ localStorage.setItem(KEY, JSON.stringify(state)); }

function migrateAndLoad(){
  try{
    const current = JSON.parse(localStorage.getItem(KEY) || 'null');
    if(current && Array.isArray(current.orders) && Array.isArray(current.shifts)){
      state = {...defaultState(), ...current, settings:{...defaultState().settings, ...(current.settings||{})}};
      return;
    }
    const v9 = JSON.parse(localStorage.getItem(V9_KEY) || 'null');
    if(v9 && Array.isArray(v9.orders) && Array.isArray(v9.shifts)){
      state = {...defaultState(), ...v9, version:10, settings:{...defaultState().settings, ...(v9.settings||{})}};
      delete state.settings.riderPin;
      saveState();
      return;
    }
    const old = JSON.parse(localStorage.getItem(OLD_KEY) || 'null');
    if(old && Array.isArray(old.orders) && Array.isArray(old.shifts)){
      state = defaultState();
      state.currentShiftId = old.currentShiftId || null;
      state.shifts = old.shifts || [];
      state.orders = (old.orders || []).map(o => ({...o, readyTime:o.readyTime||'', remoteCode:o.remoteCode||null}));
      state.settings.restaurantAddresses = old.settings?.restaurantAddresses || {};
      state.settings.apiBase = old.settings?.proxyUrl || DEFAULT_API;
      saveState();
    }
  }catch(e){ console.warn('Migrazione dati non riuscita', e); }
}

function apiBase(){ return PUBLIC_CONFIG.environment==='production' ? DEFAULT_API : String(state.settings.apiBase || DEFAULT_API).replace(/\/+$/,''); }
function authHeaders(extra={}){ const h={'Accept':'application/json','Content-Type':'application/json',...extra}; if(authSession?.access_token) h.Authorization='Bearer '+authSession.access_token; return h; }
function riderHeaders(){ return authHeaders(); }

async function fetchJson(url, options={}, timeoutMs=9000){
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try{
    const res = await fetch(url, {...options, signal:controller.signal, cache:'no-store'});
    let body = null;
    try{ body = await res.json(); }catch{ body = null; }
    if(!res.ok){
      const err = new Error(body?.error || `HTTP ${res.status}`);
      err.status = res.status; err.body = body;
      throw err;
    }
    return body;
  } finally { clearTimeout(timer); }
}

async function requireCurrentPricingBackend(){
  // Il preventivo viene emesso soltanto dal Worker V11 con listino 4 fasce.
  const status=await fetchJson(apiBase()+'/api/status',{headers:{'Accept':'application/json'}},9000);
  if(!status?.ok || status.pricingVersion !== 'sos-4band-20261118'){
    throw new Error('Tariffario sul server in aggiornamento. Preventivo non disponibile: contattaci su WhatsApp.');
  }
}
function vehicleLabel(v){ return v==='moto' ? 'Moto Express' : v==='auto' ? 'Auto Cargo' : 'Economy E-bike'; }
function vehicleIcon(v){ return icon(v==='moto' ? 'moto' : v==='auto' ? 'auto' : 'ebike','mini-inline-icon'); }
function paymentLabel(v){ return v==='cash' ? 'Contanti da incassare' : v==='pos' ? 'POS del locale' : 'Ordine già pagato'; }
function isLateTime(t){
  if(!/^\d{2}:\d{2}$/.test(String(t||''))) return false;
  const [h,m] = t.split(':').map(Number);
  return h*60+m >= 22*60+30;
}
function tariffFor(km, vehicle, readyTime){
  km=Number(km);
  if(!Number.isFinite(km)||km<0)throw Error('Distanza stradale non valida');
  if(km>8)throw Error('Oltre 8 km serve un preventivo personalizzato: contattaci su WhatsApp.');
  const table={ebike:[4.50,6.50,8.50,12.50],moto:[7.50,9.50,12.50,16.50],auto:[10.50,12.50,15.50,20.50]};
  if(!Object.hasOwn(table,vehicle))throw Error('Servizio non valido');
  const base=table[vehicle][km<=1?0:km<=3?1:km<=5?2:3];
  const lateFee=isLateTime(readyTime)?2:0;
  return {base,lateFee,total:roundHalf(base+lateFee),micro:vehicle==='ebike'&&km<=1};
}

async function routeBetween(a,b,vehicle){
  if(!a?.lat || !a?.lon || !b?.lat || !b?.lon) throw new Error('Seleziona entrambi gli indirizzi dai suggerimenti.');
  const u = new URL(apiBase()+'/api/route');
  u.searchParams.set('from', `${a.lon},${a.lat}`);
  u.searchParams.set('to', `${b.lon},${b.lat}`);
  u.searchParams.set('mode', vehicle);
  const d = await fetchJson(u.toString(), {headers:{Accept:'application/json'}}, 8000);
  if(!Number.isFinite(Number(d?.distanceKm)) || Number(d.distanceKm)<=0) throw new Error('Percorso automatico non disponibile. Riprova o usa WhatsApp.');
  return {distanceKm:Number(d.distanceKm), durationMin:Number(d.durationMin)||0, source:d.source||'server'};
}

function mapsSearch(value){ return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(value||'')}`; }
function mapsPoint(a){ return a?.lat && a?.lon ? `${a.lat},${a.lon}` : (a?.label||a||''); }
function mapsRoute(origin,destination,vehicle){
  const mode = vehicle==='ebike' ? 'bicycling' : 'driving';
  return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(mapsPoint(origin))}&destination=${encodeURIComponent(mapsPoint(destination))}&travelmode=${mode}`;
}
function mapsNavigate(destination,vehicle){
  const mode = vehicle==='ebike' ? 'bicycling' : 'driving';
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(mapsPoint(destination))}&travelmode=${mode}&dir_action=navigate`;
}
function waLink(text){ return `https://wa.me/${SOS_WHATSAPP}?text=${encodeURIComponent(text)}`; }

function showOnly(view){
  ['hubHome','authHub','clientHub','riderLogin','riderHub'].forEach(id => $(id).classList.toggle('hidden', id!==view));
  $('clientBottomNav').classList.toggle('hidden',view!=='clientHub');
  window.scrollTo({top:0,behavior:'instant'});
}
function openHome(){
  stopClientPolling(); stopRiderPolling(); stopAvailabilityPolling(); stopAlarm(); stopRiderLocationTracking();
  history.replaceState(null,'',location.pathname);
  showOnly('hubHome');
  refreshAvailability(); startAvailabilityPolling();
}
function openLogin(){
  stopClientPolling(); stopRiderPolling(); stopAlarm();
  history.replaceState(null,'',`${location.pathname}?hub=login`);
  showOnly('authHub');
  $('authStatus').textContent=''; $('signupStatus').textContent='';
  if(authUser?.email) $('authEmail').value=authUser.email;
}
function selectDefaultEconomy(){
  // Ogni nuova richiesta inizia con Economy, indipendentemente dal mezzo di un vecchio preventivo/bozza.
  clientVehicle='ebike';
  document.querySelectorAll('[data-client-vehicle]').forEach(button=>{
    const selected=button.dataset.clientVehicle==='ebike';
    button.classList.toggle('active',selected);
    button.setAttribute('aria-pressed',String(selected));
  });
}
function resetClientFormForSession(){
  for(const id of ['cRequester','cRequesterPhone','cPickup','cRecipient','cRecipientPhone','cDelivery','cOrderTotal','cNotes']) $(id).value='';
  $('cReadyTime').value=''; $('cPayment').value='paid'; $('cRemember').checked=true;
  clientPickup=null; clientDelivery=null; clientQuote=null; clientSubmissionId=null;
  selectDefaultEconomy();
  $('cPickupStatus').textContent='Scrivi almeno 3 caratteri e seleziona un risultato.';
  $('cDeliveryStatus').textContent='Scrivi almeno 3 caratteri e seleziona un risultato.';
  $('clientDraftPill').classList.add('hidden'); $('clientRequestStatus').classList.add('hidden');
  hideClientQuote(); stopClientPolling(); setDefaultReadyTime();
}
async function openGuestClient(){
  // An explicit guest choice must end the current local login, not reuse it.
  if(authSession){
    try{const sb=await getSupabase();const {error}=await sb.auth.signOut({scope:'local'});if(error)throw error;}
    catch(e){alert('Impossibile passare alla modalità ospite. Esci dall’account e riprova.');return;}
  }
  authSession=null; authUser=null; authProfile=null;
  currentClientIdentity=null;
  await openClient();
}
async function openClient(){
  stopRiderPolling(); stopAlarm();
  if(authProfile?.role==='rider'){
    alert('L’account Rider non può entrare nel portale cliente. Esci dall’account se devi simulare una richiesta ospite.');
    return openRider();
  }
  history.replaceState(null,'',`${location.pathname}?hub=client`);
  const identity=authProfile?.role==='client'&&authUser?.id?'user:'+authUser.id:'guest';
  if(identity!==currentClientIdentity){resetClientFormForSession();currentClientIdentity=identity;}
  showOnly('clientHub');
  updateClientAccountUI();
  restoreClientDraft();
  updateClientPickupSummary();
  await loadClientRecent();
  restoreActiveClientRequest();
  switchClientPage('new');
  refreshAvailability(); startAvailabilityPolling();
}
async function openRider(){
  stopClientPolling();
  history.replaceState(null,'',`${location.pathname}?hub=rider`);
  if(!authUser || !authProfile){ showOnly('riderLogin'); return; }
  if(authProfile.role!=='rider'){
    $('riderLoginStatus').className='status-line error';
    $('riderLoginStatus').textContent='Questo account è Cliente e non ha accesso all’Area Rider.';
    showOnly('riderLogin'); return;
  }
  showRider();
}
function showRider(){
  showOnly('riderHub');
  switchRiderPage('requests');
  renderRiderAll();
  refreshAvailability().then(av=>{ if(av?.enabled) startRiderLocationTracking(); });
  refreshRemoteRequests();
  startRiderPolling(); startAvailabilityPolling();
  updateAlarmUI();
  renderRiderGpsStatus();
  if('Notification' in window && Notification.permission==='granted' && isStandalonePwa()){
    setupBackgroundPush({askPermission:false}).then(()=>updateAlarmUI('✓ iPhone registrato sul server · prova TEST PUSH'))
      .catch(e=>{riderPushRegistered=false;updateAlarmUI('⚠ Push non registrate: '+(e.message||e));});
  }
}

// ---------- Tema DAY / NIGHT ----------
const THEME_KEY='sosRiderThemeModeV10';
function autoTheme(){
  const d=new Date(),m=d.getHours()*60+d.getMinutes();
  const start=Number(PUBLIC_CONFIG.dayStartMinutes ?? 420),night=Number(PUBLIC_CONFIG.nightStartMinutes ?? 1110);
  return m>=start && m<night ? 'day':'night';
}
function themeMode(){return localStorage.getItem(THEME_KEY)||'auto'}
function applyTheme(){
  const mode=themeMode(),theme=mode==='auto'?autoTheme():mode;
  document.documentElement.dataset.theme=theme;
  const meta=$('themeColorMeta'); if(meta) meta.content=theme==='day'?'#f4f5f6':'#070707';
  document.querySelectorAll('[data-theme-toggle]').forEach(b=>{const n=mode==='auto'?'theme-auto':theme==='day'?'sun':'moon';b.innerHTML=icon(n);b.title=`Tema: ${mode==='auto'?'automatico':theme}. Tocca per cambiare`;});
}
function cycleTheme(){const mode=themeMode(),next=mode==='auto'?'day':mode==='day'?'night':'auto';localStorage.setItem(THEME_KEY,next);applyTheme();if(clientQuote)generateClientQuoteImage();}

// ---------- Supabase Auth / ruoli ----------
function authConfigured(){return /^https:\/\/.+\.supabase\.co$/i.test(String(PUBLIC_CONFIG.supabaseUrl||'')) && String(PUBLIC_CONFIG.supabaseAnonKey||'').length>20 && !String(PUBLIC_CONFIG.supabaseAnonKey).includes('INSERISCI')}
async function getSupabase(){
  if(!authConfigured()) throw new Error('Login non configurato: inserisci URL e chiave pubblica Supabase in config.js.');
  if(supabaseClient) return supabaseClient;
  const mod=await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.105.0/+esm');
  supabaseClient=mod.createClient(PUBLIC_CONFIG.supabaseUrl,PUBLIC_CONFIG.supabaseAnonKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true,experimental:{passkey:!!PUBLIC_CONFIG.enablePasskeys}}});
  supabaseClient.auth.onAuthStateChange((event,session)=>{authSession=session||null;authUser=session?.user||null;if(!session){authProfile=null;updateClientAccountUI();}if(event==='PASSWORD_RECOVERY')setTimeout(showRecoveryPasswordModal,100);});
  return supabaseClient;
}
async function syncAuthState(){
  if(!authConfigured()) return;
  try{
    const sb=await getSupabase(); const {data}=await sb.auth.getSession(); authSession=data.session||null;authUser=authSession?.user||null;
    if(authSession) await loadMyProfile();
  }catch(e){console.warn('Auth init non disponibile',e)}
}
async function loadMyProfile(){
  if(!authSession) {authProfile=null;return null;}
  const d=await fetchJson(apiBase()+'/api/me',{headers:authHeaders()},8000);authProfile=d.profile||null;updateClientAccountUI();return authProfile;
}
function showRecoveryPasswordModal(){
  openModal('Nuova password',`<p class="muted">Imposta una nuova password per il tuo account.</p><label>Nuova password<input id="recoveryPassword" type="password" autocomplete="new-password" placeholder="Almeno 8 caratteri"></label><div id="recoveryStatus" class="status-line"></div>`,[{label:'ANNULLA',cls:'ghost',fn:closeModal,keep:true},{label:'SALVA PASSWORD',cls:'primary',keep:true,fn:async()=>{const st=$('recoveryStatus');try{const pwd=$('recoveryPassword').value;if(pwd.length<8)throw new Error('Usa almeno 8 caratteri.');const sb=await getSupabase();const {error}=await sb.auth.updateUser({password:pwd});if(error)throw error;st.className='status-line ok';st.textContent='✓ Password aggiornata.';setTimeout(()=>{closeModal();openLogin()},700)}catch(e){st.className='status-line error';st.textContent='⚠ '+e.message}}}]);
}
async function loginEmail(){
  const st=$('authStatus');st.className='status-line';st.textContent='Accesso…';
  try{const sb=await getSupabase();const email=$('authEmail').value.trim(),password=$('authPassword').value;if(!email||!password)throw new Error('Inserisci email e password.');const {data,error}=await sb.auth.signInWithPassword({email,password});if(error)throw error;authSession=data.session;authUser=data.user;await loadMyProfile();st.className='status-line ok';st.textContent='✓ Accesso eseguito.';setTimeout(()=>authProfile?.role==='rider'?openRider():openClient(),150);}catch(e){st.className='status-line error';st.textContent='⚠ '+(e.message||e)}
}
async function signupClient(){
  const st=$('signupStatus');st.className='status-line';st.textContent='Creazione account…';
  try{const sb=await getSupabase();const email=$('signupEmail').value.trim(),password=$('signupPassword').value,name=clampText($('signupName').value,80),phone=digits($('signupPhone').value);const accountType=$('signupAccountType')?.value==='private'?'private':'business';if(!name)throw new Error('Inserisci nome locale/richiedente.');if(phone.length<9)throw new Error('Inserisci un telefono valido.');if(!email||password.length<8)throw new Error('Email valida e password di almeno 8 caratteri.');const {data,error}=await sb.auth.signUp({email,password,options:{emailRedirectTo:'https://app.sosrider.it/?hub=login',data:{display_name:name,phone,account_type:accountType}}});if(error)throw error;if(data.session){authSession=data.session;authUser=data.user;await loadMyProfile();await updateMyProfile({displayName:name,phone});st.className='status-line ok';st.textContent='✓ Account creato.';setTimeout(openClient,150);}else{st.className='status-line ok';st.textContent='✓ Account creato. Controlla la tua email per confermarlo, poi accedi.';}}
  catch(e){st.className='status-line error';st.textContent='⚠ '+(e.message||e)}
}
async function forgotPassword(){
  const email=$('authEmail').value.trim();if(!email){$('authStatus').className='status-line error';$('authStatus').textContent='Inserisci prima la tua email.';return;}
  try{const sb=await getSupabase();const {error}=await sb.auth.resetPasswordForEmail(email,{redirectTo:'https://app.sosrider.it/?hub=login'});if(error)throw error;$('authStatus').className='status-line ok';$('authStatus').textContent='✓ Email di recupero inviata.';}catch(e){$('authStatus').className='status-line error';$('authStatus').textContent='⚠ '+e.message}
}
async function loginPasskey(){
  const st=$('authStatus');st.className='status-line';st.textContent='Apro la passkey…';
  try{if(!PUBLIC_CONFIG.enablePasskeys)throw new Error('Passkey disattivata in config.js.');const sb=await getSupabase();if(!window.PublicKeyCredential)throw new Error('Questo browser non supporta WebAuthn/passkey.');const {data,error}=await sb.auth.signInWithPasskey();if(error)throw error;authSession=data.session;authUser=data.user;await loadMyProfile();st.className='status-line ok';st.textContent='✓ Accesso con passkey.';setTimeout(()=>authProfile?.role==='rider'?openRider():openClient(),150);}catch(e){st.className='status-line error';st.textContent='⚠ '+(e.message||e)}
}
async function registerPasskey(){
  try{if(!authSession)throw new Error('Accedi prima al tuo account.');if(!PUBLIC_CONFIG.enablePasskeys)throw new Error('Passkey disattivata.');const sb=await getSupabase();const {error}=await sb.auth.registerPasskey();if(error)throw error;alert('Passkey registrata su questo account. Puoi usarla dal login.');}catch(e){alert('Passkey non registrata: '+(e.message||e))}
}
async function logoutAccount(){try{const sb=await getSupabase();await sb.auth.signOut()}catch{}authSession=null;authUser=null;authProfile=null;stopAlarm();openHome();}
async function updateMyProfile(body){if(!authSession)return;const d=await fetchJson(apiBase()+'/api/me',{method:'PATCH',headers:authHeaders(),body:JSON.stringify(body)},8000);authProfile=d.profile||authProfile;updateClientAccountUI();}
function updateClientAccountUI(){
  const signed=authProfile?.role==='client'&&!!authSession;
  $('clientAccountCard').classList.toggle('hidden',!signed);
  $('clientGuestCard').classList.toggle('hidden',signed);
  if(!signed)return;
  const isPrivate=authUser?.user_metadata?.account_type==='private';
  $('clientAccountTypeLabel').textContent=isPrivate?'IL TUO PROFILO':'IL TUO LOCALE';
  $('clientAccountName').textContent=authProfile.displayName||authUser?.email||'Cliente';
  $('clientAccountEmail').textContent=authUser?.email||'';
  if(!$('cRequester').value&&authProfile.displayName)$('cRequester').value=authProfile.displayName;
  if(!$('cRequesterPhone').value&&authProfile.phone)$('cRequesterPhone').value=authProfile.phone;
  if(!$('cPickup').value&&authProfile.pickupAddress){
    $('cPickup').value=authProfile.pickupAddress;
    const lat=Number(authProfile.pickupLat),lon=Number(authProfile.pickupLon);
    clientPickup=Number.isFinite(lat)&&Number.isFinite(lon)?{label:authProfile.pickupAddress,lat,lon}:null;
    if(clientPickup)$('cPickupStatus').textContent='✓ Indirizzo salvato nel profilo';
  }
  updateClientPickupSummary();
}
function updateClientPickupSummary(){
  const summary=$('clientPickupSummary'),details=$('clientPickupDetails');
  if(!summary||!details)return;
  const name=$('cRequester').value.trim(),address=$('cPickup').value.trim(),phone=digits($('cRequesterPhone').value);
  summary.textContent=name?(name+(address?' · '+address:'')):'Inserisci i dati di ritiro';
  const complete=!!(name&&phone.length>=9&&address&&clientPickup?.lat!=null&&clientPickup?.lon!=null);
  details.classList.toggle('complete',complete);
  if(complete&&authProfile?.role==='client'&&details.dataset.initialized!==currentClientIdentity){
    details.open=false;details.dataset.initialized=currentClientIdentity;
  }
  if(!complete)details.open=true;
}
function updateClientFlowUI(){
  const onNew=$('clientPageNew')?.classList.contains('active');
  const activeOrder=!$('clientRequestStatus').classList.contains('hidden');
  const step=activeOrder?3:clientQuote?2:1;
  document.querySelectorAll('[data-client-step]').forEach(el=>el.classList.toggle('active',Number(el.dataset.clientStep)===step));
  const floating=$('clientFloatingAction');
  floating.classList.toggle('hidden',!onNew||activeOrder||!!clientQuote);
  $('clientFlowAction').textContent=clientQuote?'CONFERMA E INVIA RICHIESTA →':'CALCOLA TARIFFA →';
  $('clientFlowActionHint').textContent=clientQuote?'Verifica il totale prima di confermare':'Poi vedi il prezzo e decidi se inviare';
}
function switchClientPage(page){
  const pages=['new','requests','history','analytics'];
  const target=pages.includes(page)?page:'new';
  for(const p of pages){const id='clientPage'+p[0].toUpperCase()+p.slice(1);$(id).classList.toggle('active',p===target);}
  document.querySelectorAll('[data-client-page]').forEach(b=>{
    const active=b.dataset.clientPage===target;b.classList.toggle('active',active);b.setAttribute('aria-current',active?'page':'false');
  });
  if(target!=='new'){renderClientRecent();}
  updateClientFlowUI();
  window.scrollTo({top:0,behavior:'instant'});
}

// ---------- Disponibilità pubblica ----------
async function refreshAvailability(){
  try{const d=await fetchJson(apiBase()+'/api/availability',{headers:{Accept:'application/json'}},6000);currentAvailability=d.availability||d;renderAvailability();return currentAvailability}catch(e){currentAvailability=null;renderAvailability(e);return null}
}
function clockOnly(iso){if(!iso)return'—';const d=new Date(iso);return Number.isNaN(d.getTime())?'—':d.toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit'});}
function etaRange(x){if(!x)return'';const a=clockOnly(x.windowStart||x.at),b=clockOnly(x.windowEnd||x.at);return a&&b&&a!==b?`${a}–${b}`:a;}
function availabilityCopy(a){if(!a)return{mode:'loading',title:'Stato rider non disponibile',text:'Riprova tra poco o usa WhatsApp.'};if(a.mode==='available')return{mode:'available',title:'Rider disponibile',text:`Partenza indicativa ${a.availableEtaMin||5}-${a.availableEtaMax||10} min · ETA e-bike 30 km/h`};if(a.mode==='busy')return{mode:'busy',title:`Rider occupato · ${a.active||1} attiv${(a.active||1)===1?'a':'e'}`,text:a.nextAvailableAt?`Prossimo slot ~${clockOnly(a.nextAvailableAt)} · circa ${a.etaMin||0} min`:`Nuova partenza stimata ~${a.etaMin||25} min`};return{mode:'offline',title:'Rider non disponibile',text:'Puoi fare il preventivo, ma l’invio automatico è temporaneamente sospeso.'}}
function renderAvailability(){
  // Evidenzia solo lo stato effettivamente confermato dal server D1.
  const known=typeof currentAvailability?.enabled==='boolean';
  const isOn=known&&currentAvailability.enabled;
  const isOff=known&&!currentAvailability.enabled;
  const onBtn=$('riderAvailableBtn'),offBtn=$('riderOfflineBtn');
  if(onBtn){onBtn.classList.toggle('is-selected',isOn);onBtn.setAttribute('aria-pressed',String(isOn));}
  if(offBtn){offBtn.classList.toggle('is-selected',isOff);offBtn.setAttribute('aria-pressed',String(isOff));}
  const c=availabilityCopy(currentAvailability);['homeAvailability','clientAvailability'].forEach(id=>{const el=$(id);if(!el)return;el.className='availability-card '+c.mode;el.querySelector('b').textContent=c.title;el.querySelector('small').textContent=c.text;});
  if($('riderAvailabilityTitle')){const dot=$('riderAvailabilityDot');dot.className='availability-dot '+c.mode;$('riderAvailabilityTitle').textContent=c.title;$('riderAvailabilityText').textContent=c.text;const anchor=currentAvailability?.firstPickupEtaMin??currentAvailability?.etaPerJob;if(anchor)$('riderEtaSelect').value=String(anchor);}
}
function startAvailabilityPolling(){stopAvailabilityPolling();availabilityPolling=setInterval(refreshAvailability,8000)}
function stopAvailabilityPolling(){if(availabilityPolling){clearInterval(availabilityPolling);availabilityPolling=null}}
async function setRiderAvailability(enabled){
  try{
    const eta=Number($('riderEtaSelect').value)||15;
    const d=await fetchJson(apiBase()+'/api/rider/availability',{method:'PATCH',headers:riderHeaders(),body:JSON.stringify({enabled,etaPerJob:eta})},8000);
    currentAvailability=d.availability;
    renderAvailability();
    if(enabled){
      startRiderLocationTracking();
      captureRiderLocationOnce(true).catch(()=>{});
    }else{
      stopRiderLocationTracking();
    }
  }catch(e){alert('Stato rider non aggiornato: '+e.message)}
}

// ---------- Posizione Rider / Dispatch ----------
function riderLocationAgeSec(loc=riderLocation){
  const ts=Date.parse(loc?.capturedAt||'');
  return Number.isFinite(ts)?Math.max(0,Math.floor((Date.now()-ts)/1000)):null;
}
function renderRiderGpsStatus(){
  const el=$('riderGpsStatus'); if(!el)return;
  const loc=riderLocation||serverRiderLocation;
  const age=riderLocationAgeSec(loc);
  if(riderLocationError){
    el.className='rider-gps-status warn';
    el.innerHTML=`${icon('warning','mini-inline-icon')} GPS: ${esc(riderLocationError)}`;
    return;
  }
  if(!loc){
    el.className='rider-gps-status idle';
    el.innerHTML=`${icon('navigation','mini-inline-icon')} GPS: in attesa di posizione…`;
    return;
  }
  const fresh=age!=null&&age<=90;
  const acc=Number(loc.accuracyM);
  el.className='rider-gps-status '+(fresh?'ok':'warn');
  el.innerHTML=`${icon('navigation','mini-inline-icon')} GPS ${fresh?'aggiornato':'da aggiornare'} · ${age==null?'—':age+'s'}${Number.isFinite(acc)?' · ±'+Math.round(acc)+' m':''}`;
}
async function sendRiderLocation(loc,force=false){
  if(!loc||authProfile?.role!=='rider'||!authSession)return null;
  const now=Date.now();
  if(!force && now-riderLocationLastSentAt<RIDER_LOCATION_SEND_MS)return null;
  riderLocationLastSentAt=now;
  const d=await fetchJson(apiBase()+'/api/rider/location',{
    method:'PATCH',
    headers:riderHeaders(),
    body:JSON.stringify({
      lat:loc.lat,lon:loc.lon,accuracyM:loc.accuracyM,
      speedMps:loc.speedMps,headingDeg:loc.headingDeg,
      capturedAt:loc.capturedAt,source:'pwa'
    })
  },7000);
  serverRiderLocation=d.location||serverRiderLocation;
  renderRiderGpsStatus();
  return d.location;
}
function positionToRiderLocation(pos){
  return {
    lat:Number(pos.coords.latitude),
    lon:Number(pos.coords.longitude),
    accuracyM:Number(pos.coords.accuracy)||null,
    speedMps:Number.isFinite(Number(pos.coords.speed))?Number(pos.coords.speed):null,
    headingDeg:Number.isFinite(Number(pos.coords.heading))?Number(pos.coords.heading):null,
    capturedAt:new Date(pos.timestamp||Date.now()).toISOString()
  };
}
function onRiderPosition(pos){
  riderLocation=positionToRiderLocation(pos);
  riderLocationError='';
  renderRiderGpsStatus();
  sendRiderLocation(riderLocation,false).catch(e=>{
    console.warn('Invio GPS rider fallito',e);
    riderLocationError='posizione locale ok, sync server non riuscita';
    renderRiderGpsStatus();
  });
}
function onRiderPositionError(err){
  const map={1:'permesso posizione negato',2:'posizione non disponibile',3:'timeout GPS'};
  riderLocationError=map[err?.code]||'GPS non disponibile';
  renderRiderGpsStatus();
}
function startRiderLocationTracking(){
  if(riderGeoWatchId!=null||!navigator.geolocation||authProfile?.role!=='rider')return;
  riderLocationError='';
  riderGeoWatchId=navigator.geolocation.watchPosition(
    onRiderPosition,
    onRiderPositionError,
    {enableHighAccuracy:true,maximumAge:8000,timeout:15000}
  );
  renderRiderGpsStatus();
}
function stopRiderLocationTracking(){
  if(riderGeoWatchId!=null&&navigator.geolocation){
    navigator.geolocation.clearWatch(riderGeoWatchId);
  }
  riderGeoWatchId=null;
}
async function captureRiderLocationOnce(force=true){
  if(!navigator.geolocation||authProfile?.role!=='rider')return null;
  return new Promise((resolve,reject)=>{
    navigator.geolocation.getCurrentPosition(async pos=>{
      try{
        onRiderPosition(pos);
        const loc=positionToRiderLocation(pos);
        const saved=await sendRiderLocation(loc,force);
        resolve(saved||loc);
      }catch(e){reject(e)}
    },reject,{enableHighAccuracy:true,maximumAge:5000,timeout:8000});
  });
}
function dispatchDecisionMarkup(r){
  const d=r?.dispatch; if(!d)return'';
  const cls=d.level==='green'?'green':d.level==='red'?'red':'yellow';
  const km=d.incrementalKm==null?'—':Number(d.incrementalKm).toFixed(1)+' km';
  const gps=d.locationFresh?'GPS live':'GPS non live';
  return `<div class="dispatch-decision ${cls}">
    <div class="dispatch-decision-head"><b>${d.level==='green'?'🟢':d.level==='red'?'🔴':'🟡'} ${esc(d.label||'VALUTA')}</b><span>~${Number(d.pickupEtaMin)||0} min al ritiro</span></div>
    <p>${esc(d.reason||'')}</p>
    <small>${esc(d.recommendation||'')} · trasferimento ${esc(km)} · ${esc(gps)}</small>
  </div>`;
}

// ---------- Audio / feedback ----------
function getAudioCtx(kind='client'){const C=window.AudioContext||window.webkitAudioContext;if(!C)return null;if(kind==='alarm'){if(!alarmAudioCtx)alarmAudioCtx=new C();return alarmAudioCtx}if(!clientAudioCtx)clientAudioCtx=new C();return clientAudioCtx}
function tone(ctx,freq,duration=.14,volume=.18,delay=0){if(!ctx)return;const o=ctx.createOscillator(),g=ctx.createGain();o.frequency.value=freq;o.type='sine';g.gain.setValueAtTime(0.0001,ctx.currentTime+delay);g.gain.exponentialRampToValueAtTime(volume,ctx.currentTime+delay+.01);g.gain.exponentialRampToValueAtTime(.0001,ctx.currentTime+delay+duration);o.connect(g).connect(ctx.destination);o.start(ctx.currentTime+delay);o.stop(ctx.currentTime+delay+duration+.02)}
function playDing(){const c=getAudioCtx('client');if(!c)return;c.resume?.();tone(c,880,.12,.13);tone(c,1320,.16,.10,.11)}
function alarmBurst(){const c=getAudioCtx('alarm');if(c){c.resume?.();tone(c,740,.22,.38);tone(c,980,.22,.38,.28);tone(c,740,.22,.38,.56)}if(navigator.vibrate)navigator.vibrate([420,140,420,140,650]);}
function updateAlarmUI(pushText=''){
  if(pushText) alarmUiText=pushText;
  const label=alarmUiText || (riderPushRegistered?'iPhone registrato sul server':'Push da attivare o verificare');
  if($('mRiderAlarmState')) $('mRiderAlarmState').textContent=label;
  if($('mEnableRiderAlarm')) $('mEnableRiderAlarm').innerHTML=icon('bell','btn-icon')+' '+(riderPushRegistered?'RIPARA PUSH':'ATTIVA PUSH');
}
function base64UrlToUint8Array(v){
  const s=String(v||'').replace(/-/g,'+').replace(/_/g,'/');
  const pad='='.repeat((4-s.length%4)%4);
  const raw=atob(s+pad);
  return Uint8Array.from(raw,c=>c.charCodeAt(0));
}
function isStandalonePwa(){
  return window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone===true;
}
async function setupBackgroundPush({askPermission=true}={}){
  if(!authSession||authProfile?.role!=='rider')throw new Error('Accedi come Rider prima di attivare le push.');
  if(!('serviceWorker'in navigator) || !('PushManager'in window) || !('Notification'in window))throw new Error('Questo dispositivo/browser non supporta Web Push.');
  if(/iPhone|iPad|iPod/i.test(navigator.userAgent) && !isStandalonePwa())throw new Error('Su iPhone aggiungi SOS Rider alla schermata Home e aprila dall’icona.');
  const permission=askPermission?await Notification.requestPermission():Notification.permission;
  if(permission!=='granted')throw new Error('Permesso notifiche non concesso.');
  const reg=await navigator.serviceWorker.ready;
  const key=PUBLIC_CONFIG.vapidPublicKey;
  if(!key)throw new Error('Chiave Web Push non configurata.');
  const expected=base64UrlToUint8Array(key);
  let sub=await reg.pushManager.getSubscription();
  // Chiave Web Push ruotata: le sottoscrizioni precedenti non sono più valide.
  if(sub){
    const actualKey=sub.options?.applicationServerKey;
    const actual=actualKey?new Uint8Array(actualKey):null;
    if(!actual||actual.length!==expected.length||actual.some((v,i)=>v!==expected[i])){
      await sub.unsubscribe();
      sub=null;
    }
  }
  if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:expected});
  const confirmed=await fetchJson(apiBase()+'/api/rider/push/subscribe',{
    method:'POST',
    headers:riderHeaders(),
    body:JSON.stringify({subscription:sub.toJSON(),device:clampText(navigator.userAgent,220)})
  },9000);
  if(!confirmed?.ok||!confirmed?.push)throw Error('Il server non ha confermato la push.');
  riderPushRegistered=true;
  localStorage.setItem('sosRiderPushEnabledV10','1');
  return sub;
}
async function enableAlarm(){
  alarmEnabled=true;
  localStorage.setItem('sosRiderAlarmEnabledV10','1');
  const c=getAudioCtx('alarm');
  await c?.resume?.();
  alarmBurst();
  setTimeout(()=>navigator.vibrate?.(0),900);
  updateAlarmUI('Attivo su questo dispositivo · attivo le push…');
  try{
    await setupBackgroundPush();
    updateAlarmUI('✓ Registrazione server riuscita · esegui TEST PUSH');
  }catch(e){
    console.warn('Web Push non attiva',e);
    riderPushRegistered=false;
    updateAlarmUI('⚠ Push non attive: '+(e.message||e));
  }
}

async function diagnoseRiderPush(){
  const el=$('mPushDiagnostics');if(!el)return;
  let sw=false,subscription=false;
  try{
    if('serviceWorker'in navigator){
      const reg=await navigator.serviceWorker.getRegistration('./');
      sw=!!reg?.active;
      subscription=!!(await reg?.pushManager?.getSubscription());
    }
    const lines=[
      'PWA da Home: '+(isStandalonePwa()?'OK':'NO'),
      'Permesso iOS: '+(('Notification'in window)?Notification.permission:'non supportato'),
      'Service Worker: '+(sw?'OK':'ASSENTE'),
      'Subscription iPhone: '+(subscription?'PRESENTE':'ASSENTE'),
      'Registrazione Cloudflare: '+(riderPushRegistered?'CONFERMATA':'NON CONFERMATA')
    ];
    el.textContent=lines.join(' · ');
  }catch(e){el.textContent='Diagnostica incompleta: '+(e.message||e);}
}

async function testRiderPush(){
  const b=$('mTestPush');
  if(b){b.disabled=true;b.textContent='TEST…';}
  try{
    const d=await fetchJson(apiBase()+'/api/rider/push/test',{method:'POST',headers:riderHeaders(),body:'{}'},10000);
    updateAlarmUI((d.sent||0)>0?`Provider push: ${d.sent} invio/i accettato/i; verifica il telefono`:'⚠ ZERO notifiche inviate: attiva le push su questo iPhone');
  }catch(e){
    updateAlarmUI('Test push non disponibile · '+(e.message||e));
  }finally{
    if(b){b.disabled=false;b.textContent='TEST PUSH';}
  }
}
async function showRiderSystemNotification(title,body,tag='sos-rider'){
  try{
    if(!('serviceWorker' in navigator) || Notification.permission!=='granted')return false;
    const reg=await navigator.serviceWorker.ready;
    await reg.showNotification(title,{
      body,
      icon:'./icon-192.png',
      badge:'./icon-192.png',
      tag,
      renotify:true,
      requireInteraction:true,
      data:{url:'./?hub=rider'}
    });
    return true;
  }catch(e){console.warn('Notifica sistema non disponibile',e);return false}
}
function startAlarm(code){
  if(!alarmEnabled||alarmActiveCode===code||$('riderHub')?.classList.contains('hidden'))return;
  stopAlarm();
  alarmActiveCode=code;
  alarmBurst();
  alarmTimer=setInterval(alarmBurst,1400);
  let ov=document.getElementById('alarmOverlay');
  if(!ov){
    ov=document.createElement('div');
    ov.id='alarmOverlay';
    ov.className='alarm-overlay';
    ov.innerHTML='<div>'+icon('bell','alarm-icon')+' NUOVA RICHIESTA SOS RIDER</div>';
    document.body.appendChild(ov)
  }
  ov.classList.remove('hidden');
  showRiderSystemNotification('SOS Rider · Nuova richiesta',code,code);
}
function stopAlarm(code){if(code&&alarmActiveCode&&code!==alarmActiveCode)return;if(alarmTimer)clearInterval(alarmTimer);alarmTimer=null;alarmActiveCode=null;navigator.vibrate?.(0);document.getElementById('alarmOverlay')?.classList.add('hidden')}

// ---------- Autocomplete indirizzi ----------
function featureLabel(f){
  const p=f?.properties||{}, street=p.street||(p.osm_key==='highway'?p.name:''), house=p.housenumber||'', town=p.city||p.locality||p.district||p.county||'';
  const parts=[];
  if(street) parts.push(street+(house?' '+house:'')); else if(p.name) parts.push(p.name);
  if(town&&!parts.includes(town)) parts.push(town);
  if(p.postcode) parts.push(p.postcode);
  if(p.state && p.state!==town) parts.push(p.state);
  return parts.filter(Boolean).join(', ');
}
async function directPhoton(query,controller){
  const u=new URL('https://photon.komoot.io/api/');
  u.searchParams.set('q',query);
  u.searchParams.set('limit','7');
  u.searchParams.set('lat','44.783');
  u.searchParams.set('lon','10.884');
  const r=await fetch(u.toString(),{signal:controller.signal,cache:'no-store',headers:{Accept:'application/json'}});
  if(!r.ok)throw new Error('Photon non disponibile');
  const d=await r.json();
  return d.features||[];
}
async function searchAddresses(query, slotKey){
  const existing = searchSlots.get(slotKey);
  existing?.controller?.abort();
  const controller = new AbortController();
  searchSlots.set(slotKey, {...existing, controller});

  // 1) Worker SOS Rider
  try{
    const u = new URL(apiBase()+'/api/address');
    u.searchParams.set('q', query);
    const res = await fetch(u.toString(), {signal:controller.signal, cache:'no-store', headers:{Accept:'application/json'}});
    if(res.ok){
      const d=await res.json();
      if(Array.isArray(d.features) && d.features.length) return d.features;
    }
  }catch(e){ if(e.name==='AbortError') throw e; }

  // 2) Fallback diretto Photon
  return directPhoton(query,controller);
}
function normalizeStreetAddress(value){
  return String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'')
    .toLowerCase().replace(/\bp\.\s*zza\b/g,'piazza').replace(/\b(?:mo|italia|emilia romagna)\b/g,' ')
    .replace(/[^a-z0-9]+/g,' ').trim().replace(/ +/g,' ');
}
function exactStreetAddress(query,features){
  const address=normalizeStreetAddress(query);
  const matches=features.filter(({properties:p,geometry})=>{
    if(!p?.street || !p.housenumber || !geometry?.coordinates?.slice(0,2).every(Number.isFinite) || geometry.coordinates.length<2)return false;
    const street=normalizeStreetAddress(p.street);
    const number=normalizeStreetAddress(p.housenumber).replace(/ /g,'');
    const towns=[p.city,p.locality,p.district].filter(Boolean).map(normalizeStreetAddress);
    const postcode=normalizeStreetAddress(p.postcode);
    return towns.some(town=>town && [town,postcode+' '+town,town+' '+postcode].some(locality=>
      [street+' '+number,street+' '+normalizeStreetAddress(p.housenumber)].some(line=>address===line+' '+locality.trim())
    ));
  });
  if(!matches.length)return null;
  const first=matches[0];
  const [lon,lat]=first.geometry.coordinates;
  // The same civic may be mapped both as an address and as an establishment.
  return matches.every(({geometry:{coordinates:c}})=>Math.abs(c[0]-lon)<0.00025 && Math.abs(c[1]-lat)<0.00025) ? first : null;
}
function wireAutocomplete({inputId,boxId,statusId,mapsId,slotKey,onSelect,signal,verifyExact=false}){
  const input=$(inputId), box=$(boxId), status=$(statusId);
  let timer=null, features=[], revision=0;
  const close=()=>box.classList.add('hidden');
  const message=(value,state='')=>{
    status.textContent=value;
    if(!verifyExact)return;
    status.classList.toggle('error',state==='error');
    status.classList.toggle('ok',state==='ok');
    input.setAttribute('aria-invalid',String(state==='error'));
  };
  const select=f=>{
    const [lon,lat]=f?.geometry?.coordinates||[];
    if(!Number.isFinite(lon)||!Number.isFinite(lat))return;
    const chosen={label:featureLabel(f)||input.value.trim(),lon,lat};
    input.value=chosen.label; onSelect(chosen); close(); message('✓ Indirizzo verificato','ok');
  };
  const lookup=()=>{
    const request=++revision;
    onSelect(null);
    clearTimeout(timer);
    searchSlots.get(slotKey)?.controller?.abort();
    close();
    const q=input.value.trim();
    if(q.length<3){
      message(verifyExact?'Inserisci via, civico e località.':'Scrivi almeno 3 caratteri e seleziona un risultato.',verifyExact?'error':'');
      return;
    }
    message('Cerco indirizzi…');
    timer=setTimeout(async()=>{
      try{
        if(!input.isConnected)return;
        const results=await searchAddresses(q,slotKey);
        if(!input.isConnected || request!==revision)return;
        features=results.filter(f=>{
          const [lon,lat]=f?.geometry?.coordinates||[];
          if(!Number.isFinite(lon)||!Number.isFinite(lat))return false;
          if(!verifyExact)return true;
          const p=f.properties||{};
          return (!p.countrycode || p.countrycode.toUpperCase()==='IT') && (p.street || p.osm_key==='highway' || p.osm_value==='square');
        });
        if(verifyExact){
          const exact=exactStreetAddress(q,features);
          if(exact){select(exact);return;}
          message('⚠ Indirizzo non verificato. Controlla via, civico e località oppure scegli un civico dai suggerimenti.','error');
        }else if(!features.length){
          message('Nessun indirizzo trovato.');
        }else{
          message('Seleziona l’indirizzo corretto.');
        }
        if(!features.length)return;
        box.innerHTML=features.slice(0,7).map((f,i)=>`<button class="suggestion" type="button" data-i="${i}"><strong>${esc(featureLabel(f)||f.properties?.name||'Indirizzo')}</strong><span>${esc(verifyExact&&!f.properties?.housenumber?'Via trovata · aggiungi il civico':[f.properties?.postcode,f.properties?.city||f.properties?.locality||f.properties?.district,f.properties?.state].filter(Boolean).join(' · '))}</span></button>`).join('');
        box.classList.remove('hidden');
      }catch(e){ if(e.name!=='AbortError' && input.isConnected && request===revision){close();message('⚠ Ricerca indirizzi non disponibile. Riprova.', 'error');} }
    },280);
  };
  input.addEventListener('input',lookup);
  box.addEventListener('click',e=>{
    const b=e.target.closest('[data-i]'); if(!b) return;
    const f=features[Number(b.dataset.i)];
    if(verifyExact && !f?.properties?.housenumber){
      const p=f.properties;
      const street=p.street||p.name||input.value.trim();
      const town=p.city||p.locality||p.district;
      input.value=town?street+', '+town:street;
      close();
      message('⚠ Via trovata. Aggiungi il numero civico.','error');
      input.focus();
      input.setSelectionRange(street.length,street.length);
      return;
    }
    select(f);
  });
  if(mapsId) $(mapsId).addEventListener('click',()=>{ const q=input.value.trim(); if(q) window.open(mapsSearch(q),'_blank','noopener'); });
  if(!verifyExact)document.addEventListener('click',e=>{ if(!box.contains(e.target) && e.target!==input) close(); },{signal});
  signal?.addEventListener('abort',()=>{
    ++revision;
    clearTimeout(timer);
    searchSlots.get(slotKey)?.controller?.abort();
    searchSlots.delete(slotKey);
  },{once:true});
  if(verifyExact)lookup();
}

// ---------- Client hub ----------
function setDefaultReadyTime(){
  if($('cReadyTime').value) return;
  const d=new Date(Date.now()+30*60000); d.setMinutes(Math.ceil(d.getMinutes()/5)*5,0,0);
  $('cReadyTime').value=`${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
  updateLateHint();
}
function updateLateHint(){
  const late=isLateTime($('cReadyTime').value);
  $('cLateHint').innerHTML=late ? '<b class="late-active">+2,00 € serale applicati automaticamente.</b>' : 'Il supplemento serale si applica automaticamente dopo le 22:30.';
}
function clientFormData(){
  return {
    requesterName:clampText($('cRequester').value,80), requesterPhone:digits($('cRequesterPhone').value),
    pickupAddress:clampText($('cPickup').value,180), pickupLat:clientPickup?.lat??null, pickupLon:clientPickup?.lon??null,
    readyTime:$('cReadyTime').value,
    recipientName:clampText($('cRecipient').value,80), recipientPhone:digits($('cRecipientPhone').value),
    deliveryAddress:clampText($('cDelivery').value,180), deliveryLat:clientDelivery?.lat??null, deliveryLon:clientDelivery?.lon??null,
    service:clientVehicle, payment:$('cPayment').value, orderTotal:$('cPayment').value==='cash'?num($('cOrderTotal').value):0,
    notes:clampText($('cNotes').value,400)
  };
}
function validateClientForm(forQuote=true){
  const d=clientFormData(), missing=[];
  if(!d.requesterName) missing.push('nome locale/richiedente');
  if(d.requesterPhone.length<9) missing.push('telefono referente');
  if(!d.pickupAddress || !clientPickup) missing.push('indirizzo ritiro selezionato');
  if(!d.readyTime) missing.push('orario ordine pronto');
  if(!d.recipientName) missing.push('destinatario');
  if(d.recipientPhone.length<9) missing.push('telefono destinatario');
  if(!d.deliveryAddress || !clientDelivery) missing.push('indirizzo consegna selezionato');
  if(d.payment==='cash' && d.orderTotal<=0) missing.push('importo ordine da incassare');
  if(missing.length){ throw new Error('Completa: '+missing.join(', ')+'.'); }
  if(forQuote && (!clientPickup?.lat || !clientDelivery?.lat)) throw new Error('Seleziona gli indirizzi dai suggerimenti reali.');
  return d;
}
function hideClientQuote(){ $('clientQuoteSection').classList.add('hidden'); updateClientFlowUI(); }
function invalidateClientQuote(){ clientQuote=null; clientSubmissionId=null; hideClientQuote(); }
async function getValidatedDeliveryQuote(d){
  await requireCurrentPricingBackend();
  const res=await fetchJson(apiBase()+'/api/quote',{method:'POST',headers:{'Accept':'application/json','Content-Type':'application/json'},body:JSON.stringify({pickupLat:d.pickupLat,pickupLon:d.pickupLon,deliveryLat:d.deliveryLat,deliveryLon:d.deliveryLon,service:d.service,readyTime:d.readyTime})},10000);
  const q=res.quote;if(!q||![q.distanceKm,q.totalFee,q.baseFee,q.lateFee].every(v=>v!=null&&Number.isFinite(Number(v))))throw new Error('Preventivo server non disponibile.');
  const expected=tariffFor(Number(q.distanceKm),d.service,d.readyTime);
  const weatherFee=Number(q.weatherFee||0);
  if(![0,3].includes(weatherFee)||
     Math.abs(Number(q.baseFee)-expected.base)>0.001||
     Math.abs(Number(q.lateFee)-expected.lateFee)>0.001||
     Math.abs(Number(q.totalFee)-(expected.total+weatherFee))>0.001||
     Number(q.extraStopFee||0)!==0){
    throw new Error('Tariffario in aggiornamento sul server. Per ora richiedi il preventivo su WhatsApp.');
  }
  const quote={distanceKm:Number(q.distanceKm),durationMin:Number(q.durationMin)||0,source:q.routeSource||'server',base:Number(q.baseFee),lateFee:Number(q.lateFee)||0,weatherFee,total:Number(q.totalFee),micro:!!q.microDelivery,service:d.service,readyTime:d.readyTime,createdAt:Date.now()};
  return {quote,availability:res.availability};
}

async function calculateClientQuote(){
  const status=$('clientFormStatus'); status.className='status-line'; status.textContent='Calcolo percorso e tariffa sul server…';
  try{
    const d=validateClientForm(true);
    const res=await getValidatedDeliveryQuote(d);
    clientQuote=res.quote;
    clientSubmissionId=null;
    currentAvailability=res.availability||currentAvailability;renderAvailability();renderClientQuote();await generateClientQuoteImage();
    $('clientQuoteSection').classList.remove('hidden');updateClientFlowUI();$('clientQuoteSection').scrollIntoView({behavior:'smooth',block:'start'});
    status.className='status-line ok';status.textContent='✓ Preventivo pronto e verificato dal server. Puoi modificarlo oppure inviare la richiesta.';
    $('serviceSuggestion').classList.add('hidden');
  }catch(e){status.className='status-line error';status.textContent='⚠ '+e.message;status.scrollIntoView({behavior:'smooth',block:'center'});}
}

function renderClientQuote(){
  if(!clientQuote) return;
  $('cqService').textContent=vehicleLabel(clientQuote.service);
  $('cqTotal').textContent=money(clientQuote.total);
  $('cqDistance').textContent=`${clientQuote.distanceKm.toFixed(1)} km`;
  $('cqBase').textContent=money(clientQuote.base);
  $('cqLateRow').classList.toggle('hidden', !clientQuote.lateFee);
  $('cqLateNotice').classList.toggle('hidden', !clientQuote.lateFee);
  $('cqWeatherRow').classList.toggle('hidden', !clientQuote.weatherFee);
  $('clientQuoteRouteBadge').textContent='PERCORSO CALCOLATO';
}

function wrapText(ctx,text,x,y,maxWidth,lineHeight,maxLines=3){
  const words=String(text||'').split(/\s+/); let line='', lines=0;
  for(let i=0;i<words.length;i++){
    const test=line?line+' '+words[i]:words[i];
    if(ctx.measureText(test).width>maxWidth && line){ ctx.fillText(line,x,y); y+=lineHeight; lines++; line=words[i]; if(lines>=maxLines-1) break; }
    else line=test;
  }
  if(line && lines<maxLines){ ctx.fillText(line,x,y); y+=lineHeight; }
  return y;
}
async function generateClientQuoteImage(){
  if(!clientQuote) return;
  const d=clientFormData(), c=document.createElement('canvas'); c.width=1080; c.height=1350; const x=c.getContext('2d');
  const day=document.documentElement.dataset.theme==='day';const bg=day?'#f4f5f6':'#070707',panel=day?'#ffffff':'#141414',text=day?'#17191c':'#ffffff',muted=day?'#666b73':'#aaaaaa',line=day?'#d7d9dd':'#665700',accent='#ffd000',soft=day?'#fff4b8':'#211c00';
  x.fillStyle=bg;x.fillRect(0,0,c.width,c.height);x.fillStyle=accent;x.fillRect(0,0,20,c.height);x.fillStyle=panel;x.fillRect(66,60,950,1230);x.strokeStyle=accent;x.lineWidth=3;x.strokeRect(66,60,950,1230);
  const logo=new Image();logo.src='logo-sos-rider.png';await logo.decode().catch(()=>{});try{x.drawImage(logo,100,85,210,210)}catch{}
  x.fillStyle=day?'#8b6a00':accent;x.font='900 38px Arial';x.fillText('PREVENTIVO CONSEGNA',340,132);x.fillStyle=text;x.font='900 30px Arial';x.fillText('SOS RIDER CARPI-SOLIERA',340,180);x.fillStyle=muted;x.font='22px Arial';x.fillText('Il tuo rider di emergenza',340,220);
  x.strokeStyle=accent;x.lineWidth=4;x.beginPath();x.moveTo(105,320);x.lineTo(975,320);x.stroke();let y=370;
  const field=(label,value)=>{x.fillStyle=muted;x.font='700 18px Arial';x.fillText(label.toUpperCase(),110,y);y+=34;x.fillStyle=text;x.font='800 28px Arial';y=wrapText(x,value||'—',110,y,850,34,2);y+=28;};
  field('Locale / richiedente',d.requesterName);field('Ritiro',d.pickupAddress);field('Consegna',d.deliveryAddress);field('Ordine pronto',d.readyTime+(clientQuote.lateFee?' · supplemento serale +2 €':''));field('Servizio',vehicleLabel(clientQuote.service));field('Distanza calcolata',`${clientQuote.distanceKm.toFixed(1)} km`);
  x.fillStyle=soft;x.fillRect(100,y-5,880,150);x.strokeStyle=line;x.strokeRect(100,y-5,880,150);x.fillStyle=muted;x.font='700 19px Arial';x.fillText('TOTALE CONSEGNA',125,y+35);x.fillStyle=day?'#8a6b00':accent;x.font='900 62px Arial';x.fillText(money(clientQuote.total),125,y+104);y+=180;
  x.fillStyle=muted;x.font='20px Arial';x.fillText(`Tariffa base ${money(clientQuote.base)}${clientQuote.lateFee?'  +  serale €2,00':''}${clientQuote.weatherFee?'  +  meteo avverso €3,00':''}`,110,y);y+=38;x.fillStyle=text;x.font='700 20px Arial';x.fillText('Tariffa verificata dal server · richiesta soggetta a disponibilità rider.',110,y);y+=45;x.fillStyle=muted;x.font='20px Arial';x.fillText('WhatsApp Marcello · 349 515 3092',110,1240);$('clientQuoteImage').src=c.toDataURL('image/png');
}

function clientHistory(){try{return JSON.parse(localStorage.getItem(clientScopedKey(CLIENT_HISTORY_KEY))||'[]')}catch{return[]}}
function clientIsFinal(status){return ['delivered','completed','cancelled','rejected'].includes(String(status||'').toLowerCase());}
function clientHiddenCodes(){
  try{return new Set(JSON.parse(localStorage.getItem(clientScopedKey(CLIENT_HIDDEN_KEY))||'[]'));}catch{return new Set();}
}
function clientCurrentActiveCode(){
  try{return JSON.parse(localStorage.getItem(clientScopedKey(CLIENT_ACTIVE_KEY))||'null')?.code||'';}catch{return '';}
}
function hideClientHistory(index){
  const item=recentClientItems[Number(index)];
  if(!item?.code)return;
  const signed=authProfile?.role==='client'&&!!authSession;
  if(item.code===clientCurrentActiveCode()&&!clientIsFinal(item.status)){alert('Questa consegna è ancora attiva. Puoi rimuoverla dopo che sarà conclusa.');return;}
  if(signed&&!clientIsFinal(item.status)){alert('Puoi nascondere soltanto le richieste concluse.');return;}
  if(!confirm(signed?'Nascondere questa consegna su questo dispositivo? Rimarrà salvata sul server SOS Rider.':'Eliminare questa richiesta dallo storico di questo telefono? La consegna sul server non sarà cancellata.'))return;
  if(signed){const codes=clientHiddenCodes();codes.add(item.code);localStorage.setItem(clientScopedKey(CLIENT_HIDDEN_KEY),JSON.stringify([...codes]));}
  else{localStorage.setItem(clientScopedKey(CLIENT_HISTORY_KEY),JSON.stringify(clientHistory().filter(x=>x.code!==item.code)));}
  recentClientItems=recentClientItems.filter(x=>x.code!==item.code);
  renderClientRecent();
}
function clearClientHistory(){
  const signed=authProfile?.role==='client'&&!!authSession,active=clientCurrentActiveCode();
  const eligible=recentClientItems.filter(x=>x.code!==active&&(signed?clientIsFinal(x.status):true));
  if(!eligible.length){alert('Non ci sono richieste concluse da ripulire.');return;}
  const what=signed?'nascoste su questo dispositivo (non cancellate dal server)':'eliminate dallo storico di questo dispositivo';
  if(!confirm('Ripulire '+eligible.length+' richieste? Saranno '+what+'. Le eventuali consegne attive resteranno visibili.'))return;
  const removeCodes=new Set(eligible.map(x=>x.code));
  if(signed){const codes=clientHiddenCodes();for(const code of removeCodes)codes.add(code);localStorage.setItem(clientScopedKey(CLIENT_HIDDEN_KEY),JSON.stringify([...codes]));}
  else{localStorage.setItem(clientScopedKey(CLIENT_HISTORY_KEY),JSON.stringify(clientHistory().filter(x=>!removeCodes.has(x.code))));}
  recentClientItems=recentClientItems.filter(x=>!removeCodes.has(x.code));
  renderClientRecent();
}
function addClientHistory(code){
  const d=clientFormData();const item={code,at:nowIso(),...d,pickupGeo:clientPickup,deliveryGeo:clientDelivery,quote:clientQuote};
  const arr=clientHistory().filter(x=>x.code!==code);arr.unshift(item);localStorage.setItem(clientScopedKey(CLIENT_HISTORY_KEY),JSON.stringify(arr.slice(0,50)));if(!authSession){recentClientItems=arr.slice(0,50);renderClientRecent();}
}
async function loadClientRecent(){
  if(authProfile?.role==='client'&&authSession){
    try{const d=await fetchJson(apiBase()+'/api/client/requests?limit=50',{headers:authHeaders()},8000);recentClientItems=(d.requests||[]).filter(r=>!clientHiddenCodes().has(r.code)).map(r=>({code:r.code,at:r.createdAt,requesterName:r.requesterName,requesterPhone:r.requesterPhone,pickupAddress:r.pickupAddress,pickupGeo:{label:r.pickupAddress,lat:Number(r.pickupLat),lon:Number(r.pickupLon)},readyTime:r.readyTime,recipientName:r.recipientName,recipientPhone:r.recipientPhone,deliveryAddress:r.deliveryAddress,deliveryGeo:{label:r.deliveryAddress,lat:Number(r.deliveryLat),lon:Number(r.deliveryLon)},service:r.service,payment:r.payment,orderTotal:Number(r.orderTotal)||0,notes:r.notes||'',status:r.status||'',quote:{total:Number(r.totalFee)||0,distanceKm:Number(r.distanceKm)||0}}));renderClientRecent();return;}catch(e){console.warn('Storico online cliente non disponibile',e)}
  }
  recentClientItems=clientHistory();renderClientRecent();
}
function renderClientRecent(){
  const arr=recentClientItems||[], signed=authProfile?.role==='client'&&!!authSession;
  const activeCode=clientCurrentActiveCode();
  const entries=arr.map((x,i)=>({x,i}));
  const opened=entries.filter(({x})=>!clientIsFinal(x.status)&&(signed||x.code===activeCode));
  const archived=entries.filter(({x})=>clientIsFinal(x.status)||(!signed&&x.code!==activeCode));
  const statuses={new:'In attesa',accepted:'Accettata',picked:'In consegna',arrived:'Rider arrivato',delivered:'Consegnata',completed:'Completata',cancelled:'Annullata',rejected:'Rifiutata'};
  const card=({x,i})=>'<div class="client-recent"><div><b>'+esc(x.requesterName||'Richiesta')+' → '+esc(x.recipientName||'Cliente')+'</b><small>'+esc(x.deliveryAddress||'')+' · '+vehicleLabel(x.service)+(x.quote?.total?' · '+money(x.quote.total):'')+'</small><small>'+esc(statuses[x.status]||'Storico sul dispositivo')+'</small></div><div class="client-entry-actions"><button class="btn ghost small" type="button" data-repeat-client="'+i+'">RIPETI</button><button class="btn ghost small client-remove-btn" type="button" data-remove-client="'+i+'">'+(signed?'NASCONDI':'ELIMINA')+'</button></div></div>';
  const sec=$('clientRecentSection');
  if(!sec)return;
  sec.classList.toggle('hidden',!archived.length);
  $('clientHistoryEmpty').classList.toggle('hidden',!!archived.length);
  $('clientRecentList').innerHTML=archived.map(card).join('');
  $('clearClientHistory').disabled=!archived.length;
  $('clientRequestsList').innerHTML=opened.length?opened.map(({x,i})=>'<div class="card client-request-row"><div><b>'+esc(x.recipientName||'Destinatario')+'</b><small>'+esc(x.deliveryAddress||'')+'</small><small>'+esc(x.code||'')+' · '+esc(statuses[x.status]||'Richiesta inviata')+'</small></div><button type="button" class="btn ghost small" data-repeat-client="'+i+'">RIPETI</button></div>').join(''):'<div class="card client-empty">Nessuna richiesta aperta. Gli ordini conclusi si trovano nello Storico.</div>';
  renderClientAnalytics();
}
function renderClientAnalytics(){
  const arr=recentClientItems||[];
  const days=clientAnalyticsPeriod==='7d'?7:clientAnalyticsPeriod==='30d'?30:0;
  const start=days?new Date():null;
  if(start){start.setHours(0,0,0,0);start.setDate(start.getDate()-(days-1));}
  const filtered=arr.filter(x=>{const d=new Date(x.at);return Number.isFinite(d.getTime())&&(!start||d>=start);});
  const completed=filtered.filter(x=>['delivered','completed'].includes(x.status));
  const billed=completed.filter(x=>Number(x.quote?.total)>0);
  const sum=billed.reduce((v,x)=>v+Number(x.quote.total),0);
  $('clientStatsCount').textContent=String(filtered.length);
  $('clientStatsDelivered').textContent=String(completed.length);
  $('clientStatsTotal').textContent=money(sum);
  $('clientStatsAverage').textContent=money(billed.length?sum/billed.length:0);
  $('clientStatsLast').textContent=filtered.length?new Date(filtered[0].at).toLocaleDateString('it-IT'):'—';
  $('clientAnalyticsScope').textContent=(authProfile?.role==='client'&&authSession?'Ultime 50 richieste online del tuo account':'Storico salvato su questo dispositivo')+' · '+(days?'ultimi '+days+' giorni':'tutto il periodo disponibile');
  const byDay=new Map();
  for(const x of billed){const d=new Date(x.at);if(!Number.isFinite(d.getTime()))continue;const key=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');byDay.set(key,(byDay.get(key)||0)+Number(x.quote.total));}
  let rows=[];
  if(days){for(let i=0;i<days;i++){const d=new Date(start);d.setDate(start.getDate()+i);const key=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');rows.push({label:d.toLocaleDateString('it-IT',{day:'2-digit',month:'2-digit'}),value:byDay.get(key)||0});}}
  else{rows=[...byDay].sort((a,b)=>a[0].localeCompare(b[0])).map(([key,value])=>({label:key.slice(8,10)+'/'+key.slice(5,7),value}));}
  const chart=$('clientDailyChart'),max=Math.max(1,...rows.map(x=>x.value));
  chart.innerHTML=rows.length?rows.map(x=>'<div class="bar-wrap"><div class="bar-value">'+money(x.value).replace(',00','')+'</div><div class="bar '+(x.value?'has-value':'zero')+'" style="height:'+(x.value?Math.max(5,Math.round(x.value/max*125)):3)+'px"></div><div class="bar-label">'+esc(x.label)+'</div></div>').join(''):'<p class="muted">Nessuna consegna completata nel periodo.</p>';
}

function repeatClientRequest(index){
  const x=recentClientItems[Number(index)];if(!x)return;
  switchClientPage('new'); $('clientPickupDetails').open=true;
  $('cRequester').value=x.requesterName||'';$('cRequesterPhone').value=x.requesterPhone||'';$('cPickup').value=x.pickupAddress||'';clientPickup=x.pickupGeo||null;$('cReadyTime').value=x.readyTime||$('cReadyTime').value;$('cRecipient').value=x.recipientName||'';$('cRecipientPhone').value=x.recipientPhone||'';$('cDelivery').value=x.deliveryAddress||'';clientDelivery=x.deliveryGeo||null;$('cPayment').value=x.payment||'paid';$('cOrderTotal').value=x.orderTotal||'';$('cNotes').value=x.notes||'';setClientVehicle(x.service||'ebike',false);toggleOrderTotal();updateLateHint();clientQuote=null;clientSubmissionId=null;hideClientQuote();$('clientRequestStatus').classList.add('hidden');$('clientFormCard').classList.remove('hidden');if(clientPickup)$('cPickupStatus').textContent='✓ Indirizzo verificato';if(clientDelivery)$('cDeliveryStatus').textContent='✓ Indirizzo verificato';saveClientDraft();updateClientPickupSummary();updateClientFlowUI();$('clientFormCard').scrollIntoView({behavior:'smooth',block:'start'});
}

function saveClientDraft(){
  const d={...clientFormData(), pickupGeo:clientPickup, deliveryGeo:clientDelivery, remember:$('cRemember').checked};
  localStorage.setItem(clientScopedKey(CLIENT_DRAFT_KEY),JSON.stringify(d)); $('clientDraftPill').classList.remove('hidden');
  updateClientPickupSummary();
}
function restoreClientDraft(){
  setDefaultReadyTime();
  selectDefaultEconomy();
  try{
    const localProfile={}; // Legacy global profile is not account-scoped: never reveal it to a guest.
    const serverProfile=authProfile?.role==='client'?{requesterName:authProfile.displayName||'',requesterPhone:authProfile.phone||'',pickupAddress:authProfile.pickupAddress||'',pickupGeo:authProfile.pickupAddress&&Number.isFinite(Number(authProfile.pickupLat))&&Number.isFinite(Number(authProfile.pickupLon))?{label:authProfile.pickupAddress,lat:Number(authProfile.pickupLat),lon:Number(authProfile.pickupLon)}:null}:null;
    const d=JSON.parse(localStorage.getItem(clientScopedKey(CLIENT_DRAFT_KEY))||'null')||serverProfile||localProfile;
    if(d){
      $('cRequester').value=d.requesterName||'';$('cRequesterPhone').value=d.requesterPhone||'';$('cPickup').value=d.pickupAddress||'';clientPickup=d.pickupGeo||null;
      if(d.readyTime)$('cReadyTime').value=d.readyTime;if(d.recipientName)$('cRecipient').value=d.recipientName;if(d.recipientPhone)$('cRecipientPhone').value=d.recipientPhone;
      if(d.deliveryAddress)$('cDelivery').value=d.deliveryAddress;clientDelivery=d.deliveryGeo||null;if(d.payment)$('cPayment').value=d.payment;if(d.orderTotal)$('cOrderTotal').value=d.orderTotal;if(d.notes)$('cNotes').value=d.notes;
      // Non ripristinare EXPRESS/AUTO da una vecchia bozza: il default di ogni nuova visita è ECONOMY.
      if(clientPickup)$('cPickupStatus').textContent='✓ Indirizzo verificato';if(clientDelivery)$('cDeliveryStatus').textContent='✓ Indirizzo verificato';
      $('clientDraftPill').classList.remove('hidden');
    }
  }catch{}
  updateLateHint(); toggleOrderTotal();updateClientPickupSummary();
}
function clearClientDeliveryFields(){
  $('cRecipient').value='';$('cRecipientPhone').value='';$('cDelivery').value='';$('cNotes').value='';$('cOrderTotal').value='';clientDelivery=null;clientQuote=null;clientSubmissionId=null;hideClientQuote();$('cDeliveryStatus').textContent='Scrivi almeno 3 caratteri e seleziona un risultato.';saveClientDraft();
}
function setClientVehicle(v,invalidate=true){
  clientVehicle=v;document.querySelectorAll('[data-client-vehicle]').forEach(b=>{const selected=b.dataset.clientVehicle===v;b.classList.toggle('active',selected);b.setAttribute('aria-pressed',String(selected));});if(invalidate)invalidateClientQuote();saveClientDraft();
}
function toggleOrderTotal(){ $('cOrderTotalWrap').classList.toggle('hidden',$('cPayment').value!=='cash'); if($('cPayment').value!=='cash')$('cOrderTotal').value=''; }
function clientStructuredWhatsApp(d=clientFormData(), q=clientQuote){
  return `Ciao Marcello, avrei bisogno di una consegna SOS.\n\n*Locale:* ${d.requesterName||'—'}\n*Ritiro:* ${d.pickupAddress||'—'}\n*Ordine pronto:* ${d.readyTime||'—'}\n*Destinatario:* ${d.recipientName||'—'}\n*Telefono:* ${d.recipientPhone||'—'}\n*Consegna:* ${d.deliveryAddress||'—'}\n*Servizio:* ${vehicleLabel(d.service)}\n*Pagamento:* ${paymentLabel(d.payment)}${d.payment==='cash'?`\n*Importo ordine:* ${money(d.orderTotal)}`:''}${q?`\n*Tariffa SOS:* ${money(q.total)}${q.lateFee?' (include +€2 serale)':''}${q.weatherFee?' (include +€3 meteo avverso)':''}`:''}${d.notes?`\n*Note:* ${d.notes}`:''}`;
}
async function submitClientRequest(){
  const status=$('clientSendStatus'),sendBtn=$('clientSendRequest');
  if(sendBtn.disabled)return;
  sendBtn.disabled=true;status.className='status-line';status.textContent='Verifico disponibilità e dati…';
  try{
    const d=validateClientForm(true);if(!clientQuote)throw new Error('Ricalcola prima la tariffa.');
    if(!clientSubmissionId)clientSubmissionId=(crypto.randomUUID?.()||uid('SUB'));
    getAudioCtx('client')?.resume?.();
    const av=await refreshAvailability();if(av?.mode==='offline')throw new Error('Il rider è segnato come non disponibile. Puoi contattarlo su WhatsApp.');
    if(av?.mode==='busy'&&!confirm(`Il rider è attualmente occupato. Nuova partenza stimata ~${av.etaMin||25} min. Vuoi comunque inviare la richiesta?`))return;
    status.textContent='Invio automatico all’Area Rider…';
    const payload={...d,submissionId:clientSubmissionId,clientQuote:{distanceKm:clientQuote.distanceKm,total:clientQuote.total},formStartedAt:Number(sessionStorage.getItem('sosClientStartedAt')||Date.now()),website:'sos-rider-v10'};
    const headers=authSession&&authProfile?.role==='client'?authHeaders():{'Accept':'application/json','Content-Type':'application/json'};
    const res=await fetchJson(apiBase()+'/api/requests',{method:'POST',headers,body:JSON.stringify(payload)},12000);
    if(!res?.request?.code||!res?.clientToken)throw new Error('Risposta server incompleta.');
    const r=res.request;clientQuote={service:r.service,distanceKm:Number(r.distanceKm),durationMin:Number(r.durationMin)||0,source:r.routeSource||'server',base:Number(r.baseFee),lateFee:Number(r.lateFee),total:Number(r.totalFee),weatherFee:Number(r.weatherFee)||0,micro:!!r.microDelivery,readyTime:r.readyTime};renderClientQuote();await generateClientQuoteImage();
    localStorage.setItem(clientScopedKey(CLIENT_ACTIVE_KEY),JSON.stringify({code:r.code,token:res.clientToken,owned:!!(authSession&&authProfile?.role==='client')}));addClientHistory(r.code);saveClientDraft();
    if(authProfile?.role==='client')updateMyProfile({displayName:d.requesterName,phone:d.requesterPhone,pickupAddress:d.pickupAddress,pickupLat:d.pickupLat,pickupLon:d.pickupLon}).catch(()=>{});
    clientSubmissionId=null;
    showClientRequestStatus(r,res.clientToken,!!(authSession&&authProfile?.role==='client'));status.className='status-line ok';status.textContent='✓ Richiesta inviata automaticamente.';currentAvailability=res.availability||currentAvailability;renderAvailability();loadClientRecent();
  }catch(e){status.className='status-line error';status.innerHTML=`⚠ Invio automatico non riuscito: ${esc(e.message)}<br><a class="btn whatsapp-btn full" style="margin-top:8px" href="${waLink(clientStructuredWhatsApp())}" target="_blank" rel="noopener">INVIA I DATI SU WHATSAPP</a>`;}finally{sendBtn.disabled=false;}
}
let clientPushVerified=false;
function currentClientPushOrder(){
  try{
    const o=JSON.parse(localStorage.getItem(clientScopedKey(CLIENT_ACTIVE_KEY))||'null');
    if(!o?.token)return null;
    return o.batch?{batchId:o.batchId,token:o.token}:{code:o.code,token:o.token};
  }catch{return null}
}
function clientPushMessage(message,success=false){
  const b=$('clientEnablePush'),t=$('clientPushInfo');
  if(t)t.textContent=message;
  if(b){b.textContent=success?'✓ NOTIFICHE ATTIVE':'🔔 ATTIVA NOTIFICHE';b.disabled=success;}
}
async function subscribeClientPush({askPermission=true}={}){
  const order=currentClientPushOrder();
  if(!order?.token||!(order.code||order.batchId))throw Error('Apri prima una richiesta valida.');
  if(!('serviceWorker'in navigator)||!('PushManager'in window)||!('Notification'in window))
    throw Error('Notifiche push non supportate su questo dispositivo.');
  if(/iPhone|iPad|iPod/i.test(navigator.userAgent)&&!isStandalonePwa())
    throw Error('Su iPhone aggiungi SOS Rider alla schermata Home e aprila dalla sua icona.');
  const p=askPermission?await Notification.requestPermission():Notification.permission;
  if(p!=='granted')throw Error('Consenti le notifiche nelle impostazioni di iOS.');
  const reg=await navigator.serviceWorker.ready,key=PUBLIC_CONFIG.vapidPublicKey;
  if(!key)throw Error('Configurazione notifiche mancante.');
  const expected=base64UrlToUint8Array(key);
  let sub=await reg.pushManager.getSubscription();
  if(sub){
    const k=sub.options?.applicationServerKey,actual=k?new Uint8Array(k):null;
    if(!actual||actual.length!==expected.length||actual.some((v,i)=>v!==expected[i])){
      await sub.unsubscribe();sub=null;
    }
  }
  if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:expected});
  const reply=await fetchJson(apiBase()+'/api/client/push/subscribe',{
    method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},
    body:JSON.stringify({...order,subscription:sub.toJSON()})
  },10000);
  if(!reply?.ok||!reply?.push)throw Error('Registrazione dispositivo non confermata.');
  clientPushVerified=true;clientPushMessage('Avvisi per questa consegna registrati. Prova con un cambio stato Rider.',true);
}
async function activateClientPush(){
  const b=$('clientEnablePush');if(b)b.disabled=true;
  try{await subscribeClientPush();}
  catch(e){clientPushVerified=false;clientPushMessage('⚠ '+(e.message||e));}
  finally{if(b&&!clientPushVerified)b.disabled=false;}
}
function syncClientPushAfterRestore(){
  clientPushVerified=false;
  clientPushMessage('Attiva per ricevere gli aggiornamenti anche fuori dall’app.');
  if('Notification'in window&&Notification.permission==='granted'&&isStandalonePwa()){
    subscribeClientPush({askPermission:false}).catch(e=>clientPushMessage('⚠ '+(e.message||e)));
  }
}

function showClientRequestStatus(r,token,owned=false){
  $('clientFormCard').classList.add('hidden');$('clientQuoteSection').classList.add('hidden');$('clientRequestStatus').classList.remove('hidden');updateClientFlowUI();$('clientRequestCode').textContent=r.code;$('clientStatusWhatsapp').href=waLink(`Ciao Marcello, ho inviato la richiesta SOS Rider ${r.code}.`);lastClientStatus=null;updateClientStatusUI(r);startClientPolling(r.code,token,owned);syncClientPushAfterRestore();$('clientRequestStatus').scrollIntoView({behavior:'smooth',block:'start'});
}
function renderClientEta(r){
  const box=$('clientEtaBox');if(!box)return;
  const eta=r?.eta;
  if(!eta){box.classList.add('hidden');box.innerHTML='';return;}
  let rows=[];
  if(r.status==='accepted'&&eta.pickup){
    rows.push(`<div><small>RITIRO STIMATO</small><b>${esc(etaRange(eta.pickup))}</b><span>circa ${Math.max(0,eta.pickup.min||0)} min</span></div>`);
    if(eta.delivery)rows.push(`<div><small>CONSEGNA STIMATA</small><b>${esc(etaRange(eta.delivery))}</b><span>circa ${Math.max(0,eta.delivery.min||0)} min</span></div>`);
  }else if(r.status==='picked'&&eta.delivery){
    rows.push(`<div><small>ARRIVO DESTINATARIO</small><b>${esc(etaRange(eta.delivery))}</b><span>circa ${Math.max(0,eta.delivery.min||0)} min</span></div>`);
  }else if(r.status==='new'&&eta.previewPickup){
    rows.push(`<div><small>SE ACCETTATA ORA</small><b>${esc(etaRange(eta.previewPickup))}</b><span>stima coda, non ancora confermata</span></div>`);
  }
  if(!rows.length){box.classList.add('hidden');box.innerHTML='';return;}
  const q=eta.queuePosition>1?`<div class="eta-queue-note">Hai ${eta.queuePosition-1} consegna${eta.queuePosition-1===1?'':'e'} prima della tua.</div>`:'';
  box.innerHTML=`<div class="live-eta-title">⚡ ETA LIVE · aggiornamento automatico</div><div class="live-eta-grid">${rows.join('')}</div>${q}<small class="eta-model-note">Stima basata su distanza, coda e velocità operativa e-bike 30 km/h.</small>`;
  box.classList.remove('hidden');
}
function updateClientStatusUI(r){
  const recent=(recentClientItems||[]).find(x=>x.code===r.code);
  if(recent&&recent.status!==r.status){recent.status=r.status;if(!(authProfile?.role==='client'&&authSession)){const rows=clientHistory();const match=rows.find(x=>x.code===r.code);if(match){match.status=r.status;localStorage.setItem(clientScopedKey(CLIENT_HISTORY_KEY),JSON.stringify(rows));}}renderClientRecent();}
  const s=r.status||'new',badge=$('clientStatusBadge');if(lastClientStatus&&lastClientStatus!==s)playDing();lastClientStatus=s;badge.className='request-state';const price=Number(r.totalFee||r.total_fee||0);$('clientConfirmedPrice').textContent=price?`Tariffa consegna: ${money(price)}`:'';renderClientEta(r);
  if(s==='new'){badge.classList.add('waiting');badge.textContent='IN ATTESA DEL RIDER';$('clientStatusText').textContent='La richiesta è arrivata nell’Area Rider. Attendi la conferma.';$('clientStatusIcon').textContent='…';}
  else if(s==='accepted'){badge.classList.add('accepted');const q=r?.eta?.queuePosition||1;badge.textContent=q>1?'ACCETTATA · IN CODA':'ACCETTATA · RIDER VERSO IL LOCALE';$('clientStatusText').textContent=q>1?`Richiesta confermata. Marcello ha ${q-1} consegna${q-1===1?'':'e'} prima della tua; l’orario di ritiro viene ricalcolato automaticamente.`:'Marcello ha accettato la consegna. L’ETA di ritiro viene aggiornato automaticamente.';$('clientStatusIcon').textContent='✓';}
  else if(s==='picked'){badge.classList.add('progress');badge.textContent='IN CONSEGNA';$('clientStatusText').textContent='Ordine ritirato: il rider è diretto al destinatario.';$('clientStatusIcon').textContent='⚡';}
  else if(s==='arrived'){badge.classList.add('progress');badge.textContent='RIDER ARRIVATO';$('clientStatusText').textContent='Il rider è arrivato al punto di consegna.';$('clientStatusIcon').textContent='📍';}
  else if(s==='delivered'){badge.classList.add('accepted');badge.textContent='COMPLETATO';$('clientStatusText').textContent='Consegna completata. Grazie per aver usato SOS Rider.';$('clientStatusIcon').textContent='✓';localStorage.removeItem(clientScopedKey(CLIENT_ACTIVE_KEY));stopClientPolling();}
  else if(s==='rejected'||s==='cancelled'){badge.classList.add('rejected');badge.textContent=s==='rejected'?'RICHIESTA NON ACCETTATA':'RICHIESTA ANNULLATA';$('clientStatusText').textContent=r.rejectionReason||'In questo momento la consegna non è disponibile.';$('clientStatusIcon').textContent='×';localStorage.removeItem(clientScopedKey(CLIENT_ACTIVE_KEY));stopClientPolling();}
}
function restoreActiveClientRequest(){
  try{const x=JSON.parse(localStorage.getItem(clientScopedKey(CLIENT_ACTIVE_KEY))||'null');if(x?.code&&x?.token){$('clientRequestCode').textContent=x.code;$('clientFormCard').classList.add('hidden');$('clientQuoteSection').classList.add('hidden');$('clientRequestStatus').classList.remove('hidden');updateClientFlowUI();startClientPolling(x.code,x.token,!!x.owned,true);syncClientPushAfterRestore()}}catch{}
}
function startClientPolling(code,token,owned=false,immediate=false){
  stopClientPolling();const go=async()=>{try{let url,headers;if(owned&&authSession&&authProfile?.role==='client'){url=apiBase()+`/api/client/requests/${encodeURIComponent(code)}`;headers=authHeaders()}else{const u=new URL(apiBase()+`/api/requests/${encodeURIComponent(code)}`);u.searchParams.set('token',token);url=u.toString();headers={Accept:'application/json'}}const d=await fetchJson(url,{headers},7000);if(d?.request)updateClientStatusUI(d.request)}catch(e){console.warn('Status client non disponibile',e)}};if(immediate)go();clientPolling=setInterval(go,4000);
}
function stopClientPolling(){if(clientPolling){clearInterval(clientPolling);clientPolling=null;}}

// ---------- Rider auth / sync ----------
async function refreshRemoteRequests(){
  if(!$('riderHub') || $('riderHub').classList.contains('hidden')) return;
  if(authProfile?.role!=='rider'||!authSession){$('syncDot').className='sync-dot offline';$('syncTitle').textContent='Accesso Rider richiesto';$('syncText').textContent='Sessione non valida.';return;}
  try{
    const u=new URL(apiBase()+'/api/rider/requests');u.searchParams.set('limit','100');
    let d=await fetchJson(u.toString(),{headers:riderHeaders()},8000);remoteRequests=d.requests||[];serverRiderLocation=d.riderLocation||serverRiderLocation;renderRiderGpsStatus();
    const repaired=await reconcileRemoteTerminalStates();
    if(repaired){d=await fetchJson(u.toString(),{headers:riderHeaders()},8000);remoteRequests=d.requests||[];}
    $('syncDot').className='sync-dot online';$('syncTitle').textContent='Richieste online';$('syncText').textContent=`Sincronizzato ${new Date().toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit',second:'2-digit'})}`;$('riderSyncSmall').textContent=`${authUser?.email||'Rider'} · online`;renderRemoteRequests();
    const newCodes=new Set(remoteRequests.filter(r=>r.status==='new').map(r=>r.code));
    const first=[...newCodes][0];if(first&&(!lastRemoteNewCodes.has(first)||!alarmActiveCode))startAlarm(first);lastRemoteNewCodes=newCodes;
    refreshAvailability();
  }catch(e){
    $('syncDot').className='sync-dot offline';$('syncTitle').textContent='Sync non disponibile';$('syncText').textContent=e.status===401||e.status===403?'Sessione o ruolo non valido. Accedi di nuovo.':'Controlla Worker/API e connessione.';$('riderSyncSmall').textContent='Offline · dati locali disponibili';
  }
}
async function manualRiderRefresh(){
  const b=$('riderRefresh');
  if(!b||b.disabled)return;
  const oldTitle=b.title;
  b.disabled=true;
  b.classList.add('refreshing');
  b.setAttribute('aria-busy','true');
  b.title='Aggiornamento in corso';
  if($('syncTitle'))$('syncTitle').textContent='Aggiornamento…';
  if($('syncText'))$('syncText').textContent='Controllo nuove richieste e stato rider.';
  const started=Date.now();
  try{
    await Promise.all([refreshRemoteRequests(),refreshAvailability()]);
  }finally{
    const wait=Math.max(0,550-(Date.now()-started));
    setTimeout(()=>{
      b.classList.remove('refreshing');
      b.disabled=false;
      b.removeAttribute('aria-busy');
      b.title=oldTitle||'Aggiorna';
    },wait);
  }
}
function startRiderPolling(){stopRiderPolling();riderPolling=setInterval(refreshRemoteRequests,4000)}
function stopRiderPolling(){if(riderPolling){clearInterval(riderPolling);riderPolling=null;}}
function remoteStatusLabel(s){return s==='new'?'NUOVA':s==='accepted'?'ACCETTATA':s==='picked'?'IN CONSEGNA':s==='arrived'?'ARRIVATO':s==='delivered'?'COMPLETATA':s==='rejected'?'RIFIUTATA':s==='cancelled'?'ANNULLATA':String(s||'').toUpperCase();}
function renderRemoteRequests(){
  const visible=remoteRequests.filter(r=>['new','accepted','picked','arrived'].includes(r.status));
  const newOnes=visible.filter(r=>r.status==='new');
  $('newRequestCount').textContent=newOnes.length;
  if(!visible.length){
    $('remoteRequestsList').innerHTML='<section class="card"><div class="eyebrow">TUTTO TRANQUILLO</div><h2>Nessuna richiesta in attesa</h2><p class="muted">Nessuna richiesta nuova e nessuna consegna attiva sul server.</p></section>';
    return;
  }
  $('remoteRequestsList').innerHTML=visible.map(r=>{
    const exists=state.orders.some(o=>o.remoteCode===r.code);
    const etaBlock=r.status==='accepted'
      ? riderEtaMarkup(r.eta,'to_pickup')
      : r?.eta?.previewPickup
        ? `<div class="rider-eta-panel preview"><div class="rider-eta-head">PREVIEW CODA</div><div class="rider-eta-grid"><div><small>SE ACCETTI ORA</small><b>${esc(etaRange(r.eta.previewPickup))}</b><span>~${r.eta.previewPickup.min||0} min</span></div></div></div>`
        : '';
    return `<article class="request-card ${r.status==='new'?'new':'accepted'}" data-remote-code="${esc(r.code)}">
      <div class="request-top"><div><div class="code">${esc(r.code)}</div><div class="tiny">${fmtDateTime(r.createdAt||r.created_at)}</div></div><span class="pill ${r.status==='new'?'yellow':'green'}">${remoteStatusLabel(r.status)}</span></div>
      <div class="request-grid">
        <div class="kv"><small>RICHIEDENTE</small><b>${esc(r.requesterName||r.requester_name)}</b></div>
        <div class="kv"><small>PRONTO</small><b>${esc(r.readyTime||r.ready_time||'—')}</b></div>
        <div class="kv"><small>SERVIZIO</small><b>${vehicleIcon(r.service)} ${esc(r.microDelivery?'Micro E-bike':vehicleLabel(r.service))}</b></div>
        <div class="kv"><small>TARIFFA SOS</small><b>${money(r.totalFee||r.total_fee)}</b></div>
      </div>
      <div class="route-box"><b>${icon('pin','mini-inline-icon')} Ritiro</b> ${esc(r.pickupAddress||r.pickup_address)}<br><b>${icon('navigation','mini-inline-icon')} Consegna</b> ${esc(r.deliveryAddress||r.delivery_address)}<br><b>${icon('customer','mini-inline-icon')}</b> ${esc(r.recipientName||r.recipient_name)} · ${esc(r.recipientPhone||r.recipient_phone)}</div>
      ${r.status==='new'?dispatchDecisionMarkup(r):''}
      ${etaBlock}
      <div class="request-actions">${r.status==='new'
        ? `<button class="btn ghost" data-reject="${esc(r.code)}">RIFIUTA</button><button class="btn primary" data-accept="${esc(r.code)}">${icon('bolt','btn-icon')} ACCETTA ORDINE</button>`
        : `<button class="btn ghost" data-map-remote="${esc(r.code)}">PERCORSO</button><button class="btn primary" data-open-delivery="${esc(r.code)}">${exists?'APRI CONSEGNA':'RECUPERA CONSEGNA'}</button>`
      }</div>
    </article>`;
  }).join('');
}

async function patchRemote(code,body){
  if(['accepted','picked','arrived','delivered'].includes(body?.status))captureRiderLocationOnce(true).catch(()=>{});
  return fetchJson(apiBase()+`/api/rider/requests/${encodeURIComponent(code)}`,{method:'PATCH',headers:riderHeaders(),body:JSON.stringify(body)},8000)
}
function findRemote(code){return remoteRequests.find(r=>r.code===code)}
function localStatusFromRemote(status){return status==='picked'?'picked':status==='arrived'?'arrived':status==='delivered'?'delivered':status==='cancelled'?'cancelled':'to_pickup';}
async function forceRemoteToTerminal(local,remote){
  if(!local?.remoteCode||!remote)return false;
  const target=local.status==='cancelled'||local.outcome==='cancelled'?'cancelled':local.status==='delivered'?'delivered':null;
  if(!target||remote.status===target||['delivered','cancelled','rejected'].includes(remote.status))return false;
  try{
    if(target==='cancelled'){await patchRemote(local.remoteCode,{status:'cancelled'});return true;}
    if(remote.status==='new'){await patchRemote(local.remoteCode,{status:'accepted'});remote={...remote,status:'accepted'};}
    if(remote.status==='accepted'){await patchRemote(local.remoteCode,{status:'picked'});remote={...remote,status:'picked'};}
    if(remote.status==='picked'||remote.status==='arrived'){await patchRemote(local.remoteCode,{status:'delivered'});return true;}
  }catch(e){console.warn('Autoriparazione stato remoto fallita',local.remoteCode,e);}
  return false;
}
async function reconcileRemoteTerminalStates(){
  const repairs=[];
  for(const local of state.orders){
    if(!local.remoteCode||!['delivered','cancelled'].includes(local.status))continue;
    const remote=findRemote(local.remoteCode);
    if(remote&&['new','accepted','picked','arrived'].includes(remote.status))repairs.push(forceRemoteToTerminal(local,remote));
  }
  if(!repairs.length)return false;
  const results=await Promise.allSettled(repairs);
  return results.some(x=>x.status==='fulfilled'&&x.value);
}
function currentShift(){return state.shifts.find(s=>s.id===state.currentShiftId && s.status!=='closed')||null}
function startShift(name,fund){const s={id:uid('SHIFT'),name:name||`${new Date().toLocaleDateString('it-IT')} sera`,startAt:nowIso(),endAt:null,fundStart:num(fund),status:'open'};state.shifts.push(s);state.currentShiftId=s.id;saveState();renderDeliveries();return s;}
function ensureShiftThen(done){if(currentShift()){done();return;}openModal('Apri turno per accettare',`<p class="muted">La richiesta può essere accettata appena apri il turno.</p><label>Nome turno<input id="mShiftName" value="${esc(new Date().toLocaleDateString('it-IT',{weekday:'long',day:'2-digit',month:'2-digit'})+' sera')}"></label><label style="margin-top:8px">Fondo resto<input id="mFund" type="number" min="0" value="100"></label>`,[{label:'ANNULLA',cls:'ghost'},{label:'APRI TURNO E CONTINUA',cls:'primary',fn:()=>{startShift($('mShiftName').value.trim(),num($('mFund').value));closeModal();done();}}]);}
function normalizeRemote(r){return{code:r.code,requesterName:r.requesterName||r.requester_name,requesterPhone:r.requesterPhone||r.requester_phone,pickupAddress:r.pickupAddress||r.pickup_address,pickupLat:Number(r.pickupLat??r.pickup_lat),pickupLon:Number(r.pickupLon??r.pickup_lon),readyTime:r.readyTime||r.ready_time,recipientName:r.recipientName||r.recipient_name,recipientPhone:r.recipientPhone||r.recipient_phone,deliveryAddress:r.deliveryAddress||r.delivery_address,deliveryLat:Number(r.deliveryLat??r.delivery_lat),deliveryLon:Number(r.deliveryLon??r.delivery_lon),service:r.service,payment:r.payment,orderTotal:Number(r.orderTotal??r.order_total)||0,notes:r.notes||'',distanceKm:Number(r.distanceKm??r.distance_km)||0,durationMin:Number(r.durationMin??r.duration_min)||0,baseFee:Number(r.baseFee??r.base_fee)||0,lateFee:Number(r.lateFee??r.late_fee)||0,totalFee:Number(r.totalFee??r.total_fee)||0,microDelivery:!!(r.microDelivery??r.micro_delivery),createdAt:r.createdAt||r.created_at||nowIso(),status:r.status,eta:r.eta||null};}
function createLocalOrderFromRemote(raw){const r=normalizeRemote(raw);let o=state.orders.find(o=>o.remoteCode===r.code);if(o)return o;const s=currentShift(),localStatus=localStatusFromRemote(r.status);o={id:uid('ORD'),remoteCode:r.code,shiftId:s?.id||null,code:r.code,restaurant:r.requesterName,restaurantPhone:r.requesterPhone,pickupAddress:r.pickupAddress,readyTime:r.readyTime,customer:r.recipientName,phone:r.recipientPhone,address:r.deliveryAddress,total:r.orderTotal,fee:r.totalFee,payment:r.payment,vehicle:r.service,distanceKm:r.distanceKm,durationMin:r.durationMin,baseFee:r.baseFee,lateFee:r.lateFee,microDelivery:r.microDelivery,pickupLat:r.pickupLat,pickupLon:r.pickupLon,lat:r.deliveryLat,lon:r.deliveryLon,received:0,change:0,status:localStatus,outcome:localStatus==='delivered'?'success':localStatus==='cancelled'?'cancelled':null,problemNote:'',cashSorted:false,restaurantSettled:false,createdAt:r.createdAt,pickedAt:['picked','arrived','delivered'].includes(localStatus)?nowIso():null,arrivedAt:['arrived','delivered'].includes(localStatus)?nowIso():null,deliveredAt:localStatus==='delivered'?nowIso():null,notes:r.notes||''};state.orders.push(o);state.settings.restaurantAddresses[o.restaurant]={label:o.pickupAddress,lat:o.pickupLat,lon:o.pickupLon};saveState();renderRiderAll();return o;}
async function acceptRemote(code){
  const r=findRemote(code);if(!r)return;
  const dsc=r.dispatch;
  if(dsc?.level==='red'&&!confirm(`⚠ ${dsc.label||'NON CONSIGLIATO'}\n\n${dsc.reason||''}\n\nAccettare comunque?`))return;
  stopAlarm(code);
  ensureShiftThen(async()=>{
    try{
      const d=await patchRemote(code,{status:'accepted'});
      createLocalOrderFromRemote(d.request||r);
      await refreshRemoteRequests();
      switchRiderPage('deliveries');
    }catch(e){alert('Non sono riuscito ad accettare la richiesta: '+e.message)}
  });
}
async function rejectRemote(code){if(!confirm(`Rifiutare ${code}? Il cliente vedrà che la richiesta non è disponibile.`))return;stopAlarm(code);try{await patchRemote(code,{status:'rejected'});await refreshRemoteRequests();}catch(e){alert('Errore: '+e.message)}}

// ---------- Operatività rider ----------
function cashTotals(shiftId){
  const arr=state.orders.filter(o=>o.shiftId===shiftId&&o.status==='delivered'&&o.payment==='cash'&&o.outcome!=='cancelled');
  const unsorted=arr.filter(o=>!o.cashSorted), unsettled=state.orders.filter(o=>deliveredOrder(o)&&localCashDue(o)>0);
  return {change:unsorted.reduce((a,o)=>a+num(o.change),0),unsorted:unsorted.reduce((a,o)=>a+num(o.received),0),due:unsettled.reduce((a,o)=>a+num(o.total),0)};
}
function currentFundAvailable(){
  const s=currentShift();
  if(!s)return 0;
  const cash=cashTotals(s.id);
  return Math.max(0,num(s.fundStart)-num(cash.change));
}
function editCurrentFund(){
  const s=currentShift();if(!s)return;
  const cash=cashTotals(s.id);
  const available=currentFundAvailable();
  openModal('Modifica fondo resto',`<p class="muted">Imposta quanto contante hai davvero disponibile adesso per dare il resto.</p><label>Fondo resto disponibile<input id="mAvailableFund" type="number" min="0" step="0.01" value="${available.toFixed(2)}"></label><div class="notice yellow" style="margin-top:8px">Il sistema aggiornerà il fondo iniziale in modo da mantenere corretti i resti già anticipati nel turno.</div>`,[
    {label:'ANNULLA',cls:'ghost'},
    {label:'SALVA FONDO',cls:'primary',keep:true,fn:()=>{const desired=num($('mAvailableFund').value);s.fundStart=(cents(desired)+cents(cash.change))/100;saveState();closeModal();renderDeliveries();}}
  ]);
}
function editInitialFund(){
  const s=currentShift();if(!s)return;
  openModal('Modificare il fondo iniziale?',`<div class="fund-confirm"><div class="fund-confirm-icon">!</div><div><b>Sei sicuro di voler modificare l’importo?</b><p>Stai modificando il contante con cui hai iniziato il turno. Questa modifica può cambiare i calcoli della cassa e del fondo disponibile.</p></div></div>`,[
    {label:'ANNULLA',cls:'ghost'},
    {label:'CONFERMA E MODIFICA',cls:'primary',keep:true,fn:()=>{
      openModal('Nuovo fondo iniziale',`<p class="muted">Inserisci il nuovo importo iniziale del turno.</p><label>Fondo iniziale<input id="mInitialFund" type="number" min="0" step="0.01" value="${num(s.fundStart).toFixed(2)}"></label>`,[
        {label:'ANNULLA',cls:'ghost'},
        {label:'SALVA IMPORTO',cls:'primary',keep:true,fn:()=>{s.fundStart=cents($('mInitialFund').value)/100;saveState();closeModal();renderDeliveries();}}
      ]);
    }}
  ]);
}
function renderDeliveries(){
  const s=currentShift(), has=!!s;renderRestaurantCash(s?.id);$('noShiftCard').classList.toggle('hidden',has);$('shiftWork').classList.toggle('hidden',!has);if(!has)return;
  const orders=state.orders.filter(o=>o.shiftId===s.id), cash=cashTotals(s.id), delivered=orders.filter(o=>o.status==='delivered'&&o.outcome!=='cancelled');
  $('statFund').textContent=money(s.fundStart);$('statAvailable').textContent=money(Math.max(0,s.fundStart-cash.change));$('statUnsorted').textContent=money(cash.unsorted);$('statDue').textContent=money(cash.due);$('statFees').textContent=money(delivered.reduce((a,o)=>a+num(o.fee),0));$('shiftName').textContent=s.name;$('shiftMeta').textContent=`Iniziato ${fmtDateTime(s.startAt)} · ${orders.length} consegne registrate`;
  const active=orders.filter(o=>!['delivered','cancelled'].includes(o.status)&&o.outcome!=='cancelled');$('activeCount').textContent=active.length;$('activeOrders').innerHTML=active.length?active.slice().reverse().map(orderCard).join(''):'<p class="muted">Nessuna consegna attiva.</p>';
}
const cashNotes=[500,1000,2000,5000,10000,20000,50000];
const cashCoins=[1,2,5,10,20,50,100,200];
const cashTags=new Set([...cashNotes,...cashCoins]);
const cashTagLabel=value=>value<100?value+' ¢':value/100+' €';

function cashPaymentAmounts(order,available){
  const received=cents(order.received),total=cents(order.total);
  const fund=cents(available),change=Math.max(0,received-total);
  return {received,missing:Math.max(0,total-received),change,fund,after:Math.max(0,fund-change),shortfall:Math.max(0,change-fund)};
}
function applyCashInput(order,action,value){
  const taps=Array.isArray(order.cashDenominations)?order.cashDenominations:[];
  let received=cents(order.received);
  if(action==='add'&&cashTags.has(value)){
    order.cashDenominations=[...taps,value];
    received+=value;
  }else if(action==='undo'&&taps.length){
    order.cashDenominations=taps.slice(0,-1);
    received=Math.max(0,received-taps.at(-1));
  }else if(action==='exact'||action==='reset'||action==='manual'){
    order.cashDenominations=[];
    received=action==='exact'?cents(order.total):action==='manual'?cents(value):0;
  }else{
    return false;
  }
  order.received=received/100;
  order.change=Math.max(0,received-cents(order.total))/100;
  return true;
}
function cashSummary(o){
  const amounts=cashPaymentAmounts(o,currentFundAvailable());
  const counts=new Map();
  const taps=Array.isArray(o.cashDenominations)?o.cashDenominations:[];
  for(const value of taps)counts.set(value,(counts.get(value)||0)+1);
  const stack=[...counts].map(([value,count])=>cashTagLabel(value)+' × '+count).join(' · ');
  const difference=amounts.missing?`<div class="change-box cash-change missing"><small>MANCANO</small><b>${money(amounts.missing/100)}</b></div>`
    :`<div class="change-box cash-change"><small>RESTO DA DARE</small><b>${money(amounts.change/100)}</b></div>`;
  const fundMessage=amounts.shortfall?`<div class="cash-warning">Fondo resto insufficiente di <b>${money(amounts.shortfall/100)}</b></div>`
    :amounts.change?`<div class="cash-after">Fondo dopo il resto <b>${money(amounts.after/100)}</b></div>`:'';
  return `<div class="cash-total-box"><small>RICEVUTO</small><b>${money(amounts.received/100)}</b>${stack?`<div class="cash-stack">${stack}</div>`:''}</div>${difference}${fundMessage}`;
}
function cashPanel(o){
  const button=(value,isNote)=>`<button class="cash-tag ${isNote?'cash-tag-note':'cash-tag-coin'}" type="button" data-cash-action="add" data-order-id="${o.id}" data-cents="${value}" aria-label="Aggiungi ${value<100?value+(value===1?' centesimo':' centesimi'):value/100+' euro'}">
      ${isNote?`<img src="cash-notes/${value/100}.jpg" alt="" draggable="false">`:`<span class="cash-coin-face" aria-hidden="true"><b>${cashTagLabel(value)}</b></span>`}
      ${isNote?`<b class="cash-note-value">${cashTagLabel(value)}</b>`:''}
    </button>`;
  return `<div class="cash-panel">
    <div class="cash-note">${icon('cash','mini-inline-icon')} <b>CASSA ALLA PORTA</b> · ${money(o.total)} da incassare</div>
    <button type="button" class="fund-rest-box" data-cash-action="editfund" data-order-id="${o.id}"><small>FONDO RESTO DISPONIBILE · TOCCA PER MODIFICARE</small><b>${money(currentFundAvailable())}</b></button>
    <div data-cash-summary role="status" aria-live="polite" aria-atomic="true">${cashSummary(o)}</div>
    <div class="cash-keypad">
      <div class="cash-keypad-heading">Banconote</div>
      <div class="cash-note-grid">${cashNotes.filter(value=>value!==50000).map(value=>button(value,true)).join('')}</div>
      <div class="cash-keypad-heading">Monete</div>
      <div class="cash-coin-grid">${cashCoins.map(value=>button(value,false)).join('')}</div>
      <div class="quick-cash cash-keypad-actions">
        <button class="btn ghost cash-exact" type="button" data-cash-action="exact" data-order-id="${o.id}">PRECISO ${money(o.total)}</button>
        <button class="btn ghost" type="button" data-cash-action="undo" data-order-id="${o.id}" ${o.cashDenominations?.length?'':'disabled'}>↶ ANNULLA ULTIMO</button>
        <button class="btn ghost" type="button" data-cash-action="reset" data-order-id="${o.id}" ${cents(o.received)?'':'disabled'}>AZZERA</button>
      </div>
      <details class="cash-other"><summary>500 € o inserimento manuale</summary>
        <div class="cash-note-grid">${button(50000,true)}</div>
        <label class="cash-manual">Importo ricevuto<input data-received="${o.id}" type="number" inputmode="decimal" min="0" step="0.01" value="${cents(o.received)?(cents(o.received)/100).toFixed(2):''}" placeholder="0,00"></label>
      </details>
      <small class="cash-image-credit">Banconote: © BCE · esemplari</small>
    </div>
  </div>`;
}
function refreshCashInput(panel,order,syncInput){
  panel.querySelector('[data-cash-summary]').innerHTML=cashSummary(order);
  panel.querySelector('[data-cash-action="undo"]').disabled=!order.cashDenominations?.length;
  panel.querySelector('[data-cash-action="reset"]').disabled=!cents(order.received);
  if(syncInput)panel.querySelector('[data-received]').value=cents(order.received)?order.received.toFixed(2):'';
}
function riderEtaMarkup(eta,status){
  if(!eta)return'';
  const bits=[];
  if(status==='to_pickup'&&eta.pickup)bits.push(`<div><small>ETA RITIRO</small><b>${esc(etaRange(eta.pickup))}</b><span>${eta.pickup.min||0} min</span></div>`);
  if((status==='to_pickup'||status==='picked')&&eta.delivery)bits.push(`<div><small>ETA CONSEGNA</small><b>${esc(etaRange(eta.delivery))}</b><span>${eta.delivery.min||0} min</span></div>`);
  if(!bits.length)return'';
  return `<div class="rider-eta-panel"><div class="rider-eta-head">⚡ ETA AUTO · ${eta.speedKmh||30} km/h${eta.queuePosition>1?` · CODA #${eta.queuePosition}`:''}</div><div class="rider-eta-grid">${bits.join('')}</div></div>`;
}
function orderCard(o){
  const pickup={label:o.pickupAddress,lat:o.pickupLat,lon:o.pickupLon},del={label:o.address,lat:o.lat,lon:o.lon};
  const phone=String(o.phone||'').trim();
  const dialNumber=phone.replace(/[\s().-]/g,'');
  const canCall=o.status==='picked' && /^\+?[0-9]{6,15}$/.test(dialNumber);
  let actions='';
  if(o.status==='to_pickup') actions=`<a class="btn ghost" href="${mapsNavigate(pickup,o.vehicle)}" target="_blank" rel="noopener">${icon('pin','btn-icon')} VAI AL RITIRO</a><button class="btn primary" data-order-action="picked" data-order-id="${o.id}">${icon('check','btn-icon')} RITIRATO</button>`;
  else if(o.status==='picked'){
    const call=canCall?`<a class="btn ghost order-call" href="tel:${esc(dialNumber)}" aria-label="Chiama cliente">${icon('customer','btn-icon')} CHIAMA CLIENTE</a>`:'';
    actions=`<a class="rider-route-link" href="${mapsNavigate(del,o.vehicle)}" target="_blank" rel="noopener">${icon('navigation','btn-icon')} Apri navigatore</a>`+call+`<button class="btn primary" data-order-action="arrived" data-order-id="${o.id}">${icon('pin','btn-icon')} ARRIVATO</button>`;
  }
  else if(o.status==='arrived'){
    actions=`<button class="btn primary" data-order-action="delivered" data-order-id="${o.id}">${icon('check','btn-icon')} CONSEGNATO</button><button class="btn ghost" data-order-action="cancel" data-order-id="${o.id}">ANNULLA</button>`;
  }
  const cash=o.payment==='cash'&&o.status==='arrived'?cashPanel(o):'';
  const live=o.remoteCode?findRemote(o.remoteCode):null;const etaHtml=riderEtaMarkup(live?.eta||null,o.status);
  return `<article class="order-card" data-order-id="${o.id}"><div class="order-top"><div><div class="code">${esc(o.code)}</div><div class="tiny">${vehicleIcon(o.vehicle)} ${esc(vehicleLabel(o.vehicle))} · pronto ${esc(o.readyTime||'—')}</div></div><span class="pill yellow">${o.status==='to_pickup'?'DA RITIRARE':o.status==='picked'?'IN CONSEGNA':'ARRIVATO'}</span></div><div class="route-box"><b>${icon('store','mini-inline-icon')} ${esc(o.restaurant)}</b><br>${esc(o.pickupAddress)}<br><br><b>${icon('customer','mini-inline-icon')} ${esc(o.customer)}</b> · ${esc(o.phone||'—')}<br>${esc(o.address)}</div><div class="order-grid"><div class="kv"><small>TARIFFA SOS</small><b>${money(o.fee)}</b></div><div class="kv"><small>PAGAMENTO ORDINE</small><b>${esc(paymentLabel(o.payment))}</b></div>${o.payment==='cash'?`<div class="kv"><small>DA INCASSARE</small><b>${money(o.total)}</b></div>`:''}<div class="kv"><small>DISTANZA</small><b>${num(o.distanceKm).toFixed(1)} km</b></div></div>${etaHtml}${cash}<div class="order-actions${canCall?' order-actions-with-call':''}">${actions}</div></article>`;
}
async function orderAction(id,action){
  const o=state.orders.find(x=>x.id===id);if(!o)return;
  if(action==='arrived'&&o.status!=='picked')return;
  if(action==='delivered'&&o.status!=='arrived')return;
  const before={status:o.status,pickedAt:o.pickedAt,arrivedAt:o.arrivedAt,deliveredAt:o.deliveredAt,outcome:o.outcome,received:o.received,change:o.change};
  if(action==='picked'){o.status='picked';o.pickedAt=nowIso();}
  else if(action==='arrived'){o.status='arrived';o.arrivedAt=nowIso();}
  else if(action==='delivered'){
    if(o.payment==='cash'){
      o.received=cents(o.received)/100;if(cents(o.received)<cents(o.total)){alert(`Inserisci almeno ${money(o.total)} ricevuti dal cliente.`);return;}o.change=Math.max(0,cents(o.received)-cents(o.total))/100;
    }
    o.status='delivered';o.deliveredAt=nowIso();o.outcome=o.outcome||'success';
  } else if(action==='cancel'){
    if(!confirm('Annullare questa consegna? Resterà nello storico.'))return;o.status='cancelled';o.outcome='cancelled';
  }
  saveState();renderRiderAll();
  if(o.remoteCode){
    try{await patchRemote(o.remoteCode,{status:action==='cancel'?'cancelled':o.status});}
    catch(e){Object.assign(o,before);saveState();renderRiderAll();alert('Stato non sincronizzato col server: la consegna resta aperta. Riprova. '+(e.message||e));return;}
    await refreshRemoteRequests().catch(e=>console.warn('Refresh stato remoto fallito',e));
  }
}
const cents=value=>Math.round(num(value)*100);
const deliveredOrder=o=>o.status==='delivered'&&o.outcome!=='cancelled';
const localCashDue=o=>o.payment==='cash'&&!o.restaurantSettled?cents(o.total):0;
const riderFeeDue=o=>Math.max(0,cents(o.fee)-(Number(o.riderPaidCents)||0));

function settlementTotals(orders){
  const local=orders.reduce((sum,o)=>sum+localCashDue(o),0);
  const rider=orders.reduce((sum,o)=>sum+riderFeeDue(o),0);
  const offset=Math.min(local,rider);
  return {local,rider,offset,net:local-offset,remaining:rider-offset};
}
function recordSettlement(orders,mode){
  const totals=settlementTotals(orders);
  let credit=mode==='offset'?totals.offset:mode==='rider'?totals.rider:0;
  for(const o of orders){
    if(mode!=='rider'&&localCashDue(o))o.restaurantSettled=true;
    const payment=Math.min(credit,riderFeeDue(o));
    if(payment){
      o.riderPaidCents=cents(o.fee)-riderFeeDue(o)+payment;
      credit-=payment;
    }
  }
}
function restaurantOrders(name,shiftId){
  return state.orders.filter(o=>deliveredOrder(o)&&(name==null||o.restaurant===name)&&
    (o.shiftId===shiftId||localCashDue(o)>0||riderFeeDue(o)>0||(o.payment==='cash'&&!o.cashSorted)));
}
function renderRestaurantCash(shiftId){
  const orders=restaurantOrders(null,shiftId);
  const all=settlementTotals(orders);
  const names=[...new Set(orders.map(o=>o.restaurant))];
  const summary=`<div class="restaurant-money"><div class="kv"><small>TARIFFE RIDER DA INCASSARE</small><b>${money(all.rider/100)}</b></div><div class="kv"><small>CONTANTI DA RENDERE</small><b>${money(all.local/100)}</b></div></div>`;
  $('restaurantCash').innerHTML=names.length?summary+names.map(name=>{
    const arr=orders.filter(o=>o.restaurant===name), totals=settlementTotals(arr);
    const unsorted=arr.filter(o=>o.payment==='cash'&&!o.cashSorted);
    const details=arr.map(o=>{
      const fee=cents(o.fee), due=riderFeeDue(o);
      return `<div class="rider-balance-row"><span>${esc(o.code)} · ${esc(o.customer||'Consegna')}</span><b>${fee?money(fee/100):'Tariffa assente'}${fee?(due?' · da incassare '+money(due/100):' · incassata'):''}</b></div>`;
    }).join('');
    const first=arr[0], saved=state.settings.restaurantAddresses?.[name];
    const dest=typeof saved==='object'&&saved?saved:{label:saved||first.pickupAddress||name,lat:first.pickupLat,lon:first.pickupLon};
    const back=totals.local?`<a class="btn map-return-btn" href="${esc(mapsNavigate(dest,arr.at(-1).vehicle))}" target="_blank" rel="noopener">TORNA AL LOCALE</a>`:'';
    return `<article class="restaurant-card"><b>${esc(name)}</b><div class="restaurant-money"><div class="kv"><small>DA RENDERE AL LOCALE</small><b>${money(totals.local/100)}</b></div><div class="kv"><small>DA INCASSARE DAL LOCALE</small><b>${money(totals.rider/100)}</b></div></div><details><summary>Tariffe per consegna · ${arr.length}</summary>${details}</details><div class="request-actions">${unsorted.length?`<button class="btn ghost" data-sort-cash="${esc(name)}">SOLDI SISTEMATI</button>`:''}${totals.local||totals.rider?`<button class="btn primary" data-settle="${esc(name)}">SALDO CON IL LOCALE</button>`:''}${back}</div></article>`;
  }).join(''):'<p class="muted">Nessuna consegna da riepilogare.</p>';
}
function sortCashForRestaurant(name){
  restaurantOrders(name,currentShift()?.id).filter(o=>o.payment==='cash').forEach(o=>o.cashSorted=true);
  saveState();renderDeliveries();
}
function settleRestaurant(name){
  const orders=restaurantOrders(name,currentShift()?.id);
  const totals=settlementTotals(orders);
  if(!totals.local&&!totals.rider)return;
  const actions=[{label:'ANNULLA',cls:'ghost'}];
  const commit=mode=>{
    const current=restaurantOrders(name,currentShift()?.id);
    if(JSON.stringify(settlementTotals(current))!==JSON.stringify(totals)){settleRestaurant(name);return;}
    recordSettlement(current,mode);
    saveState();closeModal();renderRiderAll();
  };
  if(totals.local)actions.push({label:'HO RESO '+money(totals.local/100),cls:'ghost',keep:true,fn:()=>commit('gross')});
  if(totals.offset)actions.push({label:'CONFERMA TRATTENUTA',cls:'primary',keep:true,fn:()=>commit('offset')});
  if(totals.rider)actions.push({label:'TARIFFE GIÀ RICEVUTE',cls:'ghost',keep:true,fn:()=>commit('rider')});
  openModal('Saldo con '+name,`<div class="rider-balance-row"><span>Incasso del locale da rendere</span><b>${money(totals.local/100)}</b></div><div class="rider-balance-row"><span>Tariffe che ti deve il locale</span><b>${money(totals.rider/100)}</b></div>
    ${totals.offset?`<p>Con la trattenuta di ${money(totals.offset/100)} dai al locale <b>${money(totals.net/100)}</b>.${totals.remaining?' Il locale ti deve ancora '+money(totals.remaining/100)+'.':''}</p>`:''}`,actions);
}
function closeCurrentShift(){const s=currentShift();if(!s)return;const active=state.orders.some(o=>o.shiftId===s.id&&!['delivered','cancelled'].includes(o.status));if(active){alert('Chiudi prima le consegne attive.');return;}if(!confirm('Chiudere il turno attuale?'))return;s.status='closed';s.endAt=nowIso();state.currentShiftId=null;saveState();renderRiderAll()}

// ---------- WhatsApp fallback parser ----------
const LABELS = ['Nome destinatario','Destinatario','Nome cliente','Cliente','Tel destinatario','Telefono destinatario','Tel cliente','Telefono cliente','Telefono','Indirizzo destinatario','Indirizzo consegna','Consegna','Destinazione','Indirizzo','Nome locale','Locale/ritiro','Locale','Ristorante','Pizzeria','Tel locale','Telefono locale','Indirizzo locale','Indirizzo ritiro','Ritiro','Ordine pronto','Orario ritiro','Ritiro previsto','Pronto alle','Orario','Contenuto','Servizio','Mezzo','Pagamento','Somma da riscuotere','Importo ordine','Totale ordine','Tariffa SOS','Tariffa consegna','Costo consegna','Prezzo','Note'];
function sanitizeWa(raw){return String(raw||'').replace(/\uFFFD/g,' ').replace(/\r\n?/g,'\n').trim();}
function splitLabelledMessage(text){
  const labels=[...LABELS].sort((a,b)=>b.length-a.length).map(s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|');
  const label=String.raw`\**[ \t]*(${labels})[ \t]*\**[ \t]*:[ \t]*\**[ \t]*`;
  const start=new RegExp('^'+label,'i');
  const rows=Object.create(null);
  let current='';
  // Respect line boundaries. Inline fields are supported for old one-line messages,
  // but must use a colon; words such as “Pizzeria” in values are not field markers.
  const lines=text.split('\n').map(s=>s.trim());
  if(lines.length===1){
    const inline=new RegExp('(^|[ \\t;|]+)'+label,'gi');
    const matches=[...lines[0].matchAll(inline)];
    for(let i=0;i<matches.length;i++){
      const m=matches[i],key=m[2].toLowerCase();
      rows[key]=lines[0].slice(m.index+m[0].length,key==='note'?undefined:matches[i+1]?.index).trim();
      if(key==='note')break;
    }
    return rows;
  }
  for(const line of lines){
    const m=line.match(start);
    if(m){current=m[1].toLowerCase();rows[current]=line.slice(m[0].length).trim();}
    else if(line&&current)rows[current]+=(rows[current]?' ':'')+line;
  }
  return rows;
}
function legacyWaPickup(value){
  const street=/^(?:via|viale|piazza|p\.?zza|corso|strada|largo|vicolo)\s+.+\d/i;
  const line=String(value||'').trim();
  if(street.test(line))return {restaurant:'',address:line};
  const separator=/(?:[,;–—]|\s-\s)\s*/g;
  for(const match of line.matchAll(separator)){
    const address=line.slice(match.index+match[0].length);
    if(street.test(address))return {restaurant:line.slice(0,match.index).trim(),address};
  }
  return {restaurant:'',address:''};
}
function detectVehicle(text){const t=String(text||'').toLowerCase();if(/moto|express/.test(t))return'moto';if(/auto|cargo/.test(t))return'auto';if(/e-?bike|ebike|economy|standard|bici/.test(t))return'ebike';return'ebike'}
function detectPayment(text){const t=String(text||'').toLowerCase();if(/gi[aà]\s+pagat|prepagat|^pagat[oa]$/.test(t))return'paid';if(/contant|cash|incass/.test(t))return'cash';if(/\bpos\b|carta|bancomat/.test(t))return'pos';return''}
function waPickupTime(text){
  const t=String(text||'').toLowerCase();
  const now=new Date();
  const fmt=d=>String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');
  const addMin=n=>{const d=new Date(now.getTime()+Number(n)*60000);return fmt(d)};
  if(/\b(?:subito|appena possibile|prima possibile|ora)\b/.test(t))return fmt(now);
  if(/\b(?:mezz.?ora|mezza ora)\b/.test(t)&&/\b(?:tra|fra)\b/.test(t))return addMin(30);
  const rel=t.match(/\b(?:tra|fra)\s+(\d{1,3})\s*(?:min|minuti?)\b/);
  if(rel)return addMin(rel[1]);
  const hm=t.match(/\b(?:alle|ore|verso|circa|intorno alle|pronto alle)?\s*(\d{1,2})[:.](\d{2})\b/);
  if(hm){
    const h=Math.min(23,Math.max(0,Number(hm[1])));
    const m=Math.min(59,Math.max(0,Number(hm[2])));
    return String(h).padStart(2,'0')+':'+String(m).padStart(2,'0');
  }
  const hour=t.match(/\b(?:alle|ore|verso|circa|intorno alle)\s+(\d{1,2})\b/);
  if(hour){
    const h=Math.min(23,Math.max(0,Number(hour[1])));
    return String(h).padStart(2,'0')+':00';
  }
  return'';
}

function parseWa(raw){
  const clean=sanitizeWa(raw);
  const rows=splitLabelledMessage(clean), get=(...ks)=>{for(const k of ks){const v=rows[k.toLowerCase()];if(v)return v;}return''};
  const moneyFrom=x=>{const m=String(x||'').match(/(\d{1,4}(?:[.,]\d{1,2})?)/);return m?Number(m[1].replace(',','.')):0};
  const labelled=Object.keys(rows).length>0;
  const legacyPickup=legacyWaPickup(get('Locale/ritiro'));
  const collect=get('Somma da riscuotere');
  const paymentText=get('Pagamento');
  const collectionAmount=moneyFrom(collect);
  const knownPayment=detectPayment(paymentText||(!labelled?clean:''));
  // An amount explicitly owed is cash, but contradictory fields require review.
  const payment=collectionAmount>0?(knownPayment&&knownPayment!=='cash'?'':'cash'):knownPayment||detectPayment(collect);

  let restaurant=get('Nome locale','Locale','Ristorante','Pizzeria')||legacyPickup.restaurant;
  let pickupAddress=get('Indirizzo locale','Indirizzo ritiro','Ritiro')||legacyPickup.address;
  let customer=get('Nome destinatario','Destinatario','Nome cliente','Cliente');
  let phone=digits(get('Tel destinatario','Telefono destinatario','Tel cliente','Telefono cliente','Telefono'));
  let address=get('Indirizzo destinatario','Indirizzo consegna','Consegna','Destinazione','Indirizzo');

  // Messaggio libero/minimale: nome + telefono + servizio + indirizzo = DESTINATARIO.
  if(!labelled){
    const phoneMatch=clean.match(/(?:\+?39[\s.-]*)?3\d{2}[\s.-]*\d{3}[\s.-]*\d{3,4}/);
    if(!phone&&phoneMatch)phone=digits(phoneMatch[0]).replace(/^39(?=3\d{9,10}$)/,'');

    const addressMatch=clean.match(/\b(?:via|viale|piazza|p\.?zza|corso|strada|largo|vicolo)\s+[^\n,;|]{1,60}?\s+\d+[a-z]?(?:\s*[, -]\s*(?:\d{5}\s*)?(?:carpi|soliera|limidi(?:\s+di\s+soliera)?|sozzigalli|cortile|modena))?/i);
    if(!address&&addressMatch)address=addressMatch[0].replace(/\s+/g,' ').trim();

    let residual=clean;
    if(phoneMatch)residual=residual.replace(phoneMatch[0],' ');
    if(addressMatch)residual=residual.replace(addressMatch[0],' ');
    residual=residual.replace(/\b(?:economy|e[\s-]?bike|ebike|bike|bici|moto|express|cargo|auto|servizio|consegna|sos|rider|ciao|buongiorno|buonasera|grazie|circa|verso|ore|alle|tra|fra|min|minuto|minuti|subito|appena possibile|prima possibile)\b/gi,' ');
    const candidates=residual.split(/[\n,;|]+/).map(x=>x.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ' -]/g,' ').replace(/\s+/g,' ').trim()).filter(x=>x.length>=2&&x.length<=40);
    if(!customer&&candidates.length)customer=candidates[0];
  }

  const ready=waPickupTime(get('Ordine pronto','Orario ritiro','Ritiro previsto','Pronto alle','Orario')||(!labelled?clean:''));
  return {
    restaurant,
    restaurantPhone:get('Telefono locale','Tel locale'),
    pickupAddress,
    readyTime:ready,
    customer,
    phone,
    address,
    vehicle:detectVehicle(get('Servizio','Mezzo')||(!labelled?clean:'')),
    payment,
    orderTotal:collectionAmount||moneyFrom(get('Importo ordine','Totale ordine')),
    fee:moneyFrom(get('Tariffa SOS','Tariffa consegna','Costo consegna','Prezzo')),
    notes:get('Note'),
    quickRecipient:!labelled
  };
}
function openWhatsAppImporter(){
  openModal('Importa da WhatsApp',`<p class="muted"><b>Modalità rapida:</b> bastano nome, telefono, servizio, indirizzo e <b>orario indicativo di ritiro</b>. Può scrivere anche “20:30”, “verso le 20:30”, “tra 20 min” o “subito”. I dati del locale puoi completarli tu.</p><label>Incolla messaggio<textarea id="mWaText" rows="8" placeholder="Marcello\n3495153092\nEconomy E-bike\nVia Malpighi 5 Carpi\n20:30 circa"></textarea></label><div id="mWaResult" class="status-line"></div>`,[
    {label:'ANNULLA',cls:'ghost'},
    {label:'ANALIZZA',cls:'primary',keep:true,fn:()=>{
      const message=$('mWaText');
      if(!message)return;
      const parsed=parseWa(message.value);
      openModal('Importa da WhatsApp','<div id="mWaResult" class="status-line"></div>',[
        {label:'ANNULLA',cls:'ghost'}
      ]);
      renderWaParsed(parsed);
    }}
  ]);
}
function localeWhatsAppNumber(value){
  const raw=String(value||'').trim(), phone=digits(raw);
  const n=phone.startsWith('00')?phone.slice(2):raw.startsWith('+')?phone:/^39\d{9,11}$/.test(phone)?phone:/^[03]\d{8,10}$/.test(phone)?'39'+phone:'';
  return /^[1-9]\d{8,14}$/.test(n)&&!/^0+$/.test(n.replace(/^39/,''))?n:'';
}
function savedLocalePhone(name){
  const key=String(name||'').trim().toLowerCase();
  if(!key)return '';
  const saved=state.settings.restaurantPhones?.[key];
  if(saved)return saved;
  const candidates=[...state.orders.map(o=>({name:o.restaurant,phone:o.restaurantPhone})),...remoteRequests.map(r=>({name:r.requesterName||r.requester_name,phone:r.requesterPhone||r.requester_phone}))];
  const numbers=[...new Set(candidates.filter(x=>String(x.name||'').trim().toLowerCase()===key).map(x=>localeWhatsAppNumber(x.phone)).filter(Boolean))];
  return numbers.length===1?numbers[0]:'';
}
function rememberLocalePhone(name,phone){
  const key=String(name||'').trim().toLowerCase(),number=localeWhatsAppNumber(phone);
  if(key&&number){state.settings.restaurantPhones={...state.settings.restaurantPhones,[key]:number};saveState();}
}
let waAddressListeners;
function renderWaParsed(d){
  waAddressListeners?.abort();
  waAddressListeners=new AbortController();
  let pickup=null, delivery=null;
  const r=$('mWaResult');
  r.innerHTML=`<div class="notice blue"><b>Controlla i campi prima di creare la consegna.</b><br>Il parser non sovrascrive dati nascosti: qui vedi esattamente cosa verrà registrato.</div>
  <div class="form-grid" style="margin-top:9px">
    <label>Locale<input id="mPRestaurant" value="${esc(d.restaurant||'')}"></label>
    <label>Telefono WhatsApp del locale<input id="mPRestaurantPhone" type="tel" placeholder="Es. +39…" value="${esc(d.restaurantPhone||savedLocalePhone(d.restaurant)||'')}"></label>
    <label>Ordine pronto<input id="mPReady" type="time" value="${esc(d.readyTime||'')}"></label>
    <div class="full"><label>Indirizzo ritiro<input id="mPPickup" autocomplete="off" value="${esc(d.pickupAddress||'')}"></label><div id="mPPickupSuggestions" class="suggestions wa-address-suggestions hidden"></div><small id="mPPickupStatus" class="status-line" aria-live="polite"></small></div>
    <label>Cliente<input id="mPCustomer" value="${esc(d.customer||'')}"></label>
    <label>Telefono<input id="mPPhone" inputmode="tel" value="${esc(d.phone||'')}"></label>
    <div class="full"><label>Indirizzo consegna<input id="mPAddress" autocomplete="off" value="${esc(d.address||'')}"></label><div id="mPAddressSuggestions" class="suggestions wa-address-suggestions hidden"></div><small id="mPAddressStatus" class="status-line" aria-live="polite"></small></div>
    <label>Servizio<select id="mPVehicle"><option value="ebike" ${d.vehicle==='ebike'?'selected':''}>Economy E-bike</option><option value="moto" ${d.vehicle==='moto'?'selected':''}>Moto Express</option><option value="auto" ${d.vehicle==='auto'?'selected':''}>Auto Cargo</option></select></label>
    <label>Pagamento<select id="mPPayment"><option value="" ${!d.payment?'selected':''}>Da verificare</option><option value="paid" ${d.payment==='paid'?'selected':''}>Già pagato</option><option value="cash" ${d.payment==='cash'?'selected':''}>Contanti da incassare</option><option value="pos" ${d.payment==='pos'?'selected':''}>POS locale</option></select></label>
    <label>Importo ordine<input id="mPOrderTotal" type="number" min="0" step="0.01" value="${num(d.orderTotal)||''}"></label>
    <label>Tariffa concordata (€)<input id="mPFee" placeholder="Usa il calcolo automatico" type="number" min="0" step="0.01" value="${num(d.fee)||''}"></label>
    <label class="full">Note<textarea id="mPNotes" rows="2">${esc(d.notes||'')}</textarea></label>
  </div>
  <section class="wa-rider-quote" aria-label="Preventivo consegna">
    <div id="mPQuoteStatus" class="status-line" aria-live="polite"></div>
    <div id="mPQuoteSummary"></div>
    <small id="mPRecipientHint" class="status-line" aria-live="polite"></small>
    <a id="mPQuoteShare" class="btn ghost full hidden" target="_blank" rel="noopener noreferrer">APRI BOZZA WHATSAPP</a>
  </section>
  <button id="mCreateParsed" class="btn primary full" style="margin-top:8px">CREA CONSEGNA</button>`;
  const signal=waAddressListeners.signal;
  const createButton=$('mCreateParsed');
  const ready=$('mPReady'),vehicle=$('mPVehicle'),feeInput=$('mPFee'),payment=$('mPPayment'),orderTotal=$('mPOrderTotal');
  const summary=$('mPQuoteSummary'),status=$('mPQuoteStatus'),share=$('mPQuoteShare');
  let quote=null,revision=0,quoteTimer,quotePending=false;
  const agreedFee=()=>cents(feeInput.value)/100;
  const effectiveFee=()=>agreedFee()||quote?.total||0;
  const updateSummary=()=>{
    const fee=effectiveFee(),readyToQuote=!!(pickup&&delivery&&ready.value);
    const cash=payment.value==='cash'?cents(orderTotal.value)/100:0;
    const amountKnown=!!payment.value&&(payment.value!=='cash'||cash>0);
    createButton.disabled=quotePending||!(readyToQuote&&fee&&amountKnown);
    summary.innerHTML=fee&&readyToQuote?`<div class="rider-balance-row"><span>Totale consegna SOS</span><b>${money(fee)}</b></div>
      ${quote?`<small>${quote.distanceKm.toFixed(2)} km · base ${money(quote.base)}${quote.lateFee?' · serale '+money(quote.lateFee):''}${quote.weatherFee?' · meteo '+money(quote.weatherFee):''}${agreedFee()?' · tariffa effettiva concordata':''}</small>`:''}
      ${payment.value==='cash'?`<div class="rider-balance-row"><span>Contanti per il locale</span><b>${cash?money(cash):'Inserisci l’importo'}</b></div>`:''}`:'';
    share.classList.toggle('hidden',!(readyToQuote&&fee));
    if(!readyToQuote||!fee||!amountKnown){
      share.removeAttribute('href');
      share.setAttribute('aria-disabled','true');
      $('mPRecipientHint').textContent=readyToQuote&&fee?'Verifica il pagamento e, per i contanti, inserisci l’importo.':'';
      return;
    }
    const recipient=localeWhatsAppNumber($('mPRestaurantPhone').value);
    $('mPRecipientHint').textContent=recipient?'Bozza per '+$('mPRestaurant').value.trim()+' · +'+recipient:'Inserisci un numero WhatsApp valido del locale per aprire la sua chat.';
    share.textContent='APRI BOZZA AL LOCALE';
    share.setAttribute('aria-disabled',String(!recipient));
    if(!recipient){share.removeAttribute('href');return;}
    const text=`Ciao, ecco il preventivo SOS Rider\nDa: ${pickup.label}\nA: ${delivery.label}\nServizio: ${vehicleLabel(vehicle.value)}${quote?' · '+quote.distanceKm.toFixed(2)+' km':''}\n${quote&&!agreedFee()?`Base: ${money(quote.base)}${quote.lateFee?' · Serale: '+money(quote.lateFee):''}${quote.weatherFee?' · Meteo: '+money(quote.weatherFee):''}\n`:''}Totale consegna: ${money(fee)}${cash?'\nImporto dell’ordine da incassare per il locale: '+money(cash):''}`;
    share.href='https://wa.me/'+recipient+'?text='+encodeURIComponent(text);
  };
  share.addEventListener('click',e=>{
    if(!share.hasAttribute('href')){e.preventDefault();(!payment.value?payment:payment.value==='cash'&&!cents(orderTotal.value)?orderTotal:$('mPRestaurantPhone')).focus();return;}
    rememberLocalePhone($('mPRestaurant').value,$('mPRestaurantPhone').value);
  });
  $('mPRestaurantPhone').addEventListener('input',updateSummary);
  $('mPRestaurant').addEventListener('input',()=>{
    $('mPRestaurantPhone').value=savedLocalePhone($('mPRestaurant').value);
    updateSummary();
  });
  const refreshQuote=()=>{
    const run=++revision;
    clearTimeout(quoteTimer);
    quote=null;
    quotePending=!!(pickup&&delivery&&ready.value);
    updateSummary();
    status.className='status-line';
    if(!pickup||!delivery||!ready.value){
      status.textContent='Verifica entrambi gli indirizzi e inserisci l’orario di ritiro.';
      return;
    }
    status.textContent='Calcolo distanza e tariffa…';
    quoteTimer=setTimeout(async()=>{
      try{
        const result=await getValidatedDeliveryQuote({pickupLat:pickup.lat,pickupLon:pickup.lon,deliveryLat:delivery.lat,deliveryLon:delivery.lon,service:vehicle.value,readyTime:ready.value});
        if(signal.aborted||run!==revision)return;
        quote=result.quote;
        status.className='status-line ok';
        status.textContent='✓ Preventivo verificato dal server';
      }catch(error){
        if(signal.aborted||run!==revision)return;
        status.className='status-line error';
        status.textContent=error.message+' Puoi inserire una tariffa già concordata.';
      }
      quotePending=false;
      updateSummary();
    },250);
  };
  signal.addEventListener('abort',()=>clearTimeout(quoteTimer),{once:true});
  ready.addEventListener('input',refreshQuote);
  vehicle.addEventListener('change',refreshQuote);
  feeInput.addEventListener('input',updateSummary);
  orderTotal.addEventListener('input',updateSummary);
  payment.addEventListener('change',updateSummary);
  wireAutocomplete({inputId:'mPPickup',boxId:'mPPickupSuggestions',statusId:'mPPickupStatus',slotKey:'wa-pickup',signal,verifyExact:true,onSelect:v=>{pickup=v;refreshQuote();}});
  wireAutocomplete({inputId:'mPAddress',boxId:'mPAddressSuggestions',statusId:'mPAddressStatus',slotKey:'wa-delivery',signal,verifyExact:true,onSelect:v=>{delivery=v;refreshQuote();}});
  createButton.onclick=()=>{
    if(createButton.disabled)return;
    createManualFromParsed({pickup,delivery,quote,restaurant:$('mPRestaurant').value.trim(),restaurantPhone:$('mPRestaurantPhone').value.trim(),pickupAddress:$('mPPickup').value.trim(),readyTime:ready.value,customer:$('mPCustomer').value.trim(),phone:digits($('mPPhone').value),address:$('mPAddress').value.trim(),vehicle:vehicle.value,payment:payment.value,orderTotal:cents(orderTotal.value)/100,fee:effectiveFee(),notes:$('mPNotes').value.trim()});
  };
}
function createManualFromParsed(d){
  ensureShiftThen(()=>{
    if(!d.restaurant||!d.pickupAddress||!d.customer||!d.address){alert('Completa almeno locale, ritiro, cliente e indirizzo di consegna.');return;}
    const o={id:uid('ORD'),remoteCode:null,shiftId:currentShift().id,code:`SOS-${String(state.orders.length+1).padStart(3,'0')}`,restaurant:d.restaurant,restaurantPhone:localeWhatsAppNumber(d.restaurantPhone),pickupAddress:d.pickupAddress,readyTime:d.readyTime,customer:d.customer,phone:d.phone,address:d.address,total:num(d.orderTotal),fee:num(d.fee),payment:d.payment,vehicle:d.vehicle,distanceKm:d.quote?.distanceKm??0,durationMin:d.quote?.durationMin??0,baseFee:d.quote?.base??num(d.fee),lateFee:d.quote?.lateFee??0,weatherFee:d.quote?.weatherFee??0,pickupLat:d.pickup?.lat??null,pickupLon:d.pickup?.lon??null,lat:d.delivery?.lat??null,lon:d.delivery?.lon??null,received:0,change:0,status:'to_pickup',outcome:null,problemNote:'',cashSorted:false,restaurantSettled:false,createdAt:nowIso(),pickedAt:null,arrivedAt:null,deliveredAt:null,notes:d.notes||''};state.orders.push(o);rememberLocalePhone(d.restaurant,d.restaurantPhone);saveState();closeModal();renderRiderAll();switchRiderPage('deliveries');
  });
}

// Local archive and cash summaries are not the authoritative D1 request database.
function riderFinished(o){return o.status==='delivered'||o.status==='cancelled'||o.outcome==='cancelled';}
function riderUnsettledCash(o){return o.status==='delivered'&&o.outcome!=='cancelled'&&o.payment==='cash'&&(!o.cashSorted||!o.restaurantSettled);}
function deleteRiderLocalHistory(id){
  const order=state.orders.find(o=>o.id===id);
  if(!order)return;
  if(!riderFinished(order)){alert('Questa consegna è ancora attiva.');return;}
  if(!confirm('Eliminare '+String(order.code||'questa consegna')+' dallo storico e dalle analisi di QUESTO DISPOSITIVO? Verranno rimossi anche i relativi importi dai riepiloghi locali. I dati online restano conservati.'))return;
  state.orders=state.orders.filter(o=>o.id!==id);
  saveState();renderRiderAll();
}
function resetRiderLocalRecords(){
  if(!state.orders.length&&!state.shifts.length){alert('Lo storico locale è già vuoto.');return;}
  if(prompt('AZZERAMENTO SOLO LOCALE. Verrà scaricato un backup e poi eliminati turni, ordini e importi registrati su questo telefono. Saranno rimossi anche eventuali consegne aperte e saldi locali, e il turno locale verrà azzerato. I dati online restano conservati. Per confermare digita AZZERA:')!=='AZZERA')return;
  const archive={exportedAt:nowIso(),version:APP_VERSION,shifts:state.shifts,orders:state.orders};
  download('sos-rider-backup-locale-'+new Date().toISOString().slice(0,10)+'.json',JSON.stringify(archive,null,2),'application/json');
  state.orders=[];state.shifts=[];state.currentShiftId=null;
  saveState();renderRiderAll();
  alert('Storico, turni e analisi locali azzerati. Backup scaricato. I dati online D1 sono rimasti invariati.');
}

// ---------- Storico / analytics ----------
function historyOrders(){const q=$('historySearch')?.value.trim().toLowerCase()||'';return state.orders.filter(o=>o.status==='delivered'||o.outcome==='cancelled').filter(o=>!q||[o.code,o.restaurant,o.customer,o.address,o.phone].join(' ').toLowerCase().includes(q)).sort((a,b)=>new Date(b.deliveredAt||b.createdAt)-new Date(a.deliveredAt||a.createdAt));}
function renderHistory(){const arr=historyOrders();$('historyList').innerHTML=arr.length?arr.map(o=>`<article class="history-card ${o.outcome==='problem'?'problem':o.outcome==='cancelled'?'cancelled':''}"><div class="history-top"><div><div class="code">${esc(o.code)}</div><div class="tiny">${fmtDateTime(o.deliveredAt||o.createdAt)}</div></div><span class="pill ${o.outcome==='cancelled'?'':'green'}">${o.outcome==='cancelled'?'ANNULLATA':'CONSEGNATA'}</span></div><div class="request-grid"><div class="kv"><small>LOCALE</small><b>${esc(o.restaurant)}</b></div><div class="kv"><small>CLIENTE</small><b>${esc(o.customer)}</b></div><div class="kv"><small>TARIFFA SOS</small><b>${money(o.fee)}</b></div><div class="kv"><small>VALORE ORDINE</small><b>${money(o.total)}</b></div></div><div class="archive-entry-actions">${deliveredOrder(o)&&!o.remoteCode&&!cents(o.fee)?`<button class="btn ghost small" type="button" data-record-rider-fee="${esc(o.id)}">REGISTRA TARIFFA</button>`:''}<button class="btn ghost small" type="button" data-delete-local-order="${esc(o.id)}">ELIMINA DAL DISPOSITIVO</button></div></article>`).join(''):'<section class="card"><p class="muted">Nessuna consegna nello storico.</p></section>'}
function editMissingRiderFee(id){
  const order=state.orders.find(o=>o.id===id);
  if(!order||!deliveredOrder(order)||order.remoteCode||cents(order.fee))return;
  openModal('Registra tariffa concordata',`<label>Tariffa della consegna (€)<input id="agreedRiderFee" type="number" min="0.01" step="0.01" inputmode="decimal"></label><div id="agreedRiderFeeError" class="status-line error"></div>`,[
    {label:'ANNULLA',cls:'ghost'},
    {label:'SALVA',cls:'primary',keep:true,fn:()=>{
      const amount=cents($('agreedRiderFee').value);
      if(!amount){$('agreedRiderFeeError').textContent='Inserisci la tariffa concordata.';return;}
      if(cents(order.fee))return;
      order.fee=amount/100;
      saveState();closeModal();renderRiderAll();
    }}
  ]);
}
function analyticsBounds(period=analyticsPeriod){
  const now=new Date();
  const dayStart=d=>{const x=new Date(d);x.setHours(0,0,0,0);return x};
  const nextDay=d=>{const x=dayStart(d);x.setDate(x.getDate()+1);return x};
  let start=null,end=null,label='Tutto';
  if(period==='today'){start=dayStart(now);end=nextDay(now);label='Oggi';}
  else if(period==='yesterday'){end=dayStart(now);start=new Date(end);start.setDate(start.getDate()-1);label='Ieri';}
  else if(period==='7d'){end=nextDay(now);start=dayStart(now);start.setDate(start.getDate()-6);label='Ultimi 7 giorni';}
  else if(period==='30d'){end=nextDay(now);start=dayStart(now);start.setDate(start.getDate()-29);label='Ultimi 30 giorni';}
  else if(period==='lastMonth'){end=new Date(now.getFullYear(),now.getMonth(),1);start=new Date(now.getFullYear(),now.getMonth()-1,1);label='Mese scorso';}
  return {start,end,label};
}
function analyticsOrderDate(order){
  for(const timestamp of [order.deliveredAt,order.createdAt]){
    if(!timestamp)continue;
    const date=new Date(timestamp);
    if(Number.isFinite(date.getTime()))return date;
  }
  return null;
}
const analyticsDayLabel=date=>date.toLocaleDateString('it-IT',{day:'2-digit',month:'2-digit'});
const analyticsDayKey=date=>[date.getFullYear(),date.getMonth()+1,date.getDate()].map(n=>String(n).padStart(2,'0')).join('-');
function analyticsOrders({start,end}){
  return state.orders.filter(o=>{
    if(!deliveredOrder(o))return false;
    const date=analyticsOrderDate(o);
    return date&&(!start||(date>=start&&date<end));
  });
}
function analyticsSeries(orders,{start,end}){
  const byDay=new Map();
  for(const order of orders){
    const date=analyticsOrderDate(order);
    if(!date)continue;
    const key=analyticsDayKey(date);
    const day=byDay.get(key)||{key,label:analyticsDayLabel(date),cents:0};
    day.cents+=cents(order.fee);
    byDay.set(key,day);
  }
  if(!start||!end)return [...byDay.values()].sort((a,b)=>a.key.localeCompare(b.key));
  const days=[];
  for(let date=new Date(start);date<end;date.setDate(date.getDate()+1)){
    const key=analyticsDayKey(date);
    days.push(byDay.get(key)||{key,label:analyticsDayLabel(date),cents:0});
  }
  return days;
}
function renderAnalytics(){
  const bounds=analyticsBounds(),arr=analyticsOrders(bounds);
  const days=analyticsSeries(arr,bounds);
  const rev=days.reduce((total,day)=>total+day.cents,0)/100;
  const value=arr.reduce((a,o)=>a+num(o.total),0);
  $('aRevenue').textContent=money(rev);$('aRiderPaid').textContent=money(arr.reduce((sum,o)=>sum+cents(o.fee)-riderFeeDue(o),0)/100);$('aRiderDue').textContent=money(arr.reduce((sum,o)=>sum+riderFeeDue(o),0)/100);$('aOrders').textContent=arr.length;$('aAvg').textContent=money(arr.length?rev/arr.length:0);$('aOrderValue').textContent=money(value);
  if($('analyticsRangeLabel'))$('analyticsRangeLabel').textContent=bounds.label;
  const chart=$('dailyChart'), max=Math.max(1,...days.map(day=>day.cents));
  chart.classList.toggle('chart-fit-days',days.length>0&&days.length<=7);
  chart.innerHTML=days.length?days.map(day=>`<div class="bar-wrap"><div class="bar-value">${money(day.cents/100).replace(',00','')}</div><div class="bar ${day.cents?'has-value':'zero'}" style="height:${day.cents?Math.max(6,day.cents/max*130):3}px"></div><div class="bar-label">${day.label}</div></div>`).join(''):'<p class="muted">Nessun dato nel periodo.</p>';
  const ranks={};arr.forEach(o=>{const k=o.restaurant||'Senza nome';ranks[k]=ranks[k]||{n:0,v:0};ranks[k].n++;ranks[k].v+=num(o.fee)});
  const list=Object.entries(ranks).sort((a,b)=>b[1].v-a[1].v).slice(0,8);
  $('restaurantRank').innerHTML=list.length?list.map(([name,x],i)=>`<div class="rank-row"><div class="rank-num">${i+1}</div><div><b>${esc(name)}</b><div class="tiny">${x.n} consegne</div></div><b>${money(x.v)}</b></div>`).join(''):'<p class="muted">Nessun dato.</p>';
}
function csvExport(){const rows=[['Codice','Locale','Cliente','Telefono','Ritiro','Consegna','Pronto','Servizio','Pagamento','Valore ordine','Tariffa SOS','Tariffa incassata','Tariffa da incassare','Stato','Creata','Consegnata']];state.orders.forEach(o=>rows.push([o.code,o.restaurant,o.customer,o.phone,o.pickupAddress,o.address,o.readyTime,vehicleLabel(o.vehicle),paymentLabel(o.payment),num(o.total).toFixed(2),num(o.fee).toFixed(2),(deliveredOrder(o)?(cents(o.fee)-riderFeeDue(o))/100:0).toFixed(2),(deliveredOrder(o)?riderFeeDue(o)/100:0).toFixed(2),o.status,o.createdAt,o.deliveredAt||'']));return rows.map(r=>r.map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(';')).join('\n')}
function download(name,text,type='text/plain;charset=utf-8'){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([text],{type}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),500)}

// ---------- Modal / settings ----------
function openModal(title,html,actions=[]){waAddressListeners?.abort();$('modalTitle').textContent=title;$('modalBody').innerHTML=html;$('modalActions').innerHTML='';for(const a of actions){const b=document.createElement('button');b.className='btn '+(a.cls||'ghost');b.textContent=a.label;b.onclick=()=>{if(a.fn)a.fn();if(!a.keep && a.label!=='ANNULLA' && !a.fn)closeModal();else if(!a.keep && a.label==='ANNULLA')closeModal()};$('modalActions').appendChild(b)}$('modalBackdrop').classList.remove('hidden')}
function closeModal(){waAddressListeners?.abort();$('modalBackdrop').classList.add('hidden');$('modalBody').innerHTML='';$('modalActions').innerHTML=''}
function openSettings(){
  openModal('Impostazioni',`<div class="eyebrow">SOS RIDER V${APP_VERSION}</div><section class="settings-notify"><div class="eyebrow">NOTIFICHE RIDER</div><b id="mRiderAlarmState">${esc(alarmUiText || (riderPushRegistered?'iPhone registrato sul server':'Push da verificare'))}</b><small>Push di sistema ad app chiusa. Con Area Rider aperta: allarme e vibrazione quando consentiti dal dispositivo.</small><div id="mPushDiagnostics" class="status-line" style="margin:8px 0;font-size:12px">Diagnostica in caricamento…</div><div class="dual-actions"><button id="mDiagnosePush" class="btn ghost">DIAGNOSTICA</button></div><div class="dual-actions"><button id="mTestPush" class="btn ghost">TEST PUSH</button><button id="mEnableRiderAlarm" class="btn primary">${riderPushRegistered?'🔔 RIPARA PUSH':'🔔 ATTIVA PUSH'}</button></div></section><label style="margin-top:10px">URL Worker/API<input id="mApiBase" value="${esc(apiBase())}"></label><button id="mTestApi" class="btn ghost full" style="margin-top:8px">TEST SERVER</button><div id="mApiStatus" class="status-line"></div><div class="notice green">Accesso Rider: ${esc(authUser?.email||'—')} · ruolo verificato dal backend.</div><div class="notice yellow">Tema automatico: giorno 07:00-18:29, notte 18:30-06:59. Il selettore ◐ può forzare Day/Night.</div><div class="dual-actions"><button id="mBackup" class="btn ghost">BACKUP JSON</button><button id="mImport" class="btn ghost">IMPORTA JSON</button></div><div class="dual-actions"><button id="mLogout" class="btn ghost">ESCI ACCOUNT</button><a class="btn ghost" href="legacy-v8.3.html">APRI V8.3 BACKUP</a></div><button id="mPasskey" class="btn ghost full" style="margin-top:8px">🔑 REGISTRA PASSKEY <span class="beta-tag">BETA</span></button><button id="mInstall" class="btn primary full" style="margin-top:8px">INSTALLA APP</button>`,[
    {label:'CHIUDI',cls:'ghost',fn:closeModal,keep:true},
    {label:'SALVA',cls:'primary',keep:true,fn:()=>{state.settings.apiBase=($('mApiBase').value.trim()||DEFAULT_API).replace(/\/+$/,'');saveState();$('mApiStatus').className='status-line ok';$('mApiStatus').textContent='✓ URL salvato.';}}
  ]);
  $('mTestApi').onclick=async()=>{const el=$('mApiStatus');el.className='status-line';el.textContent='Test…';try{const base=($('mApiBase').value.trim()||DEFAULT_API).replace(/\/+$/,'');const d=await fetchJson(base+'/api/status',{headers:{Accept:'application/json'}},7000);el.className='status-line ok';el.textContent=`✓ ${d.version||'Server'} online · autocomplete ${d.capabilities?.address?'OK':'?'} · auth ${d.capabilities?.auth?'OK':'da configurare'} · Telegram ${d.capabilities?.telegram?'OK':'da configurare'}`;}catch(e){el.className='status-line error';el.textContent='⚠ '+e.message}};
  if($('mEnableRiderAlarm')) $('mEnableRiderAlarm').onclick=enableAlarm;
  if($('mTestPush')) $('mTestPush').onclick=testRiderPush;
  if($('mDiagnosePush'))$('mDiagnosePush').onclick=diagnoseRiderPush;
  updateAlarmUI();diagnoseRiderPush();
  $('mBackup').onclick=()=>download(`sos-rider-v10-backup-${new Date().toISOString().slice(0,10)}.json`,JSON.stringify(state,null,2),'application/json');
  $('mImport').onclick=()=>{const input=document.createElement('input');input.type='file';input.accept='.json,application/json';input.onchange=async()=>{try{const d=JSON.parse(await input.files[0].text());if(!Array.isArray(d.orders)||!Array.isArray(d.shifts))throw 0;state={...defaultState(),...d,settings:{...defaultState().settings,...(d.settings||{})}};saveState();closeModal();renderRiderAll();alert('Backup importato.')}catch{alert('Backup non valido.')}};input.click()};
  $('mLogout').onclick=()=>{closeModal();logoutAccount()};$('mPasskey').onclick=registerPasskey;$('mInstall').onclick=installApp;
}

async function installApp(){if(deferredInstall){deferredInstall.prompt();await deferredInstall.userChoice;deferredInstall=null;return}alert('Su iPhone: Safari → Condividi → Aggiungi alla schermata Home. Su Android/Chrome usa “Installa app”.')}

// ---------- Rider rendering/navigation ----------
function renderRiderAll(){renderRemoteRequests();renderDeliveries();renderHistory();renderAnalytics()}
function switchRiderPage(name){
  const map={requests:'riderPageRequests',deliveries:'riderPageDeliveries',history:'riderPageHistory',analytics:'riderPageAnalytics'};Object.values(map).forEach(id=>$(id).classList.remove('active'));$(map[name]).classList.add('active');document.querySelectorAll('[data-rider-page]').forEach(b=>b.classList.toggle('active',b.dataset.riderPage===name));if(name==='requests')refreshRemoteRequests();if(name==='history')renderHistory();if(name==='analytics')renderAnalytics();window.scrollTo({top:0,behavior:'instant'});
}

// ---------- Events ----------
function bindEvents(){
  $('openClientHub').onclick=openGuestClient;$('openLoginHub').onclick=openLogin;if($('openRiderHome'))$('openRiderHome').onclick=openRider;$('riderGoLoginBtn').onclick=openLogin;$('guestLoginBtn').onclick=openLogin;document.querySelectorAll('[data-back-home]').forEach(b=>b.onclick=openHome);document.querySelectorAll('[data-theme-toggle]').forEach(b=>b.onclick=cycleTheme);
  $('authLoginBtn').onclick=loginEmail;$('authPassword').addEventListener('keydown',e=>{if(e.key==='Enter')loginEmail()});if($('authPasswordToggle'))$('authPasswordToggle').onclick=()=>{const input=$('authPassword'),btn=$('authPasswordToggle'),show=input.type==='password';input.type=show?'text':'password';btn.classList.toggle('is-visible',show);btn.setAttribute('aria-pressed',show?'true':'false');btn.setAttribute('aria-label',show?'Nascondi password':'Mostra password');btn.title=show?'Nascondi password':'Mostra password';};$('authPasskeyLoginBtn').onclick=loginPasskey;$('authForgotBtn').onclick=forgotPassword;$('authShowSignupBtn').onclick=()=>{$('signupCard').classList.remove('hidden');$('signupCard').scrollIntoView({behavior:'smooth'})};$('authHideSignupBtn').onclick=()=>$('signupCard').classList.add('hidden');$('authSignupBtn').onclick=signupClient;
  $('clientLogoutBtn').onclick=logoutAccount;$('clientRegisterPasskey').onclick=registerPasskey;
  $('signupAccountType').onchange=()=>{const business=$('signupAccountType').value==='business';$('signupNameLabel').textContent=business?'Nome locale / attività':'Nome e cognome';$('signupName').placeholder=business?'Es. Pizzeria Vesuvio':'Es. Mario Rossi';};
  document.querySelectorAll('[data-client-page]').forEach(b=>b.onclick=()=>switchClientPage(b.dataset.clientPage));
  $('clientFlowAction').onclick=()=>clientQuote?$('clientSendRequest').click():$('clientCalcQuote').click();
  $('directWhatsapp').href=waLink('Ciao Marcello, avrei bisogno di una consegna SOS.');
  $('homeWhatsapp').href=waLink('Ciao Marcello, avrei bisogno di una consegna SOS.\nLocale/ritiro: \nDestinazione: \nOrario: \nMezzo (E-bike/Moto/Auto): \nSomma da riscuotere: \nNote: ');$('clientStatusWhatsapp').href=waLink('Ciao Marcello, avrei bisogno di informazioni sulla mia richiesta SOS Rider.');
  document.querySelectorAll('[data-client-vehicle]').forEach(b=>b.onclick=()=>setClientVehicle(b.dataset.clientVehicle));
  $('cReadyTime').addEventListener('input',()=>{updateLateHint();invalidateClientQuote();saveClientDraft()});$('cPayment').addEventListener('change',()=>{toggleOrderTotal();invalidateClientQuote();saveClientDraft()});
  $('clientRequestForm').addEventListener('input',e=>{if(!['cReadyTime','cPayment'].includes(e.target.id)){invalidateClientQuote();saveClientDraft();updateClientPickupSummary()}});
  $('clientCalcQuote').onclick=calculateClientQuote;$('clientEditQuote').onclick=()=>{$('clientQuoteSection').classList.add('hidden');$('clientFormCard').scrollIntoView({behavior:'smooth',block:'start'})};$('clientSendRequest').onclick=submitClientRequest;
  if($('clientEnablePush'))$('clientEnablePush').onclick=activateClientPush;
  $('clientNewRequest').onclick=()=>{clientPushVerified=false;switchClientPage('new');selectDefaultEconomy();localStorage.removeItem(clientScopedKey(CLIENT_ACTIVE_KEY));stopClientPolling();lastClientStatus=null;$('clientRequestStatus').classList.add('hidden');$('clientFormCard').classList.remove('hidden');clearClientDeliveryFields();updateClientFlowUI();$('clientFormCard').scrollIntoView({behavior:'smooth'})};
  for(const id of ['clientRecentList','clientRequestsList']) $(id).addEventListener('click',e=>{
    const remove=e.target.closest('[data-remove-client]');if(remove)return hideClientHistory(remove.dataset.removeClient);
    const repeat=e.target.closest('[data-repeat-client]');if(repeat)repeatClientRequest(repeat.dataset.repeatClient);
  });
  $('clearClientHistory').onclick=clearClientHistory;
  document.querySelectorAll('[data-client-period]').forEach(btn=>btn.onclick=()=>{
    clientAnalyticsPeriod=btn.dataset.clientPeriod;
    document.querySelectorAll('[data-client-period]').forEach(b=>b.classList.toggle('active',b===btn));
    renderClientAnalytics();
  });
  $('riderRefresh').onclick=manualRiderRefresh;$('openSettings').onclick=openSettings;$('riderAvailableBtn').onclick=()=>setRiderAvailability(true);$('riderOfflineBtn').onclick=()=>setRiderAvailability(false);$('riderEtaSelect').onchange=()=>{if(currentAvailability)setRiderAvailability(!!currentAvailability.enabled)};if($('riderGpsRefresh'))$('riderGpsRefresh').onclick=()=>{riderLocationError='';renderRiderGpsStatus();captureRiderLocationOnce(true).catch(e=>{riderLocationError=e?.message||'GPS non disponibile';renderRiderGpsStatus()})};
  document.querySelectorAll('[data-rider-page]').forEach(b=>b.onclick=()=>switchRiderPage(b.dataset.riderPage));
  $('remoteRequestsList').addEventListener('click',e=>{const a=e.target.closest('[data-accept]');if(a)return acceptRemote(a.dataset.accept);const r=e.target.closest('[data-reject]');if(r)return rejectRemote(r.dataset.reject);const m=e.target.closest('[data-map-remote]');if(m){const x=normalizeRemote(findRemote(m.dataset.mapRemote));window.open(mapsRoute({label:x.pickupAddress,lat:x.pickupLat,lon:x.pickupLon},{label:x.deliveryAddress,lat:x.deliveryLat,lon:x.deliveryLon},x.service),'_blank','noopener');return}const o=e.target.closest('[data-open-delivery]');if(o){const rr=findRemote(o.dataset.openDelivery);if(rr&&!state.orders.some(x=>x.remoteCode===rr.code))ensureShiftThen(()=>createLocalOrderFromRemote(rr));switchRiderPage('deliveries')}});
  $('openWaImporter').onclick=openWhatsAppImporter;$('newManualOrder').onclick=openWhatsAppImporter;
  $('startShiftBtn').onclick=()=>openModal('Inizia turno',`<label>Nome turno<input id="mShiftName" value="${esc(new Date().toLocaleDateString('it-IT',{weekday:'long',day:'2-digit',month:'2-digit'})+' sera')}"></label><label style="margin-top:8px">Fondo resto<input id="mFund" type="number" min="0" value="100"></label>`,[{label:'ANNULLA',cls:'ghost'},{label:'INIZIA',cls:'primary',keep:true,fn:()=>{startShift($('mShiftName').value.trim(),num($('mFund').value));closeModal()}}]);
  $('closeShiftBtn').onclick=closeCurrentShift;
  $('statFund')?.closest('.stat-card')?.addEventListener('click',editInitialFund);
  $('statAvailable')?.closest('.stat-card')?.addEventListener('click',editCurrentFund);
  $('activeOrders').addEventListener('click',e=>{
    const cashBtn=e.target.closest('[data-cash-action]');
    if(cashBtn){
      const o=state.orders.find(x=>x.id===cashBtn.dataset.orderId);if(!o)return;
      const action=cashBtn.dataset.cashAction;
      if(action==='editfund'){editCurrentFund();return;}
      if(o.status!=='arrived'||o.payment!=='cash')return;
      if(applyCashInput(o,action,Number(cashBtn.dataset.cents))){
        saveState();
        refreshCashInput(cashBtn.closest('.cash-panel'),o,true);
      }
      return;
    }
    const b=e.target.closest('[data-order-action]');if(b)orderAction(b.dataset.orderId,b.dataset.orderAction);
  });
  $('activeOrders').addEventListener('input',e=>{
    const input=e.target.closest('[data-received]');if(!input)return;
    const order=state.orders.find(o=>o.id===input.dataset.received);
    if(!order||order.status!=='arrived'||order.payment!=='cash')return;
    applyCashInput(order,'manual',input.value);
    saveState();refreshCashInput(input.closest('.cash-panel'),order,false);
  });
  $('restaurantCash').addEventListener('click',e=>{const a=e.target.closest('[data-sort-cash]');if(a)return sortCashForRestaurant(a.dataset.sortCash);const t=e.target.closest('[data-settle]');if(t)return settleRestaurant(t.dataset.settle)});
  $('historySearch').addEventListener('input',renderHistory);
  $('historyList').addEventListener('click',e=>{const f=e.target.closest('[data-record-rider-fee]');if(f)return editMissingRiderFee(f.dataset.recordRiderFee);const b=e.target.closest('[data-delete-local-order]');if(b)deleteRiderLocalHistory(b.dataset.deleteLocalOrder);});
  $('exportHistory').onclick=()=>download('sos-rider-storico.csv',csvExport(),'text/csv;charset=utf-8');
  $('resetRiderLocal').onclick=resetRiderLocalRecords;
  $('resetRiderAnalyticsLocal').onclick=resetRiderLocalRecords;
  document.querySelectorAll('[data-period]').forEach(b=>b.onclick=()=>{analyticsPeriod=b.dataset.period;document.querySelectorAll('[data-period]').forEach(x=>x.classList.toggle('active',x===b));renderAnalytics()});
  $('modalClose').onclick=closeModal;$('modalBackdrop').addEventListener('click',e=>{if(e.target===$('modalBackdrop'))closeModal()});$('clientInstallBtn').onclick=installApp;
}

function initAutocomplete(){
  wireAutocomplete({inputId:'cPickup',boxId:'cPickupSuggestions',statusId:'cPickupStatus',mapsId:'cPickupMaps',slotKey:'client-pickup',onSelect:v=>{clientPickup=v;invalidateClientQuote();saveClientDraft()}});
  wireAutocomplete({inputId:'cDelivery',boxId:'cDeliverySuggestions',statusId:'cDeliveryStatus',mapsId:'cDeliveryMaps',slotKey:'client-delivery',onSelect:v=>{clientDelivery=v;invalidateClientQuote();saveClientDraft()}});
}

async function bootRoute(){
  const p=new URLSearchParams(location.search),hub=p.get('hub');
  if(hub==='client')await openClient();else if(hub==='rider')await openRider();else if(hub==='login')openLogin();else openHome();
}

async function boot(){
  migrateAndLoad();applyTheme();bindEvents();initAutocomplete();setDefaultReadyTime();sessionStorage.setItem('sosClientStartedAt',String(Date.now()));
  window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferredInstall=e;$('clientInstallBtn').classList.remove('hidden')});
  if('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(()=>{});
  await syncAuthState();
  setInterval(()=>{if(themeMode()==='auto')applyTheme()},60000);
  setTimeout(()=>{$('splash').classList.add('out');setTimeout(async()=>{$('splash')?.remove();await bootRoute()},360)},1550);
}

boot();
})();
