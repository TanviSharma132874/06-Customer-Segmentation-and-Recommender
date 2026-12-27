"""Project 06 part A: customer segmentation. Run: python segment.py"""
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import seaborn as sns
from scipy.cluster.hierarchy import dendrogram, linkage
from sklearn.cluster import AgglomerativeClustering, KMeans
from sklearn.decomposition import PCA
from sklearn.metrics import adjusted_rand_score, silhouette_score
from sklearn.preprocessing import StandardScaler

from common import load_clean

IMAGES, OUTPUTS = Path("images"), Path("outputs")
IMAGES.mkdir(exist_ok=True)
OUTPUTS.mkdir(exist_ok=True)


def save(name):
    plt.tight_layout()
    plt.savefig(IMAGES / name, dpi=120)
    plt.close()


df = load_clean(verbose=True)

# RFM: one row per customer
today = df["InvoiceDate"].max() + pd.Timedelta(days=1)
rfm = df.groupby("CustomerID").agg(
    Recency=("InvoiceDate", lambda d: (today - d.max()).days),
    Frequency=("InvoiceNo", "nunique"),
    Monetary=("Amount", "sum"),
)
print("\nCustomers:", len(rfm))
print(rfm.describe().round(1))

fig, axes = plt.subplots(1, 3, figsize=(12, 3.5))
for ax, col in zip(axes, rfm.columns):
    sns.histplot(np.log1p(rfm[col]), bins=40, ax=ax).set_title(f"log {col}")
save("01_rfm_distributions.png")

# log reduces skew, scaling gives each feature equal weight
X = StandardScaler().fit_transform(np.log1p(rfm))

ks = range(2, 9)
inertia, silhouette = [], []
for k in ks:
    model = KMeans(n_clusters=k, n_init=10, random_state=42).fit(X)
    inertia.append(model.inertia_)
    silhouette.append(silhouette_score(X, model.labels_))
fig, (a, b) = plt.subplots(1, 2, figsize=(10, 4))
a.plot(ks, inertia, marker="o")
a.set(title="Elbow method", xlabel="k", ylabel="Inertia")
b.plot(ks, silhouette, marker="o")
b.set(title="Silhouette score", xlabel="k")
save("02_choose_k.png")
print("\nSilhouette by k:", {k: round(float(s), 3) for k, s in zip(ks, silhouette)})

# k=2 only separates good from weak customers; 4 gives groups a business can act on
K = 4
km = KMeans(n_clusters=K, n_init=10, random_state=42).fit_predict(X)
hc = AgglomerativeClustering(n_clusters=K, linkage="ward").fit_predict(X)
print(f"\nK={K}  K-Means silhouette: {silhouette_score(X, km):.3f}")
print(f"K={K}  Hierarchical silhouette: {silhouette_score(X, hc):.3f}")
print(f"Agreement between the two (ARI): {adjusted_rand_score(km, hc):.3f}")

sample = X[np.random.default_rng(42).choice(len(X), 300, replace=False)]
plt.figure(figsize=(11, 4))
dendrogram(linkage(sample, method="ward"), no_labels=True)
plt.title("Dendrogram (300 sampled customers)")
save("03_dendrogram.png")

# name clusters from best to weakest using their average RFM position
rfm["cluster"] = km
centers = pd.DataFrame(X, index=rfm.index, columns=["R", "F", "M"]).groupby(km).mean()
order = (centers["F"] + centers["M"] - centers["R"]).sort_values(ascending=False).index
names = dict(zip(order, ["Champions", "Regulars", "Recent low-spenders", "Lapsed"]))
rfm["segment"] = rfm["cluster"].map(names)

profile = rfm.groupby("segment").agg(
    customers=("Recency", "size"), recency_days=("Recency", "median"),
    orders=("Frequency", "median"), spend=("Monetary", "median"),
    total_revenue=("Monetary", "sum"),
)
profile["revenue_share_%"] = 100 * profile.pop("total_revenue") / rfm["Monetary"].sum()
print("\n", profile.round(1).to_string())

points = PCA(n_components=2).fit_transform(X)
sns.scatterplot(x=points[:, 0], y=points[:, 1], hue=rfm["segment"].to_numpy(), s=10)
plt.title("Customer segments (PCA view)")
save("04_segments.png")

rfm.to_csv(OUTPUTS / "customer_segments.csv")
profile.round(1).to_csv(OUTPUTS / "segment_profile.csv")
