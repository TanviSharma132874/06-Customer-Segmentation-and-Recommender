"""Loading and cleaning, shared by both scripts."""
from pathlib import Path

import pandas as pd

URL = ("https://raw.githubusercontent.com/databricks/Spark-The-Definitive-Guide/"
       "master/data/retail-data/all/online-retail-dataset.csv")


def load_clean(verbose=False):
    path = Path("data/online_retail.csv")
    if not path.exists():
        path.parent.mkdir(exist_ok=True)
        print("Downloading data (about 45 MB)...")
        pd.read_csv(URL, dtype=str, encoding="latin1").to_csv(path, index=False, encoding="latin1")
    df = pd.read_csv(path, dtype={"InvoiceNo": str, "StockCode": str}, encoding="latin1")

    def step(data, label):
        if verbose:
            print(f"{label:30s} {len(data):>8,} rows")
        return data

    df = step(df, "Raw data")
    df = step(df.drop_duplicates(), "Removed duplicates")
    df = step(df.dropna(subset=["CustomerID", "Description"]), "Removed unknown customers")
    df = step(df[~df["InvoiceNo"].str.startswith("C")], "Removed cancellations")
    df = step(df[(df["Quantity"] > 0) & (df["UnitPrice"] > 0)], "Removed bad quantity/price")
    # real products have codes starting with a digit (POST, M etc. are fees)
    df = step(df[df["StockCode"].str.match(r"\d")], "Removed non-product codes")
    return df.assign(
        CustomerID=df["CustomerID"].astype(int),
        InvoiceDate=pd.to_datetime(df["InvoiceDate"], format="%m/%d/%Y %H:%M"),
        Amount=df["Quantity"] * df["UnitPrice"],
    )
