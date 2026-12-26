#!/usr/bin/env python3
"""Stage UBC male/female glTF assets with fixed URIs, OpenGL normals, and 1K JPEG textures."""
import json
import os
import shutil
from PIL import Image

UBC_BASE = "src/assets/characters/pipeline/raw/ubc/extracted/Universal Base Characters[Standard]/Base Characters"
GODOT_DIR = os.path.join(UBC_BASE, "Godot - UE")
TEX_DIR = os.path.join(UBC_BASE, "Textures")
GL_NORM_DIR = os.path.join(TEX_DIR, "Normals Unity - Godot")
STAGE_DIR = "src/assets/characters/pipeline/raw/staged"

TARGETS = [
    {
        "id": "ubc_male",
        "gltf": "Superhero_Male_FullBody.gltf",
        "bin": "Superhero_Male_FullBody.bin",
        "image_map": {
            "T_Hair_1_Normal_png.png": (os.path.join(GL_NORM_DIR, "T_Hair_1_Normal.png"), 512, "normal"),
            "T_Hair_1_BaseColor.png": (os.path.join(TEX_DIR, "T_Hair_1_BaseColor.png"), 512, "albedo"),
            "T_Eye_Normal_png.png": (os.path.join(GL_NORM_DIR, "T_Eye_Normal.png"), 256, "normal"),
            "T_Eye_Brown.png": (os.path.join(TEX_DIR, "T_Eye_Brown.png"), 256, "albedo"),
            "T_Superhero_Male_Normal.png": (os.path.join(GL_NORM_DIR, "T_Superhero_Male_Normal.png"), 1024, "normal"),
            "T_Superhero_Male_Dark.png": (os.path.join(TEX_DIR, "T_Superhero_Male_Ligh.png"), 1024, "albedo"),
            "T_Superhero_Male_Roughness.png": (os.path.join(TEX_DIR, "T_Superhero_Male_Roughness.png"), 1024, "roughness"),
        },
    },
    {
        "id": "ubc_female",
        "gltf": "Superhero_Female_FullBody.gltf",
        "bin": "Superhero_Female_FullBody.bin",
        "image_map": {
            "T_Hair_2_Normal.png": (os.path.join(GL_NORM_DIR, "T_Hair_2_Normal.png"), 512, "normal"),
            "T_Hair_2_BaseColor.png": (os.path.join(TEX_DIR, "T_Hair_2_BaseColor.png"), 512, "albedo"),
            "T_Eye_Normal_png.png": (os.path.join(GL_NORM_DIR, "T_Eye_Normal.png"), 256, "normal"),
            "T_Eye_Brown.png": (os.path.join(TEX_DIR, "T_Eye_Brown.png"), 256, "albedo"),
            "T_Superhero_Female_Normal.png": (os.path.join(GL_NORM_DIR, "T_Superhero_Female_Normal.png"), 1024, "normal"),
            "T_Superhero_Female_Dark_BaseColor.png": (os.path.join(TEX_DIR, "T_Superhero_Female_Light_BaseColor.png"), 1024, "albedo"),
            "T_Superhero_Female_Roughness.png": (os.path.join(TEX_DIR, "T_Superhero_Female_Roughness.png"), 1024, "roughness"),
        },
    },
]

def main():
    for t in TARGETS:
        out_dir = os.path.join(STAGE_DIR, t["id"])
        os.makedirs(out_dir, exist_ok=True)
        shutil.copy2(os.path.join(GODOT_DIR, t["bin"]), os.path.join(out_dir, t["bin"]))
        with open(os.path.join(GODOT_DIR, t["gltf"]), "r", encoding="utf-8") as f:
            doc = json.load(f)

        # Strip unused extra UV sets and vertex colors (all 3 materials use TEXCOORD_0 only)
        for mesh in doc.get("meshes", []):
            for prim in mesh.get("primitives", []):
                attrs = prim.get("attributes", {})
                for drop in ("TEXCOORD_1", "TEXCOORD_2", "TEXCOORD_3", "COLOR_0", "COLOR_1"):
                    attrs.pop(drop, None)

        # Replace images with resized OpenGL normals & light neutral skin JPEG textures
        for idx, img in enumerate(doc.get("images", [])):
            uri = img.get("uri", "")
            if uri not in t["image_map"]:
                raise RuntimeError(f"Unmapped image URI {uri} in {t['id']}")
            src_path, size, kind = t["image_map"][uri]
            im = Image.open(src_path)
            if kind == "roughness":
                # Pack grayscale roughness into glTF ORM/MR (R=255 AO, G=roughness, B=0 metallic)
                r_ch = im.convert("L").resize((size, size), Image.Resampling.LANCZOS)
                ao_ch = Image.new("L", (size, size), 255)
                m_ch = Image.new("L", (size, size), 0)
                out_im = Image.merge("RGB", (ao_ch, r_ch, m_ch))
                quality = 85
            else:
                out_im = im.convert("RGB").resize((size, size), Image.Resampling.LANCZOS)
                quality = 86 if kind == "normal" else 84
            out_name = f"tex_{idx}_{kind}.jpg"
            out_im.save(os.path.join(out_dir, out_name), format="JPEG", quality=quality, optimize=True)
            img["uri"] = out_name
            img["mimeType"] = "image/jpeg"

        # Normalize mesh names for deterministic runtime lookup
        # Order in UBC: [0]=eyebrows/hair, [1]=eyes, [2]=body
        names = ["UBC_Eyebrows", "UBC_Eyes", "UBC_Body"]
        for i, mesh in enumerate(doc.get("meshes", [])):
            if i < len(names):
                mesh["name"] = names[i]

        out_gltf = os.path.join(out_dir, f"{t['id']}.gltf")
        with open(out_gltf, "w", encoding="utf-8") as f:
            json.dump(doc, f)
        print(f"Staged {out_gltf}")

if __name__ == "__main__":
    main()
