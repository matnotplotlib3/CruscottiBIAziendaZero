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
| Strutture e titoli | Soggetti, sedi e UdO, esploratore territoriale con confini e sedi, mappe QuickSight per provincia e ULSS |
| Mezzi e provvedimenti | Tipologie, distribuzione chilometrica, stato e titoli dei mezzi |
| Autorizzazione | Tempi netti per fase, flusso stato → fase, avanzamento delle pratiche |
| Accreditamento | Richieste, rinnovi, pareri e flusso tipo richiesta → stato |
| Visite e valutatori | Calendario del carico, radar della saturazione, non conformità e durata |
| La mia scrivania | Attività, scadenze, heatmap settimanale e filtro per profilo dimostrativo |

Ogni foglio ha controlli di filtro, pulsante **Reimposta filtri** nel portale e una sola tabella di dettaglio. Il pulsante reimposta la sessione QuickSight incorporata. I controlli filtrano i visual applicabili; i KPI costruiti su dataset diversi possono richiedere chiavi comuni per essere filtrati insieme. I conteggi delle viste accorpate usano ID distinti: una richiesta con più pareri, una visita con più assegnazioni o una non conformità con più prescrizioni viene contata una sola volta nel KPI padre.

Nel foglio **Strutture, sedi e titoli**, il portale mostra sopra QuickSight una mappa SVG con i confini delle sette province venete e i punti delle singole sedi, colorati per ULSS. Passare su un'area la evidenzia; passare su un punto mostra il nome della sede. Cliccare un'area, un punto o una provincia nell'elenco imposta il parametro QuickSight `ProvinciaFocus`. Il clic filtra le due mappe QuickSight, la distribuzione ULSS, il KPI delle sedi e la tabella. Nella dashboard QuickSight la mappa a sinistra mostra di nuovo **i punti delle sedi**, colorati per provincia; quella a destra li colora per ULSS. QuickSight accetta un solo livello per visual cartografico, quindi la sovrapposizione di poligoni e punti è costruita nel portale e sincronizzata con il dashboard incorporato. Il controllo Provincia o **Tutto il Veneto** riporta la vista a `TUTTE`. Una riga con codice provincia `VB` è esclusa dai visual territoriali perché fuori Veneto, ma resta nel dataset sorgente. I KPI Soggetti, Unità di offerta e Titoli e il grafico Tipologie di titolo sono conteggi complessivi, perché i rispettivi dataset non hanno ancora una relazione territoriale utilizzabile dal filtro. I punti QuickSight mostrano il nome della sede nel tooltip; più sedi con coordinate identiche vengono raggruppate e indicate come tali. Le ULSS sono categorie amministrative, non poligoni cartografici. I campi `tipo_base_demo` e `flag_base_demo` rappresentano una classificazione simulata e non sono usati come basi reali. La provincia dei mezzi è quella della **sede legale del titolare**, non la posizione fisica del mezzo. La scrivania filtra un profilo dimostrativo: non applica autorizzazioni per identità; in produzione serve RLS o un controllo di accesso backend.

## Aggiornare le viste compatte

I 13 CSV sorgente si trovano fuori dalla repository, nella cartella `outputs/bi_real_plus_mock_compact_20261202` del workspace. Il file `LEGGIMI_COMPATTO.md` in quella cartella documenta granularità, chiavi e campi sintetici. Per un aggiornamento con lo **stesso schema**, sostituire i file nei dataset QuickSight esistenti, attendere un'ingestione `COMPLETED` e controllare righe importate e righe scartate. Se lo schema cambia, creare nuovi dataset e aggiornare l'analisi prima di sostituire la dashboard; una trasformazione preesistente può riferirsi a colonne non più presenti.

L'esploratore territoriale del portale legge `vw_bi_strutture_sedi_geografia.csv` dalla stessa cartella locale tramite `/api/territory`; per una copia del repository fuori dal workspace impostare `COMPACT_DATA_DIR` sulla cartella dei CSV prima di avviare `server.mjs`. Quando aggiorni le sedi in QuickSight, aggiorna anche questo CSV locale per mantenere coerenti mappa del portale e dashboard. Il file con i soli confini provinciali, `web/veneto-province.geojson`, proviene dai [confini amministrativi generalizzati ISTAT al 1° gennaio 2026](https://www.istat.it/notizia/confini-delle-unita-amministrative-a-fini-statistici-al-1-gennaio-2018-2/); non contiene dati delle sedi. `quicksight/build-province-geojson.py` documenta la conversione in coordinate WGS84.

