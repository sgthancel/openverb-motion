"""
SVG frames to PNG, in parallel.

The Node half of this pipeline draws each frame through the real renderer and
writes it as SVG; this turns those into pixels. PyMuPDF does the rasterising
because it is already here and it handles text, dashes, round caps and alpha
correctly - the four things a naive SVG rasteriser gets wrong and a film
immediately shows.

Deliberately simple: one process per core, each one opening a file and writing
a file. Nothing is shared, so nothing has to be locked.

    python scripts/rasterise_frames.py <svgDir> <pngDir> [--width 1920]
"""

import glob
import os
import sys
from concurrent.futures import ProcessPoolExecutor

import fitz


def render(job):
    svg_path, png_path, width = job
    try:
        doc = fitz.open(svg_path)
        page = doc[0]
        zoom = width / page.rect.width
        pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
        pix.save(png_path)
        doc.close()
        return None
    except Exception as error:  # noqa: BLE001 - reported, not swallowed
        return f"{os.path.basename(svg_path)}: {error}"


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if len(args) < 2:
        print("usage: rasterise_frames.py <svgDir> <pngDir> [--width 1920]")
        return 2
    svg_dir, png_dir = args[0], args[1]
    width = 1920
    if "--width" in sys.argv:
        width = int(sys.argv[sys.argv.index("--width") + 1])

    os.makedirs(png_dir, exist_ok=True)
    svgs = sorted(glob.glob(os.path.join(svg_dir, "*.svg")))
    if not svgs:
        print(f"no .svg frames in {svg_dir}")
        return 1

    jobs = [
        (s, os.path.join(png_dir, os.path.basename(s)[:-4] + ".png"), width)
        for s in svgs
    ]

    failures = []
    done = 0
    with ProcessPoolExecutor() as pool:
        for problem in pool.map(render, jobs, chunksize=16):
            done += 1
            if problem:
                failures.append(problem)
            if done % 250 == 0 or done == len(jobs):
                print(f"\r  {done}/{len(jobs)} frames", end="", flush=True)

    print()
    if failures:
        print(f"  {len(failures)} frame(s) failed:")
        for problem in failures[:5]:
            print(f"    {problem}")
        return 1
    print(f"  {len(jobs)} frames rasterised at {width}px wide")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
