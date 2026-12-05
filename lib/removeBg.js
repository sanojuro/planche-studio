// Détourage 100 % local, dans le navigateur.
//
// Modèle : U-2-Net généraliste (BritishWerewolf/U-2-Net, licence Apache 2.0),
// exécuté via @huggingface/transformers. Aucune image ne quitte la machine,
// aucun crédit consommé.
//
// Historique des modèles essayés pour cet outil :
// - BiRefNet_lite (onnx-community) : entrée figée à 1024×1024, fp32
//   uniquement en WASM → sature le tas (OrtRun: std::bad_alloc) ; fp16 sur
//   WebGPU dépasse le nombre de storage buffers autorisés par shader sur
//   nombre de GPU. Échec systématique.
// - MODNet (Xenova/modnet, Apache 2.0) : tourne bien en WASM, mais c'est un
//   modèle de PORTRAIT MATTING — sur une vraie photo produit (testé : un
//   flacon de parfum), le masque ne dépasse jamais 0,05 de confiance, soit
//   « rien n'est un sujet ». Inadapté à « Détoure ton produit ».
// - briaai/RMBG-1.4 : fonctionne et généraliste, mais licence "other" à
//   restriction commerciale (contact requis pour usage commercial) —
//   exactement le genre de contrainte que ce fichier évite déjà pour l'AGPL.
// U-2-Net (le modèle original, pas son successeur IS-Net qui est en AGPL-3.0)
// est entraîné sur DUTS-TR, un jeu de détection d'objets saillants
// généraliste : validé sur une vraie photo produit (fond à 0, sujet à 0,78+
// de confiance moyenne). Il ne pèse que 320×320 en entrée, donc pas de
// souci mémoire même en fp32.
//
// Le paquet ne déclare pas de classe de préprocesseur reconnue par
// @huggingface/transformers ("Unknown image_processor_type:
// 'U2NetImageProcessor'") : le prétraitement (redimensionnement 320×320 +
// normalisation ImageNet) est donc fait à la main, comme le fait le dépôt
// PyTorch d'origine.
const MODEL_ID = "BritishWerewolf/U-2-Net";
const INFER_SIZE = 320;
const IMAGENET_MEAN = [0.485, 0.456, 0.406];
const IMAGENET_STD = [0.229, 0.224, 0.225];

let modelPromise = null;

// Charge le modèle une seule fois, même si l'utilisateur enchaîne les
// détourages.
function getModel(onProgress) {
  if (!modelPromise) {
    modelPromise = (async () => {
      const { AutoModel, env } = await import("@huggingface/transformers");
      // Pas de modèle local à servir : on va le chercher sur le hub
      env.allowLocalModels = false;
      return AutoModel.from_pretrained(MODEL_ID, {
        device: "wasm",
        dtype: "fp32",
        progress_callback: onProgress,
      });
    })().catch((e) => {
      // Un échec ne doit pas condamner les tentatives suivantes
      modelPromise = null;
      throw e;
    });
  }
  return modelPromise;
}

// Récupère le premier tenseur de sortie, quel que soit le nom de la clé :
// U-2-Net a 7 sorties (les sorties latérales de l'architecture), la première
// ("1959") est la fusion finale.
function firstTensor(output) {
  if (!output) return null;
  if (output.dims || output.data) return output;
  for (const v of Object.values(output)) {
    if (v && (v.dims || v.data)) return v;
  }
  return null;
}

/**
 * Détoure une image et renvoie un PNG à fond transparent.
 * @param {Blob|File|string} source blob, fichier ou URL
 * @param {(p:{progress?:number,status?:string}) => void} [onProgress]
 * @returns {Promise<Blob>} PNG avec canal alpha
 */
export async function removeBackground(source, onProgress) {
  const { RawImage, Tensor } = await import("@huggingface/transformers");
  const model = await getModel(onProgress);

  const image =
    typeof source === "string"
      ? await RawImage.fromURL(source)
      : await RawImage.fromBlob(source);

  // Prétraitement manuel : redimensionnement direct à 320×320 (comme le fait
  // le dépôt PyTorch d'origine, sans conservation du ratio) puis
  // normalisation ImageNet en format CHW.
  const resized = await image.resize(INFER_SIZE, INFER_SIZE);
  const { data, channels } = resized;
  const chw = new Float32Array(3 * INFER_SIZE * INFER_SIZE);
  for (let y = 0; y < INFER_SIZE; y++) {
    for (let x = 0; x < INFER_SIZE; x++) {
      for (let c = 0; c < 3; c++) {
        const v = data[(y * INFER_SIZE + x) * channels + c] / 255;
        chw[c * INFER_SIZE * INFER_SIZE + y * INFER_SIZE + x] =
          (v - IMAGENET_MEAN[c]) / IMAGENET_STD[c];
      }
    }
  }
  const inputTensor = new Tensor("float32", chw, [1, 3, INFER_SIZE, INFER_SIZE]);
  const inputName = model.sessions?.model?.inputNames?.[0] || "input.1";
  const output = await model({ [inputName]: inputTensor });

  const tensor = firstTensor(output);
  if (!tensor) throw new Error("Le modèle n'a renvoyé aucun masque.");

  // Masque en niveaux de gris, ramené à la taille de l'image d'origine
  const mask = await RawImage.fromTensor(
    tensor[0].mul(255).to("uint8")
  ).resize(image.width, image.height);

  // Compose : couleurs d'origine + masque en canal alpha
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(image.toCanvas(), 0, 0);

  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < mask.data.length; i++) {
    pixels.data[i * 4 + 3] = mask.data[i];
  }
  ctx.putImageData(pixels, 0, 0);

  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Échec de l'encodage PNG."))),
      "image/png"
    )
  );
}
