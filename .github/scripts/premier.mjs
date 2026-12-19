// Only a projection of team statistics may leave the runner.
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
const eq=x=>String(x||'').trim().replace(/^#/,'').toLowerCase()==='twixx';
const uuid=x=>typeof x==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
const number=x=>{if(!Number.isSafeInteger(x)||x<0)throw Error('Champ numérique Premier invalide');return x};
const text=x=>typeof x==='string'?x.slice(0,90):'';
async function query(path){
 const r=await fetch('https://api.henrikdev.xyz/valorant/'+path,{
  headers:{Authorization:process.env.HENRIK_API_KEY,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(25000)});
 if(!r.ok)throw Error('HenrikDev HTTP '+r.status);
 const payload=await r.json();
 if(!payload.data)throw Error('Réponse HenrikDev vide');
 return payload.data;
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
   data.players=team.member.map(m=>names.get(m.puuid)).filter(Boolean);
  }
 }catch{console.warn('Classement ou effectif non disponible')}
 try{
  const h=await api(key+'/history'+suffix);
  data.history=(h.league_matches||[]).filter(m=>Number.isFinite(Date.parse(m.started_at))).map(m=>({
   date:new Date(m.started_at).toISOString(),before:number(m.points_before),after:number(m.points_after)
  })).sort((a,b)=>b.date.localeCompare(a.date));
  data.tournaments=(h.tournament_matches||[]).map(m=>({place:number(m.placement),matches:m.matches.length}));
 }catch{console.warn('Historique indisponible')}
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
 fs.writeFileSync('premier.json',JSON.stringify({...data,updated:new Date().toISOString()},null,2)+'\n');
}
