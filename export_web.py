"""Export segmentation and recommender results as compact JSON files for web/data/."""
import json
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.cluster import AgglomerativeClustering, KMeans
from sklearn.decomposition import PCA
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics import adjusted_rand_score, silhouette_score
from sklearn.metrics.pairwise import cosine_similarity
from sklearn.preprocessing import StandardScaler

import recommend
from common import load_clean

WEB_DATA = Path("web/data")
WEB_DATA.mkdir(parents=True, exist_ok=True)

SEGMENT_ORDER = ["Champions", "Regulars", "Recent low-spenders", "Lapsed"]
SUGGESTED_ACTIONS = {
    "Champions": "Loyalty rewards, early access",
    "Regulars": "Bundles and upselling",
    "Recent low-spenders": "Encourage the next order",
    "Lapsed": "Low-cost win-back offer",
}


def dump_json(name, obj):
    path = WEB_DATA / name
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, separators=(",", ":"), ensure_ascii=False)
    print(f"Wrote {path} ({path.stat().st_size / 1024:.1f} KB)")


def main():
    df = load_clean()

    # --- 1. Cleaning counts (exact same steps as common.load_clean) ---
    raw_path = Path("data/online_retail.csv")
    raw_df = pd.read_csv(raw_path, dtype={"InvoiceNo": str, "StockCode": str}, encoding="latin1")
    s1 = raw_df.drop_duplicates()
    s2 = s1.dropna(subset=["CustomerID", "Description"])
    s3 = s2[~s2["InvoiceNo"].str.startswith("C")]
    s4 = s3[(s3["Quantity"] > 0) & (s3["UnitPrice"] > 0)]
    s5 = s4[s4["StockCode"].str.match(r"\d")]
    cleaning_steps = [
        {"label": "Raw data", "rows": int(len(raw_df))},
        {"label": "Removed duplicates", "rows": int(len(s1))},
        {"label": "Removed unknown customers", "rows": int(len(s2))},
        {"label": "Removed cancellations", "rows": int(len(s3))},
        {"label": "Removed bad quantity/price", "rows": int(len(s4))},
        {"label": "Removed non-product codes", "rows": int(len(s5))},
    ]

    # --- 2. RFM & Clustering (exact same logic as segment.py) ---
    today = df["InvoiceDate"].max() + pd.Timedelta(days=1)
    rfm = df.groupby("CustomerID").agg(
        Recency=("InvoiceDate", lambda d: (today - d.max()).days),
        Frequency=("InvoiceNo", "nunique"),
        Monetary=("Amount", "sum"),
    )
    X = StandardScaler().fit_transform(np.log1p(rfm))

    ks = list(range(2, 9))
    inertia, silhouette = [], []
    for k in ks:
        model = KMeans(n_clusters=k, n_init=10, random_state=42).fit(X)
        inertia.append(round(float(model.inertia_), 1))
        silhouette.append(round(float(silhouette_score(X, model.labels_)), 3))

    K = 4
    km = KMeans(n_clusters=K, n_init=10, random_state=42).fit_predict(X)
    hc = AgglomerativeClustering(n_clusters=K, linkage="ward").fit_predict(X)
    km_sil = round(float(silhouette_score(X, km)), 3)
    hc_sil = round(float(silhouette_score(X, hc)), 3)
    ari = round(float(adjusted_rand_score(km, hc)), 3)

    rfm["cluster"] = km
    centers = pd.DataFrame(X, index=rfm.index, columns=["R", "F", "M"]).groupby(km).mean()
    order = (centers["F"] + centers["M"] - centers["R"]).sort_values(ascending=False).index
    names_map = dict(zip(order, SEGMENT_ORDER))
    rfm["segment"] = rfm["cluster"].map(names_map)

    profile = rfm.groupby("segment").agg(
        customers=("Recency", "size"),
        recency_days=("Recency", "median"),
        orders=("Frequency", "median"),
        spend=("Monetary", "median"),
        total_revenue=("Monetary", "sum"),
    )
    profile["revenue_share_pct"] = 100 * profile.pop("total_revenue") / rfm["Monetary"].sum()
    profile = profile.reindex(SEGMENT_ORDER).round(1)

    segments_out = []
    for seg_name, row in profile.iterrows():
        segments_out.append({
            "segment": seg_name,
            "customers": int(row["customers"]),
            "recency_days": float(row["recency_days"]),
            "orders": float(row["orders"]),
            "spend": float(row["spend"]),
            "revenue_share_pct": float(row["revenue_share_pct"]),
            "suggested_action": SUGGESTED_ACTIONS[seg_name],
        })
    dump_json("segments.json", segments_out)

    # PCA chart points + k selection curves
    points = PCA(n_components=2).fit_transform(X)
    seg_to_idx = {name: i for i, name in enumerate(SEGMENT_ORDER)}
    chart_points = {
        "segments": SEGMENT_ORDER,
        "pca": [
            [
                round(float(points[i, 0]), 3),
                round(float(points[i, 1]), 3),
                seg_to_idx[rfm["segment"].iloc[i]],
                int(rfm.index[i]),
            ]
            for i in range(len(rfm))
        ],
        "k_selection": [
            {"k": k, "inertia": iner, "silhouette": sil}
            for k, iner, sil in zip(ks, inertia, silhouette)
        ],
    }
    dump_json("chart_points.json", chart_points)

    # --- 3. Recommender evaluation & matrices (exact same logic as recommend.py) ---
    matrix = recommend.matrix
    codes = recommend.codes
    users = recommend.users
    names = recommend.names

    # Leave-one-out evaluation (exact same logic as recommend.evaluate)
    rng = np.random.default_rng(42)
    train = matrix.tolil(copy=True)
    hidden = {}
    for u in range(matrix.shape[0]):
        bought = matrix[u].indices
        if len(bought) >= 5:
            hidden[u] = rng.choice(bought)
            train[u, hidden[u]] = 0
    train = train.tocsr()
    eval_sim = recommend.item_similarity(train)
    popularity_train = np.asarray(train.sum(axis=0)).ravel()
    cf_hits = pop_hits = 0
    for u, item in hidden.items():
        owned = train[u].indices
        cf_hits += item in recommend.top_n(eval_sim[owned].sum(axis=0), owned)
        pop_hits += item in recommend.top_n(popularity_train.copy(), owned)

    metrics_out = {
        "raw_rows": int(len(raw_df)),
        "clean_rows": int(len(df)),
        "customers": int(len(rfm)),
        "products": int(len(codes)),
        "cleaning_steps": cleaning_steps,
        "k": K,
        "kmeans_silhouette": km_sil,
        "hierarchical_silhouette": hc_sil,
        "ari": ari,
        "customers_tested": int(len(hidden)),
        "cf_hit_rate_10": round(cf_hits / len(hidden), 3),
        "pop_hit_rate_10": round(pop_hits / len(hidden), 3),
    }
    dump_json("metrics.json", metrics_out)

    # Popular products (exact same logic as recommend_for_customer cold-start)
    pop_counts = df.groupby("StockCode")["CustomerID"].nunique().nlargest(10)
    popular_out = [
        {
            "code": str(code),
            "name": str(names[code]).strip(),
            "customers": int(cnt),
        }
        for code, cnt in pop_counts.items()
    ]
    dump_json("popular.json", popular_out)

    # Each customer's segment, RFM, and top 5 CF recommendations
    full_sim = recommend.item_similarity(matrix)
    customers_out = {}
    for u, cid in enumerate(users.cat.categories):
        cid_int = int(cid)
        owned = matrix[u].indices
        best_idx = recommend.top_n(full_sim[owned].sum(axis=0), owned, 5)
        row = rfm.loc[cid_int]
        customers_out[str(cid_int)] = {
            "s": str(row["segment"]),
            "r": int(row["Recency"]),
            "f": int(row["Frequency"]),
            "m": round(float(row["Monetary"]), 2),
            "recs": [str(codes[idx]) for idx in best_idx],
        }
    dump_json("customers.json", customers_out)

    # Content-based similar products (exact same logic as recommend.similar_products)
    catalog = names[codes]
    tfidf = TfidfVectorizer(stop_words="english").fit_transform(catalog)
    sim_matrix = cosine_similarity(tfidf, tfidf)
    similar_out = {}
    for i, code in enumerate(codes):
        best_idx = recommend.top_n(sim_matrix[i].copy(), [i], 5)
        similar_out[str(code)] = {
            "n": str(catalog.iloc[i]).strip(),
            "sim": [str(codes[idx]) for idx in best_idx],
        }
    dump_json("similar_products.json", similar_out)


if __name__ == "__main__":
    main()
