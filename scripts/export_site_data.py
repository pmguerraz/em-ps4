"""
Export the data and regression results used by the PS4 website.

Python port of R/2_data_cleaning.R, R/3_replication.R and R/5_extension.R
from the PS3 replication package. It rebuilds the 458-observation sample,
re-estimates Table 1 (models 1-4) for a grid of choices the website lets
visitors switch between, and writes everything to data/site_data.js.

The raw data (2018_data.dta, 2019_data.dta) live in the PS3 repository.
Usage (from the root of this repository, with PS3-Replication cloned next to it):
    python scripts/export_site_data.py ../PS3-Replication/data/raw data/site_data.js
"""

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pyfixest as pf

RAW = Path(sys.argv[1] if len(sys.argv) > 1 else "../PS3-Replication/data/raw")
OUT = Path(sys.argv[2] if len(sys.argv) > 2 else "data/site_data.js")


def winsor_upper(x, p=0.01):
    """Same rule as winsor_upper() in R/2_data_cleaning.R."""
    obs = np.sort(x.dropna().to_numpy())
    n = len(obs)
    cutoff = obs[n - int(np.floor(n * p)) - 1]
    return x.clip(upper=cutoff)


# --------------------------------------------------------------------------
# 1. Data cleaning (mirrors R/2_data_cleaning.R)
# --------------------------------------------------------------------------
d18 = pd.read_stata(RAW / "2018_data.dta", convert_categoricals=False)
d19 = pd.read_stata(RAW / "2019_data.dta", convert_categoricals=False)
panel = pd.concat([d18, d19], ignore_index=True).sort_values(["survey_id", "year"])

g = panel.groupby("survey_id")
panel["existence_total"] = g["year"].transform("size")
panel = panel[panel["existence_total"] == 2].copy()
g = panel.groupby("survey_id")
panel["surveyed_both"] = g["surveyed"].transform(lambda s: s.fillna(0).sum()) == 2
panel["delivered_both"] = g["delivered_garment"].transform(lambda s: s.fillna(0).sum()) == 2
panel["missing_var"] = panel["final_price_timing"].isna() | panel["z_w01_p_liq_c"].isna()
panel["missing_total"] = panel.groupby("survey_id")["missing_var"].transform("sum")
panel["final_sample"] = panel["surveyed_both"] & panel["delivered_both"] & (panel["missing_total"] == 0)

panel["price_others"] = np.where(panel["year"] == 2018, panel["pr_a"], panel["pr_others"])
panel.loc[panel["price_others"] < 0, "price_others"] = np.nan
panel["binary_wage_earners_ratio"] = (
    panel["wage_earners_ratio"].isna() | (panel["wage_earners_ratio"] > 0)
).astype(int)
panel["w01_profits_next_week"] = winsor_upper(panel["profits_next_week"])
panel["w01_total_expenses_last7"] = winsor_upper(panel["total_expenses_last7"])

control_vars = [
    "garment_primary_inc", "objective_bread_winner", "w01_hh_inc_c",
    "orders_last7days", "w01_mckenzie_profits", "orders_possible7days",
    "w01_profits_next_week", "w01_total_expenses_last7", "price_others",
]
for v in control_vars:
    m = panel.loc[panel["final_sample"], v].mean()
    panel[v + "_missing"] = panel[v].isna().astype(int)
    panel[v] = panel[v].fillna(m)

df = panel[panel["final_sample"]].copy()
df["is_year_2019"] = (df["year"] == 2019).astype(int)
df["survey_id"] = df["survey_id"].astype(str)
assert len(df) == 458 and df["survey_id"].nunique() == 229

# Alternative liquidity measures (mirrors R/5_extension.R)
df["liq_w05"] = winsor_upper(df["p_liq_c"], 0.05)
for name, col in [("z_raw", "p_liq_c"), ("z_w05", "liq_w05")]:
    df[name] = (df[col] - df[col].mean()) / df[col].std()
df["z_w01"] = df["z_w01_p_liq_c"]  # authors' own z-score (paper's choice)

med18 = df.loc[df["year"] == 2018, "p_liq_c"].median()
init = df[df["year"] == 2018].set_index("survey_id")["p_liq_c"]
df["low_liquidity"] = (df["survey_id"].map(init) <= med18).astype(int)

