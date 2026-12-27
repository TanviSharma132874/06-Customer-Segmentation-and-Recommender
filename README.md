# Customer Segmentation and Recommendation Starter (Online Retail)

**Live demo:** <!-- LIVE_DEMO -->https://06-customer-segmentation-and-recomm-xi.vercel.app/<!-- /LIVE_DEMO -->

## Problem
E-commerce teams need to understand which customers drive revenue, which are at risk of churning, and what products to recommend next—including for new or unknown customers. This project segments online retail customers using RFM (Recency, Frequency, Monetary) clustering and provides product recommendations using item-based collaborative filtering, content-based TF-IDF similarity, and a popularity fallback for cold start.

## Dataset Source
- **Source:** UCI Online Retail transactions dataset (loaded from the Databricks `Spark-The-Definitive-Guide` public CSV mirror in `common.py`).
- **Scale:** `541,909` raw rows &rarr; `391,150` clean rows across `4,334` customers and `3,659` unique product StockCodes.

## Data Cleaning
Applied in `common.py` (`load_clean()`):
1. **Raw data:** `541,909` rows
2. **Removed duplicates:** `536,641` rows
3. **Removed unknown customers** (missing `CustomerID` or `Description`): `401,604` rows
4. **Removed cancellations** (`InvoiceNo` starting with `C`): `392,732` rows
5. **Removed bad quantity/price** (`Quantity > 0` and `UnitPrice > 0`): `392,692` rows
6. **Removed non-product codes** (`StockCode` must start with a digit, filtering out `POST`, `M`, etc.): `391,150` rows

## Method
### Customer Segmentation (`segment.py`)
- **Features:** Per-customer RFM (`Recency` in days since last purchase, `Frequency` as unique invoices, `Monetary` as total spend).
- **Preprocessing:** `log1p` transform to reduce skew, followed by `StandardScaler`.
- **Clustering:** K-Means (`k=4`, `n_init=10`, `random_state=42`) compared against Ward hierarchical clustering (`AgglomerativeClustering`). Clusters are ordered from best to weakest using average standardized `F + M - R` and labeled `Champions`, `Regulars`, `Recent low-spenders`, and `Lapsed`.

### Product Recommender (`recommend.py`)
- **Item-based Collaborative Filtering:** Binary customer-product matrix, column-normalized cosine similarity; excludes items already purchased by the customer.
- **Content-based Filtering:** TF-IDF (`stop_words="english"`) cosine similarity over product descriptions.
- **Cold Start:** Unknown customer IDs receive the top 5 most popular products by unique customer count.

## Results
### Customer Segments (`k=4`)
| Segment | Customers | Median Recency (days) | Median Orders | Median Spend | Revenue Share | Suggested Action |
|---|---:|---:|---:|---:|---:|---|
| Champions | 686 | 8.0 | 10.0 | 3,728.8 | 64.1% | Loyalty rewards, early access |
| Regulars | 1,177 | 52.0 | 4.0 | 1,356.3 | 24.2% | Bundles and upselling |
| Recent low-spenders | 835 | 17.0 | 2.0 | 460.6 | 5.1% | Encourage the next order |
| Lapsed | 1,636 | 176.5 | 1.0 | 298.4 | 6.6% | Low-cost win-back offer |

- **Cluster quality:** K-Means silhouette `0.338` (vs Hierarchical Ward `0.243`; Adjusted Rand Index `0.370`).

### Recommender Evaluation
Leave-one-out test on `4,076` customers with &ge;5 purchased items:

| Method | Hit rate@10 |
|---|---:|
| Collaborative filtering | 0.165 |
| Popular items baseline | 0.043 |

## Limitations
- **Continuum of behavior:** Silhouette peaks at `k=2` (`0.433`), which only separates strong from weak customers; `k=4` (`0.338`) was chosen for actionable marketing groups, and ARI (`0.370`) shows segment boundaries are not sharp.
- **Random hold-out evaluation:** Leave-one-out hides a random item rather than using a time-based split, so real future performance may be lower.
- **Qualitative content check:** The TF-IDF content-based recommender was checked by inspecting example outputs rather than a quantitative offline metric.

## Screenshots
![RFM Distributions](images/01_rfm_distributions.png)
![Choosing K (Elbow and Silhouette)](images/02_choose_k.png)
![Hierarchical Clustering Dendrogram](images/03_dendrogram.png)
![Customer Segments PCA View](images/04_segments.png)

## Folder Structure
```text
.
├── common.py               # Shared data download and cleaning
├── segment.py              # RFM segmentation, plots, and CSV outputs
├── recommend.py            # Collaborative, content-based, and cold-start recommender
├── export_web.py           # Exports compact JSON files to web/data/
├── requirements.txt        # Python dependencies
├── images/                 # Generated diagnostic and segment plots
├── outputs/                # Generated CSV tables (customer_segments.csv, segment_profile.csv)
└── web/                    # Static website for Vercel deployment
    ├── index.html
    ├── style.css
    ├── script.js
    └── data/               # Precomputed JSON files (no raw dataset)
```

## How to Run
### 1. Run the Python analysis & export web data
```bash
python -m venv .venv
# Windows PowerShell:
.\.venv\Scripts\Activate.ps1
# macOS/Linux:
# source .venv/bin/activate

pip install -r requirements.txt
python segment.py
python recommend.py          # evaluation and examples
python recommend.py 17850    # recommendations for one customer
python export_web.py         # regenerate web/data/*.json
```

### 2. Run the static website locally
```bash
python -m http.server 8086 --directory web
```
Then open `http://localhost:8086` in your browser.

## Tech Stack
- **Data & ML:** Python, pandas, NumPy, SciPy, scikit-learn, Matplotlib, seaborn
- **Web Dashboard:** Plain HTML5, CSS3, and vanilla JavaScript (Canvas & SVG charts, static JSON)
- **Hosting:** Vercel (static site)
