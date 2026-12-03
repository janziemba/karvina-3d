# Karviná 3D

Trojrozměrný model města Karviná v prohlížeči, postavený z otevřených dat. Dá se nad ním volně létat, chodit po ulicích,
řídit auto nebo malé letadlo. Město žije: auta jezdí podle dopravních pravidel, autobusy a vlaky podle skutečných
jízdních řádů, lidé chodí po chodnících, střídá se den a noc, počasí i roční období.

*A browser 3D model of the town of Karviná (Czechia) built from open data with Three.js: free flight, walking, driving,
simulated traffic, public transport running to real timetables, day and night, weather and seasons. The interface is in
Czech.*

## Spuštění

Stačí Python 3, nic se neinstaluje:

```
python3 site/serve.py
```

a v prohlížeči otevřít <http://localhost:8765/>. Server kromě souborů předává i živé polohy autobusů a vlaků z veřejné
mapy ODIS (nejvýš jeden dotaz za 10 sekund, jen pro okolí Karviné a jen když je stránka otevřená). Bez živých poloh
stačí jakýkoli statický server nad složkou `site/`.

## Ovládání

| Režim | Klávesy |
|---|---|
| Volný let | tažením se rozhlížíte, `W` `A` `S` `D` let, `Shift` rychleji |
| Chůze | `W` `A` `S` `D`, `Shift` běh, kolečkem odstup kamery |
| Jízda autem | `W` plyn, `S` brzda a zpátečka, `A` `D` volant, mezerník ruční brzda, `R` vrátit auto na ulici |
| Letadlo | `S` / `↓` nahoru, `W` / `↑` dolů, `A` `D` náklon, `E` `Q` plyn, mezerník brzdy, `R` nový start |

Úplná nápověda je v aplikaci pod klávesou `H`.

## Co je kde

| Cesta | Obsah |
|---|---|
| `site/` | hotová aplikace: `index.html`, kód v `js/`, data v `data/`, letecké snímky v `ortho/`, textury v `tex/`, modely v `models/` |
| `site/js/sim.js` | simulace dopravy a chodců (běží i samostatně v Node.js, bez grafiky) |
| `site/js/vendor/` | Three.js r170 a earcut |
| `site/real.html` | volitelné srovnání s Google Photorealistic 3D Tiles (potřebuje vlastní klíč, viz níže) |
| `*.py` v kořeni | skripty, které z otevřených dat vyrobily obsah `site/data`, `site/tex` a `site/ortho` |
| `raw/` | výřezy z OpenStreetMap (Overpass), ze kterých skripty vycházejí |
| `photo/`, `panel_src/` | podklady z Wikimedia Commons pro fotografie fasád |
| `tools/` | pomocné stránky (prohlížeč modelů, export do glTF) |

## Srovnání s Google (volitelné)

Stránka `site/real.html` ukazuje vedle modelu skutečnou Karvinou z Google Maps Platform. Potřebuje vlastní klíč:
zkopírujte `site/config.example.js` jako `site/config.js` a klíč do něj vložte. Soubor `config.js` je v `.gitignore`
a do repozitáře nepatří. Z map Google se do modelu nic nepřebírá.

## Zdroje dat a licence

Model stojí na otevřených datech. Při dalším šíření je potřeba zachovat uvedení zdrojů a licence:

- **Mapová data** (ulice, budovy, plochy, vybavení ulic): © přispěvatelé [OpenStreetMap](https://www.openstreetmap.org/copyright),
  licence ODbL. Odvozené databáze v `raw/` a `site/data/` se šíří pod stejnou licencí.
- **Letecké snímky** (Ortofoto ČR), **terén** (DMR 5G), **model povrchu** (DMP), **půdorysy budov** (katastr, INSPIRE
  Buildings) a **hranice** (RÚIAN): © [ČÚZK](https://geoportal.cuzk.cz), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- **Jízdní řády** autobusů a vlaků: celostátní informační systém CIS JŘ, jako GTFS z
  [jizdni-rady-czech-republic](https://github.com/tangero/jizdni-rady-czech-republic), CC BY 4.0.
- **Fotografie fasád**: Wikimedia Commons, licence CC BY-SA 3.0 a 4.0. Autoři a odkazy jsou u každého snímku
  v `site/data/photos.json` a `site/tex/panel/index.json`; upravené výřezy se šíří pod licencí originálu.
- **Textury povrchů**: [ambientCG](https://ambientcg.com) a [Poly Haven](https://polyhaven.com), CC0.
- **Obrázky stromů**: [Streets GL](https://github.com/StrandedKitty/streets-gl), licence MIT.
- **Knihovny**: [Three.js](https://threejs.org) (MIT), [earcut](https://github.com/mapbox/earcut) (ISC).
- **Živé polohy vozidel**: veřejná mapa ODIS; nejsou součástí repozitáře, čtou se až za běhu.

Úplné znění s podrobnostmi je v aplikaci (tlačítko s otazníkem, oddíl o zdrojích).

Licence vlastního kódu zatím není určena.

## Jak model vznikl

Model i simulaci napsal Claude (Anthropic) podle zadání autora projektu, v řadě po sobě jdoucích úprav.
Budovy mají půdorysy z katastru a OSM a výšky a tvary střech z modelu povrchu ČÚZK; několik známých staveb
(radnice, zámek, kostely, stadion, koupaliště) je domodelovaných ručně podle leteckých snímků a fotografií z Commons.
Okna, stromy v lesích, lampy, popelnice a značky jsou generované.