# --------------------------------------------------------------------------
# 2. Regressions (mirrors R/3_replication.R)
# --------------------------------------------------------------------------
survey = "day1 + student_present + is_year_2019"
tv = (
    "garment_primary_inc + objective_bread_winner + binary_wage_earners_ratio + "
    "w01_hh_inc_c + objective_bread_winner_missing + w01_hh_inc_c_missing + "
    "orders_last7days + w01_mckenzie_profits + orders_last7days_missing + "
    "w01_mckenzie_profits_missing + orders_possible7days + w01_profits_next_week + "
    "orders_possible7days_missing + w01_total_expenses_last7 + "
    "w01_total_expenses_last7_missing + price_others + price_others_missing + "
    "grading_quality"
)
specs = {
    1: "{y} ~ {x}",
    2: "{y} ~ {x} + " + survey,
    3: "{y} ~ {x} + " + survey + " | survey_id",
    4: "{y} ~ {x} + " + survey + " + " + tv + " | survey_id",
}
outcomes = {
    "final": "final_price_timing",
    "first": "first_price_timing",
    "rounds": "num_rounds_total",
}
liq_measures = {"w0": "z_raw", "w1": "z_w01", "w5": "z_w05"}
samples = {"all": None, "low": 1, "high": 0}

results = {}
for okey, y in outcomes.items():
    for lkey, x in liq_measures.items():
        for skey, flag in samples.items():
            data = df if flag is None else df[df["low_liquidity"] == flag]
            rows = []
            for k, f in specs.items():
                fit = pf.feols(f.format(y=y, x=x), data=data, vcov={"CRV1": "survey_id"})
                t = fit.tidy().loc[x]
                rows.append({
                    "b": round(float(t["Estimate"]), 4),
                    "se": round(float(t["Std. Error"]), 4),
                    "p": round(float(t["Pr(>|t|)"]), 4),
                    "n": int(fit._N),
                })
            results[f"{okey}|{lkey}|{skey}"] = {
                "rows": rows,
                "mean_y": round(float(data[y].mean()), 3),
                "firms": int(data["survey_id"].nunique()),
            }

# Log specification from the PS3 extension (model 4 controls)
df["log_liq"] = np.log1p(df["w01_p_liq_c"])
fit_log = pf.feols(specs[4].format(y="final_price_timing", x="log_liq"), data=df,
                   vcov={"CRV1": "survey_id"})
t = fit_log.tidy().loc["log_liq"]
log_result = {"b": round(float(t["Estimate"]), 4), "se": round(float(t["Std. Error"]), 4),
              "p": round(float(t["Pr(>|t|)"]), 4)}

# --------------------------------------------------------------------------
# 3. Experiment (2019 bargaining game) - used for the experiment chart only
# --------------------------------------------------------------------------
exp = df[df["year"] == 2019].copy()
exp_out = {}
for day, sub in [("all", exp), ("day1", exp[exp["day1"] == 1]), ("day2", exp[exp["day1"] == 0])]:
    cell = {}
    for arm, val in [("high", 1), ("low", 0)]:
        s = sub.loc[sub["actual_endow_25"] == val, "final_price_bg"].dropna()
        cell[arm] = {"mean": round(float(s.mean()), 2),
                     "se": round(float(s.std() / np.sqrt(len(s))), 3), "n": int(len(s))}
    exp_out[day] = cell

# --------------------------------------------------------------------------
# 4. Micro data for the scatter chart (anonymised firm index, no survey IDs)
# --------------------------------------------------------------------------
ids = {sid: i + 1 for i, sid in enumerate(sorted(df["survey_id"].unique()))}
points = [
    [ids[r.survey_id], int(r.year), round(float(r.p_liq_c), 2),
     round(float(r.w01_p_liq_c), 2), round(float(r.liq_w05), 2),
     round(float(r.final_price_timing), 2), int(r.low_liquidity)]
    for r in df.itertuples()
]

payload = {
    "points_columns": ["firm", "year", "liq_raw", "liq_w01", "liq_w05",
                       "final_price", "low_initial_liquidity"],
    "points": points,
    "regressions": results,
    "log_spec": log_result,
    "experiment": exp_out,
    "summary": {
        "n_obs": int(len(df)),
        "n_firms": int(df["survey_id"].nunique()),
        "mean_final_price": round(float(df["final_price_timing"].mean()), 2),
        "mean_first_price": round(float(df["first_price_timing"].mean()), 2),
        "mean_liquidity": round(float(df["p_liq_c"].mean()), 1),
        "median_liquidity_2018": round(float(med18), 1),
        "sd_liquidity_w01": round(float(df["w01_p_liq_c"].std()), 1),
    },
}
OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text("window.SITE_DATA = " + json.dumps(payload, separators=(",", ":")) + ";\n")
print("Wrote", OUT)
