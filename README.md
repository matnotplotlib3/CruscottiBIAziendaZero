# Cruscotti BI · Azienda Zero

Demo di Business Intelligence per autorizzazione, accreditamento e governo delle strutture sociosanitarie del Veneto. Il portale locale incorpora **sei dashboard private Amazon QuickSight**; ogni grafico, KPI, mappa, tabella e filtro analitico della demo corrente è configurato in QuickSight. Il frontend gestisce navigazione, aspetto esterno e incorporamento, senza ricalcolare i dati. La [self-BI](https://github.com/LaifeReply/azero-selfbi) è un progetto separato.

## Cosa si vede

| Cruscotto | Contenuti principali |
| --- | --- |
| Control Tower | Procedimenti, tempi, fasi e rischio SLA |
| Strutture e titoli | Soggetti, sedi, unità di offerta, titoli e mappe territoriali |
| Trasporto e Soccorso | Parco mezzi, chilometraggio e provvedimenti collegati |
| Autorizzazione | Istruttorie, durate, sospensioni e avanzamento |
| Accreditamento | Richieste, rinnovi, pareri e stati |
| Visite e valutatori | Pianificazione, capacità, non conformità e prescrizioni |

Ogni cruscotto ha tre fogli: **Sintesi** per il quadro generale, **Approfondimenti** per esplorare i fenomeni e **Registro** per le righe di dettaglio. Il menu laterale si può nascondere. I filtri temporali **Dal** e **Prima del** partono dall'anno corrente; “Prima del” è un estremo esclusivo. Gli altri filtri e le interazioni tra grafici sono di QuickSight. Il pulsante **Reimposta** del portale ripristina filtri e selezioni tramite l'Embedding SDK. Alcune anagrafiche mostrano una fotografia corrente e non hanno una data evento da filtrare.

In **Strutture e titoli**, la mappa di sinistra colora le province in base al numero di sedi: selezionando una provincia compaiono le sedi di quell'area. La mappa di destra distingue i punti per ULSS. Anche queste mappe sono visual QuickSight modificabili nell'analisi. La scrivania personale non rientra nei sei cruscotti BI.

## Avvio locale

Servono **Node.js 20+**, **AWS CLI v2**, un profilo AWS SSO con accesso all'account e un utente QuickSight autorizzato alle dashboard. Non serve installare pacchetti npm: il frontend e l'SDK usato dalla demo sono già nel repository.

1. Dalla cartella del repository, copiare `config.example.json` in `config.local.json`. Compilare `accountId`, `userArn`, `awsProfile`, `awsCliPath` e gli ID delle sei voci in `dashboards`, `analyses` e `sheets`. `config.local.json` è escluso da Git. Se il profilo SSO non esiste ancora, configurarlo con `aws configure sso`.
2. Accedere ad AWS e avviare il server:

```powershell
aws sso login --profile "AU/AC"   # usare il profilo indicato in config.local.json
node server.mjs
```

3. Aprire [http://localhost:4173](http://localhost:4173). Il server ascolta solo sul PC locale; per mostrare la demo da remoto occorre condividere lo schermo.

Il server resta attivo finché la finestra PowerShell è aperta. Per fermarlo premere `Ctrl+C`; se la finestra viene chiusa, rilanciare `node server.mjs`. Quando scade la sessione AWS, eseguire di nuovo `aws sso login --profile "AU/AC"` e aggiornare la pagina: il server può restare acceso. Dopo una modifica a `config.local.json`, invece, riavviarlo. Se `node` non viene riconosciuto dopo l'installazione, aprire una nuova finestra PowerShell.

## Come funziona

```text
13 viste CSV → dataset QuickSight in SPICE → 6 Analyses modificabili
                                           → 6 Dashboard pubblicate
Browser → frontend locale → server Node.js → AWS CLI/SSO → URL temporaneo QuickSight
        ↳ Embedding SDK mostra la dashboard privata e cambia foglio
```

Le dashboard leggono i dataset QuickSight, non i CSV in `data/`: quella cartella alimenta soltanto la vecchia pagina `/index.html`, conservata come archivio. I 13 CSV della demo corrente sono fuori dal repository, in `../outputs/bi_real_plus_mock_compact_20261202/`; alcune viste territoriali derivate sono dataset QuickSight aggiuntivi. I dati mescolano estratti di origine reale e integrazioni sintetiche, riconoscibili dai campi `origine_dato`, `flag_sintetico` e `campi_sintetici`. La data del pacchetto mostrata nel portale proviene da `compactUpdatedAt` in `config.local.json` e va aggiornata quando si carica un nuovo pacchetto.

Il backend locale chiede a QuickSight un URL temporaneo per l'utente registrato in `userArn`; passando a un altro cruscotto ne richiede uno nuovo. I filtri tra dashboard diverse non si trasferiscono automaticamente. Questa demo non implementa login degli utenti finali, RLS o hosting di produzione; capacità e costi SPICE dipendono dall'account AWS.

## Modificare dati e dashboard

**Dati:** caricare i CSV aggiornati nei dataset QuickSight esistenti, mantenendo lo schema, e attendere che l'ingestione SPICE risulti `COMPLETED`. I valori si aggiornano senza ripubblicare il layout. Se cambiano colonne o tipi, verificare prima trasformazioni, campi calcolati e visual nelle analisi.

**Grafici e layout:** aprire **Analyses** in QuickSight e modificare l'analisi del cruscotto interessato. Salvare l'analisi, poi pubblicarla sulla dashboard omonima dall'interfaccia oppure con questi comandi:

```powershell
node quicksight/publish-analysis.mjs --view strutture
node quicksight/publish-analysis.mjs --view strutture --publish
```

Le altre voci sono `control-tower`, `mezzi`, `autorizzazione`, `accreditamento` e `visite`. Il primo comando confronta analisi e dashboard; il secondo pubblica e verifica la nuova versione. Cambiare il CSS in `web/` modifica la cornice del portale, mentre l'aspetto interno dei grafici si cambia nell'analisi e nel tema QuickSight.

## File utili

| Percorso | Funzione |
| --- | --- |
| `server.mjs` | Server locale e generazione degli URL di incorporamento |
| `web/app.js`, `web/quicksight-only.css` | Navigazione e aspetto esterno del portale |
| `config.example.json` | Modello della configurazione locale |
| `quicksight/publish-analysis.mjs` | Pubblicazione verificata da Analysis a Dashboard |
| `quicksight/snapshot-compact-schemas.mjs` | Audit dello schema delle viste compatte |

Per eseguire i test locali: `node --test`.
