"""Initialize a fresh local release without downloading any patient archives."""
import hashlib
import json
import subprocess
from pathlib import Path

from preprocessing.acquire import D, INDEX, dump, metadata
from preprocessing.parallel import exclusive

SPLIT_SHA256 = "0a11f3c776e154e56bd5c976ef2734cb7141064bd5b4581747bd407bcad59c0e"
URL = "https://dataverse.harvard.edu/api/datasets/11143102/versions/3.1"


def initialize():
    D.mkdir(exist_ok=True)
    with exclusive():
        path = D / "manifest.json"
        if not path.exists():
            raw = subprocess.check_output([
                "curl", "-fsSL", "--proto", "=https", "--retry", "4",
                "--connect-timeout", "30", "--max-time", "180", URL])
            release = json.loads(raw)["data"]
            if (release.get("datasetPersistentId") != "doi:10.7910/DVN/S3RW15"
                    or (release["versionNumber"], release["versionMinorNumber"]) != (3, 1)):
                raise ValueError("Unexpected Dataverse release")
            tables = {f["dataFile"]["originalFileName"]: f["dataFile"]["md5"]
                      for f in release["files"] if f["dataFile"]["filename"].endswith(".tab")}
            if tables != {"meta_info_patient.csv": "d1ac015cb88be7f254cc4e6c9a70a3e1",
                          "meta_info_tumor.csv": "e62599de115c16bfa2502185e49d63e9"}:
                raise ValueError("Metadata differs from the pinned release")
            dump(path, {"data": {"latestVersion": release}})
        cases, _, groups = metadata()
        canonical = json.dumps(groups, sort_keys=True, separators=(",", ":")).encode()
        if hashlib.sha256(canonical).hexdigest() != SPLIT_SHA256:
            raise ValueError("Frozen split differs. Stop and inspect the local release.")
        for directory in ("dataset/processed", "outputs", "weights", "reports"):
            Path(directory).mkdir(parents=True, exist_ok=True)
        print(len(cases), "archives indexed;", sum(v["filesize"] for v in cases.values()), "bytes")
        print("Verified", INDEX, {k:len(v) for k,v in groups.items()})


if __name__ == "__main__":
    initialize()
