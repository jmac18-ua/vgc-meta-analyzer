import express from 'express';
import cors from 'cors';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, ScanCommand } from '@aws-sdk/lib-dynamodb';

// Configuración de AWS y Base de Datos
const ddbClient = new DynamoDBClient({
    region: 'us-east-1',
    endpoint: 'http://localhost:4566',
    credentials: { accessKeyId: 'test', secretAccessKey: 'test' }
});
const docClient = DynamoDBDocumentClient.from(ddbClient);
const TABLE_NAME = 'vgc-battles';

// Configuración del Servidor Express
const app = express();
app.use(cors()); // Permite que otras apps consulten esta API
app.use(express.json());

const PORT = 3000;

// Endpoint principal para ver las estadísticas generales
app.get('/api/stats', async (req, res) => {
    try {
        // obtenemos los filtros de la URL
        const formatFilter = req.query.format as string; 
        const minEloFilter = req.query.minElo ? parseInt(req.query.minElo as string, 10) : null;

        console.log(`📊 Petición /api/stats -> Formato: ${formatFilter || 'todos'}, Elo Mínimo: ${minEloFilter || 'ninguno'}`);
        
        // obtenemos la tabla de la DB
        const response = await docClient.send(new ScanCommand({
            TableName: TABLE_NAME
        }));

        const battles = response.Items || [];
        const totalBattles = battles.length;

        if (totalBattles === 0) {
            return res.json({ totalBattles: 0, leaderboard: [] });
        }

        // estructura para almacenar información de los pokemon
        const stats: Record<string, { appearances: number, wins: number, eloSum: number, eloCount: number }> = {};

        // variable para calcular el % de uso solo sobre las batallas que pasaron el filtro
        let validBattlesCount = 0;

        // filtramos las partidas
        battles.forEach(battle => {
            // filtro del formato
            if (formatFilter === 'bo3' && battle.isBo3 !== true) {
                return;
            }

            // guardamos el elo
            const eloP1 = typeof battle.elo?.p1 === 'number' ? battle.elo.p1 : null;
            const eloP2 = typeof battle.elo?.p2 === 'number' ? battle.elo.p2 : null;
            
            let matchAvgElo = 0;
            let hasValidElo = false;
            
            if (eloP1 !== null && eloP2 !== null) { 
                matchAvgElo = (eloP1 + eloP2) / 2; 
                hasValidElo = true; 
            } else if (eloP1 !== null) { 
                matchAvgElo = eloP1; 
                hasValidElo = true; 
            } else if (eloP2 !== null) { 
                matchAvgElo = eloP2; 
                hasValidElo = true; 
            }

            // filtro de elo mínimo
            if (minEloFilter !== null) {
                if (!hasValidElo || matchAvgElo < minEloFilter) {
                    return;
                }
            }

            // Si la batalla superó los filtros, la contamos
            validBattlesCount++;

            const p1Team: string[] = battle.teams?.p1 || [];
            const p2Team: string[] = battle.teams?.p2 || [];
            const winner = battle.winner;
            const p1Name = battle.players?.p1;
            const p2Name = battle.players?.p2;

            const processTeam = (team: string[], isWinner: boolean) => {
                team.forEach(pokemon => {
                    if (!stats[pokemon]) {
                        stats[pokemon] = { appearances: 0, wins: 0, eloSum: 0, eloCount: 0 };
                    }
                    stats[pokemon].appearances += 1;
                    if (isWinner) stats[pokemon].wins += 1;
                    
                    // Solo sumamos al elo si la partida tenía elo registrado
                    if (hasValidElo) {
                        stats[pokemon].eloSum += matchAvgElo;
                        stats[pokemon].eloCount += 1;
                    }
                });
            };

            processTeam(p1Team, winner === p1Name);
            processTeam(p2Team, winner === p2Name);
        });

        // calculamos los porcentajes y ordenamos los pokemon
        const leaderboard = Object.entries(stats).map(([pokemon, data]) => {
            // calculamos el % de uso sobre el total de las partidas válidas
            const usagePercent = validBattlesCount > 0 
                ? ((data.appearances / (validBattlesCount * 2)) * 100).toFixed(2) 
                : "0.00";
            
            const winRatePercent = ((data.wins / data.appearances) * 100).toFixed(2);
            const avgElo = data.eloCount > 0 ? (data.eloSum / data.eloCount) : null;
            
            return {
                pokemon,
                appearances: data.appearances,
                usage: `${usagePercent}%`,
                winRate: `${winRatePercent}%`,
                avgElo: avgElo
            };
        });

        // eliminamos los pokemon sin elo o con pocas apariciones para evitar ruido estadístico
        const filteredLeaderboard = leaderboard.filter(pokemon => {
            const hasElo = pokemon.avgElo !== null;
            const hasEnoughMatches = pokemon.appearances >= 1;
            return hasElo && hasEnoughMatches;
        });

        filteredLeaderboard.sort((a, b) => b.appearances - a.appearances);

        res.json({
            totalBattles,
            filteredBattles: validBattlesCount,
            leaderboard: filteredLeaderboard
        });

    } catch (error) {
        console.error('❌ Error en la API /stats:', error);
        res.status(500).json({ error: 'Error interno del servidor' });
    }
});



