# Validazione su record reali — DB e7baadb5b97b

Record: 1584 · top-1 48% · top-5 77% (classe corretta tra le prime 5) · gruppo clinico corretto in top-1 63%.

Ogni record PhysioNet è passato al motore ibrido dell’app come se fosse un paziente (stesse misure, stessi battiti mediani).
Limiti: (1) i record hanno contribuito ai template (≈1/100 della mediana: stima leggermente ottimistica per la morfologia);
(2) le misure del residuo atriale (picco f-wave, P bloccate, DS del PR, battiti ectopici) esistono solo nell’app,
quindi qui le regole che le usano sono “non valutabili” (stima prudente per FA, flutter, BAV 2°/3°, BEV);
(3) MIT-BIH ha 2 derivazioni: i criteri che richiedono derivazioni mancanti non sono valutabili;
(4) STEMI = diagnosi di infarto PTB-XL in fase acuta (infarction_stadium “Stadium I”/“I-II”); le sedi si sovrappongono (ALMI, ILMI);
(5) i record PTB-XL possono avere più diagnosi contemporanee (es. STEMI + BBDX): la classe “sbagliata” in top-1 può essere comunque presente.

| Classe (template) | n | top-1 | top-3 | top-5 | stesso gruppo in top-1 | criteri necessari soddisfatti (valutabili) | top-1 per sola morfologia / regole / statistiche | confusa con (top-1) |
|---|---|---|---|---|---|---|---|---|
| AFIB | 108 | 66% | 84% | 85% | 71% | 87% (108) | 12% / 67% / 6% | LBBB (6), LAFB (6), RBBB (5) |
| AFLT | 76 | 11% | 32% | 62% | 61% | — (0) | 50% / 8% / 11% | STACH (21), AVB1 (8), WELLENS_B (7) |
| AVB1 | 100 | 39% | 83% | 86% | 65% | 87% (99) | 9% / 42% / 11% | LAFB (9), LBBB (9), LQT (8) |
| AVB2 | 15 | 0% | 7% | 27% | 40% | — (0) | 33% / 0% / 7% | AVB1 (3), RBBB (3), AFLT (3) |
| AVB3 | 15 | 0% | 20% | 20% | 47% | — (0) | 13% / 0% / 0% | AFIB (4), STEMI_INF (2), LQT (2) |
| BRUGADA | 34 | 59% | 88% | 91% | 59% | 26% (34) | 82% / 44% / 3% | NORM (6), RBBB (3), AVB1 (2) |
| LAFB | 100 | 50% | 80% | 82% | 76% | 83% (100) | 70% / 36% / 11% | RBBB (11), AVB1 (11), SBRAD (5) |
| LBBB | 104 | 88% | 95% | 98% | 92% | 100% (104) | 87% / 51% / 36% | RBBB (3), AFIB (3), LVH (2) |
| LQT | 100 | 49% | 69% | 71% | 49% | 71% (100) | 44% / 46% / 3% | NORM (30), LAFB (7), STACH (5) |
| LVH | 100 | 9% | 41% | 64% | 9% | — (0) | 52% / 7% / 31% | NORM (18), AVB1 (14), STEMI_ANT (9) |
| NORM | 100 | 86% | 99% | 100% | 86% | — (0) | 78% / 83% / 18% | SBRAD (6), AVB1 (4), STEMI_ANT (2) |
| PVC | 27 | 85% | 100% | 100% | 89% | 100% (27) | 7% / 89% / 96% | RBBB (2), SVT (1), BRUGADA_1 (1) |
| RBBB | 106 | 66% | 71% | 71% | 75% | 72% (106) | 75% / 59% / 11% | NORM (6), WELLENS_B (6), AVB1 (5) |
| SBRAD | 100 | 72% | 94% | 96% | 73% | 97% (100) | 57% / 74% / 13% | NORM (9), AVB1 (8), LAFB (3) |
| STACH | 100 | 80% | 94% | 96% | 84% | 98% (100) | 32% / 81% / 11% | LQT (6), LAFB (4), LBBB (2) |
| STEMI_ANT | 99 | 29% | 67% | 72% | 45% | — (0) | 36% / 16% / 17% | AVB1 (15), STEMI_INF (13), LBBB (11) |
| STEMI_INF | 65 | 38% | 55% | 68% | 54% | — (0) | 11% / 37% / 18% | STEMI_ANT (7), RBBB (6), AVB1 (6) |
| STEMI_LAT | 46 | 7% | 17% | 41% | 61% | — (0) | 30% / 7% / 15% | STEMI_INF (13), STEMI_ANT (12), AVB1 (4) |
| STEMI_POST | 63 | 5% | 37% | 71% | 35% | — (0) | 43% / 0% / 17% | NORM (11), LQT (8), STEMI_INF (8) |
| SVT | 48 | 29% | 46% | 48% | 75% | 52% (48) | 40% / 25% / 6% | STACH (12), AFLT (7), LAFB (3) |
| VT | 8 | 63% | 63% | 88% | 75% | 100% (8) | 38% / 13% / 50% | AFIB (1), RBBB (1), AVB1 (1) |
| WPW | 70 | 17% | 54% | 59% | 47% | 61% (69) | 47% / 6% / 7% | NORM (16), LBBB (10), STEMI_INF (5) |
