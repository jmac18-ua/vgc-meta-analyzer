# VGC Meta Analyzer (v1.0)

Una plataforma analítica de código abierto diseñada para rastrear, analizar y visualizar el metagame competitivo de Pokémon VGC. Ingiere partidas en tiempo real desde Pokémon Showdown para generar estadísticas puras de uso, win rate y composiciones de equipos basadas en el Elo de los jugadores.

## Características Principales

* **Ingesta en Tiempo Real:** Se conecta al WebSocket oficial de Showdown para capturar y reconstruir logs de batallas en directo.
* **Procesamiento de Datos Asíncrono:** Utiliza AWS SQS para encolar los logs y un Worker *Stateful* en Node.js que reconstruye las partidas línea a línea.
* **Filtros Competitivos:** Permite visualizar los datos segmentados por formato oficial (Bo3) y nivel de habilidad (Elo Medio, Alto, Top Tier).
* **Análisis de Equipos:** Identifica y agrupa las combinaciones de 6 Pokémon más efectivas del formato actual.
* **Dashboard Interactivo:** Frontend construido con React y Tailwind CSS, incluyendo soporte nativo para Modo Oscuro.

## Arquitectura Técnica

El proyecto está diseñado con una arquitectura de microservicios orientada a eventos, simulando un entorno cloud real usando LocalStack:

1. **Ingestor (WebSocket):** Escucha formatos específicos y envía los logs a una cola SQS.
2. **Cola de Mensajes (AWS SQS):** Actúa como buffer para evitar saturar la base de datos durante picos de batallas.
3. **Worker (Node.js):** Extrae mensajes, reconstruye el estado de la batalla en memoria (RAM) y calcula métricas (Ganador, Formato, Elo).
4. **Base de Datos (Amazon DynamoDB):** Almacena las partidas estructuradas en formato NoSQL para lecturas rápidas.
5. **API REST (Express):** Filtra y agrega los datos crudos de la base de datos bajo demanda.
6. **Frontend (React + Vite):** Consume la API y renderiza las estadísticas al usuario final.

## Instalación y Uso Local

### Requisitos Previos
* Node.js (v18+)
* Docker (para levantar LocalStack)
* AWS CLI instalado y configurado (se puede usar aws configure con valores ficticios)

### Pasos para iniciar
1. **Iniciar Docker Desktop**

2. **Levantar LocalStack (AWS Local):**
   ```bash
   docker run --rm -it -p 4566:4566 -p 4510-4559:4510-4559 localstack/localstack

3. **Crear la tabla DynamoDB y la cola SQS:**
   ```bash
   # DynamoDB:
   aws --endpoint-url=http://localhost:4566 dynamodb create-table \
        --table-name vgc-battles \
        --attribute-definitions AttributeName=roomId,AttributeType=S \
        --key-schema AttributeName=roomId,KeyType=HASH \
        --billing-mode PAY_PER_REQUEST

   # SQS:
   aws --endpoint-url=http://localhost:4566 sqs create-queue --queue-name battle-logs

4. **Instalar Dependencias:**
    ```bash
    npm install

5. **Arrancar los servicios:**
    Abre terminales separadas para cada proceso:
    ```bash
    # 1. Iniciar Ingestor
    npx tsx src/ingestor.ts

    # 2. Iniciar Worker
    npx tsx src/worker.ts

    # 3. Iniciar API Backend
    npx tsx src/api.ts

    # 4. Iniciar Frontend
    npm run dev


## RoadMap Próximas Versiones
* Integración de sprites y modelado 3D de Pokémon
* Exportación/Importación directa de equipos en formato Pokepaste.
* Sistema de usuarios, coaching y creación de torneos.