// Endpoint para ver las estadísticas detalladas de un solo Pokémon
app.get('/api/pokemon/:name', async (req, res) => {
    try {
        // Obtenemos el nombre y lo pasamos a minúsculas para evitar problemas
        const targetPokemon = req.params.name.toLowerCase();
        console.log(`🔍 Consultando estadísticas específicas para: ${req.params.name}`);
        
        // tabla de la DB
        const response = await docClient.send(new ScanCommand({
            TableName: TABLE_NAME
        }));

        // partidas
        const battles = response.Items || [];
        const totalBattles = battles.length;

        if (totalBattles === 0) {
            return res.json({ message: "No hay batallas registradas todavía." });
        }

        let appearances = 0;
        let wins = 0;
        const teammates: Record<string, number> = {};

        // filtramos
        battles.forEach(battle => {
            const p1Team: string[] = battle.teams.p1 || [];
            const p2Team: string[] = battle.teams.p2 || [];
            const winner = battle.winner;
            const p1Name = battle.players.p1;
            const p2Name = battle.players.p2;

            // funcion para comprobar si un equipo contiene a nuestro pokemon
            const processTargetTeam = (team: string[], isWinner: boolean) => {
                // Comprobamos si el pokemon objetivo está en este equipo
                const hasTarget = team.some(p => p.toLowerCase() === targetPokemon);
                
                if (hasTarget) {
                    appearances++;
                    if (isWinner) wins++;

                    // Registramos a sus compañeros
                    team.forEach(teammate => {
                        if (teammate.toLowerCase() !== targetPokemon) {
                            teammates[teammate] = (teammates[teammate] || 0) + 1;
                        }
                    });
                }
            };

            processTargetTeam(p1Team, winner === p1Name);
            processTargetTeam(p2Team, winner === p2Name);
        });

        // Si no ha aparecido en ninguna batalla, error
        if (appearances === 0) {
            return res.status(404).json({ 
                message: `No tenemos datos registrados para el Pokémon: ${req.params.name}` 
            });
        }

        // Cálculos finales de los % de uso y win rate
        const usagePercent = ((appearances / (totalBattles * 2)) * 100).toFixed(2);
        const winRatePercent = ((wins / appearances) * 100).toFixed(2);

        // Convertir el diccionario de compañeros en un array y ordenar los 5 más usados
        const topTeammates = Object.entries(teammates)
            .map(([pokemon, count]) => ({ pokemon, sharedBattles: count }))
            .sort((a, b) => b.sharedBattles - a.sharedBattles)
            .slice(0, 5);

        // mandamos todos los datos
        res.json({
            pokemon: req.params.name,
            appearances,
            usage: `${usagePercent}%`,
            winRate: `${winRatePercent}%`,
            topTeammates
        });

    } catch (error) {
        console.error(`❌ Error en la API consultando a ${req.params.name}:`, error);
        res.status(500).json({ error: 'Error interno del servidor' });
    }
});

