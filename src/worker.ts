import { SQSClient, ReceiveMessageCommand, DeleteMessageCommand } from '@aws-sdk/client-sqs';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';


// configuración de AWS en LocalStack
// cola
const sqsClient = new SQSClient({
    region: 'us-east-1',
    endpoint: 'http://localhost:4566',
    credentials: { accessKeyId: 'test', secretAccessKey: 'test' }
});

// base de datos
const ddbClient = new DynamoDBClient({
    region: 'us-east-1',
    endpoint: 'http://localhost:4566',
    credentials: { accessKeyId: 'test', secretAccessKey: 'test' }
});
const docClient = DynamoDBDocumentClient.from(ddbClient);


// CONSTANTES de la cola y la tabla
const QUEUE_URL = 'http://sqs.us-east-1.localhost.localstack.cloud:4566/000000000000/battle-logs';
const TABLE_NAME = 'vgc-battles';


// estructura de datos de información de la partida
interface BattleData {
    roomId: string;
    format: string;
    players: { p1: string; p2: string };
    teams: { p1: string[]; p2: string[] };
    winner: string | null;
    elo: { p1: number | null; p2: number | null };
    isBo3: boolean;
}


// Memoria RAM del Worker para partidas en curso
// sirve para poner el elo de los pokes y la partida cuando esta finaliza
const activeBattles = new Map<string, BattleData>();


// proceosamos la información que nos llega de showdown a través de la cola
function processBattleLog(logBody: string): { roomId: string, completed: boolean } | null {
    const lines = logBody.split('\n');
    if (lines.length === 0) return null;

    const roomId = lines[0].trim();
    if (!roomId.startsWith('>battle-')) return null;

    // si no tenemos guardada esta partida, la guardamos
    if (!activeBattles.has(roomId)) {
        const isBo3FromRoom = roomId.toLowerCase().includes('bo3');
        activeBattles.set(roomId, {
            roomId: roomId,
            format: '',
            players: { p1: '', p2: '' },
            teams: { p1: [], p2: [] },
            winner: null,
            elo: { p1: null, p2: null},
            isBo3: isBo3FromRoom,
        });
    }

    // obtenemos la info de la batalla actual
    const battle = activeBattles.get(roomId)!;

    // recorremos el texto recibido
    for (const line of lines) {
        const parts = line.split('|');
        if (parts.length < 2) continue;

        const instruction = parts[1];

        if (instruction === 'tier') {
            battle.format = parts[2];
            // Comprobación para el Bo3 por si la roomId no lo tenía guardado
            if (parts[2] && parts[2].toLowerCase().includes('bo3')) {
                battle.isBo3 = true;
            }
        } 
        else if (instruction === 'player') {
            const playerSlot = parts[2] as 'p1' | 'p2';
            const playerName = parts[3];
            if (playerSlot && playerName) {
                battle.players[playerSlot] = playerName;
            }
        } 
        else if (instruction === 'poke') {
            const playerSlot = parts[2] as 'p1' | 'p2';
            const pokemonRaw = parts[3];
            if (playerSlot && pokemonRaw) {
                const pokemonName = pokemonRaw.split(',')[0].trim();
                if (!battle.teams[playerSlot].includes(pokemonName)) {
                    battle.teams[playerSlot].push(pokemonName);
                }
            }
        }
        else if (instruction === 'raw') {
            // Buscamos la palabra "rating:" seguida de números
            const eloMatch = line.match(/rating:\s*(\d+)/i);
            if (eloMatch && eloMatch[1]) {
                const eloNumber = parseInt(eloMatch[1], 10);
                
                // Intentamos adivinar de quién es el Elo mirando el nombre del jugador en la misma línea
                if (line.includes(battle.players.p1)) {
                    battle.elo.p1 = eloNumber;
                } else if (line.includes(battle.players.p2)) {
                    battle.elo.p2 = eloNumber;
                }
            }
        }
        else if (instruction === 'win') {
            battle.winner = parts[2];
            return { roomId, completed: true };
        }
    }

    return { roomId, completed: false };
}


// bucle principal del worker
async function startWorker() {
    console.log('👷 Worker "Stateful" iniciado. Escuchando en SQS...');

    while (true) {
        try {
            // Extraer mensaje de SQS
            const { Messages } = await sqsClient.send(new ReceiveMessageCommand({
                QueueUrl: QUEUE_URL,
                MaxNumberOfMessages: 1,
                WaitTimeSeconds: 5
            }));

            // si hay mensajes, los procesamos
            if (Messages && Messages.length > 0) {
                const msg = Messages[0];

                if (msg.Body) {
                    const status = processBattleLog(msg.Body);

                    // Si la partida ha terminado, la guardamos en DynamoDB
                    if (status && status.completed) {
                        const finalBattleData = activeBattles.get(status.roomId);
                        
                        console.log(`\n🏆 ¡Batalla Completada! Guardando en DynamoDB: [${status.roomId}]`);
                        
                        try {
                            if (finalBattleData){
                                await docClient.send(new PutCommand({
                                    TableName: TABLE_NAME,
                                    Item: {roomId: finalBattleData.roomId,
                                        format: finalBattleData.format,
                                        players: finalBattleData.players,
                                        teams: finalBattleData.teams,
                                        winner: finalBattleData.winner,
                                        elo: finalBattleData.elo,
                                        isBo3: finalBattleData.isBo3}
                                }));
                                console.log(`💾 Guardado exitoso en DynamoDB.`);

                            }
                        } catch (dbError) {
                            console.error(`❌ Error al guardar en DynamoDB:`, dbError);
                        }

                        // Limpiar memoria
                        activeBattles.delete(status.roomId);
                    }
                }

                // Borrar siempre el mensaje procesado de la cola SQS
                await sqsClient.send(new DeleteMessageCommand({
                    QueueUrl: QUEUE_URL,
                    ReceiptHandle: msg.ReceiptHandle
                }));
            }
        } catch (error) {
            console.error('❌ Error en el Worker:', error);
            await new Promise(resolve => setTimeout(resolve, 5000));
        }
    }
}

startWorker();