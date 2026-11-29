# Validazione su record reali — DB 98818421cf26

Record: 4232 · top-1 49% · top-5 78% (classe corretta tra le prime 5) · gruppo clinico corretto in top-1 63%.

Ogni record PhysioNet è passato al motore ibrido dell’app come se fosse un paziente (stesse misure, stessi battiti mediani).
Limiti: (1) i record hanno contribuito ai template (≈1/100 della mediana: stima leggermente ottimistica per la morfologia);
(2) le misure del residuo atriale (periodicità e spettro delle onde F, P bloccate, DS del PR) sono calcolate come nell’app;
la quota di battiti ectopici (BEV) è invece presa dalle annotazioni della sorgente;
(3) MIT-BIH ha 2 derivazioni: i criteri che richiedono derivazioni mancanti non sono valutabili;
(4) STEMI = diagnosi di infarto PTB-XL in fase acuta (infarction_stadium “Stadium I”/“I-II”); le sedi si sovrappongono (ALMI, ILMI);
(5) i record PTB-XL possono avere più diagnosi contemporanee (es. STEMI + BBDX): la classe “sbagliata” in top-1 può essere comunque presente.

| Classe (template) | n | top-1 | top-3 | top-5 | stesso gruppo in top-1 | criteri necessari soddisfatti (valutabili) | top-1 per sola morfologia / regole / statistiche | confusa con (top-1) |
|---|---|---|---|---|---|---|---|---|
| AFIB | 308 | 54% | 82% | 85% | 71% | 87% (308) | 7% / 43% / 4% | AFLT (36), LAFB (19), RBBB (16) |
| AFLT | 300 | 36% | 50% | 55% | 65% | 55% (296) | 18% / 25% / 3% | AFIB (38), STACH (30), RBBB (17) |
| AVB1 | 300 | 48% | 83% | 86% | 66% | 91% (293) | 8% / 47% / 6% | LQT (46), LBBB (29), RBBB (19) |
| AVB2 | 75 | 9% | 20% | 23% | 40% | 32% (73) | 11% / 7% / 11% | AFIB (18), RBBB (8), AVB1 (8) |
| AVB3 | 54 | 26% | 37% | 46% | 63% | 50% (54) | 4% / 22% / 6% | LBBB (9), LQT (8), AFIB (6) |
| BRUGADA | 34 | 56% | 88% | 91% | 56% | 26% (34) | 76% / 32% / 3% | NORM (6), RBBB (4), AVB1 (1) |
| LAFB | 300 | 37% | 80% | 85% | 62% | 85% (300) | 72% / 26% / 9% | AVB1 (34), NORM (32), RBBB (29) |
| LBBB | 304 | 89% | 97% | 99% | 95% | 99% (304) | 88% / 37% / 38% | AVB1 (15), AFIB (5), HYPERK (2) |
| LQT | 300 | 64% | 65% | 67% | 64% | 76% (300) | 24% / 74% / 1% | NORM (33), STACH (12), AVB1 (12) |
| LVH | 300 | 8% | 48% | 80% | 8% | — (0) | 41% / 7% / 23% | AVB1 (53), NORM (50), AFIB (35) |
| NORM | 300 | 75% | 100% | 100% | 75% | — (0) | 65% / 74% / 9% | AVB1 (35), SBRAD (24), AFLT (5) |
| PVC | 27 | 85% | 100% | 100% | 85% | 100% (27) | 7% / 89% / 96% | RBBB (2), AVB3 (1), BRUGADA_1 (1) |
| RBBB | 306 | 63% | 72% | 74% | 77% | 74% (306) | 77% / 42% / 11% | AVB1 (17), NORM (16), LAFB (15) |
| SBRAD | 300 | 61% | 91% | 92% | 62% | 94% (300) | 44% / 56% / 4% | AVB1 (44), NORM (23), LQT (18) |
| STACH | 300 | 68% | 86% | 87% | 79% | 98% (300) | 37% / 65% / 2% | AFLT (29), LQT (23), LBBB (8) |
| STEMI_ANT | 99 | 22% | 67% | 74% | 37% | — (0) | 34% / 9% / 16% | AVB1 (18), STEMI_INF (12), LBBB (11) |
| STEMI_INF | 65 | 29% | 54% | 77% | 40% | — (0) | 11% / 28% / 17% | LQT (9), STEMI_ANT (6), RBBB (5) |
| STEMI_LAT | 46 | 7% | 15% | 46% | 59% | — (0) | 30% / 7% / 15% | STEMI_INF (12), STEMI_ANT (12), AVB1 (5) |
| STEMI_POST | 63 | 3% | 43% | 76% | 24% | — (0) | 40% / 0% / 8% | NORM (13), LQT (11), LAFB (5) |
| SVT | 300 | 32% | 50% | 54% | 71% | 58% (300) | 51% / 30% / 21% | STACH (58), AFLT (35), VT (15) |
| VT | 8 | 63% | 63% | 88% | 75% | 100% (8) | 38% / 0% / 50% | AFIB (1), RBBB (1), AVB1 (1) |
| WPW | 143 | 14% | 49% | 55% | 37% | 56% (138) | 38% / 4% / 21% | NORM (23), SBRAD (17), LBBB (15) |