// Endpoint para ver los equipos más jugados
app.get('/api/teams', async (req, res) => {
    try {
        console.log('📊 Solicitud recibida en /api/teams. Consultando DynamoDB...');
        
        // RECOGER LOS FILTROS DE LA URL
        const formatFilter = req.query.format as string;
        const minEloFilter = req.query.minElo ? parseInt(req.query.minElo as string) : null;
        
        // obtenemos todas las batallas
        const response = await docClient.send(new ScanCommand({
            TableName: TABLE_NAME
        }));

        const battles = response.Items || [];
        const totalBattles = battles.length;

        if (totalBattles === 0) {
            return res.json({ message: "No hay batallas registradas todavía.", totalBattles: 0 });
        }

        // Diccionario: La clave será el equipo unido por "|" 
        // Por ejemplo: Amoonguss|Incineroar|...
        const stats: Record<string, { teamArray: string[], appearances: number, wins: number, eloSum: number, eloCount: number }> = {};

        // agregación de las estadísticas del equipo
        battles.forEach(battle => {
            // aplicamos el filtro de bo3
            if (formatFilter === "bo3" && !battle.isBo3){
                return;
            }
            const p1Team: string[] = battle.teams?.p1 || [];
            const p2Team: string[] = battle.teams?.p2 || [];
            const winner = battle.winner;
            const p1Name = battle.players?.p1;
            const p2Name = battle.players?.p2;

            // Extraemos el Elo de la batalla
            const eloP1 = typeof battle.elo?.p1 === 'number' ? battle.elo.p1 : null;
            const eloP2 = typeof battle.elo?.p2 === 'number' ? battle.elo.p2 : null;
            
            let matchAvgElo = 0;
            let hasValidElo = false;

            if (eloP1 !== null && eloP2 !== null) {
                matchAvgElo = (eloP1 + eloP2) / 2;
                hasValidElo = true;
            } else if (eloP1 !== null) {
                matchAvgElo = eloP1;
                hasValidElo = true;
            } else if (eloP2 !== null) {
                matchAvgElo = eloP2;
                hasValidElo = true;
            }

            // filtro de elo mínimo
            if (minEloFilter !== null) {
                if (!hasValidElo || matchAvgElo < minEloFilter) {
                    return;
                }
            }

            // Función para procesar el equipo completo
            const processFullTeam = (team: string[], isWinner: boolean) => {
                // Si el equipo está vacío, lo ignoramos
                if (team.length === 0) return;

                // ordenamos alfabeticamente para que siempre coincidan los pokemon
                const sortedTeam = [...team].sort();
                
                // creamos un id para el equipo
                const teamId = sortedTeam.join(' | ');

                if (!stats[teamId]) {
                    stats[teamId] = { teamArray: sortedTeam, appearances: 0, wins: 0, eloSum: 0, eloCount: 0 };
                }
                
                stats[teamId].appearances += 1;
                if (isWinner) stats[teamId].wins += 1;
                
                if (hasValidElo) {
                    stats[teamId].eloSum += matchAvgElo;
                    stats[teamId].eloCount += 1;
                }
            };

            processFullTeam(p1Team, winner === p1Name);
            processFullTeam(p2Team, winner === p2Name);
        });

        // Cálculo de Porcentajes y Ordenación
        const leaderboard = Object.entries(stats).map(([teamId, data]) => {
            const usagePercent = ((data.appearances / (totalBattles * 2)) * 100).toFixed(2);
            const winRatePercent = ((data.wins / data.appearances) * 100).toFixed(2);
            const avgElo = data.eloCount > 0 ? Math.round(data.eloSum / data.eloCount) : null;
            
            return {
                id: teamId,
                pokemonList: data.teamArray,
                appearances: data.appearances,
                usage: `${usagePercent}%`,
                winRate: `${winRatePercent}%`,
                avgElo: avgElo
            };
        });

        // Filtramos las partidas basura antes de ordenar
        const filteredLeaderboard = leaderboard.filter(team => {
            // comprobamos que los equipos tengan elo asignado
            const hasElo = team.avgElo !== null;
            // y que haya sido jugado un mínimo de 3 veces
            const hasEnoughMatches = team.appearances >= 3; 
            
            return hasElo && hasEnoughMatches;
        });

        // Ordenamos la lista ya filtrada de más usado a menos
        filteredLeaderboard.sort((a, b) => b.appearances - a.appearances);

        res.json({
            totalBattles,
            leaderboard: filteredLeaderboard
        });

    } catch (error) {
        console.error('❌ Error en la API de equipos:', error);
        res.status(500).json({ error: 'Error interno del servidor' });
    }
});

// endpoint para ver un equipo concreto
app.get('/api/teams/:team', async (req, res) => {
    // TO DO
});


// Arrancar el servidor
app.listen(PORT, () => {
    console.log(`🚀 API REST iniciada y escuchando en http://localhost:${PORT}`);
    console.log(`👉 Prueba tu endpoint abriendo en el navegador: http://localhost:${PORT}/api/stats`);
});