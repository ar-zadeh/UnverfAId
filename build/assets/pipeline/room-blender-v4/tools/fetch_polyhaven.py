"""Download a CC0 Poly Haven asset into its own directory.

usage:  python -I fetch_polyhaven.py <asset_id> <kind> [res] [outroot]
  kind  = texture | model | hdri
  res   = 1k | 2k | 4k   (default 2k for textures, 1k for models, 2k for hdri)
  outroot defaults to  G:/AIagainstHumanity/room_build/v4/assets/<kind>s

Textures  -> <outroot>/<id>/<id>_{diff,rough,nor_gl,disp,ao,arm}_<res>.jpg|png|exr
Models    -> <outroot>/<id>/<id>_<res>.gltf (+ .bin + textures/)   (glTF only: safe data, no scripts)
HDRIs     -> <outroot>/<id>/<id>_<res>.hdr|exr

Everything is CC0 (https://polyhaven.com/license).  Files are DATA ONLY; never exec them.
"""
import json, os, sys, urllib.request, urllib.error

UA = {"User-Agent": "XIIIRoomBuilder/1.0"}
ROOT = r"G:/AIagainstHumanity/room_build/v4/assets"

def get(url, binary=False):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=120) as r:
        data = r.read()
    return data if binary else json.loads(data.decode("utf-8"))

def save(url, path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if os.path.exists(path) and os.path.getsize(path) > 0:
        return path
    data = get(url, binary=True)
    tmp = f"{path}.{os.getpid()}.part"          # atomic: several agents may fetch the same asset at once
    with open(tmp, "wb") as f:
        f.write(data)
    os.replace(tmp, path)
    return path

def pick(d, res, prefs):
    """d = {res: {fmt: {url,...}}}; choose res (fallback to nearest lower) and first available fmt."""
    order = ["1k", "2k", "4k", "8k", "16k"]
    if res not in d:
        lower = [r for r in order if r in d and order.index(r) <= order.index(res)]
        res = (lower[-1] if lower else sorted(d.keys())[0])
    fmts = d[res]
    for f in prefs:
        if f in fmts:
            return res, f, fmts[f]
    f = sorted(fmts.keys())[0]
    return res, f, fmts[f]

def fetch_texture(aid, res, outroot):
    files = get(f"https://api.polyhaven.com/files/{aid}")
    out = os.path.join(outroot, "textures", aid)
    want = {"Diffuse": "diff", "Rough": "rough", "nor_gl": "nor_gl", "Displacement": "disp",
            "AO": "ao", "arm": "arm", "Metal": "metal", "Bump": "bump", "Emission": "emission",
            "Opacity": "opacity"}
    got = {}
    for key, short in want.items():
        if key in files:
            r, f, info = pick(files[key], res, ["jpg", "png", "exr"])
            ext = info["url"].rsplit(".", 1)[-1]
            p = save(info["url"], os.path.join(out, f"{aid}_{short}_{r}.{ext}"))
            got[short] = p
    with open(os.path.join(out, "maps.json"), "w") as fh:
        json.dump(got, fh, indent=1)
    return got

def fetch_model(aid, res, outroot):
    files = get(f"https://api.polyhaven.com/files/{aid}")
    out = os.path.join(outroot, "models", aid)
    if "gltf" not in files:
        raise SystemExit(f"{aid}: no gltf listing; keys={list(files)}")
    r, f, info = pick(files["gltf"], res, ["gltf"])
    gl_path = save(info["url"], os.path.join(out, f"{aid}_{r}.gltf"))
    for rel, sub in (info.get("include") or {}).items():
        save(sub["url"], os.path.join(out, rel))
    return {"gltf": gl_path}

def fetch_hdri(aid, res, outroot):
    files = get(f"https://api.polyhaven.com/files/{aid}")
    out = os.path.join(outroot, "hdris", aid)
    r, f, info = pick(files["hdri"], res, ["hdr", "exr"])
    ext = info["url"].rsplit(".", 1)[-1]
    return {"hdri": save(info["url"], os.path.join(out, f"{aid}_{r}.{ext}"))}

if __name__ == "__main__":
    if len(sys.argv) < 3:
        print(__doc__); sys.exit(1)
    aid, kind = sys.argv[1], sys.argv[2]
    res = sys.argv[3] if len(sys.argv) > 3 else {"texture": "2k", "model": "1k", "hdri": "2k"}[kind]
    outroot = sys.argv[4] if len(sys.argv) > 4 else ROOT
    fn = {"texture": fetch_texture, "model": fetch_model, "hdri": fetch_hdri}[kind]
    print(json.dumps(fn(aid, res, outroot), indent=1))
