"""Prepare the browser model from the original Gold-YOLO ONNX graph.
Requires onnx. Download sourceArchive and extract sourceEntry from model-manifest.json.
The original graph and training implementation are available at the manifest URLs.
"""
import hashlib, json, sys
from pathlib import Path
import onnx
root = Path(__file__).resolve().parent
manifest = json.loads((root / 'model-manifest.json').read_text())
source = Path(sys.argv[1])
assert hashlib.sha256(source.read_bytes()).hexdigest() == manifest['sourceSha256']
model = onnx.load(source)
model.graph.input[0].type.tensor_type.shape.dim[2].dim_value = 480
model.graph.input[0].type.tensor_type.shape.dim[3].dim_value = 640
output = root / 'gold-yolo-n-head-480x640.onnx'
onnx.save(model, output)
assert hashlib.sha256(output.read_bytes()).hexdigest() == manifest['sha256']
print(output)
