import {ranked,rosterIds} from './ranked.mjs';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
const gameKey=id=>'api-'+createHash('sha256').update(id).digest('hex').slice(0,24);
import {pathToFileURL} from 'node:url';
const eq=x=>String(x||'').trim().replace(/^#/,'').toLowerCase()==='twixx';
const uuid=x=>typeof x==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
const number=x=>{if(!Number.isSafeInteger(x)||x<0)throw Error('Champ numérique Premier invalide');return x};
const text=x=>typeof x==='string'?x.slice(0,90):'';
let pauses=0;
async function query(path,retry=0){
 const r=await fetch('https://api.henrikdev.xyz/valorant/'+path,{
  headers:{Authorization:process.env.HENRIK_API_KEY,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(25000)});
 if(r.status===429&&retry<2&&pauses<3){
  pauses++;
  const delay=Math.min(100,Math.max(65,Number(r.headers.get('retry-after'))||0));
  console.log('Quota HenrikDev · nouvel essai dans '+delay+' s');
  await new Promise(resolve=>setTimeout(resolve,delay*1000));
  return query(path,retry+1);
 }
 if(!r.ok)throw Error('HenrikDev HTTP '+r.status);
 const payload=await r.json();
 if(!payload.data)throw Error('Réponse HenrikDev vide');
 return payload.data;
}
// Match data is limited to the team's side. Never publish account IDs or opponents' individual stats.
const nameOf = v=>text(v).replace(/[<>"'\x00-\x1f]/g,'').trim();
const dayFR=date=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris'}).format(new Date(date));
const warn=(label,e)=>console.warn('::warning::'+label+' '+(/HTTP \d{3}/.exec(e.message)?.[0]||'données indisponibles'));
export function project(m,team,type){
 const md=m.metadata;
 if(!md?.is_completed||!uuid(md.match_id)||!md.map?.name||!Array.isArray(m.players)||m.teams?.length!==2)return null;
 const roster=new Set(team.member.map(x=>x.puuid));
 const members=t=>m.players.filter(x=>x.team_id===t.team_id);
 const known=t=>members(t).filter(x=>roster.has(x.puuid)).length;
 const side=m.teams.find(t=>t.premier_roster?.id===team.id)||m.teams.find(t=>known(t)>=3);
 if(!side||side.premier_roster?.id&&side.premier_roster.id!==team.id)return null;
 const ours=members(side),other=m.teams.find(t=>t!==side);
 if(type==='Compétition'&&(md.queue?.id!=='competitive'||known(side)!==5||ours.length!==5||!ours[0].party_id||!ours.every(x=>x.party_id===ours[0].party_id)))return null;
 const w=number(side.rounds.won),l=number(side.rounds.lost),nr=w+l;
 if(!nr||ours.length!==5||!other)return null;
 const kills=Array.isArray(m.kills)?m.kills.filter(k=>k.killer?.team!==k.victim?.team&&k.killer?.puuid&&k.victim?.puuid).sort((a,b)=>a.time_in_round_in_ms-b.time_in_round_in_ms):[];
 const rounds=Array.from(new Set(kills.map(k=>k.round)),i=>kills.filter(k=>k.round===i));
 const stats=ours.map(x=>{
  const v=x.stats,id=x.puuid,shots=v.headshots+v.bodyshots+v.legshots;
  const r={n:nameOf(x.name),ag:nameOf(x.agent?.name),k:number(v.kills),d:number(v.deaths),a:number(v.assists),adr:Math.round(number(v.damage.dealt)/nr),acs:Math.round(number(v.score)/nr),hs:shots?Math.round(v.headshots*100/shots):null};
  if(kills.length){
   r.fk=rounds.filter(a=>a[0].killer.puuid===id).length;
   r.fd=rounds.filter(a=>a[0].victim.puuid===id).length;
   const multi=rounds.map(a=>a.filter(k=>k.killer.puuid===id).length);
   r.mk=multi.filter(n=>n>=3).length;r.ace=multi.filter(n=>n>=5).length;
   // Approximation KAST, échange dans les 5 secondes. Ne pas inventer les rounds manquants.
   if(kills.filter(k=>k.victim.puuid===id).length===r.d&&rounds.length<=nr){
    const fails=rounds.filter(a=>{
     const death=a.find(k=>k.victim.puuid===id);
     return death&&!a.some(k=>k.killer.puuid===id||k.assistants?.some(p=>p.puuid===id)||
       (k.victim.puuid===death.killer.puuid&&k.time_in_round_in_ms>=death.time_in_round_in_ms&&k.time_in_round_in_ms-death.time_in_round_in_ms<=5000));
    }).length;
    r.kast=Math.round(100*(nr-fails)/nr);
   }
  }
  return r;
 });
 if(stats.some(r=>!r.n)||new Set(stats.map(r=>r.n)).size!==5)return null;
 return {id:gameKey(md.match_id),date:dayFR(md.started_at),time:new Date(md.started_at).toISOString(),type,map:nameOf(md.map.name),
 opp:nameOf(other.premier_roster?.name)||(type==='Compétition'?'5s':'Équipe adverse'),res:w===l?'N':w>l?'V':'D',score:w+'-'+l,agents:stats.map(s=>s.ag),stats};
}
async function matchFeed(api,team,prior,history,data){
 const games=new Map((prior?.games||[]).map(g=>[g.id,g]));
 const ids=new Map();
 for(const x of history?.league_matches||[])if(uuid(x.id))ids.set(x.id,'Tournoi');
 for(const t of history?.tournament_matches||[])for(const id of t.matches||[])if(uuid(id))ids.set(id,'Playoff');
 let count=0;
 for(const [id,type] of ids){
  if(games.has(gameKey(id)))continue;
  if(count++>=5)break;
  try{
   const game=project(await api('v4/match/eu/'+id),team,type);
   if(game&&game.id===gameKey(id))games.set(game.id,game);
   else console.warn('::warning::Match Premier non vérifié');
  }catch(e){warn('Détail Premier',e);if(/429/.test(e.message))break}
 }
 // Trois membres sur sept suffisent pour croiser tout groupe de cinq. Un historique par passage.
 const candidates=team.member.filter(x=>uuid(x.puuid)).slice(0,Math.max(1,team.member.length-4));
 const cursor=(prior?.cursor||0)%Math.max(1,candidates.length);
 data.pages={...(prior?.pages||{})};
 data.cursor=(cursor+1)%Math.max(1,candidates.length);
 if(candidates.length&&team.member.length>=5){
  try{
   const route='v4/by-puuid/matches/eu/pc/'+candidates[cursor].puuid+'?mode=competitive&size=10';
   const scan=async offset=>{
    const batch=await api(route+'&start='+offset);
    for(const m of batch){
     const g=project(m,team,'Compétition');
     if(g&&!games.has(g.id))games.set(g.id,g);
    }
    return batch;
   };
   const recent=await scan(0);
   const next=data.pages[cursor]??10;
   if(next>0&&recent.length===10){
    const older=await scan(next);
    data.pages[cursor]=older.length===10&&next<90?next+10:0;
   }
  }catch(e){warn('Matchs compétitifs en équipe',e)}
 }
 data.games=[...games.values()].sort((a,b)=>a.time.localeCompare(b.time));
 data.premierLoaded=[...ids.keys()].filter(id=>games.has(gameKey(id))).length;
 data.premierTotal=ids.size;
 console.log('::notice::Premier '+data.premierLoaded+'/'+ids.size+' · Compétition '+data.games.filter(g=>g.type==='Compétition').length);
}


export async function collect(api,prior){
 const saved=prior?.teamId;
 const id=process.env.PREMIER_TEAM_ID||saved;
 if(id&&!uuid(id))throw Error('Identifiant équipe invalide');
 let team;
 try{team=await api('v2/premier/teams/eu/'+(id||'Twixx/Twixx'))}
 catch(error){
  if(id||!process.env.PREMIER_RIOT_ID||!/HTTP (404|409)$/.test(error.message))throw error;
  const [name,tag]=process.env.PREMIER_RIOT_ID.trim().split('#');
  if(!name||!tag)throw Error('Riot ID incomplet');
  team=await api('v2/premier/players/eu/'+encodeURIComponent(name)+'/'+encodeURIComponent(tag));
 }
 if(!eq(team.name)||!eq(team.tag)||!uuid(team.id)||(id&&team.id!==id))throw Error('Identité de l’équipe Twixx non confirmée');
 let members={};
 const season=team.current_season, p=season?.placement, stats=season?.stats;
 if(!p||!stats||!season.id||!Array.isArray(team.member))throw Error('Saison Premier indisponible');
 const key='v1/premier/'+team.id, suffix='?season='+encodeURIComponent(season.id);
 const data={
  schema:1,teamId:team.id,team:'Twixx',tag:'Twixx',region:'eu',seasonId:text(season.id),season:text(season.name),
  enrolled:season.enrolled===true, promoted:season.has_earned_promotion_for_next_season===true,
  provisional:p.is_provisional===true,conference:text(p.conference),division:number(p.division),points:number(p.points),rank:null,
  wins:number(stats.wins),losses:number(stats.losses),matches:number(stats.matches),
  roundsWon:number(stats.rounds.won),roundsLost:number(stats.rounds.lost),
  size:team.member.length,players:[],history:[],tournaments:[],
  previous:(team.seasons||[]).filter(s=>s.id!==season.id&&s.name&&s.stats&&s.placement).map(s=>({
   season:text(s.name),wins:number(s.stats.wins),losses:number(s.stats.losses),points:number(s.placement.points)}))
 };
 if(data.wins+data.losses>data.matches)throw Error('Bilan Premier incohérent');
 try{
  const v=await api(key+suffix+'&affinity=eu');
  if(v.id===team.id&&eq(v.name)&&eq(v.tag)){
   if(v.ranked&&v.placement?.place>0&&v.placement.points===data.points)data.rank=number(v.placement.place);
   const names=new Map((v.member||[]).filter(m=>m.puuid&&m.name).map(m=>[m.puuid,text(m.name)]));
   members=rosterIds(team.member.filter(m=>uuid(m.puuid)),names);
   data.players=team.member.map(m=>names.get(m.puuid)).filter(Boolean);
  }
 }catch{console.warn('Classement ou effectif non disponible')}
 let history;
 try{
  const h=history=await api(key+'/history'+suffix);
  data.history=(h.league_matches||[]).filter(m=>Number.isFinite(Date.parse(m.started_at))).map(m=>({
   date:new Date(m.started_at).toISOString(),before:number(m.points_before),after:number(m.points_after)
  })).sort((a,b)=>b.date.localeCompare(a.date));
  data.tournaments=(h.tournament_matches||[]).map(m=>({place:number(m.placement),matches:m.matches.length}));
 }catch{console.warn('Historique indisponible')}
 await matchFeed(api,team,prior,history,data);
 data.rankedStatus={};
 const combined=new Map(data.games.map(g=>[g.id,g]));
 data.ranked=await ranked(api,members,prior,process.env,data.rankedStatus,m=>{
  const g=project(m,team,'Compétition');
  if(g)combined.set(g.id,g)
 });
 data.games=[...combined.values()].sort((a,b)=>a.time.localeCompare(b.time));
 if(Object.values(data.rankedStatus).some(x=>x!=='ok'&&x!=='off'&&x!=='empty'))console.warn('::warning::Import classé incomplet');
 return data;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const prior=fs.existsSync('previous.json')?JSON.parse(fs.readFileSync('previous.json','utf8')):null;
 if(!process.env.HENRIK_API_KEY)throw Error('Configurer le secret HENRIK_API_KEY');
 let data;
 try {data=await collect(query,prior)}
 catch(e){
  const reason=/^HenrikDev HTTP [0-9]{3}$/.test(e.message)?e.message:
   /^(Identité|Identifiant|Saison|Champ numérique|Bilan Premier|Riot ID|Réponse HenrikDev)/.test(e.message)?e.message:'Service Premier inaccessible';
  console.error('::error::'+reason);
  process.exit(1);
 }
 console.log('::notice::Twixx EU vérifiée. '+data.matches+' matchs, '+data.points+' points.');
 const lastScheduled=process.env.GITHUB_EVENT_NAME==='schedule'?new Date().toISOString():prior?.lastScheduled||null;
 fs.writeFileSync('premier.json',JSON.stringify({...data,lastScheduled,updated:new Date().toISOString()})+'\n');
}
