# ECG-Match Offline

PWA **100% offline** per iPhone/iPad che confronta in modo **deterministico** (zero AI/ML a runtime) un tracciato ECG acquisito da fotocamera, foto o PDF con un database di riferimento costruito da dataset clinici **reali** di PhysioNet.

> ⚠️ Strumento di supporto personale. Non è un dispositivo medico e non sostituisce il giudizio clinico.

**App:** https://bizio11.github.io/ecg-match-offline/ (aprire in Safari → Condividi → *Aggiungi alla schermata Home*).

```
ECG/
├── db-builder/            Fase 1 – pipeline Python (PhysioNet → ecg_db.json.gz)
│   ├── build_db.py        entry point
│   ├── ecgdb/dsp.py       filtri, Pan-Tompkins, battito mediano   (= app/src/lib/dsp/*.ts)
│   ├── ecgdb/delineate.py delineazione PR/QRS/QT/ST              (= app/src/lib/dsp/delineate.ts)
│   ├── ecgdb/atrial.py    residuo atriale: onde F, treno P        (= app/src/lib/dsp/atrial.ts)
│   ├── ecgdb/classes.py   classi diagnostiche ↔ codici SCP / annotazioni MIT-BIH / Brugada-HUCA
│   ├── ecgdb/criteria.py  criteri clinici deterministici (DSL)
│   ├── ecgdb/sources.py   download (wfdb) e lettura dei dataset
│   └── tests/             pytest
└── app/                   Fasi 2-5 – Vite + React + TS + Tailwind + vite-plugin-pwa
    ├── public/data/       ← qui build_db.py scrive ecg_db.json.gz + ecg_db.meta.json
    ├── src/lib/dsp        filtri, Pan-Tompkins, battito mediano, delineazione, attività atriale
    ├── src/lib/image      omografia, rimozione ombre, rimozione griglia (CIELAB), calibrazione, Viterbi
    ├── src/lib/match      DTW Sakoe-Chiba, Pearson, motore a regole a 3 valori, motore ibrido
    ├── src/workers        image.worker (OpenCV.js locale) e analysis.worker
    ├── src/ui             fotocamera guidata, PDF, wizard, risultati, overlay+calibro, archivio
    ├── scripts/           icone, copia OpenCV.js, controllo dimensione precache
    └── tests/             vitest (Pan-Tompkins, DTW, immagine sintetica con griglia e ombre, regole)
```

---

## 1. Costruire il database (una sola volta, richiede internet)

Requisiti: Python ≥ 3.10 (su Windows: `winget install Python.Python.3.12`). Il download da PhysioNet è di circa **1–1,5 GB** con le impostazioni predefinite (fino a 300 record per classe) e richiede 20–60 minuti; la prima volta legge anche i 45.152 header del database ecg-arrhythmia per costruirne l'indice delle diagnosi.

**Windows (PowerShell)**
```powershell
cd db-builder
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python -m pytest tests -q
python build_db.py
```

**macOS / Linux**
```bash
cd db-builder
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python -m pytest tests -q
python build_db.py
```

Opzioni utili:

| opzione | effetto |
|---|---|
| `--max-per-class 500` | più record per classe (predefinito 300; template più stabili, download più grande) |
| `--ptbxl-dir D:\ptb-xl-1.0.3` | usa una copia locale di PTB-XL (zip ufficiale) invece di scaricare i singoli record |
| `--strict-rhythm-likelihood` | richiede `likelihood==100` anche per le dichiarazioni di ritmo (vedi note) |
| `--skip-mitdb`, `--skip-brugada`, `--skip-arrhythmia` | esclude una sorgente |
| `--workers 8` | processi paralleli per l'elaborazione |

Il download è ripristinabile (i file già presenti in `db-builder/cache/` non vengono riscaricati) e il risultato è **deterministico**: stessi dati → stesso file, stesso hash di versione.

Output in `app/public/data/`:
- `ecg_db.json.gz` – template per derivazione (mediana, 25°/75° percentile in µV, versione Z-normalizzata), statistiche dei parametri per classe, criteri clinici;
- `ecg_db.meta.json` – versione, data, copertura per classe (record, fonti, derivazioni).

### Sorgenti e mappatura

