# 글자 인식 모델

PaddleOCR의 PP-OCRv5를 ONNX로 바꾼 것이다. Copyright PaddlePaddle Authors, [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0).

- `korean-rec.onnx`: [korean_PP-OCRv5_mobile_rec](https://huggingface.co/PaddlePaddle/korean_PP-OCRv5_mobile_rec). 용량을 줄이려고 16비트 소수로 바꿨다(시험 줄에서 오류율은 같았다).
- `text-det.onnx`: PP-OCRv5_mobile_det. 그대로 쓴다.
- `korean-dict.txt`: 인식 모델의 글자표.

ONNX 파일은 [ppu-paddle-ocr-models](https://github.com/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr-models)에서 받았다(2027-01-03).
