#!/usr/bin/env python3
"""Optimize CC0 1K PBR textures from Poly Haven into public/assets/characters/textures/."""
import os
from PIL import Image, ImageOps, ImageStat

RAW_ROOT = "src/assets/characters/pipeline/raw/textures"
OUT_ROOT = "public/assets/characters/textures"
SETS = [
    ("cotton_fabric", 0.88),
    ("heavy_canvas", 0.82),
    ("leather", 0.84),
    ("brushed_metal", 0.82),
    ("rubber_plastic", 0.86),
]

def normalize_albedo(im: Image.Image, target_mean: float) -> Image.Image:
    # Desaturate and lift luminance to a neutral light-gray base so material color tinting
    # preserves micro-texture contrast without color cast from the original sample.
    gray = ImageOps.grayscale(im)
    mean = ImageStat.Stat(gray).mean[0] / 255.0
    if mean < 0.01:
        mean = 0.5
    lut = []
    for i in range(256):
        v = i / 255.0
        # Keep local contrast around mean, shifted to target_mean
        out = target_mean + (v - mean) * 0.85
        out = max(0.0, min(1.0, out))
        lut.append(int(round(out * 255)))
    norm = gray.point(lut)
    return norm.convert("RGB")

def main():
    os.makedirs(OUT_ROOT, exist_ok=True)
    total_bytes = 0
    for set_id, target_mean in SETS:
        in_dir = os.path.join(RAW_ROOT, set_id)
        out_dir = os.path.join(OUT_ROOT, set_id)
        os.makedirs(out_dir, exist_ok=True)
        for suffix in ("basecolor", "normal", "orm"):
            in_path = os.path.join(in_dir, f"{set_id}_{suffix}_1k.jpg")
            out_path = os.path.join(out_dir, f"{set_id}_{suffix}_1k.jpg")
            im = Image.open(in_path).convert("RGB")
            if im.size != (1024, 1024):
                im = im.resize((1024, 1024), Image.Resampling.LANCZOS)
            if suffix == "basecolor":
                im = normalize_albedo(im, target_mean)
                quality = 82
            elif suffix == "normal":
                quality = 85
            else:
                quality = 82
            im.save(out_path, format="JPEG", quality=quality, optimize=True)
            sz = os.path.getsize(out_path)
            total_bytes += sz
            print(f"Wrote {out_path} ({sz / 1024:.1f} KB, 1024x1024)")
    print(f"Total textures size: {total_bytes / 1024 / 1024:.2f} MB")

if __name__ == "__main__":
    main()
