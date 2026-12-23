import PokemonSprite from './PokemonSprite'
import { useEffect, useState } from 'react';
import Teams from './Teams';
import PokemonDetailsModal from './PokemonDetailsModal';

interface PokemonStat {
  pokemon: string;
  appearances: number;
  usage: string;
  winRate: string;
  avgElo?: number | null;
}

function App() {
  const [stats, setStats] = useState<PokemonStat[]>([]);
  const [regulation, setRegulation] = useState("")
  const [failed, setFailed] = useState(false)
  const [totalBattles, setTotalBattles] = useState(0);
  const [currentView, setCurrentView] = useState<'stats' | 'teams'>('stats');
  const [loading, setLoading] = useState(false);

  // filtros para la vista de pokemon
  const [format, setFormat] = useState<'all' | 'bo3'>('all');
  const [minElo, setMinElo] = useState<string>('0');

  // estado modo oscuro
  const [isDarkMode, setIsDarkMode] = useState(() => {
    return localStorage.getItem('theme') === 'dark' || 
      (!('theme' in localStorage) && window.matchMedia('(prefers-color-scheme: dark)').matches);
  });

  // guardar el pokemon seleccionado
  const [selectedPokemon, setSelectedPokemon] = useState<string | null>(null);

  // effect para controlar el modo oscuro en el html y guardar en storage
  useEffect(() => {
    if (isDarkMode) {
      document.documentElement.classList.add('dark');
      localStorage.setItem('theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('theme', 'light');
    }
  }, [isDarkMode]);

  // effect para cargar estadísticas de los pokemon al cambiar los filtros
  useEffect(() => {
    if (currentView !== 'stats') return;

    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
    fetch(`http://localhost:3000/api/stats?format=${format}&minElo=${minElo}`, {signal: controller.signal})
      .then((response) => {
        if (!response.ok) throw new Error("Error de la API");
        return response.json();
      })
      .then((data) => {
        if (controller.signal.aborted) return;
        setRegulation(data.format);
        setStats(data.leaderboard || []);
        setTotalBattles(data.filteredBattles || 0);
      })
      .catch(() => { if (!controller.signal.aborted) {setFailed(true); setTotalBattles(0); setStats([]);} })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [format, minElo, currentView]);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900 p-8 font-sans text-slate-900 dark:text-slate-100 transition-colors duration-300">
      <div className="max-w-5xl mx-auto">
        
        {/* Cabecera*/}
        <header className="mb-8 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <h1 className="text-4xl font-extrabold tracking-tight mb-2">
              VGC Analytics <span className="text-blue-600 dark:text-blue-400">Pro</span>
            </h1>
            <a className="text-blue-500" href="?showdown">Ver metajuego local de Showdown →</a>
            <p className="text-slate-500 dark:text-slate-400 text-lg">
              {currentView === 'stats' && !loading && !failed && <>{regulation} · Partidas filtradas <strong className="text-slate-800 dark:text-slate-200">{totalBattles}</strong></>}
            </p>
          </div>
          
          {/* Pestañas y Modo Oscuro */}
          <div className="flex items-center gap-4">
            
            {/* Pestañas de navegación */}
            <div className="flex bg-slate-200 dark:bg-slate-800 p-1 rounded-lg">
              <button 
                onClick={() => setCurrentView('stats')}
                className={`px-4 py-2 rounded-md font-medium transition-all ${
                  currentView === 'stats' 
                    ? 'bg-white dark:bg-slate-600 shadow-sm text-blue-600 dark:text-blue-400' 
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                📊 Pokémon
              </button>
              <button 
                onClick={() => setCurrentView('teams')}
                className={`px-4 py-2 rounded-md font-medium transition-all ${
                  currentView === 'teams' 
                    ? 'bg-white dark:bg-slate-600 shadow-sm text-blue-600 dark:text-blue-400' 
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                🏆 Equipos
              </button>
            </div>

            {/* Botón de Modo Oscuro */}
            <button 
              onClick={() => setIsDarkMode(!isDarkMode)}
              className="bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-200 px-4 py-2 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap"
            >
              {isDarkMode ? '☀️ Claro' : '🌙 Oscuro'}
            </button>
          </div>
        </header>

        {/* zona de visualización dinámica*/}
        <main>
          {currentView === 'stats' ? (
            
            // vista de los pokemon
            <div className="bg-white dark:bg-slate-800 rounded-xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden transition-colors duration-300">
              
              {/* filtros para los pokemon*/}
              <div className="p-6 border-b border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/50 flex flex-wrap gap-4 items-center justify-between">
                <span className="text-sm font-medium text-slate-600 dark:text-slate-400">Filtrar estadísticas por:</span>
                <div className="flex gap-4">
                  <select
                    value={format}
                    onChange={(e) => setFormat(e.target.value as 'all' | 'bo3')}
                    className="p-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg dark:text-white cursor-pointer"
                  >
                    <option value="all">Todas las modalidades</option>
                    <option value="bo3">Solo Bo3 (Oficial)</option>
                  </select>

                  <select
                    value={minElo}
                    onChange={(e) => setMinElo(e.target.value)}
                    className="p-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg dark:text-white cursor-pointer"
                  >
                    <option value="0">Cualquier Elo</option>
                    <option value="1300">Elo Medio (1300+)</option>
                    <option value="1500">Elo Alto (1500+)</option>
                    <option value="1700">Top Showdown (1700+)</option>
                  </select>
                </div>
              </div>

              {/* 
              <div className="p-4 bg-yellow-50 dark:bg-yellow-900/20 border-b border-yellow-200 dark:border-yellow-800 flex justify-center">
                <button 
                  onClick={() => setSelectedPokemon('Incineroar')}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-bold shadow-md transition-colors"
                >
                  🧪 Botón de Prueba: Ver stats de Incineroar
                </button>
              </div>
              */}

              {/* mostramos la tabla o el estado de cargando*/}
              {loading ? (
                <div className="p-12 text-center text-slate-500">Actualizando estadísticas meta...</div>
              ) : failed ? <p role="alert">No se pudieron cargar las estadísticas.</p> : stats.length === 0 ? (
                <div className="p-12 text-center text-slate-500">No hay registros de Pokémon para estos filtros.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="bg-slate-50 dark:bg-slate-800/50 text-slate-600 dark:text-slate-400 font-semibold border-b border-slate-200 dark:border-slate-700">
                      <tr>
                        <th className="px-6 py-4">Pokémon</th>
                        <th className="px-6 py-4 text-center">Apariciones</th>
                        <th className="px-6 py-4 text-center">% Uso</th>
                        <th className="px-6 py-4 text-center">Win Rate</th>
                        <th className="px-6 py-4 text-center">Elo medio de partida</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-700/50">
                      {stats.map((stat, index) => {
                        const isHighWinRate = parseFloat(stat.winRate) >= 50;
                        
                        return (
                          <tr key={index} onClick={() => setSelectedPokemon(stat.pokemon)} className="hover:bg-slate-50 dark:hover:bg-slate-700/50 transition-colors">
                            <td className="px-6 py-4 font-bold text-slate-800 dark:text-slate-200">
                              <PokemonSprite name={stat.pokemon}/>{stat.pokemon}
                            </td>
                            <td className="px-6 py-4 text-center text-slate-600 dark:text-slate-400">
                              {stat.appearances}
                            </td>
                            <td className="px-6 py-4 text-center text-slate-600 dark:text-slate-400 font-medium">
                              {stat.usage}
                            </td>
                            <td className="px-6 py-4 text-center">
                              <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                                isHighWinRate 
                                  ? 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400' 
                                  : 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400'
                              }`}>
                                {stat.winRate}
                              </span>
                            </td>
                            <td className="px-6 py-4 text-center text-slate-600 dark:text-slate-400 font-mono">
                              {stat.avgElo ? Math.round(stat.avgElo) : '---'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {/* vista de un pokemon específico*/}
              {selectedPokemon && (
                <PokemonDetailsModal 
                  format={format} minElo={minElo} pokemonName={selectedPokemon}
                  onClose={() => setSelectedPokemon(null)} 
                />
              )}
            </div>

          ) : (
            // vista de los equipos
            <Teams format={format} setFormat={setFormat} minElo={minElo} setMinElo={setMinElo} />
          )}
        </main>

      </div>
    </div>
  );
}

export default App;
