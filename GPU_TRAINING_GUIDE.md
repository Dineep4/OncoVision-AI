# College GPU handoff

Phase 2 only. No training, genuine predictions, evaluation or Grad-CAM were run on the laptop. These are implementation candidates for validation on the college NVIDIA system. Run from the project root. Use approved storage and de-identified data.

## 1. Prepare a separate environment

    nvidia-smi
    python -m venv .venv

Activate with .venv\Scripts\activate.bat in Windows cmd or source .venv/bin/activate on Linux. Use Python 3.11 or 3.12. The following is a CUDA 12.4 wheel example for a compatible GPU and driver. Match the [official PyTorch build matrix](https://pytorch.org/get-started/previous-versions/) if your hardware requires a different build.

    python -m pip install torch==2.6.0 torchvision==0.21.0 --index-url https://download.pytorch.org/whl/cu124
    python -m pip install -r requirements-gpu.txt
    python -m pip check
    python -c "import torch; print(torch.__version__, torch.version.cuda, torch.cuda.is_available()); assert torch.cuda.is_available(); print(torch.cuda.get_device_name(0))"
    nvidia-smi -l 2

Use the last command in a second terminal. Reduce batch size first if VRAM is exhausted. Do not install GPU packages into the laptop demo environment. The GPU environment has not been resolved or executed here.

## 2. Verify the dataset before processing

For this cohort use [COLLEGE_GPU_SETUP.md](COLLEGE_GPU_SETUP.md) and [PHASE2.md](PHASE2.md). The commands below retrieve the pinned release metadata, reproduce the frozen stratified split and run the optimized worker. Use a fresh authorized workspace with adequate disk space.

    python -m preprocessing.bootstrap
    python -u -m preprocessing.parallel

Wait for successful completion and review before training. Never mix the manual extraction workflow with the official cohort.

Inspect several overlays against the source. Each case records original affines, common RAS grid and fixed-to-moving .tfm files. Extraction transposes axial planes, flips rows, windows at width 400 and level 50, clips to [0,1] and resizes to 256 square. Linear resampling for images and nearest neighbor for masks. A reduction in component count during resizing stops processing for review. Tiny lesions can still be altered. NPZ stores four channels in NC, AP, PVP, DP order, binary tumor mask and class index in HCC, ICC, CRLM, BCLM, HH order. YOLO images are PVP PNGs with normalized component boxes. Empty files mark negative slices.

## 3. Prepare the official latent bridge

[Official source](https://github.com/xuekt98/BBDM) and [CVPR paper](https://openaccess.thecvf.com/content/CVPR2023/html/Li_BBDM_Image-to-Image_Translation_With_Brownian_Bridge_Diffusion_Models_CVPR_2023_paper.html). Restore the pinned upstream code into the ignored vendor/BBDM directory

    python -m models.bbdm.install

Review the upstream license. The original environment is Linux/Python 3.9. This project imports the official LatentBrownianBridgeModel and its VQModel directly in a modern environment. It uses its own paired data loader, optimizer, loss loop and checkpoint envelope. It does not reproduce the full upstream runner or EMA schedule. Only target and model architecture fields from configs/bbdm_ap.yaml, bbdm_pvp.yaml and bbdm_dp.yaml drive this wrapper. The training CLI and configs/training.json supersede the upstream training/data sections.

**Required external artifact** — obtain an authorized compatible VQ-f4 backbone and place it at weights/vq-f4.ckpt. The adapter expects a weights-only-readable dictionary containing state_dict, 3-channel RGB, embedding dimension 3, 8192 embeddings and the template encoder/decoder. It checks all backbone keys. Do not rename arbitrary weights or disable safe loading. A suitable CT-domain backbone has not been obtained. Validate reconstruction fidelity on liver CT and small lesions before bridge training. A natural-image backbone may lose clinically relevant detail. If unavailable, source or train and validate a matching autoencoder separately.

    python -m training.preflight bbdm_ap
    python -m training.preflight yolov8
    python -m training.preflight unet
    python -m training.preflight resnet50
    python -m training.preflight convnext

Construction alone does not verify forward/backward passes. Run small approved GPU pilot experiments first. Bridge inputs repeat the normalized NC slice as RGB in [-1,1]. The real target phase is the first forward argument and NC is the condition. Sampling calls the official reverse bridge and decodes the frozen latent representation. Three independent checkpoints are required.

## 4. Train individually on the GPU

    python -m training.train bbdm_ap --epochs 100 --batch 1 --amp
    python -m training.train bbdm_pvp --epochs 100 --batch 1 --amp
    python -m training.train bbdm_dp --epochs 100 --batch 1 --amp
    python -m training.train yolov8 --epochs 60 --batch 8 --amp
    python -m training.train unet --epochs 40 --batch 4 --amp
    python -m training.train resnet50 --epochs 40 --batch 4 --amp
    python -m training.train convnext --epochs 40 --batch 4 --amp

Omit --amp for FP32. Set --lr for the custom AdamW loop. YOLO uses the Ultralytics optimizer defaults. Use trusted dependencies and disable external integrations in the lab. Ultralytics may fetch supporting assets during installation or AMP checks. Run offline with approved cached assets when processing restricted data.

U-Net uses BCE plus soft Dice. Both alternative classifiers use cross entropy on four-channel, mask-positive full slices. They do not classify normal slices or isolate individual lesions. YOLOv8n is a single tumor detector on PVP. The downstream training and evaluation commands use real registered phases. End-to-end evaluation on synthetic phases and calibration are separate required experiments. Do not report reference-input performance as synthetic-input performance.

Best validation-loss weights go to weights/ and per-epoch logs to outputs/NAME.jsonl. The last epoch, optimizer and scaler are saved to outputs/NAME_last.pth. Ultralytics writes results.csv, best.pt and last.pt under outputs/yolo/tumor*/ and copies the best detector to weights/yolov8.pt. Back up prior runs before reusing names. Resume examples

    python -m training.train unet --resume outputs/unet_last.pth --epochs 60 --batch 4 --amp
    python -m training.train yolov8 --resume outputs/yolo/tumor/weights/last.pt

## 5. Evaluate only after freezing model selection

    python -m evaluation.evaluate bbdm_ap
    python -m evaluation.evaluate bbdm_pvp
    python -m evaluation.evaluate bbdm_dp
    python -m evaluation.evaluate yolov8
    python -m evaluation.evaluate unet
    python -m evaluation.evaluate resnet50
    python -m evaluation.evaluate convnext

Results go to evaluation/results/NAME.json. Bridge reports mean slice SSIM, capped PSNR, normalized MAE and mean tumor-pixel SSIM on positive slices. U-Net computes global pixel Dice and IoU. Classification reports slice accuracy, macro precision, recall, F1, one-vs-rest AUC if all classes exist and the confusion matrix. Rows are ground truth and columns predictions. Matplotlib writes the matrix to outputs/. Patient-level aggregation and confidence intervals remain research work. Do not use test data for tuning.

## 6. Transfer

Use only trusted checkpoints, especially native Ultralytics .pt files. Verify hashes before and after transfer. Copy weights/bbdm_ap.pth, bbdm_pvp.pth, bbdm_dp.pth, vq-f4.ckpt, yolov8.pt, unet.pth, resnet50.pth and convnext.pth into the destination weights directory. Copy evaluation/results separately if available. Grad-CAM uses the chosen classifier's final feature block and needs no separate weights. Keep configs/manifest.json in sync with the preprocessing, architectures and version. Custom checkpoints are dictionaries with name, version and state_dict. Raw upstream runner files require explicit conversion and compatibility checks.

For optional future laptop inference, create a separate CPU environment with matching torch and torchvision from the CPU wheel index and install the remaining dependencies from requirements-gpu.txt after reviewing their size. Launch that environment's python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000. Start frontend separately. Refresh Model Performance and check errors. CPU sampling can be very slow and memory-intensive. The default demo installation only displays missing dependencies. Inspect a fresh upload on the same slice before and after each new model. Confirm provenance, orientation, HU scaling, label order and failure behavior before presenting any results. No clinical deployment.