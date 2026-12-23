import { SQSClient, ReceiveMessageCommand, DeleteMessageCommand } from '@aws-sdk/client-sqs';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { aws, table, queue } from './config';
import { processMessage, type RecordState } from './capture';
import { complete } from './stats';
import { History } from './history';

const sqs = new SQSClient(aws);
const db = DynamoDBDocumentClient.from(new DynamoDBClient(aws));
const history = process.env.VGC_SINGLE_ROOM === '1' ? null : new History();

const recovery = Boolean(process.send && process.env.VGC_PROBE_ROOM &&
  process.env.VGC_SINGLE_ROOM === '1' && process.env.VGC_RECOVERY === '1');
let initial: RecordState | undefined;
let repeated = false;
function teamsKey(state:RecordState) {
  return JSON.stringify([[...state.teams.p1].sort(),[...state.teams.p2].sort()]);
}

async function startWorker() {
  for (;;) {
    try {
      const {Messages} = await sqs.send(new ReceiveMessageCommand({QueueUrl:queue,WaitTimeSeconds:15}));
      for (const msg of Messages ?? []) {
        let finished = false;
        let preview = false;
        async function read(roomId:string) {
          const result = await db.send(new GetCommand({TableName:table,Key:{roomId},ConsistentRead:true}));
          return result.Item as RecordState | undefined;
        }
        await processMessage(msg.Body ?? '', read, async (Item, revision) => {
          finished = !!complete(Item);
          preview = !Item.winner && !Item.tie && Item.teams.p1.length === 6 && Item.teams.p2.length === 6;
          // A concurrent write causes redelivery instead of overwriting newer facts.
          await db.send(new PutCommand({TableName:table,Item,
            ...(revision === undefined ? {ConditionExpression:'attribute_not_exists(revision)'} :
              {ConditionExpression:'revision = :old',ExpressionAttributeValues:{':old':revision}})}));
          // A failed archive write leaves the SQS message available for retry.
          if (finished && history) history.save(Item);
        }, async () => {
          await sqs.send(new DeleteMessageCommand({QueueUrl:queue,ReceiptHandle:msg.ReceiptHandle}));
        });
        // Test-only checks run after SQS acknowledgement. Never scan the production table.
        if (recovery && preview && !initial) {
          initial = await read('>'+process.env.VGC_PROBE_ROOM);
          if (!initial?.expiresAt || initial.expiresAt <= Date.now()/1000 || complete(initial)) {
            process.send?.({type:'storage-error',message:'La vista previa no tiene una caducidad válida.'});
            return;
          }
          process.send?.('preview-stored');
        } else if (recovery && initial && preview && !repeated && msg.Body?.includes('\n|poke|')) {
          const current = await read('>'+process.env.VGC_PROBE_ROOM);
          if (!current || teamsKey(current) !== teamsKey(initial) ||
              current.expiresAt !== initial.expiresAt || (current.revision ?? 0) <= (initial.revision ?? 0)) {
            process.send?.({type:'storage-error',message:'La vista previa repetida cambió los equipos o la caducidad.'});
            return;
          }
          repeated = true;
          console.log('Vista previa repetida guardada. Mismos equipos 6+6 y misma caducidad.');
        }
        if (finished && process.env.VGC_SINGLE_ROOM === '1') {
          if (process.env.VGC_PROBE_ROOM && process.send) {
            const saved = await read('>'+process.env.VGC_PROBE_ROOM);
            if (!saved || !complete(saved) || saved.expiresAt !== undefined) {
              process.send({type:'storage-error',message:'La lectura final de DynamoDB no confirmó la partida.'});
              return;
            }
            if (recovery) {
              if (!initial) {
                process.send({type:'storage-error',message:'La partida ya terminó antes de poder interrumpirla. Prueba no concluyente.'});
                return;
              }
              const rows = await db.send(new ScanCommand({TableName:table,ConsistentRead:true,Limit:2,Select:'COUNT'}));
              if (rows.Count !== 1 || rows.LastEvaluatedKey || teamsKey(saved) !== teamsKey(initial) ||
                  (saved.revision ?? 0) <= (initial.revision ?? 0)) {
                process.send({type:'storage-error',message:'No se confirmó un registro único con los equipos iniciales.'});
                return;
              }
              console.log('Un único registro, mismos equipos y caducidad retirada.');
            }
            console.log('DynamoDB verificado por lectura',saved.teams.p1.length+'+'+saved.teams.p2.length,
              saved.tie ? 'empate' : 'victoria', '· Revisión',saved.revision);
          }
          process.send?.('stored');
          return;
        }
      }
    } catch (error) {
      if (recovery) {
        process.send?.({type:'storage-error',message:'Error de almacenamiento: '+String(error).slice(0,200)});
        return;
      }
      console.error('SQS/DynamoDB, reintento pendiente', error);
      await new Promise(resolve => setTimeout(resolve,2000));
    }
  }
}
void startWorker();
