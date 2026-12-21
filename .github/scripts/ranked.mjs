// Public projection only. Never log the request URL or spread private API objects.
const aliases=['MijeMije','Nawak','Ratatar','Lipton','Clem9','Axton','Nwadekajou','Rainout','Xaria','Z3ph'];
const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris'});
const count=x=>Number.isSafeInteger(x)&&x>=0?x:null;
const label=x=>typeof x==='string'&&/^[\p{L}\d /.'-]{1,28}$/u.test(x)?x:'—';
export function rows(batch,owner,byId){
 const seen=new Set(),out=[];
 for(const {meta:m,stats:s,teams:t} of batch){
  if(m?.mode?.toLowerCase()!=='competitive'||!m.id||seen.has(m.id)||!s||!t||owner&&s.puuid!==owner)continue;
  const time=Date.parse(m.started_at),side=s.team?.toLowerCase();
  if(!Number.isFinite(time)||!['blue','red'].includes(side))continue;
  const w=t[side],l=t[side==='blue'?'red':'blue'];
  if([w,l,s.kills,s.deaths,s.assists].some(x=>count(x)===null)||w+l===0)continue;
  const shots=[s.shots?.head,s.shots?.body,s.shots?.leg].map(count);
  const act=String(m.season?.short||'').toUpperCase();
  seen.add(m.id);
  out.push({time,date:day.format(time),act:/^[EVS]\d+A\d+$/.test(act)?act:'',map:label(m.map?.name),agent:label(s.character?.name),
   w,l,k:s.kills,d:s.deaths,a:s.assists,damage:count(s.damage?.made),score:count(s.score),
   head:shots[0],shots:shots.includes(null)?null:shots.reduce((a,b)=>a+b)});
  byId?.set(m.id,out.at(-1));
 }
 return out.sort((a,b)=>b.time-a.time);
}
// Consent confirmed for these ten aliases only. Never enrol new members implicitly.
const riotNames={Lipton:'lipton828'};
export function rosterIds(team,names){
 const ids={};
 for(const alias of aliases){
  const wanted=riotNames[alias]||alias.toLowerCase();
  const matches=team.filter(m=>names.get(m.puuid)?.trim().toLowerCase()===wanted);
  if(matches.length===1)ids[alias]=matches[0].puuid;
 }
 return ids;
}
export async function ranked(api,members,prior,env=process.env,status={},onMatch=()=>{}){
 const profiles=[];
 for(const alias of aliases){
  const secret=env['TWIXX_RANKED_'+alias.toUpperCase()]?.trim()||'';
  if(secret.toLowerCase()==='off'){status[alias]='off';continue}
  let member=members[alias];
  const old=prior?.ranked?.find(p=>p.alias===alias);
  const fail=reason=>{status[alias]=reason;if(old)profiles.push({...old,stale:true})};
  let route;
  if(['Xaria','Z3ph'].includes(alias)&&!secret){status[alias]='missing';continue}
  if(member&&!secret)route='v1/by-puuid/stored-matches/eu/'+member;
  else if(secret){
   const id=/^(?:PUBLIC:)?([^#\r\n/]{3,30})\s*#\s*([\p{L}\d]{3,5})$/u.exec(secret);
   if(!id||!id[1].trim()||/^\.+$/.test(id[1].trim())){fail('format');continue}
   route='v2/account/'+encodeURIComponent(id[1].trim())+'/'+encodeURIComponent(id[2]);
  }else if(alias==='Rainout'){status[alias]='missing';continue}
  try{
   if(!route)throw Error('roster');
   if(secret){
    const account=await api(route);
    if(account?.region?.toLowerCase()!=='eu'){fail('region');continue}
    if(!/^[a-f0-9-]{36}$/i.test(account.puuid))throw Error();
    if(member&&member!==account.puuid){fail('mismatch');continue}
    member=account.puuid;
    route='v1/by-puuid/stored-matches/eu/'+member;
   }
   let live,stored,error;
   try{live=await api('v4/by-puuid/matches/eu/pc/'+member+'?mode=competitive&size=10&start=0')}
   catch(e){error=e}
   try{stored=await api(route+'?mode=competitive')}
   catch(e){error=e}
   if(!Array.isArray(live)&&!Array.isArray(stored))throw error||Error();
   const recent=[],batch=[],games=mergeRanked(member,old?.games||[],stored||[],live||[],g=>recent.push(g),batch);
   if(secret&&!members[alias]&&old?.games?.length&&batch.length){
    // Refuse to splice two unrelated histories when a manual identity changes.
    const same=batch.some(g=>old.games.some(h=>Math.abs(h.time-g.time)<1000&&h.k===g.k&&h.d===g.d&&h.a===g.a&&h.w===g.w&&h.l===g.l));
    if(!same){fail('mismatch');continue}
   }
   for(const game of recent)try{onMatch(game)}catch{}
   if(!batch.length&&(stored?.length||live?.length))throw Error();
   const stale=!Array.isArray(live)||(!batch.length&&!!old?.games?.length);
   profiles.push({alias,updated:stale&&old?old.updated:new Date().toISOString(),games,stale});
   status[alias]=stale?'delayed':games.length?'ok':'empty';
   console.log('::notice::'+alias+' · '+games.length+' parties classées · '+(live?.length??0)+' récentes vérifiées');
  }catch(e){
   status[alias]=!route?'roster':e.message.endsWith('HTTP 404')?(member?'history':'unknown'):e.message.endsWith('HTTP 429')?'limit':'error';
   console.warn('::warning::Classé '+alias+' · '+status[alias]);
   if(old)profiles.push({...old,stale:true});
  }
 }
 return profiles;
}

// V4 contains recent games even before the archive indexes them. Match IDs stay in memory.
export function mergeRanked(member,prior,stored,live,onMatch=()=>{},batch=[]){
 const byId=new Map(),archive=rows(stored,member,byId);
 const key=g=>Math.floor(g.time/1000);
 const index=new Map(prior.map(g=>[key(g),g]));
 const merge=g=>{
  batch.push(g);
  const prev=index.get(key(g));
  if(prev)for(const k of ['seconds','damage','score','head','shots','act'])if(!g[k]&&g[k]!==0&&prev[k]!=null)g[k]=prev[k];
  index.set(key(g),g)
 };
 archive.forEach(merge);
 for(const game of live){
  const m=game?.metadata;
  if(!m?.match_id||!m.is_completed||m.queue?.id!=='competitive')continue;
  const player=game.players?.find(p=>p.puuid===member),s=player?.stats;
  const side=player&&game.teams?.find(t=>t.team_id===player.team_id)?.rounds;
  const time=Date.parse(m.started_at);
  if(!s||!side||!Number.isFinite(time)||[side.won,side.lost,s.kills,s.deaths,s.assists].some(x=>count(x)==null)||! (side.won+side.lost))continue;
  const shots=[s.headshots,s.bodyshots,s.legshots].map(count),act=String(m.season?.short||'').toUpperCase();
  const g=byId.get(m.match_id)||{time,date:day.format(time),act:/^[EVS]\d+A\d+$/.test(act)?act:'',
   map:label(m.map?.name),agent:label(player.agent?.name),w:side.won,l:side.lost,k:s.kills,d:s.deaths,a:s.assists,
   damage:count(s.damage?.dealt),score:count(s.score),head:shots[0],shots:shots.includes(null)?null:shots.reduce((a,b)=>a+b)};
  if(count(m.game_length_in_ms)&&m.game_length_in_ms<=14400000)g.seconds=Math.round(m.game_length_in_ms/1000);
  merge(g);
  try{onMatch(game)}catch{}
 }
 return [...index.values()].sort((a,b)=>b.time-a.time)
}
