# Recuperación local de VGC · 24/12/2026

Ejecutar desde la raíz en PowerShell. No publicar data, models, checkpoints, runs, credenciales ni documentos personales. Las copias de `data/backups` están en el mismo disco y no cubren la pérdida física del equipo. Para eso está la copia externa cifrada.

## Copia externa cifrada

Desde el 24/12/2026 el código está en GitHub y los datos que Git no guarda se copian cifrados a un repositorio privado aparte, `vgc-datos`. Cada copia es una versión con fecha y un solo archivo OpenPGP con AES-256. Contiene partidas y correcciones, equipos, historial, colecciones, exportaciones, modelos, evaluaciones y puntos de control. Quedan fuera los datos que se descargan o se generan (`data/smogon`, `data/replays`, `data/sim`, `data/vgc.db`).

Crear una copia después de cada tanda de correcciones o de cada red nueva. La aplicación puede seguir abierta, pero no debe haber un entrenamiento en marcha.

```powershell
node scripts/private-backup.cjs create
```

El comando pide la contraseña dos veces, comprueba que el repositorio es privado, sube el archivo, lo descarga y verifica su contenido. Termina con «COPIA CORRECTA». **Sin la contraseña no hay forma de recuperar los datos.** Guardarla en un gestor de contraseñas, nunca en el proyecto. El archivo cifrado queda también en `data/backups/cifradas` y se puede llevar a un USB.

```powershell
node scripts/private-backup.cjs list
```

Para restaurar, indicar el nombre de una copia o la ruta de un archivo `.gpg`, y una carpeta que no exista. Se comprueban todas las huellas antes de escribir en ella. Después se copian sus carpetas `data`, `models`, `runs` y `checkpoints` a un clon del proyecto. Hacen falta `gh` con la sesión iniciada, Node y `gpg`, que en Windows viene con Git.

```powershell
node scripts/private-backup.cjs restore copia-AAAAMMDD-HHMM ../VGC-datos-restaurados
```

Si el programa no estuviera disponible, `gpg --output copia.tar.gz --decrypt ARCHIVO.gpg` y `tar -xzf copia.tar.gz` hacen lo mismo sin comprobar las huellas. Se puede cambiar de repositorio con `VGC_BACKUP_REPO`.

## Fuentes

El índice de la carpeta de trabajo no admitió escritura. Se conservó el historial anterior y se crearon commits locales en data/backups/source-20261218, rama consolidacion. La copia inicial vgc-05b.bundle y la final vgc-final-20261218.bundle contienen el historial de fuentes, sin historiales de juego ni modelos. Elegir un destino nuevo, nunca el árbol activo.

```powershell
git bundle verify data/backups/vgc-final-20261218.bundle
git clone -b consolidacion data/backups/vgc-final-20261218.bundle ../VGC-recuperado
Set-Location ../VGC-recuperado
npm.cmd ci --ignore-scripts
npm.cmd ci --prefix sim --ignore-scripts
npm.cmd ci --prefix vgc-frontend --ignore-scripts
npm.cmd run build
npm.cmd run build --prefix vgc-frontend
node vgc-frontend/build-panel.cjs
```

En Windows se usaron Node 25, npm 11 y Python 3.13. El instalador adicional de Champions requiere red y su propio lote de trabajo. Verificar el commit 71f3f3178ae50583272f9686a29c6c3a877f3e6f. Instalar secuencialmente.

```powershell
node sim/install-showdown.cjs master-71f3f31
python -m venv sim/vendor/train-win
$py = 'sim/vendor/train-win/Scripts/python.exe'
& $py -m pip install numpy==2.3.5 msgpack==1.2.4 requests pytest==9.2.0 torch==2.9.1 onnx==1.23.2 onnxruntime==1.32.0
& $py -m pip check
python -m venv sim/vendor/venv-win
sim/vendor/venv-win/Scripts/python.exe -m pip install numpy==2.3.5 onnxruntime==1.32.0
```

## Datos y pesos

Desde la raíz original, detener el capturador con `npm.cmd run capture:stop` si está encendido, pausar las descargas con `npm.cmd run data:pause` y esperar a que no haya entrenamiento ni importación. La copia privada pre-pilot2-20261218 conserva bases creadas por la API de copia de SQLite, equipos, exportaciones, cursores y pesos. No copiar los archivos auxiliares WAL ni SHM. Este ejemplo verifica todos los hashes antes de copiar a la carpeta nueva. Las notas privadas se quedan en la copia.

