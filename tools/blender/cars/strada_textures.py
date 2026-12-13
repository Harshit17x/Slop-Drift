"""Generate clean, tileable PBR surface maps for the Strada V8 (SF90) rebuild.

Outputs 8 power-of-two PNGs into the target directory:
  - carbon-albedo.png (256x256, sRGB): dark neutral 2x2 twill carbon weave (#22252a-#3a3e46)
  - carbon-normal.png (256x256, linear tangent-space normal)
  - tyre-albedo.png   (512x256, sRGB): circumferential sport tread, shoulder blocks & sidewall band
  - tyre-normal.png   (512x256, linear tangent-space normal)
  - tyre-rough.png    (512x256, linear roughness L)
  - disc-albedo.png   (256x256, sRGB): swept carbon-ceramic rotor grain & cross-drilled holes
  - disc-normal.png   (256x256, linear tangent-space normal)
  - disc-rough.png    (256x256, linear roughness L)
"""
from pathlib import Path
import argparse

import numpy as np
from PIL import Image, ImageDraw, ImageFont


def font(size: int):
    for path in ["C:/Windows/Fonts/arialbd.ttf", "DejaVuSans-Bold.ttf"]:
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            pass
    return ImageFont.load_default(size=size)


def make_normal(height: np.ndarray, strength: float, wrap_y: bool = True) -> Image.Image:
    """Compute a tangent-space normal map from a scalar height field."""
    if wrap_y:
        h_l = np.roll(height, 1, axis=1)
        h_r = np.roll(height, -1, axis=1)
        h_u = np.roll(height, 1, axis=0)
        h_d = np.roll(height, -1, axis=0)
    else:
        h_l = np.roll(height, 1, axis=1)
        h_r = np.roll(height, -1, axis=1)
        h_u = np.pad(height[:-1, :], ((1, 0), (0, 0)), mode="edge")
        h_d = np.pad(height[1:, :], ((0, 1), (0, 0)), mode="edge")

    dx = (h_l - h_r) * strength
    dy = (h_u - h_d) * strength
    n = np.stack([dx, dy, np.ones_like(dx)], axis=2)
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    return Image.fromarray(np.clip((n * 0.5 + 0.5) * 255.0, 0, 255).astype(np.uint8))


def generate_carbon(out_dir: Path, rng: np.random.Generator) -> None:
    size = 256
    yy, xx = np.mgrid[:size, :size]
    # 16 px repeat -> 16 seamless repeats across 256 px, 4 px per tow bundle (2x2 twill).
    cell = 4.0
    tx = xx / cell
    ty = yy / cell
    ix = np.floor(tx).astype(np.int32)
    iy = np.floor(ty).astype(np.int32)
    fx = tx - ix
    fy = ty - iy

    is_warp = ((ix + iy) % 4) < 2
    warp_arch = np.sin(np.pi * fx)
    weft_arch = np.sin(np.pi * fy)
    warp_filaments = 0.5 + 0.5 * np.sin(2.0 * np.pi * fx * 4.0)
    weft_filaments = 0.5 + 0.5 * np.sin(2.0 * np.pi * fy * 4.0)

    tow_height = np.where(is_warp, warp_arch, weft_arch)
    filaments = np.where(is_warp, warp_filaments, weft_filaments)
    aniso = np.where(is_warp, 0.85, 0.45)

    # Tiled 32x32 subtle deterministic micro-variation keeps PNG LZ77 compression tight.
    tile_noise = rng.normal(0.0, 0.02, (32, 32)).astype(np.float32)
    micro = tile_noise[yy % 32, xx % 32]
    height = np.clip(tow_height * 0.84 + filaments * 0.16 + micro * 0.5, 0.0, 1.0)

    # Neutral dark graphite-carbon albedo strictly inside #22252a (34,37,42) .. #3a3e46 (58,62,70).
    t = np.clip(0.05 + 0.55 * tow_height + 0.25 * aniso + 0.10 * filaments + micro, 0.0, 1.0)
    r = np.clip(34.0 + t * 24.0, 34, 58)
    g = np.clip(37.0 + t * 25.0, 37, 62)
    b = np.clip(42.0 + t * 28.0, 42, 70)
    albedo = np.stack([r, g, b], axis=2).astype(np.uint8)

    Image.fromarray(albedo).save(out_dir / "carbon-albedo.png", optimize=True, compress_level=9)
    make_normal(height, strength=1.40, wrap_y=True).save(
        out_dir / "carbon-normal.png", optimize=True, compress_level=9
    )


