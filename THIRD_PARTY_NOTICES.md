# Third-party notices

This project is independent of Nous Research and TheSmokeDev. It interoperates with the MIT-licensed Hermes Talk API. Hermes Agent and Hermes Talk are separately installed on the user's host.

The installer contains sherpa-onnx and the quantized English GigaSpeech 3.3M Zipformer keyword model, distributed under Apache License 2.0. The model README ships alongside the weights. Token scores are extracted from the upstream SentencePiece model. See [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) and [model source](https://www.modelscope.cn/pkufool/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01).

Native and frontend dependency versions are recorded in Cargo.lock and package-lock.json. Tauri is licensed under MIT or Apache 2.0. ONNX Runtime is MIT licensed.
