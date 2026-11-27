"""Download the public MovieLens small dataset into data/."""
from pathlib import Path
from urllib.request import urlopen
from zipfile import ZipFile
from io import BytesIO

URL = "https://files.grouplens.org/datasets/movielens/ml-latest-small.zip"

if __name__ == "__main__":
    target = Path("data")
    target.mkdir(exist_ok=True)
    print("Downloading MovieLens small...")
    with urlopen(URL, timeout=60) as response:
        archive = ZipFile(BytesIO(response.read()))
    # Read only the named files rather than extracting arbitrary archive paths.
    for name in ("ratings.csv", "movies.csv", "README.txt"):
        (target / name).write_bytes(archive.read("ml-latest-small/" + name))
    print("Saved data/ratings.csv and data/movies.csv. See data/README.txt for terms.")