```powershell
@'
from pathlib import Path
import hashlib, json, sqlite3, shutil
base = Path("data/backups/pre-pilot2-20261218")
out = Path("../VGC-recuperado").resolve(strict=True)
files = json.loads((base/"sha256.json").read_text())
for name, expected in files.items():
    p = Path(name)
    if p.is_absolute() or ".." in p.parts:
        raise ValueError(name)
    with (base/p).open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != expected:
            raise ValueError(name)
for name in files:
    if Path(name).parts[0] not in ("data","models","checkpoints","runs"):
        continue
    dst = out/name
    dst.parent.mkdir(parents=True, exist_ok=True)
    with (base/name).open("rb") as src, dst.open("xb") as target:
        shutil.copyfileobj(src, target)
    if dst.suffix in (".sqlite", ".db"):
        db = sqlite3.connect(dst.as_uri()+"?mode=ro", uri=True)
        assert db.execute("pragma integrity_check").fetchall() == [("ok",)]
        assert not db.execute("pragma foreign_key_check").fetchall()
        db.close()
'@ | python -B -
```

Para recuperar solo el historial usar `node scripts/history-copy.cjs restore data/backups/mc1000-20261217.sqlite data/historial-recuperado.sqlite` y apuntar VGC_HISTORY_DB a esa copia. Los cursores dependen de la ruta del historial. Tras un cambio de ruta la deduplicación se basa en los identificadores guardados. Los JSON originales de Smogon quedan en data/smogon de la carpeta original y deben copiarse aparte si se desea repetir stats:coverage. Para restaurar el segundo piloto, repetir el bloque de verificación y copia desde la raíz original con `base = Path("data/backups/post-pilot2-20261218")` y el mismo destino. Añade los dos pilotos experimentales, el ONNX M-C seleccionado, los equipos independientes y los informes. La apertura exclusiva protege contra sobrescrituras. Si falla la restauración, repetir en un destino nuevo.

Para retirar el rival M-C, cerrar las prácticas, mover su carpeta de modelo fuera de models y reiniciar el servidor para vaciar la caché. Sin manifiesto compatible, la comprobación de la red falla y la práctica por reglas sigue disponible. El selector de Reg. G utiliza otra carpeta. No definir VGC_RIVAL_MODEL globalmente si se alternan reglamentos.

## Prueba de recuperación

Las copias anteriores al 23/12/2026 contienen equipos de M-A y M-C que empiezan con la habilidad de su megaevolución (tarea 35) y la validación los rechaza. Tras restaurarlas, corregir cada colección en PowerShell. El comando solo cambia la habilidad y necesita `data/vgc.db`. Repetirlo sobre una colección correcta no la modifica.

```powershell
$env:VGC_FORMAT='gen9championsvgc2026regmc'; & sim/vendor/train-win/Scripts/python.exe -m vgc_ai.data.teams --repair data/pools/gen9championsvgc2026regmc.json data/pools/eval-gen9championsvgc2026regmc.json
$env:VGC_FORMAT='gen9championsvgc2026regma'; & sim/vendor/train-win/Scripts/python.exe -m vgc_ai.data.teams --repair data/pools/gen9championsvgc2026regma.json
```

En el destino nuevo, validar primero el historial y los modelos. No ejecutar el ETL sobre la base restaurada, pues ese comando sustituye muestras. Para regenerar los datos de ejemplo en un clon vacío usar los comandos de .github/workflows/ci.yml, con la base y los equipos aislados.

```powershell
node scripts/dataset.cjs coverage gen9championsvgc2026regmc
$env:VGC_TEST_NEURAL='1'
$env:VGC_TEST_MC_NEURAL='1'
npm.cmd test
node tests/meta/panel.cjs
sim/vendor/train-win/Scripts/python.exe -B -m pytest -q tests/test_replays.py tests/test_sim.py
```

El corte de referencia contiene 1.032 salas, 1.000 válidas de M-C y 20 válidas de M-D. La aplicación debe mantener la práctica por reglas si el modelo configurado no es compatible.
