# TucuraScan

PWA de contagem de rebanho com IA (TensorFlow.js + COCO-SSD). Conta ao vivo pela câmera ou a partir de um vídeo enviado, com linha de contagem ajustável, relatório, ajuste manual e histórico local.

Rodar local: `python3 -m http.server 8080` e abrir em `http://localhost:8080` (câmera exige HTTPS ou localhost).

## Testes em vários aparelhos

```bash
npm install && npx playwright install chromium webkit firefox
npm test                      # Pixel 7, Galaxy, iPhone/iPad, Safari (WebKit) e Firefox
```
Roda também no GitHub Actions a cada push (`.github/workflows/tests.yml`). Cada teste confere: tela inicial visível, envio de vídeo até o relatório, câmera ao vivo e mensagens de erro na tela.

## IA e licenças
Detector: YOLOv8n (ONNX, 12 MB) executado no aparelho com onnxruntime-web (WebAssembly). Conta bois, vacas e bezerros (classes vaca/ovelha/cavalo do COCO) e ignora pessoas; cada animal recebe um número e é contado uma vez, sem linha de contagem. **Atenção:** os pesos do YOLOv8 (Ultralytics) são AGPL-3.0; para uso comercial fechado, troque por um modelo com licença permissiva (ex.: YOLOX, Apache-2.0) ou obtenha licença da Ultralytics. onnxruntime-web: MIT.
