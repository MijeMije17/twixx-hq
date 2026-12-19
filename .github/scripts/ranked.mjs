// Public projection only. Never log the request URL or spread private API objects.
const aliases=['MijeMije','Nawak','Ratatar','Lipton','Clem9','Axton','Nwadekajou','Rainout'];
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
// Consent confirmed for these eight aliases only. Never enrol new members implicitly.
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
export async function ranked(api,members,prior,env=process.env,status={}){
 const profiles=[],requests=[];
 for(const alias of aliases){
  const secret=env['TWIXX_RANKED_'+alias.toUpperCase()]?.trim()||'';
  if(secret.toLowerCase()==='off'){status[alias]='off';continue}
  let member=members[alias];
  const old=prior?.ranked?.find(p=>p.alias===alias);
  let route;
  if(member)route='v1/by-puuid/stored-matches/eu/'+member;
  else if(alias==='Rainout'&&secret){
   const id=/^(?:PUBLIC:)?([^#\r\n/]{3,30})\s*#\s*([\p{L}\d]{3,5})$/u.exec(secret);
   if(!id||!id[1].trim()||/^\.+$/.test(id[1].trim())){status[alias]='format';continue}
   route='v2/account/'+encodeURIComponent(id[1].trim())+'/'+encodeURIComponent(id[2]);
  }else if(alias==='Rainout'){status[alias]='missing';continue}
  try{
   if(!route)throw Error('roster');
   if(!member){
    const account=await api(route);
    if(account?.region?.toLowerCase()!=='eu'){status[alias]='region';continue}
    if(!/^[a-f0-9-]{36}$/i.test(account.puuid))throw Error();
    member=account.puuid;
    route='v1/by-puuid/stored-matches/eu/'+member;
   }
   const batch=await api(route+'?mode=competitive');
   const byId=new Map(),games=rows(batch,member,byId);
   const times=new Map((old?.games||[]).filter(g=>count(g.seconds)).map(g=>[g.time,g.seconds]));
   for(const g of games)if(times.has(g.time))g.seconds=times.get(g.time);
   if(games.length)requests.push({member,byId,games});
   if(batch.length&&!games.length)throw Error();
   profiles.push({alias,updated:new Date().toISOString(),games});
   status[alias]=games.length?'ok':'empty';
   console.log('::notice::'+alias+' · '+games.length+' parties classées');
  }catch(e){
   status[alias]=!route?'roster':e.message.endsWith('HTTP 404')?(member?'history':'unknown'):e.message.endsWith('HTTP 429')?'limit':'error';
   console.warn('::warning::Classé '+alias+' · '+status[alias]);
   if(old)profiles.push({...old,stale:true});
  }
 }
 await enrich(api,requests);
 return profiles;
}
// Enrich only the opted-in player's existing results, after all primary imports.
async function enrich(api,requests){
 for(const {member,byId,games} of requests){
  const blocks=[0,10,20,30,40,50].filter(i=>games.slice(i,i+10).some(g=>!g.seconds));
  if(!blocks.length)continue;
  const offset=!games[0].seconds?0:blocks[Math.floor(Date.now()/900000)%blocks.length];
  try{
   const batch=await api('v4/by-puuid/matches/eu/pc/'+member+'?mode=competitive&size=10&start='+offset);
   for(const {metadata:m,players} of batch){
    const row=byId.get(m?.match_id);
    if(!row||!m.is_completed||m.queue?.id!=='competitive'||!players?.some(p=>p.puuid===member))continue;
    if(count(m.game_length_in_ms)&&m.game_length_in_ms<=14400000)row.seconds=Math.round(m.game_length_in_ms/1000)
   }
  }catch(e){if(e.message?.endsWith('429'))break}
 }
}