| Classe | Template reali da | Note |
|---|---|---|
| Normale, tachi/bradicardia sinusale | PTB-XL `NORM`(+`SR`), `STACH`, `SBRAD` | |
| STEMI anteriore / inferiore / laterale | PTB-XL `ASMI`,`AMI`,`ALMI` / `IMI`,`ILMI`,`IPMI`,`IPLMI` / `LMI`,`ALMI`,`ILMI` **in fase acuta** (`infarction_stadium` = *Stadium I* / *I-II*) | non i codici SCP `INJ*`: sono lesioni subendocardiche (nel PTB-XL mostrano T negative e nessun sopraslivellamento in più dei normali); i record acuti scelti hanno STE ≥ 2 derivazioni contigue nell'85% (anteriore) |
| IMA posteriore | PTB-XL `PMI`,`IPMI`,`IPLMI` (qualsiasi fase) | i posteriori in fase acuta sono solo 5 |
| BBS, BBDX, EAS | PTB-XL `CLBBB`,`CRBBB`,`LAFB` + battiti `L`/`R` di MIT-BIH | |
| BAV 1°/2°/3° | PTB-XL `1AVB`,`2AVB`,`3AVB` + ritmo `(BII` MIT-BIH | |
| FA, Flutter, TPSV | PTB-XL `AFIB`,`AFLT`,`PSVT`,`SVTAC` + ritmi `(AFIB`,`(AFL`,`(SVTA` MIT-BIH | |
| TV, extrasistoli ventricolari | MIT-BIH ritmo `(VT`, battiti `V` | MIT-BIH ha 2 derivazioni (MLII≈II, V1/V2/V4/V5) |
| QT lungo, WPW, IVS | PTB-XL `LNGQT`, `WPW`, `LVH` | |
| Brugada tipo 1 / 2 | Brugada-HUCA 2.0.0 (`brugada>0`, `basal_pattern>0`) | dataset non sottotipizzato: tipo 1 vs 2 distinto dai criteri |
| Rinforzo classi rare: flutter, TPSV, BAV 2°/3°, WPW, QT lungo | ecg-arrhythmia (Chapman-Shaoxing/Ningbo): codici SNOMED-CT `AF`(flutter), `SVT`,`AT`,`AVNRT`,`AVRT` / `2AVB`,`2AVB1`,`2AVB2` / `3AVB` / `WPW`,`VPE` / `QTIE` | usato **dopo** PTB-XL e MIT-BIH per arrivare a `--max-per-class`; diagnosi di un medico riviste da un secondo medico; esclusi i record con FA/flutter concomitanti (e BBS/BBDX per il QT lungo) |
| Wellens A/B, De Winter, Sgarbossa/Smith, iperkaliemia, pericardite | **nessun dataset pubblico annotato** | classi **solo-criteri**: valutate con criteri clinici deterministici, mai con forme d'onda sintetiche |

Note di trasparenza:
- PTB-XL registra le dichiarazioni di **ritmo** con `likelihood = 0` per costruzione; per queste il filtro `likelihood == 100` non è applicabile (si applica a tutte le dichiarazioni diagnostiche e di forma). `--strict-rhythm-likelihood` lo forza comunque.
- Alcune soglie sono adattate alla misura sul battito mediano filtrato 0,5–40 Hz e lo dichiarano nell'etichetta del criterio: Brugada J ≥ 1,5 mm (oltre al criterio di consenso ≥ 2 mm, come supporto), EAS con asse tra −30° e −90° come criterio necessario (−45° come supporto), WPW con PR corto **oppure** onda delta in ≥ 3 derivazioni, QT lungo con QTc **Fridericia** ≥ 450 ♂ / 460 ♀ (Bazett ≥ 470/480 e ≥ 500 come criteri aggiuntivi; escluso con QRS ≥ 120 ms, FA/flutter o FC ≥ 110), flutter con indice di periodicità delle onde F ≥ 0,6, BAV 3° con aggancio P–QRS < 0,8 e ritmo ventricolare regolare, BAV 2° con aggancio P–QRS < 0,8 non da FA/flutter (escluso con FC ≥ 130).
- Oltre a necessari, di supporto ed esclusioni esistono criteri **aggiuntivi** (es. QTc ≥ 500 ms): contano solo se presenti, così i marcatori di gravità non penalizzano i casi tipici. Ogni scelta è motivata nel codice (`ecgdb/criteria.py`) con la sensibilità/specificità misurata sui record reali.
- "Sgarbossa/BSSS" è implementato come Sgarbossa originale + Smith-modified (ST/S ≤ −0,25).

---

## 2. App: sviluppo, test, build

Requisiti: Node ≥ 20.

```powershell
cd app
npm install
npm test
npm run build
npm run preview
```

`npm run build` esegue type-check, build Vite, genera il Service Worker (Workbox) e verifica che la precache resti sotto 50 MB (oggi ≈ 16 MB + DB: OpenCV.js 13,3 MB, worker pdf.js 1,3 MB, app 0,8 MB). Se il DB non è stato costruito, la build lo segnala; l'app funziona comunque calcolando solo i parametri, e il DB può essere importato da *Info → Importa ecg_db.json.gz*.

**Verifica offline**: `npm run preview`, aprire l'app una volta, poi DevTools → Network → *Offline* (o fermare il server) e ricaricare: l'app, OpenCV.js, il worker di pdf.js e il database vengono serviti dalla precache.

