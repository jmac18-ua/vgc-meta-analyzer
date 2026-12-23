import express from 'express';
import cors from 'cors';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { aws, format, rooms, table } from './config';
import { History } from './history';
import { smogon } from './smogon';
import { assistant } from './assistant';
import { aggregate, scanAll } from './stats';

const db = DynamoDBDocumentClient.from(new DynamoDBClient(aws));
const history = process.argv.includes('--history') ? new History() : null;
const app = express();
app.use(cors({origin:/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/}));
if (history) {
  assistant(app);
  app.get('/api/showdown', (req,res)=>{
    const data = history.meta(req.query);
    if (!data) return res.status(400).json({error:'Filtros inválidos'});
    const reference=data.format+(req.query.mode==='bo3'?'bo3':'');
    try { return res.json({...data,smogonFormat:reference,smogon:smogon(reference)}); }
    catch { return res.json({...data,smogon:[],smogonError:true}); }
  });
  app.use(express.static('vgc-frontend/panel-dist'));
}
for (const kind of ['stats','teams','pokemon'] as const) {
  app.get('/api/' + kind + (kind === 'pokemon' ? '/:name' : ''), async (req,res) => {
    const mode = req.query.format ?? 'all';
    const min = req.query.minElo ?? '0';
    if ((mode !== 'all' && mode !== 'bo3') || typeof min !== 'string' || !/^\d{1,5}$/.test(min)) {
      return res.status(400).json({error:'Filtros inválidos'});
    }
    const battles = history ? history.battles(rooms) :
      await scanAll(key => db.send(new ScanCommand({TableName:table, ExclusiveStartKey:key})));
    const {leaderboard, topTeammates, ...counts} = aggregate(battles, mode, Number(min), kind, String(req.params.name ?? ''));
    const meta = {...counts, format, source:'showdown', storage:history?'sqlite':'dynamodb', mode, minElo:Number(min)};
    if (kind !== 'pokemon') return res.json({...meta, leaderboard});
    if (!leaderboard.length) return res.status(404).json({message:'Sin datos con estos filtros'});
    return res.json({...meta, ...leaderboard[0], topTeammates});
  });
}
const server = app.listen(Number(process.env.PORT ?? 3000), history?'127.0.0.1':'', () => {
  const address = server.address();
  if (address && typeof address !== 'string') {
    console.log('API VGC', format, address.port);
    if (history) console.log('Panel de Showdown http://127.0.0.1:'+address.port+'/');
  }
});
