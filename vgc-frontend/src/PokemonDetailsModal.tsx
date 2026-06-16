import { useState, useEffect } from 'react';

// Interfaz basada exactamente en lo que devuelve tu api.ts
interface PokemonStats {
    pokemon: string;
    appearances: number;
    usage: string;
    winRate: string;
    topTeammates: { pokemon: string; sharedBattles: number }[];
}

export default function PokemonDetailsModal({ pokemonName, onClose }: { pokemonName: string, onClose: () => void }) {
    const [data, setData] = useState<PokemonStats | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    useEffect(() => {
        // cargamos la informacion del pokemon
        fetch(`http://localhost:3000/api/pokemon/${pokemonName}`)
            .then(res => {
                if (!res.ok) throw new Error('No tenemos datos suficientes de este Pokémon.');
                return res.json();
            })
            .then(json => {
                setData(json);
                setLoading(false);
            })
            .catch(err => {
                setError(err.message);
                setLoading(false);
            });
            
        /*
        // MOCK: Simulamos la respuesta del servidor
        setTimeout(() => {
            setData({
                pokemon: pokemonName,
                appearances: 142,
                usage: "45.2%",
                winRate: "53.8%",
                topTeammates: [
                    { pokemon: "Rillaboom", sharedBattles: 98 },
                    { pokemon: "Urshifu-Rapid-Strike", sharedBattles: 75 },
                    { pokemon: "Amoonguss", sharedBattles: 60 },
                    { pokemon: "Flutter Mane", sharedBattles: 45 },
                    { pokemon: "Ogerpon-Hearthflame", sharedBattles: 30 }
                ]
            });
            setLoading(false);
        }, 600); // 600ms de retraso simulado
        */
    }, [pokemonName]);

    return (
        // Fondo oscuro semitransparente que cubre toda la pantalla
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex justify-center items-center p-4 z-50">
            {/* Contenedor principal del Modal */}
            <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-2xl p-6 w-full max-w-md relative transition-colors duration-300">
                
                {/* Botón de cerrar */}
                <button 
                    onClick={onClose} 
                    className="absolute top-4 right-4 text-gray-400 hover:text-gray-800 dark:hover:text-white transition-colors"
                >
                    <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                </button>

                {/* Estados de Carga y Error */}
                {loading && <p className="text-center text-gray-600 dark:text-gray-300 my-8">PokéBall girando... Cargando datos de {pokemonName}...</p>}
                {error && <p className="text-center text-red-500 my-8">{error}</p>}

                {/* Datos del Pokémon */}
                {data && (
                    <>
                        <h2 className="text-3xl font-extrabold capitalize mb-6 text-gray-900 dark:text-white border-b pb-2 border-gray-200 dark:border-gray-700">
                            {data.pokemon}
                        </h2>
                        
                        <div className="grid grid-cols-3 gap-3 mb-6">
                            <div className="bg-gray-100 dark:bg-gray-700/50 p-3 rounded-xl text-center">
                                <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">Apariciones</p>
                                <p className="font-bold text-xl text-gray-900 dark:text-white mt-1">{data.appearances}</p>
                            </div>
                            <div className="bg-blue-50 dark:bg-blue-900/20 p-3 rounded-xl text-center border border-blue-100 dark:border-blue-800/50">
                                <p className="text-xs font-semibold text-blue-600 dark:text-blue-400 uppercase tracking-wide">Uso</p>
                                <p className="font-bold text-xl text-blue-700 dark:text-blue-300 mt-1">{data.usage}</p>
                            </div>
                            <div className="bg-green-50 dark:bg-green-900/20 p-3 rounded-xl text-center border border-green-100 dark:border-green-800/50">
                                <p className="text-xs font-semibold text-green-600 dark:text-green-400 uppercase tracking-wide">Win Rate</p>
                                <p className="font-bold text-xl text-green-700 dark:text-green-300 mt-1">{data.winRate}</p>
                            </div>
                        </div>

                        <h3 className="text-lg font-bold mb-3 text-gray-800 dark:text-gray-200">Mejores Compañeros</h3>
                        <ul className="space-y-2">
                            {data.topTeammates.map((mate, i) => (
                                <li key={i} className="flex justify-between items-center bg-gray-50 dark:bg-gray-700/30 p-3 rounded-lg">
                                    <span className="capitalize font-medium text-gray-700 dark:text-gray-200">
                                        {i + 1}. {mate.pokemon}
                                    </span>
                                    <span className="text-sm font-semibold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-900/30 px-2 py-1 rounded-md">
                                        {mate.sharedBattles} combates
                                    </span>
                                </li>
                            ))}
                        </ul>
                    </>
                )}
            </div>
        </div>
    );
}