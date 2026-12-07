/// <reference types="vite/client" />

import { createWorker, OEM, PSM } from "tesseract.js";
import workerPath from "tesseract.js/dist/worker.min.js?url";
import corePath from "tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url";

let recognizer: ReturnType<typeof createWorker> | undefined;

export async function readCaptionTextBoxes(
  image: string,
  width: number,
  height: number,
): Promise<number[][]> {
  recognizer ??= (async () => {
    const worker = await createWorker(["chi_sim", "eng"], OEM.LSTM_ONLY, {
      workerPath, corePath, langPath: new URL("/assets/ocr", window.location.origin).href,
      workerBlobURL: false, cacheMethod: "none",
    });
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
    return worker;
  })();
  const worker = await recognizer;
  const { data } = await worker.recognize(image, {}, { blocks: true, text: false });
  return (data.blocks ?? []).flatMap((block) =>
    block.paragraphs.flatMap((paragraph) =>
      paragraph.lines.flatMap((line) =>
        line.words.filter((word) => word.confidence >= 40).map(({ bbox }) => [
          bbox.x0 / width, bbox.y0 / height, (bbox.x1 - bbox.x0) / width, (bbox.y1 - bbox.y0) / height,
        ])))).slice(0, 160);
}
