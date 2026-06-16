import { useState, useEffect } from 'react';

// Definimos la estructura de datos que nos llega del backend
interface TeamStat {
  id: string;
  pokemonList: string[];
  appearances: number;
  usage: string;
  winRate: string;
  avgElo: number | null;
}

export default function Teams() {
  const [teams, setTeams] = useState<TeamStat[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [format, setFormat] = useState<'all' | 'bo3'>('all');
  const [minElo, setMinElo] = useState<string>('0');

  useEffect(() => {
    // funcion para obtener los equipos
    const fetchTeams = async () => {
      try {
        const response = await fetch(`http://localhost:3000/api/teams?format=${format}&minElo=${minElo}`);
        if (!response.ok) {
          throw new Error('Error al obtener los datos de los equipos');
        }
        const data = await response.json();
        
        // Guardamos el ranking de equipos en el estado
        setTeams(data.leaderboard || []);
        setLoading(false);
      } catch (err) {
        console.error(err);
        setError('No se pudieron cargar los equipos. Comprueba que el backend esté encendido.');
        setLoading(false);
      }
    };

    fetchTeams();
  }, [format, minElo]);

  return (
    <div className="bg-white dark:bg-slate-800 rounded-xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden transition-colors duration-300">
      
      {/* Cabecera de la sección */}
      <div className="p-8 border-b border-slate-200 dark:border-slate-700">
        <h2 className="text-2xl font-bold mb-2 text-slate-800 dark:text-slate-200">
          🏆 Mejores Equipos del Metajuego
        </h2>
        <p className="text-slate-600 dark:text-slate-400">
          Analizando las combinaciones de 6 Pokémon más jugadas y exitosas.
        </p>

        {/* botones de filtros */}
        <div className="flex flex-wrap items-center gap-4">
          <select
            value={format}
            onChange={(e) => setFormat(e.target.value as 'all' | 'bo3')}
            className="p-2 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg dark:text-white cursor-pointer"
          >
            <option value="all">Todos los formatos</option>
            <option value="bo3">Solo Bo3 (Oficial)</option>
          </select>

          <select
            value={minElo}
            onChange={(e) => setMinElo(e.target.value)}
            className="p-2 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg dark:text-white cursor-pointer"
          >
            <option value="0">Cualquier Elo</option>
            <option value="1300">Elo Medio (1300+)</option>
            <option value="1500">Elo Alto (1500+)</option>
            <option value="1700">Top Showdown (1700+)</option>
          </select>
        </div>
      </div>

      {/* estados de cargando y error */}
      {loading && (
        <div className="p-12 text-center text-slate-500 dark:text-slate-400">
          <p className="text-lg animate-pulse">Cargando equipos desde DynamoDB...</p>
        </div>
      )}

      {error && (
        <div className="p-12 text-center text-red-500">
          <p>{error}</p>
        </div>
      )}


      {/* Tabla de resultados */}
      {!loading && !error && teams.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 dark:bg-slate-800/50 text-slate-600 dark:text-slate-400 font-semibold border-b border-slate-200 dark:border-slate-700">
              <tr>
                <th className="px-6 py-4 min-w-[300px]">Composición del Equipo</th>
                <th className="px-6 py-4 text-center">Partidas</th>
                <th className="px-6 py-4 text-center">Win Rate</th>
                <th className="px-6 py-4 text-center">Elo Medio</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700/50">
              {teams.map((team, index) => {
                const isHighWinRate = parseFloat(team.winRate) >= 50;
                
                return (
                  <tr key={index} className="hover:bg-slate-50 dark:hover:bg-slate-700/50 transition-colors">
                    
                    {/* celda del equipo*/}
                    <td className="px-6 py-4">
                      <div className="flex flex-wrap gap-2">
                        {team.pokemonList.map((pokemon, i) => (
                          <span 
                            key={i} 
                            className="px-2 py-1 bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-md text-xs font-semibold shadow-sm"
                          >
                            {pokemon}
                          </span>
                        ))}
                      </div>
                    </td>
                    
                    {/* Partidas jugadas */}
                    <td className="px-6 py-4 text-center text-slate-600 dark:text-slate-400 font-medium">
                      {team.appearances}
                    </td>
                    
                    {/* Win rate */}
                    <td className="px-6 py-4 text-center">
                      <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                        isHighWinRate 
                          ? 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400' 
                          : 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400'
                      }`}>
                        {team.winRate}
                      </span>
                    </td>
                    
                    {/* Elo medio */}
                    <td className="px-6 py-4 text-center text-slate-600 dark:text-slate-400 font-mono">
                      {team.avgElo ? Math.round(team.avgElo) : '---'}
                    </td>
                    
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* mensaje por si no hay datos pero tampoco error */}
      {!loading && !error && teams.length === 0 && (
        <div className="p-12 text-center text-slate-500 dark:text-slate-400">
          <p>No hay equipos registrados suficientes para mostrar estadísticas.</p>
        </div>
      )}

    </div>
  );
}