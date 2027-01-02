# Third-party files

| File | What it is | Licence |
| --- | --- | --- |
| `find.onnx`, `fast.onnx`, `careful.onnx`, `chars.json` | [PP-OCRv6](https://huggingface.co/PaddlePaddle) by PaddlePaddle: tiny detection, tiny and small recognition. Changed here: stored in half precision and cut down to Latin letters, digits and signs. | Apache 2.0 |
| `ort.wasm.min.mjs`, `ort-wasm-simd-threaded.*` | [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) 1.31.1 by Microsoft | MIT |

These files are cached for a year. To change one, make a new folder (`model-2`) and update `worker.js` and `sw.js`.
