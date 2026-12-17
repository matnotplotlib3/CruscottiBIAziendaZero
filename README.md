# Cruscotti BI · Azienda Zero

Demo BI privata con frontend locale, backend Node.js e sei dashboard Amazon QuickSight incorporate. La self-BI è sviluppata separatamente.

La versione corrente usa **13 viste compatte** caricate come dataset QuickSight in SPICE. Comprendono estratti di origine reale e integrazioni sintetiche dichiarate nei campi `origine_dato`, `flag_sintetico` e `campi_sintetici`. I CSV compatti non sono inclusi nella repository. La precedente demo sintetica e i suoi 14 CSV rimangono nel repository soltanto come archivio.

## Aprire la demo

Servono Node.js 20+, AWS CLI v2 e un profilo SSO AWS autorizzato a QuickSight. Copiare `config.example.json` in `config.local.json` e compilare `accountId`, `userArn`, `awsProfile`, `awsCliPath`. Impostare `dashboards` e `analyses` con i sei ID corrispondenti e lasciare gli ID dei fogli in `sheets`. Il file locale è escluso da Git.

```powershell
aws sso login --profile "AU/AC"
node server.mjs
```

Aprire [http://localhost:4173](http://localhost:4173). Lo stesso portale è disponibile su `/quicksight-only.html`. La vecchia modalità **Dati demo** resta su `/index.html` come archivio e non rappresenta le viste compatte correnti. Per fermare il server premere `Ctrl+C`; dopo una modifica del codice o di `config.local.json`, riavviarlo. Se `node` non viene riconosciuto dopo l'installazione con `fnm`, aprire una nuova finestra PowerShell oppure eseguire `& "$env:APPDATA\fnm\aliases\default\node.exe" server.mjs`.

Se la sessione SSO scade, eseguire di nuovo `aws sso login --profile "AU/AC"` in un altro terminale e aggiornare la pagina. L'URL di embedding dura 60 minuti; il backend lo richiede a QuickSight solo quando si apre il cruscotto. Il server risponde soltanto su `127.0.0.1:4173`, quindi per una presentazione remota occorre condividere lo schermo.

## Cosa mostra

| Dashboard | Lettura principale |
| --- | --- |
| Control Tower | Procedimenti, rischio SLA, funnel delle fasi, carico nel tempo |
| Strutture e titoli | Soggetti, sedi e UdO, esploratore territoriale con confini e sedi, mappe QuickSight per provincia e ULSS |
| Trasporto e Soccorso | Tipologie, distribuzione chilometrica, stato e titoli dei mezzi |
| Autorizzazione | Tempi netti per fase, flusso stato → fase, avanzamento delle pratiche |
| Accreditamento | Richieste, rinnovi, pareri e flusso tipo richiesta → stato |
| Visite e valutatori | Calendario del carico, radar della saturazione, non conformità e durata |

La scrivania personale è gestita in altre aree del portale e non fa parte dei sei cruscotti BI.

Ogni voce del menu apre una dashboard QuickSight privata distinta. In ciascuna ci sono tre fogli: **Sintesi** per gli indicatori principali, **Approfondimenti** per i grafici analitici e **Registro** per la tabella. I 55 visual della precedente dashboard unica sono stati distribuiti tra i sei asset; i dataset esistenti sono riutilizzati. La precedente analisi e dashboard `az-governance-bi-compact` rimangono disponibili come copia di ripristino.

I tre fogli di ogni dashboard hanno controlli di filtro nativi QuickSight; la tabella si trova nel foglio Registro. I controlli **Dal** e **Prima del** definiscono l'intervallo, con default sull'anno corrente; per un mese o una finestra personalizzata impostare i due estremi. Il comando di ripristino nella barra QuickSight reimposta i filtri. I controlli filtrano i visual applicabili; le anagrafiche senza storico restano una fotografia corrente. I conteggi delle viste accorpate usano ID distinti: una richiesta con più pareri, una visita con più assegnazioni o una non conformità con più prescrizioni viene contata una sola volta nel KPI padre.

Nel foglio **Strutture, sedi e titoli**, la mappa di sinistra mostra inizialmente le province del Veneto colorate secondo il numero di sedi. Il clic su una provincia imposta `ProvinciaFocus`: nello stesso riquadro compare la mappa dei punti delle sedi selezionate e si aggiornano i visual territoriali. Il controllo nativo **Provincia**, impostato su **TUTTE**, ripristina la mappa provinciale. La mappa di destra continua a colorare i punti per ULSS. Le tre mappe sono visual QuickSight modificabili nell'analisi; soltanto questo foglio usa un layout free-form per alternare le due mappe di sinistra. I punti mostrano il nome della sede nel tooltip; più sedi con coordinate identiche vengono raggruppate. Una riga con codice provincia `VB` è esclusa dai visual territoriali perché fuori Veneto, ma resta nel dataset sorgente. Le ULSS sono categorie amministrative, non poligoni cartografici. I campi `tipo_base_demo` e `flag_base_demo` rappresentano una classificazione simulata e non sono usati come basi reali. La provincia dei mezzi è quella della **sede legale del titolare**, non la posizione fisica del mezzo.

## Aggiornare le viste compatte

I 13 CSV sorgente si trovano fuori dalla repository, nella cartella `outputs/bi_real_plus_mock_compact_20261202` del workspace. Il file `LEGGIMI_COMPATTO.md` in quella cartella documenta granularità, chiavi e campi sintetici. Per un aggiornamento con lo **stesso schema**, sostituire i file nei dataset QuickSight esistenti, attendere un'ingestione `COMPLETED` e controllare righe importate e righe scartate. Se lo schema cambia, creare nuovi dataset e aggiornare l'analisi prima di sostituire la dashboard; una trasformazione preesistente può riferirsi a colonne non più presenti.

Lo script di audit verifica i 13 CSV sorgente contro `RIEPILOGO_COMPATTO.json` e salva localmente ID e tipi delle colonne. Per nomi duplicati si possono fissare gli ID in `compactDatasetIds` dentro `config.local.json`. Per usare un'altra cartella sorgente impostare `COMPACT_DATA_DIR`.

```powershell
node quicksight/snapshot-compact-schemas.mjs
```

I file generati e gli snapshot QuickSight sono ignorati da Git perché contengono ARN dell'account. Il dataset delle sedi conserva i ruoli geografici `LATITUDE` su `latitudine`, `LONGITUDE` su `longitudine` e `COUNTY` su `provincia_mappa`. Gli script `build-compact-definition.mjs`, `build-geo-dataset-update.mjs` e `province-map-switch.mjs` appartengono alla costruzione della precedente dashboard unica: non eseguirli per pubblicare le sei dashboard separate.

Le sei nuove analisi e dashboard sono state create con `node quicksight/split-six-pairs.mjs --publish`, che copia i visual, separa la tabella nel foglio Registro e assegna a `config.userArn` i permessi di proprietario. Lo script è ripetibile: gli asset già presenti vengono verificati e non sovrascritti. Le dashboard sono state create con `Definition` via API, quindi salvare un'analisi non modifica automaticamente la dashboard pubblicata. Per modificarle nell'interfaccia QuickSight, aprire **Analyses**, scegliere l'analisi con il nome dell'area e modificare grafici, filtri o fogli. Per rendere visibili le modifiche nel portale, usare **Publish dashboard → Replace existing dashboard** e scegliere la dashboard omonima. In alternativa, per pubblicare dalla CLI una singola analisi, eseguire prima l'anteprima e poi la pubblicazione, sostituendo la voce desiderata:

```powershell
node quicksight/publish-analysis.mjs --view control-tower
node quicksight/publish-analysis.mjs --view control-tower --publish
```

Le altre voci sono `strutture`, `mezzi`, `autorizzazione`, `accreditamento` e `visite`. Il comando verifica struttura e contenuto della versione candidata prima di renderla visibile. I dati correnti arrivano dai dataset QuickSight condivisi: un'ingestione SPICE completata aggiorna i valori mostrati senza ripubblicare il layout. I dataset e le relative origini file richiedono permessi di modifica separati. Lo script `quicksight/owner-permissions.mjs` centralizza le azioni assegnate ai nuovi asset. Gli script storici per `az-governance-bi-compact` riguardano la copia precedente, non le sei dashboard ora incorporate.

La mappa provinciale interattiva si trova nella Sintesi della dashboard Strutture e titoli. La sua configurazione è stata copiata nell'analisi dedicata; le modifiche successive vanno pubblicate con `publish-analysis.mjs --view strutture --publish`.

## Architettura e limiti

```text
Browser → frontend HTML/CSS/JS → server Node.js locale → AWS CLI/SSO
                                               └→ URL temporaneo → dashboard QuickSight privata
```

L'Embedding SDK cambia foglio dentro una dashboard; passando a un'altra voce del menu il server genera un nuovo URL per la dashboard corrispondente. I filtri tra fogli della stessa dashboard sono conservati secondo la loro configurazione QuickSight; le selezioni non passano automaticamente da una dashboard all'altra. Il tema QuickSight `az-governance-bi-theme` e il portale usano la palette `#03045E`, `#0077B6`, `#00B4D8`, `#90E0EF`, `#CAF0F8`. I file in `data/` sono esclusivamente la vecchia demo sintetica e non alimentano le dashboard correnti. `server.mjs` mantiene le API della vecchia pagina `/index.html` per consultazione.

I dataset CSV importati usano SPICE, quindi capacità e costi dipendono dalla configurazione dell'account AWS. La demo locale non comprende hosting HTTPS, autenticazione utenti finali o RLS. Le soglie SLA e le definizioni dei KPI devono essere validate con il cliente. Il visual Sankey nativo QuickSight non consente di colorare ogni flusso in base al nodo di arrivo; la colorazione richiesta richiederebbe un visual custom nel portale.

Eseguire `node --test` per i test locali. I file principali sono `server.mjs`, `web/app.js`, `web/quicksight-only.html`, `quicksight/split-six-pairs.mjs` e `quicksight/publish-analysis.mjs`.
