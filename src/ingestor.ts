import WebSocket from 'ws';
import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';

// configuración de AWS en LocalStack
// cola
const sqsClient = new SQSClient({
    region: 'us-east-1',
    endpoint: 'http://localhost:4566',
    credentials: { accessKeyId: 'test', secretAccessKey: 'test' }
});

// CONSTANTES
// urls de la cola y websocket del showdown
const QUEUE_URL = 'http://sqs.us-east-1.localhost.localstack.cloud:4566/000000000000/battle-logs';
const SHOWDOWN_WS_URL = 'ws://sim.smogon.com:8000/showdown/websocket';

// formatos a analizar
const FORMAT_IDS = [
    'gen9championsvgc2026regma', 
    'gen9championsvgc2026regmabo3'
];

// abrimos la conexión
const ws = new WebSocket(SHOWDOWN_WS_URL);

// función para cuando se inicie la conexión
ws.on('open', () => {
    console.log('✅ Conectado al servidor de Pokémon Showdown.');
    
    // buscamos batallas activas para cada formato 
    FORMAT_IDS.forEach(format => {
        console.log(`📡 Buscando batallas activas del formato: ${format}...`);
        ws.send(`|/cmd roomlist ${format}`);
    });
});

// función para cuando llegue algún mensaje del showdown
ws.on('message', async (data) => {
    const message = data.toString();

    // procesamos la respuesta del servidor con la lista de las salas de partidas
    if (message.includes('|queryresponse|roomlist|')) {
        try {
            // El mensaje JSON viene después del prefijo
            const jsonString = message.split('|queryresponse|roomlist|')[1];
            const roomData = JSON.parse(jsonString);
            
            // extraemos las IDs de las partidas
            const rooms = Object.keys(roomData.rooms || {});

            if (rooms.length === 0) {
                console.log(`⚠️ No hay batallas activas para este formato en este momento.`);
                return;
            }

            console.log(`🔍 ¡Se han encontrado ${rooms.length} batallas activas!`);
            
            // para no saturar el MVP, nos podemos unir solo a las 3 primeras partidas
            const roomsToJoin = rooms.slice(0, 3);
            roomsToJoin.forEach(roomId => {
                console.log(`🚪 Entrando a la sala como espectador: ${roomId}`);
                ws.send(`|/join ${roomId}`);
            });

        } catch (error) {
            console.error('❌ Error parseando la lista de salas:', error);
        }
        return;
    }

    // 2. Filtrar y procesar solo los mensajes que vienen de las salas de batalla
    // procesamos los mensajes que vienen de las salas de las partidas
    if (message.startsWith('>battle-')) {
        // Dividimos el mensaje para ver a qué sala pertenece
        const [roomName, ...logLines] = message.split('\n');
        
        console.log(`⚔️ [${roomName}] Nuevo evento detectado. Enviando a SQS...`);
        
        try {
            // Enviamos el mensaje completo a la cola local
            const command = new SendMessageCommand({
                QueueUrl: QUEUE_URL,
                MessageBody: message
            });
            
            await sqsClient.send(command);
            
        } catch (error) {
            console.error(`❌ Error al enviar evento de ${roomName} a SQS:`, error);
        }
    }
});

// función para cuando se produzca algún error
ws.on('error', (error) => {
    console.error('⚠️ Error en la conexión WebSocket:', error);
});