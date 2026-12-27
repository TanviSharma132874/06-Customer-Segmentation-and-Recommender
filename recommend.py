"""Project 06 part B: recommender. Run: python recommend.py [customer_id]"""
import sys

import numpy as np
import pandas as pd
from scipy.sparse import csr_matrix
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity
from sklearn.preprocessing import normalize

from common import load_clean

df = load_clean()
names = df.groupby("StockCode")["Description"].first()
pairs = df[["CustomerID", "StockCode"]].drop_duplicates()
users = pairs["CustomerID"].astype("category")
items = pairs["StockCode"].astype("category")
codes = items.cat.categories
matrix = csr_matrix((np.ones(len(pairs)), (users.cat.codes, items.cat.codes)),
                    shape=(len(users.cat.categories), len(codes)))


def item_similarity(m):
    """Collaborative filtering: items are similar if the same customers buy them."""
    normed = normalize(m, axis=0)
    sim = (normed.T @ normed).toarray()
    np.fill_diagonal(sim, 0)
    return sim


def top_n(scores, owned, n=10):
    scores = scores.astype(float)
    scores[owned] = -np.inf  # never recommend what they already bought
    return np.argsort(scores)[::-1][:n]


def evaluate():
    """Hide one item per customer and check whether it appears in the top 10."""
    rng = np.random.default_rng(42)
    train = matrix.tolil(copy=True)
    hidden = {}
    for u in range(matrix.shape[0]):
        bought = matrix[u].indices
        if len(bought) >= 5:
            hidden[u] = rng.choice(bought)
            train[u, hidden[u]] = 0
    train = train.tocsr()
    sim = item_similarity(train)
    popularity = np.asarray(train.sum(axis=0)).ravel()
    cf_hits = pop_hits = 0
    for u, item in hidden.items():
        owned = train[u].indices
        cf_hits += item in top_n(sim[owned].sum(axis=0), owned)
        pop_hits += item in top_n(popularity.copy(), owned)
    print(f"Customers tested: {len(hidden):,}")
    print(f"Hit rate@10  collaborative filtering: {cf_hits / len(hidden):.3f}")
    print(f"Hit rate@10  popular-items baseline:  {pop_hits / len(hidden):.3f}")


def recommend_for_customer(customer_id):
    if customer_id not in users.cat.categories:
        print("Unknown customer. Showing popular products instead (cold start):")
        print(names[df.groupby("StockCode")["CustomerID"].nunique().nlargest(5).index].to_string())
        return
    u = users.cat.categories.get_loc(customer_id)
    owned = matrix[u].indices
    best = top_n(item_similarity(matrix)[owned].sum(axis=0), owned, 5)
    print(f"\nRecommended for customer {customer_id} (collaborative):")
    print(names[codes[best]].to_string())


def similar_products(stock_code):
    """Content-based: items are similar if their descriptions share words."""
    catalog = names[codes]
    tfidf = TfidfVectorizer(stop_words="english").fit_transform(catalog)
    i = codes.get_loc(stock_code)
    scores = cosine_similarity(tfidf[i], tfidf).ravel()
    print(f"\nProducts like '{catalog.iloc[i]}' (content-based):")
    print(catalog.iloc[top_n(scores, [i], 5)].to_string())


if __name__ == "__main__":
    if len(sys.argv) > 1:
        recommend_for_customer(int(sys.argv[1]))
    else:
        evaluate()
        recommend_for_customer(int(users.cat.categories[0]))
        similar_products("85123A")
