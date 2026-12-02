"""Offline U²-Net portrait/object segmentation for bounded FrameNex frame batches."""
import argparse
from pathlib import Path
import sys

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageChops

MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("model", type=Path)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--raw", nargs=3, type=int, metavar=("WIDTH", "HEIGHT", "FRAMES"))
    args = parser.parse_args()
    settings = ort.SessionOptions()
    settings.intra_op_num_threads = 2
    settings.inter_op_num_threads = 1
    session = ort.InferenceSession(str(args.model), sess_options=settings, providers=["CPUExecutionProvider"])
    input_name = session.get_inputs()[0].name
    if args.raw:
        width, height, count = args.raw
        frame_size = width * height * 4
        frames = range(count)
    else:
        frames = [args.source]
    previous = None
    previous_rgb = None
    output_name = session.get_outputs()[0].name
    for frame in frames:
        if args.raw:
            raw = sys.stdin.buffer.read(frame_size)
            if not raw:
                break
            if len(raw) != frame_size:
                raise ValueError("Truncated video frame")
            image = Image.frombytes("RGBA", (width, height), raw)
        else:
            with Image.open(frame) as decoded:
                image = decoded.convert("RGBA")
        rgb = image.convert("RGB").resize((320, 320), Image.Resampling.LANCZOS)
        pixels = np.asarray(rgb, dtype=np.float32)
        scene_rgb = pixels[::16, ::16] / 255.0
        pixels /= max(1.0, float(pixels.max()))
        tensor = np.ascontiguousarray(((pixels - MEAN) / STD).transpose(2, 0, 1)[None])
        prediction = session.run([output_name], {input_name: tensor})[0][0, 0]
        prediction = np.clip((prediction - 0.05) / 0.9, 0, 1)
        if (previous is not None and np.mean(np.abs(previous_rgb - scene_rgb)) < 0.12
                and np.mean(np.abs(previous - prediction)) < 0.08):
            prediction = 0.8 * prediction + 0.2 * previous
        previous, previous_rgb = prediction, scene_rgb
        mask = Image.fromarray((prediction * 255).astype(np.uint8)).resize(image.size, Image.Resampling.BILINEAR)
        image.putalpha(ImageChops.multiply(image.getchannel("A"), mask))
        if args.raw:
            sys.stdout.buffer.write(image.tobytes())
            if frame % 6 == 0 or frame + 1 == count:
                print(f"frame:{frame + 1}", file=sys.stderr, flush=True)
        else:
            image.save(args.output, compress_level=1)


if __name__ == "__main__":
    main()