def generate_tyre(out_dir: Path, rng: np.random.Generator) -> None:
    w, h = 512, 256
    yy, xx = np.mgrid[:h, :w]
    u = xx / float(w)  # 0..1 around circumference
    v = yy / float(h)  # 0..1 bead -> tread crown -> bead
    dv = np.abs(v - 0.50)

    tread_mask = np.clip((0.32 - dv) / 0.025, 0.0, 1.0)
    shoulder_band = np.exp(-((dv - 0.255) / 0.045) ** 2)

    # 4 main circumferential rain grooves across the tread crown.
    groove_centers = [0.355, 0.445, 0.555, 0.645]
    circ_groove = np.zeros((h, w), dtype=np.float32)
    for vc in groove_centers:
        circ_groove = np.maximum(circ_groove, np.exp(-((v - vc) / 0.011) ** 4))

    # Swept directional sport sipes on outer ribs + shoulder blocks (seamless in u).
    outer_ribs = np.clip((dv - 0.11) / 0.03, 0.0, 1.0) * np.clip((0.305 - dv) / 0.02, 0.0, 1.0)
    sipe_phase = (u * 28.0 + dv * 3.6) % 1.0
    sipes = np.exp(-((sipe_phase - 0.5) / 0.13) ** 4) * outer_ribs

    # Center rib thin micro-sipe ticks.
    center_rib = np.clip((0.048 - dv) / 0.012, 0.0, 1.0)
    center_sipe = np.exp(-(((u * 56.0) % 1.0 - 0.5) / 0.16) ** 4) * center_rib * 0.55

    # Sidewall circumferential trim ribs near bead/shoulder transition.
    sw_ribs = np.exp(-((dv - 0.365) / 0.008) ** 2) + 0.7 * np.exp(-((dv - 0.425) / 0.007) ** 2)

    groove_depth = np.clip(circ_groove + 0.65 * sipes + center_sipe, 0.0, 1.0) * tread_mask

    # Banded circumferential scrub + subtle tiled rubber grain (periodic in u, compact under deflate).
    scrub = 0.04 * np.sin(2.0 * np.pi * (v * 58.0 + 0.15 * np.sin(2.0 * np.pi * u * 4.0)))
    tile_grain = rng.normal(0.0, 0.018, (32, 32)).astype(np.float32)
    grain = tile_grain[yy % 32, xx % 32] + scrub

    # Rubber albedo: dark matte charcoal (#15171a .. #2a2d33), darker inside grooves.
    base_val = 40.0 - 16.0 * groove_depth + 4.0 * shoulder_band + 5.0 * sw_ribs + grain * 36.0
    rgb = np.stack(
        [
            np.clip(base_val, 18, 60),
            np.clip(base_val + 1.0, 19, 62),
            np.clip(base_val + 3.0, 21, 65),
        ],
        axis=2,
    ).astype(np.uint8)

    tyre_img = Image.fromarray(rgb)
    draw = ImageDraw.Draw(tyre_img)

    # Subtle molded sidewall lettering on both sidewalls.
    letter_mask = Image.new("L", (w, h), 0)
    l_draw = ImageDraw.Draw(letter_mask)
    f_main = font(12)
    f_sub = font(10)
    for y_main, y_sub in [(15, 16), (229, 230)]:
        for x0 in [36, 292]:
            l_draw.text((x0, y_main), "STRADA  •  SPORT", font=f_main, fill=210)
            l_draw.text((x0 + 132, y_sub), "P ZERO", font=f_sub, fill=175)
            draw.text((x0, y_main), "STRADA  •  SPORT", font=f_main, fill=(72, 75, 80))
            draw.text((x0 + 132, y_sub), "P ZERO", font=f_sub, fill=(64, 67, 72))

    letter_arr = np.asarray(letter_mask, dtype=np.float32) / 255.0

    # Smooth height field (no high-frequency white noise) for clean, compact normal map.
    height = (
        0.75 * (1.0 - groove_depth)
        + 0.12 * sw_ribs
        + 0.14 * letter_arr
        + scrub * 0.35
    )

    # Linear roughness map: worn tread ~0.76, grooves ~0.93, sidewall ~0.82, letters ~0.64.
    rough = (
        0.76
        + 0.16 * groove_depth
        + 0.06 * (1.0 - tread_mask)
        - 0.14 * letter_arr
        + grain * 0.4
    )
    rough_u8 = np.clip(rough * 255.0, 140, 242).astype(np.uint8)

    tyre_img.save(out_dir / "tyre-albedo.png", optimize=True, compress_level=9)
    make_normal(height, strength=1.85, wrap_y=False).save(
        out_dir / "tyre-normal.png", optimize=True, compress_level=9
    )
    Image.fromarray(rough_u8).save(out_dir / "tyre-rough.png", optimize=True, compress_level=9)