Nessuna dipendenza esterna a runtime: OpenCV.js (`public/vendor/opencv.js`, copiato da `@techstark/opencv-js` a ogni build) e pdf.js (con il suo worker) sono locali e precachati.

> Windows con *Smart App Control*: se la build fallisce con `ERR_DLOPEN_FAILED … rollup.win32-x64-msvc.node`, il binario nativo di Rollup è bloccato dal sistema. `package.json` contiene già un override che usa `@rollup/wasm-node`.

---

## 3. Pubblicazione HTTPS e installazione su iPhone/iPad

Safari iOS abilita **fotocamera** e **Service Worker** solo su HTTPS.

**GitHub Pages (configurazione attuale, gratuita)** – il workflow `.github/workflows/pages.yml` a ogni push su `main` installa le dipendenze, esegue i test, compila e pubblica `app/dist` su https://bizio11.github.io/ecg-match-offline/. La build usa percorsi relativi, quindi funziona nella sottocartella del repository. Per aggiornare l'app basta:
```powershell
git push
```
Il sito è pubblico: contiene solo il codice e il database derivato da dati PhysioNet pubblici. I tracciati acquisiti e l'archivio dei casi restano **solo sul dispositivo** (IndexedDB) e non vengono mai inviati.

Alternative: **Cloudflare Pages** (`npx wrangler pages deploy dist --project-name <nome>`; l'accesso riservato con Cloudflare Access richiede l'attivazione di Zero Trust) oppure **Tailscale** (`npm run preview`, poi `tailscale serve --bg 4173`) per usarla solo sui propri dispositivi.

**Installazione**: aprire l'URL in **Safari** → *Condividi* → **Aggiungi alla schermata Home**. Al primo avvio l'app decomprime il database in IndexedDB e chiede l'archiviazione persistente; da quel momento funziona in modalità aereo.

---

## 4. Come funziona

**Acquisizione** – fotocamera posteriore alla massima risoluzione con guida A4/striscia, livella (giroscopio), torcia e blocco AF dove supportati; foto dal rullino; PDF renderizzato a 300 DPI (limitato a 4096 px per i limiti dei canvas iOS).