Lo script di audit verifica i 13 dataset contro `RIEPILOGO_COMPATTO.json` e salva localmente ID e tipi delle colonne. Per nomi duplicati si possono fissare gli ID in `compactDatasetIds` dentro `config.local.json`. Per usare un'altra cartella sorgente impostare `COMPACT_DATA_DIR`.

```powershell
node quicksight/snapshot-compact-schemas.mjs
node quicksight/build-compact-definition.mjs
```

`build-compact-definition.mjs` genera la definizione e le richieste API in `quicksight/`. I file generati e lo snapshot sono ignorati da Git perché contengono ARN dell'account. Il dataset delle sedi deve avere i ruoli geografici `LATITUDE` su `latitudine`, `LONGITUDE` su `longitudine` e `COUNTY` sul campo derivato `provincia_mappa`, che contiene i nomi completi delle province venete. Lo script seguente aggiunge anche `regione_mappa` e `paese_mappa` alla preparazione dati del dataset esistente:

```powershell
node quicksight/build-geo-dataset-update.mjs
aws quicksight update-data-set --cli-input-json file://quicksight/geo-dataset-update.request.json --region eu-central-1 --profile "AU/AC"
```

`update-data-set` avvia una nuova ingestione SPICE. Verificarla prima di aggiornare l'analisi o la dashboard. Prima di eseguire lo script geografico, salvare la risposta di `describe-data-set` in `quicksight/geo-dataset-before.snapshot.json`; lo script usa tale backup come base per preservare la configurazione esistente. Le richieste generate `create-compact-analysis.request.json` e `create-compact-dashboard.request.json` servono alla prima creazione. Per una dashboard già esistente usare le richieste `update-compact-analysis.request.json` e `update-compact-dashboard.request.json`, verificare lo stato di entrambe e poi chiamare `update-dashboard-published-version` sulla versione creata. La dashboard resta privata nell'account; pubblicare una versione QuickSight non la espone sul web pubblico.

Le richieste di creazione assegnano a `config.userArn` i permessi di proprietario dell'analisi, della dashboard e del tema. Lo script `build-compact-definition.mjs` genera **la stessa definizione per due asset distinti**: l'analisi **AZ | BI compatti 2026**, nella quale si modificano i grafici, e la dashboard **AZ | Governance BI - viste compatte**, che viene incorporata nel portale. La dashboard corrente è stata creata con `Definition` via API e non ha un collegamento `SourceEntityArn` all'analisi: salvare l'analisi non cambia automaticamente il layout pubblicato. Per aggiornare la dashboard con il processo della repository, generare la nuova definizione, eseguire `update-dashboard`, verificarne la nuova versione e poi `update-dashboard-published-version`. I dati correnti arrivano direttamente dai 13 dataset QuickSight, quindi un'ingestione SPICE completata aggiorna i dati mostrati senza ripubblicare il layout. I dataset e le relative origini file richiedono permessi di modifica separati. Lo script `quicksight/owner-permissions.mjs` centralizza le azioni assegnate ai nuovi asset.

## Architettura e limiti

```text
Browser → frontend HTML/CSS/JS → server Node.js locale → AWS CLI/SSO
                                               └→ URL temporaneo → dashboard QuickSight privata
```

L'Embedding SDK seleziona il foglio dal menu senza creare una sessione a ogni cambio. Il tema QuickSight `az-governance-bi-theme` e il portale usano la palette `#03045E`, `#0077B6`, `#00B4D8`, `#90E0EF`, `#CAF0F8`. I file in `data/` sono esclusivamente la vecchia demo sintetica e non alimentano la dashboard corrente. `server.mjs` mantiene le API della vecchia pagina `/index.html` per consultazione.

I dataset CSV importati usano SPICE, quindi capacità e costi dipendono dalla configurazione dell'account AWS. La demo locale non comprende hosting HTTPS, autenticazione utenti finali o RLS. Le soglie SLA e le definizioni dei KPI devono essere validate con il cliente. Il visual Sankey nativo QuickSight non consente di colorare ogni flusso in base al nodo di arrivo; la colorazione richiesta richiederebbe un visual custom nel portale.

Eseguire `node --test` per i test locali. I file principali sono `server.mjs`, `web/app.js`, `web/quicksight-only.html`, `quicksight/build-compact-definition.mjs` e `quicksight/snapshot-compact-schemas.mjs`.