def generate_disc(out_dir: Path, rng: np.random.Generator) -> None:
    size = 256
    yy, xx = np.mgrid[:size, :size]
    cx = (xx + 0.5) / size - 0.5
    cy = (yy + 0.5) / size - 0.5
    r = np.hypot(cx, cy)
    theta = np.arctan2(cy, cx)

    # Concentric swept radial grain on the carbon-ceramic friction track (r in [0.18, 0.49]).
    rings = 0.65 * np.sin(r * 110.0) + 0.35 * np.cos(r * 215.0)
    radial_sheen = 0.04 * np.sin(theta * 12.0 + r * 8.0)
    # Tiled 16x16 subtle ceramic grain for crispness without bloating deflate entropy.
    tile_fleck = rng.normal(0.0, 0.015, (16, 16)).astype(np.float32)
    ceramic_fleck = tile_fleck[yy % 16, xx % 16]

    # Cross-drilled curved-vane hole pattern: 18 spiral arms x 4 radial rings.
    holes = np.zeros((size, size), dtype=np.float32)
    chamfer = np.zeros((size, size), dtype=np.float32)
    n_arms = 18
    radii = [0.245, 0.305, 0.365, 0.425]
    hole_r = 0.0145
    for arm in range(n_arms):
        base_ang = 2.0 * np.pi * arm / n_arms
        for ri, rr in enumerate(radii):
            ang = base_ang + ri * 0.145
            hx = rr * np.cos(ang)
            hy = rr * np.sin(ang)
            d = np.hypot(cx - hx, cy - hy)
            hole_mask = np.clip((hole_r - d) / 0.004, 0.0, 1.0)
            chamfer_ring = np.exp(-((d - hole_r * 1.15) / 0.0045) ** 2)
            holes = np.maximum(holes, hole_mask)
            chamfer = np.maximum(chamfer, chamfer_ring)

    # Dark anodized center bell/hat inside r < 0.175.
    hat_mask = np.clip((0.182 - r) / 0.012, 0.0, 1.0)

    # Swept metallic grey rotor albedo (#666b74 .. #9ca2ac) with dark drilled bores (#1c1e22).
    track_val = 128.0 + rings * 9.0 + radial_sheen * 30.0 + ceramic_fleck * 32.0 + chamfer * 16.0
    track_val = track_val * (1.0 - holes) + 28.0 * holes
    val = track_val * (1.0 - hat_mask) + 46.0 * hat_mask

    albedo = np.stack(
        [
            np.clip(val - 1.0, 22, 178),
            np.clip(val, 24, 182),
            np.clip(val + 4.0, 27, 188),
        ],
        axis=2,
    ).astype(np.uint8)

    # Height field for normal map: crisp countersunk drilled holes + gentle swept groove relief.
    height = (
        (0.75 + 0.03 * rings) * (1.0 - 0.85 * holes)
        + 0.04 * chamfer
    ) * (1.0 - 0.35 * hat_mask)

    # Linear roughness: polished swept friction track (~0.28..0.36), matte drilled holes (~0.88).
    rough = (
        0.31
        + 0.035 * (0.5 - 0.5 * rings)
        + 0.56 * holes
        + 0.24 * hat_mask
    )
    rough_u8 = np.clip(rough * 255.0, 58, 232).astype(np.uint8)

    Image.fromarray(albedo).save(out_dir / "disc-albedo.png", optimize=True, compress_level=9)
    make_normal(height, strength=2.2, wrap_y=False).save(
        out_dir / "disc-normal.png", optimize=True, compress_level=9
    )
    Image.fromarray(rough_u8).save(out_dir / "disc-rough.png", optimize=True, compress_level=9)


def generate_all(out_dir: Path) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(42090)
    generate_carbon(out_dir, rng)
    generate_tyre(out_dir, rng)
    generate_disc(out_dir, rng)


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate Strada V8 PBR surface maps.")
    parser.add_argument(
        "output",
        type=Path,
        nargs="?",
        default=Path(__file__).resolve().parent / "strada_maps",
        help="Output directory for generated PNG maps",
    )
    args = parser.parse_args()
    generate_all(args.output)


if __name__ == "__main__":
    main()
