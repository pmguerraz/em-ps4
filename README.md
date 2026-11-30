# Gotta Have Money to Make Money? (Interactive Website)

Problem Set 4, Empirical Methods, University of Zurich, HS 2026

**Live site:** https://pmguerraz.github.io/em-ps4/

An interactive, non-technical guide to Hardy, Kagy and Song (2022), "Gotta Have
Money to Make Money? Bargaining Behavior and Financial Need of
Microentrepreneurs", *American Economic Review: Insights* 4(1): 1–17
([doi.org/10.1257/aeri.20200723](https://doi.org/10.1257/aeri.20200723)).

- Our PS3 replication package (R code, raw data, report):
  https://github.com/Brett-Pitt/PS3-Replication
- Original authors' replication package:
  [openICPSR E136721V1](https://doi.org/10.3886/E136721V1)

## Folder structure

| File | What it does |
|---|---|
| `index.html` | Page content: summary box, sections, exam-style questions |
| `style.css` | Layout and colours (light and dark mode) |
| `app.js` | The four interactive charts and the regression table (plain JavaScript + SVG, no libraries) |
| `data/site_data.js` | Data and regression results the page reads |
| `scripts/export_site_data.py` | Rebuilds `data/site_data.js` from the raw data |
| `.nojekyll` | Tells GitHub Pages to serve the files as they are |

## How the data file is produced

`scripts/export_site_data.py` is a Python port of `R/2_data_cleaning.R`,
`R/3_replication.R` and `R/5_extension.R` from our PS3 repository. It rebuilds
the 458-observation sample and re-estimates Table 1 (columns 1–4, firm-clustered
standard errors) for every combination of outcome, winsorization and subsample
that the website lets visitors choose. With the default settings the estimates
match Table 1 of the paper to three decimals.

The raw data (`2018_data.dta`, `2019_data.dta`) are not duplicated here; they are
in `data/raw/` of the PS3 repository. To rebuild (Python 3.10+):

```bash
git clone https://github.com/Brett-Pitt/PS3-Replication
git clone https://github.com/pmguerraz/em-ps4
cd em-ps4
pip install pandas numpy pyreadstat pyfixest
python scripts/export_site_data.py ../PS3-Replication/data/raw data/site_data.js
```

## Viewing and hosting

- Locally: open `index.html` in a browser (no server or build step needed).
- Online: GitHub Pages, Settings → Pages → Deploy from a branch → `main`, folder `/ (root)`.
