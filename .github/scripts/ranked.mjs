// Public projection only. Never log the request URL or spread private API objects.
const aliases=['MijeMije','Nawak','Ratatar','Lipton','Clem9','Axton','Nwadekajou','Rainout'];
const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris'});
const count=x=>Number.isSafeInteger(x)&&x>=0?x:null;
const label=x=>typeof x==='string'&&/^[\p{L}\d /.'-]{1,28}$/u.test(x)?x:'—';
export function rows(batch,owner){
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
 }
 return out.sort((a,b)=>b.time-a.time);
}
export async function ranked(api,member,prior,env=process.env){
 const profiles=[];
 for(const alias of aliases){
  const secret=env['TWIXX_RANKED_'+alias.toUpperCase()]?.trim();
  const own=alias==='MijeMije';
  if(secret==='off'||(!secret&&!own))continue;
  let route;
  if(own&&!secret){
   if(member)route='v1/by-puuid/stored-matches/eu/'+member;
  }else{
   const id=/^PUBLIC:([^#\r\n/]{3,30})#([\p{L}\d]{3,5})$/u.exec(secret);
   if(!id||['...','..','.'].includes(id[1]))continue;
   route='v1/stored-matches/eu/'+encodeURIComponent(id[1])+'/'+encodeURIComponent(id[2]);
  }
  const old=prior?.ranked?.find(p=>p.alias===alias);
  try{
   if(!route)throw Error();
   const batch=await api(route+'?mode=competitive');
   const games=rows(batch,own&&!secret?member:null);
   if(batch.length&&!games.length)throw Error();
   profiles.push({alias,updated:new Date().toISOString(),games});
   console.log('::notice::'+alias+' · '+games.length+' parties classées');
  }catch(e){
   console.warn('::warning::Classé '+alias+' · '+(/HTTP \d{3}/.exec(e.message)?.[0]||'indisponible'));
   if(old)profiles.push({...old,stale:true});
  }
 }
 return profiles;
}
