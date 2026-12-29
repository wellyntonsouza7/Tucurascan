# TucuraScan

PWA gratuito que conta gado por vídeo, ao vivo ou enviado. Tudo roda no próprio aparelho: sem servidor, sem conta, sem API paga. Vídeos e fotos não saem do celular.

- Cada animal recebe um número e uma foto; toque para tirar da conta ou corrigir.
- Reconhece gado, cavalo, ovino e aves; pessoas, cães e gatos não contam. Bezerro é sugerido pelo tamanho; vaca/touro, galinha/galo etc. são marcados por você nas fotos.
- O vídeo filmado ao vivo pode ser salvo no celular.
- Esperado x contado, qualidade da filmagem, imagem para WhatsApp, planilha CSV, PDF e histórico.

## Arquivos
`ai-worker.js` (IA em segundo plano), `decode.js` (saída do modelo), `tracker.js` (rastreio e contagem), `consensus.js` (refaz a conta com variações e usa o total do meio), `classify.js` (espécie, porte, pelagem), `app.js` (telas), `store.js` (IndexedDB), `report.js` (exportações), `_headers` (Netlify: libera vários núcleos do processador).

## Rodar e testar
```bash
npm install && npx playwright install chromium webkit firefox
npm run serve        # http://localhost:8080
npm run test:unit && npm test
```

## Licenças
Detector YOLOX-tiny (Megvii, Apache-2.0), pesos em 16 bits. Espécie e filhote: TinyViT-11M (Microsoft, Apache-2.0), com camadas finais treinadas em fotos do Open Images (rótulos CC BY 4.0, fotos CC BY 2.0), pesos em 8 bits. onnxruntime-web (MIT). Fonte Archivo (OFL-1.1).

## Limites
A contagem é uma estimativa. Gado amontoado, longe ou com a câmera mexendo aumenta o erro: confira as fotos antes de fechar negócio.