**Pulizia (Web Worker)**
1. Omografia sui 4 angoli (OpenCV `approxPolyDP` + maniglie con lente d'ingrandimento).
2. Rimozione ombre: chiusura morfologica per canale → sfondo → divisione.
3. Rimozione griglia in CIELAB: inchiostro = scuro **e** acromatico; griglie rosse, rosa, arancioni, blu o verdi vengono scartate per croma. Soglia manuale o adattiva per carta termica sbiadita.
4. Calibrazione: autocorrelazione delle proiezioni della maschera di griglia (passo 1 mm e 5 mm) + fallback a 2 tap; 25/50 mm/s, 5/10/20 mm/mV.
5. Estrazione: programmazione dinamica (Viterbi) sulle corse di inchiostro di ogni colonna, con costo sui salti verticali → segue la traccia continua e ignora scritte e artefatti; picchi R/S preservati; ricampionamento a 250 Hz in mV.

**Analisi (Web Worker, TypeScript puro)** – filtro 0,5–40 Hz a fase zero (preserva il tratto ST), Pan-Tompkins con soglie adattive/search-back/discriminazione onda T, SDNN/RMSSD, battito mediano allineato, delineazione (P, PR, QRS, J, ST a J+60/J+80, T, QT, QTc Bazett/Fridericia), analisi del residuo atriale (QRS-T sottratto battito per battito): indice di periodicità delle onde F (autocorrelazione al ciclo atriale 160–350 ms meno quella a mezzo ciclo, sulle derivazioni II/III/aVF/V1), **aggancio P–QRS** (somiglianza battito per battito dei 300 ms prima del QRS: 0,9–1 in ritmo sinusale anche con PR lungo, < 0,8 se le P non sono legate al QRS), picco spettrale, frequenza P, P bloccate.

**Confronto** – per ogni classe: morfologia (DTW con banda Sakoe-Chiba 10% su battiti Z-normalizzati + Pearson + frazione dentro l'inviluppo 25°–75°), criteri clinici a 3 valori (vero/falso/non valutabile se manca la derivazione) con criteri necessari ed esclusioni, e posizione dei parametri nella distribuzione reale della classe. Il punteggio finale mostra sempre il contributo di ciascuna componente e i parametri che lo determinano (es. *DTW 91% · ST J+60 V2 +0,24 mV · QRS 104 ms*).

Gli algoritmi di misura sono implementati **identici** in Python (`db-builder/ecgdb`) e TypeScript (`app/src/lib/dsp`), così le statistiche del database sono misurate esattamente come il tracciato del paziente. Se si modifica uno dei due, modificare anche l'altro.

## 5. Test

- `app`: `npm test` – Pan-Tompkins (45–160 bpm, rumore, deriva, T alte), filtri vs scipy, DTW (identità, simmetria, banda, shift), immagine sintetica con griglia rossa/blu e ombre (calibrazione ±3%, correlazione traccia > 0,95, ampiezza R ±12%), omografia, delineazione (ST, QRS largo, PR lungo), logica delle regole e motore.
- `db-builder`: `python -m pytest tests -q`.
- **Parità Python ↔ TypeScript**: `python tests/make_parity_fixture.py` (in `db-builder`) rigenera `app/tests/fixtures/parity.json`; `npm test` verifica che filtri, picchi R, battito mediano e tutte le misure (anche quelle atriali) coincidano a 1e-6.
- **Validazione sui record reali** (opt-in): dopo `build_db.py` (che salva le misure per record in `db-builder/cache/validation_records.json.gz`, non distribuito con l'app):
  ```powershell
  cd app
  $env:VALIDATE='1'; npx vitest run tests/validation.test.ts
  ```
  scrive `db-builder/validation_report.md`: per ogni classe top-1/3/5, sensibilità dei criteri necessari, accuratezza di ogni componente e confusioni. Risultato attuale (4.232 record): **top-1 49%, top-5 78%, gruppo clinico corretto in top-1 63%**. Buoni: BBS 89%, BEV 85%, normale 75%, tachicardia sinusale 68%, QT lungo 64%, BBDX 63%, bradicardia 61%, FA 54%. Medi: flutter 36%, TPSV 32% (spesso confuse con tachicardia sinusale/FA), BAV 3° 26% (top-5 46%), BAV 1° 48% (il PR sul battito mediano tende a essere sovrastimato, quindi BAV 1° compare spesso al primo posto per altri ritmi). Deboli: BAV 2° 9% (top-5 23%: nel blocco 2:1 e Mobitz II la P bloccata è anch'essa agganciata al QRS e non viene riconosciuta), IVS 8% (Sokolow/Cornell sul battito mediano filtrato risultano sotto soglia), STEMI laterale/posteriore (sedi sovrapposte), WPW 14% (top-5 55%). I record hanno contribuito ai template: la stima è leggermente ottimistica per la morfologia.

I segnali sintetici esistono **solo nei test** per avere una verità nota; non entrano mai nel database.

## 6. Dati, licenze e citazioni

Il database `app/public/data/ecg_db.json.gz` è un'**opera derivata** (template mediani, percentili e statistiche) dai seguenti dataset PhysioNet. Poiché include dati derivati da Brugada-HUCA (CC BY-SA 4.0), il database è distribuito con licenza **CC BY-SA 4.0** (https://creativecommons.org/licenses/by-sa/4.0/).

| Dataset | Licenza | Citazione |
|---|---|---|
| PTB-XL 1.0.3 | CC BY 4.0 | Wagner P., Strodthoff N., Bousseljot R., Samek W., Schaeffter T. *PTB-XL, a large publicly available electrocardiography dataset* (v1.0.3), PhysioNet, 2022; Wagner et al., *Scientific Data* 2020 |
| MIT-BIH Arrhythmia Database 1.0.0 | ODC-By 1.0 | Moody G., Mark R. *MIT-BIH Arrhythmia Database* (v1.0.0), PhysioNet, 2005, doi:10.13026/C2F305; Moody G.B., Mark R.G., *IEEE Eng Med Biol* 2001 |
| ecg-arrhythmia 1.0.0 (Chapman-Shaoxing/Ningbo) | CC BY 4.0 | Zheng J., Guo H., Chu H. *A large scale 12-lead electrocardiogram database for arrhythmia study* (v1.0.0), PhysioNet, 2022, doi:10.13026/wgex-er52; Zheng J. et al., *Scientific Data* 2020, doi:10.1038/s41597-020-0386-x |
| Brugada-HUCA 2.0.0 | CC BY-SA 4.0 | Costa Cortez N., Garcia Iglesias D. *Brugada-HUCA: 12-Lead ECG Recordings for the Study of Brugada Syndrome* (v2.0.0), PhysioNet, doi:10.13026/9gvk-m592 |

Piattaforma: Goldberger A. et al., *PhysioBank, PhysioToolkit, and PhysioNet*, Circulation 2000, e la citazione PhysioNet aggiornata indicata sulle pagine dei dataset.

I dati grezzi non sono inclusi nel repository: `build_db.py` li scarica da PhysioNet.

## 7. Licenza

- **Codice** (app, pipeline Python, script, test): licenza **MIT**, vedi [LICENSE](LICENSE). Copyright (c) 2026 bizio11. Il software è fornito "così com'è", senza garanzie di alcun tipo.
- **Database** `app/public/data/ecg_db.json.gz`: **CC BY-SA 4.0**, perché derivato dai dataset PhysioNet elencati sopra.
