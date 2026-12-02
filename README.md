# Cruscotti BI · Azienda Zero

Demo BI privata con frontend locale, backend Node.js e dashboard Amazon QuickSight incorporata. La self-BI è sviluppata separatamente.

La versione corrente usa **13 viste compatte** caricate come dataset QuickSight in SPICE. Comprendono estratti di origine reale e integrazioni sintetiche dichiarate nei campi `origine_dato`, `flag_sintetico` e `campi_sintetici`. I CSV compatti non sono inclusi nella repository. La precedente demo sintetica e i suoi 14 CSV rimangono nel repository soltanto come archivio.

## Aprire la demo

Servono Node.js 20+, AWS CLI v2 e un profilo SSO AWS autorizzato a QuickSight. Copiare `config.example.json` in `config.local.json` e compilare `accountId`, `userArn`, `awsProfile`, `awsCliPath`. Impostare `dashboards` con l'ID della dashboard privata nelle sette voci e lasciare gli ID dei fogli in `sheets`. Il file locale è escluso da Git.

```powershell
aws sso login --profile "AU/AC"
node server.mjs
```

Aprire [http://localhost:4173](http://localhost:4173). Lo stesso portale è disponibile su `/quicksight-only.html`. La vecchia modalità **Dati demo** resta su `/index.html` come archivio e non rappresenta le viste compatte correnti. Per fermare il server premere `Ctrl+C`; dopo una modifica del codice o di `config.local.json`, riavviarlo. Se `node` non viene riconosciuto dopo l'installazione con `fnm`, aprire una nuova finestra PowerShell oppure eseguire `& "$env:APPDATA\fnm\aliases\default\node.exe" server.mjs`.

Se la sessione SSO scade, eseguire di nuovo `aws sso login --profile "AU/AC"` in un altro terminale e aggiornare la pagina. L'URL di embedding dura 60 minuti; il backend lo richiede a QuickSight solo quando si apre il cruscotto. Il server risponde soltanto su `127.0.0.1:4173`, quindi per una presentazione remota occorre condividere lo schermo.

## Cosa mostra

| Foglio | Lettura principale |
| --- | --- |
| Control Tower | Procedimenti, rischio SLA, funnel delle fasi, carico nel tempo |
| Strutture e titoli | Soggetti, sedi e UdO, mappa provinciale e pin delle sedi per ULSS |
| Mezzi e provvedimenti | Tipologie, distribuzione chilometrica, stato e titoli dei mezzi |
| Autorizzazione | Tempi netti per fase, flusso stato → fase, avanzamento delle pratiche |
| Accreditamento | Richieste, rinnovi, pareri e flusso tipo richiesta → stato |
| Visite e valutatori | Calendario del carico, radar della saturazione, non conformità e durata |
| La mia scrivania | Attività, scadenze, heatmap settimanale e filtro per profilo dimostrativo |

Ogni foglio ha controlli di filtro, pulsante **Reimposta filtri** nel portale e una sola tabella di dettaglio. Il pulsante reimposta la sessione QuickSight incorporata. I controlli filtrano i visual applicabili; i KPI costruiti su dataset diversi possono richiedere chiavi comuni per essere filtrati insieme. I conteggi delle viste accorpate usano ID distinti: una richiesta con più pareri, una visita con più assegnazioni o una non conformità con più prescrizioni viene contata una sola volta nel KPI padre.

La mappa delle province filtra i pin, la distribuzione ULSS e la tabella delle sedi; le ULSS sono categorie amministrative, non poligoni cartografici. I campi `tipo_base_demo` e `flag_base_demo` rappresentano una classificazione simulata e non sono usati come basi reali. La provincia dei mezzi è quella della **sede legale del titolare**, non la posizione fisica del mezzo. La scrivania filtra un profilo dimostrativo: non applica autorizzazioni per identità; in produzione serve RLS o un controllo di accesso backend.

## Aggiornare le viste compatte

I 13 CSV sorgente si trovano fuori dalla repository, nella cartella `outputs/bi_real_plus_mock_compact_20261202` del workspace. Il file `LEGGIMI_COMPATTO.md` in quella cartella documenta granularità, chiavi e campi sintetici. Per un aggiornamento con lo **stesso schema**, sostituire i file nei dataset QuickSight esistenti, attendere un'ingestione `COMPLETED` e controllare righe importate e righe scartate. Se lo schema cambia, creare nuovi dataset e aggiornare l'analisi prima di sostituire la dashboard; una trasformazione preesistente può riferirsi a colonne non più presenti.

Lo script di audit verifica i 13 dataset contro `RIEPILOGO_COMPATTO.json` e salva localmente ID e tipi delle colonne. Per nomi duplicati si possono fissare gli ID in `compactDatasetIds` dentro `config.local.json`. Per usare un'altra cartella sorgente impostare `COMPACT_DATA_DIR`.

```powershell
node quicksight/snapshot-compact-schemas.mjs
node quicksight/build-compact-definition.mjs
```

`build-compact-definition.mjs` genera la definizione e le richieste API in `quicksight/`. I file generati e lo snapshot sono ignorati da Git perché contengono ARN dell'account. Il dataset delle sedi deve avere i ruoli geografici `COUNTY` su `provincia_denominazione`, `LATITUDE` su `latitudine` e `LONGITUDE` su `longitudine`. Per prepararli:

```powershell
node quicksight/prepare-compact-geo-role.mjs
aws quicksight update-data-set --cli-input-json file://quicksight/compact-sites-geo.request.json --region eu-central-1 --profile "AU/AC"
```

`update-data-set` avvia una nuova ingestione SPICE. Verificarla prima di aggiornare l'analisi o la dashboard. Le richieste generate `create-compact-analysis.request.json` e `create-compact-dashboard.request.json` servono alla prima creazione. Per una dashboard già esistente usare `update-analysis`, `update-dashboard` e poi `update-dashboard-published-version` sulla versione verificata. La dashboard resta privata nell'account; pubblicare una versione QuickSight non la espone sul web pubblico.

## Architettura e limiti

```text
Browser → frontend HTML/CSS/JS → server Node.js locale → AWS CLI/SSO
                                               └→ URL temporaneo → dashboard QuickSight privata
```

L'Embedding SDK seleziona il foglio dal menu senza creare una sessione a ogni cambio. Il tema QuickSight `az-governance-bi-theme` e il portale usano la palette `#03045E`, `#0077B6`, `#00B4D8`, `#90E0EF`, `#CAF0F8`. I file in `data/` sono esclusivamente la vecchia demo sintetica e non alimentano la dashboard corrente. `server.mjs` mantiene le API della vecchia pagina `/index.html` per consultazione.

I dataset CSV importati usano SPICE, quindi capacità e costi dipendono dalla configurazione dell'account AWS. La demo locale non comprende hosting HTTPS, autenticazione utenti finali o RLS. Le soglie SLA e le definizioni dei KPI devono essere validate con il cliente. Il visual Sankey nativo QuickSight non consente di colorare ogni flusso in base al nodo di arrivo; la colorazione richiesta richiederebbe un visual custom nel portale.

Eseguire `node --test` per i test locali. I file principali sono `server.mjs`, `web/app.js`, `web/quicksight-only.html`, `quicksight/build-compact-definition.mjs` e `quicksight/snapshot-compact-schemas.mjs`.
