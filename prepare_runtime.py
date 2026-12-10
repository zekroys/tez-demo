"""Prepare the pinned Pyodide runtime for same-origin GitHub Pages delivery."""
import base64
import hashlib
import io
import json
import tarfile
from pathlib import Path
from time import sleep
from urllib.error import URLError
from urllib.request import urlopen

VERSION = "0.28.3"
CDN = f"https://cdn.jsdelivr.net/pyodide/v{VERSION}/full/"
TARBALL = f"https://registry.npmjs.org/pyodide/-/pyodide-{VERSION}.tgz"
NPM_SHA512 = "rtCsyTU55oNGpLzSVuAd55ZvruJDEX8o6keSdWKN9jPeBVSNlynaKFG7eRqkiIgU7i2M6HEgYtm0atCEQX3u4A=="
LICENSE_URL = f"https://raw.githubusercontent.com/pyodide/pyodide/{VERSION}/LICENSE"
LICENSE_SHA256 = "1f256ecad192880510e84ad60474eab7589218784b9a50bc7ceee34c2b91f1d5"
FILES = ("pyodide.js", "pyodide.asm.js", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json")


def download(url):
    for attempt in range(3):
        try:
            with urlopen(url, timeout=25) as response:
                return response.read()
        except (OSError, URLError):
            if attempt == 2:
                raise
            sleep(attempt + 1)


def check(data, digest, expected, name):
    if digest(data) != expected:
        raise RuntimeError(f"Unexpected content for {name}")
    return data


def main():
    package = check(download(TARBALL), lambda data: base64.b64encode(hashlib.sha512(data).digest()).decode(),
                    NPM_SHA512, TARBALL)
    with tarfile.open(fileobj=io.BytesIO(package), mode="r:gz") as tar:
        files = {name: tar.extractfile(f"package/{name}").read() for name in FILES}
    sqlite = json.loads(files["pyodide-lock.json"])["packages"]["sqlite3"]
    wheel = sqlite["file_name"]
    files[wheel] = check(download(CDN + wheel), lambda data: hashlib.sha256(data).hexdigest(), sqlite["sha256"], wheel)
    files["LICENSE"] = check(download(LICENSE_URL), lambda data: hashlib.sha256(data).hexdigest(), LICENSE_SHA256, LICENSE_URL)

    output = Path(__file__).resolve().parent / "dist" / "runtime" / VERSION
    output.mkdir(parents=True, exist_ok=True)
    for name, data in files.items():
        (output / name).write_bytes(data)
    print(f"Pyodide {VERSION}: {sum(map(len, files.values())):,} bytes for on-demand queries")


if __name__ == "__main__":
    main()
