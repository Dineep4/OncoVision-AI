# OncoVision AI on a college GPU system

Use an authorized private workstation and a private storage location. Keep all scans, clinical tables, notes, logs, weights and results off GitHub. The application is a research prototype. Commands assume an x86-64 host with Git, GitHub CLI, curl, Python 3.12 with venv, Node 22.18 and npm. Linux needs OpenCV runtime libraries such as libGL and libglib. Use a compatible NVIDIA driver for the CUDA example.

## 1. Clone and inspect the GPU

Use a GitHub account granted access. If needed, sign in through the browser. Never put a token into the clone URL. The following commands work in PowerShell and Bash.

```text
gh auth status
gh auth login --hostname github.com --web --git-protocol https
gh repo clone Dineep4/OncoVision-AI
cd OncoVision-AI
git status
nvidia-smi
node --version
```

Skip login if already authenticated. Alternatively use Git with an existing credential manager.

```text
git clone https://github.com/Dineep4/OncoVision-AI.git
```

Use the repository root as the working directory in each terminal. Keep the environment named .venv because the measurement service uses that location.

## 2. Install

PowerShell

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
npm.cmd --prefix frontend ci
Get-PSDrive -PSProvider FileSystem
```

Linux

```bash
python3.12 -m venv .venv
source .venv/bin/activate
npm --prefix frontend ci
df -h .
```

Activate the same environment in each new Python terminal. If PowerShell blocks activation, use .\.venv\Scripts\python.exe in place of python. No global policy change is required.

Both platforms, for a GPU supported by the [PyTorch 2.6 CUDA 12.4 build](https://pytorch.org/get-started/previous-versions/)

```text
python -m pip install --upgrade pip
python -m pip install torch==2.6.0 torchvision==0.21.0 --index-url https://download.pytorch.org/whl/cu124
python -m pip install -r requirements-gpu.txt
python -m pip check
python -c "import torch; print(torch.__version__, torch.version.cuda); assert torch.cuda.is_available(); print(torch.cuda.get_device_name(0)); print(torch.ones(1,device='cuda'))"
python -m models.bbdm.install
python -m pytest -q tests
```

On newer unsupported GPU architectures, have the lab select and test a compatible torch/torchvision pair and update pinned requirements together. For CPU acquisition, reference analysis and the phantom, skip the GPU block and run only the following. Training requires CUDA. Optional trained inference can use CPU with compatible CPU wheels and other ML dependencies.

```text
python -m pip install -r requirements.txt
python -m pip check
```

## 3. Independent MCT-LTDiag download and preprocessing

Review the [Dataverse release](https://doi.org/10.7910/DVN/S3RW15) and institutional permissions. Expect 180,122,245,120 archive bytes transferred. Raw NIfTI and processed files accumulate while verified temporary archives are released. Budget at least 250 GB free for staging and preprocessing as a planning estimate, plus space for model checkpoints. Check actual free space frequently. The worker enforces a 32 GiB reserve and higher admission thresholds. Leave CT_DATA unset. The optional .env.example documents shell variables and is not auto-loaded.

Both platforms, first terminal

```text
python -m preprocessing.bootstrap
python -u -m preprocessing.parallel
```

Bootstrap contacts Harvard for release 3.1 and its original CSVs. It validates the release and checks the exact ordered patient split against a canonical SHA-256 digest. Expected counts are 362 train, 77 validation and 78 test. No patient list is in Git. Do not use preprocessing.prepare --extract for this release. The parallel command coordinates both downloading and registration, with up to four transfers and two CPU consumers. It reuses verified cases, validates MD5, and extracts the six required NIfTI files only. Keep a single worker per local workspace.

Second activated terminal, after progress.json appears

```text
python -m preprocessing.report
python -u -m preprocessing.report --watch --hash
```

The first command prints once. Windows also supports .\phase2_status.bat. The second polls every five minutes and writes transfer checksums only after completion. Inspect errors in dataset/progress.json. Keep the machine awake. For unsupervised jobs use the college scheduler or an authorized persistent shell.

## 4. Safe pause and resume

Request pause from another terminal. PowerShell

```powershell
New-Item -ItemType File -Path dataset/PAUSE
Get-Content dataset/progress.json
```

Bash

```bash
touch dataset/PAUSE
cat dataset/progress.json
```

Wait for the paused stage, zero active transfers and preprocessing tasks, and exit of both processes. Resume only after both exit. Preserve partial files. In PowerShell

```powershell
Rename-Item -LiteralPath dataset/PAUSE -NewName ("PAUSE." + (Get-Date -Format yyyyMMdd-HHmmss))
python -u -m preprocessing.parallel
```

In Bash

```bash
mv -n dataset/PAUSE "dataset/PAUSE.$(date +%s)"
python -u -m preprocessing.parallel
```

Restart the watch command in the other terminal once the worker is running. After a crash without a marker, check that no worker remains and run the parallel command directly.

**Known release issue.** A liver annotation in the original archive was observed on a different grid from PVP. A correct archive checksum cannot establish anatomical correspondence. The affected case remains outside the processed set while other cases proceed. Check the error locally and seek a verified matching mask from the dataset maintainers. Never guess a transform, skip validation or fabricate READY. Until all cases pass, the full cohort training gate may stay blocked. Require dataset/processed/READY, dataset/processed/completion.txt, dataset/transfer.sha256 and a satisfactory human registration review. See [PHASE2.md](PHASE2.md).

## 5. Official bridge and VQGAN

The installer above verifies [official BBDM](https://github.com/xuekt98/BBDM) revision 02c3b13c9f9dfab0853e32123100680a0640c4ed under vendor/BBDM, including model/VQGAN. No nested repository or checkpoint is published. Review upstream licensing. Use the upstream-linked [VQ-f4 archive](https://ommer-lab.com/files/latent-diffusion/vq-f4.zip) only from a trusted source and verify provenance and hashes before loading. The following download is for the college system only.

PowerShell

```powershell
curl.exe -fSL --retry 3 -C - -o weights/vq-f4.zip https://ommer-lab.com/files/latent-diffusion/vq-f4.zip
Get-FileHash weights/vq-f4.zip
```

Bash

```bash
curl -fSL --retry 3 -C - -o weights/vq-f4.zip https://ommer-lab.com/files/latent-diffusion/vq-f4.zip
sha256sum weights/vq-f4.zip
```

Both platforms, after verification. This copies only a unique checkpoint and refuses to overwrite existing weights.

```text
python -c "import zipfile,shutil; z=zipfile.ZipFile('weights/vq-f4.zip'); (name,)=[n for n in z.namelist() if n.endswith('.ckpt')]; print(name); shutil.copyfileobj(z.open(name),open('weights/vq-f4.ckpt','xb'))"
python -m training.preflight bbdm_ap
```

The loader expects a weights-only readable state_dict, 8192 codes, embedding dimension 3 and matching f4 architecture. Stop if any check fails. Obtain a compatible trusted export instead of bypassing safe loading. Validate small-lesion CT reconstruction before using natural-image pretraining. VQGAN is frozen and is not an eighth training target.

## 6. Smoke checks

Run on the college GPU in separate processes. These use synthetic tensors for a single loss and backward check, with no optimizer update or patient data. They do not establish clinical performance. Use nvidia-smi -l 2 in a second terminal.

```text
python -m training.smoke bbdm_ap
python -m training.smoke bbdm_pvp
python -m training.smoke bbdm_dp
python -m training.smoke yolov8
python -m training.smoke unet
python -m training.smoke resnet50
python -m training.smoke convnext
```

## 7. Training after cohort approval

Use one command at a time on allocated hardware. Back up existing weights and logs first. Reduce batch size for VRAM limits. Omit --amp for full precision. Disable external logging and use approved local caches for Ultralytics. See [GPU_TRAINING_GUIDE.md](GPU_TRAINING_GUIDE.md) for preprocessing and experimental limitations.

```text
python -m training.train bbdm_ap --epochs 100 --batch 1 --amp
python -m training.train bbdm_pvp --epochs 100 --batch 1 --amp
python -m training.train bbdm_dp --epochs 100 --batch 1 --amp
python -m training.train yolov8 --epochs 60 --batch 8 --amp
python -m training.train unet --epochs 40 --batch 4 --amp
python -m training.train resnet50 --epochs 40 --batch 4 --amp
python -m training.train convnext --epochs 40 --batch 4 --amp
```

Resume only interrupted runs. Custom checkpoints save at epoch boundaries. Epoch counts below are total targets. For YOLO use the actual tumor or tumor2 etc. directory created by Ultralytics.

```text
python -m training.train bbdm_ap --resume outputs/bbdm_ap_last.pth --epochs 100 --batch 1 --amp
python -m training.train bbdm_pvp --resume outputs/bbdm_pvp_last.pth --epochs 100 --batch 1 --amp
python -m training.train bbdm_dp --resume outputs/bbdm_dp_last.pth --epochs 100 --batch 1 --amp
python -m training.train yolov8 --resume outputs/yolo/tumor/weights/last.pt
python -m training.train unet --resume outputs/unet_last.pth --epochs 40 --batch 4 --amp
python -m training.train resnet50 --resume outputs/resnet50_last.pth --epochs 40 --batch 4 --amp
python -m training.train convnext --resume outputs/convnext_last.pth --epochs 40 --batch 4 --amp
```

## 8. Evaluation

After freezing model selection, use the held-out test split.

```text
python -m evaluation.evaluate bbdm_ap
python -m evaluation.evaluate bbdm_pvp
python -m evaluation.evaluate bbdm_dp
python -m evaluation.evaluate yolov8
python -m evaluation.evaluate unet
python -m evaluation.evaluate resnet50
python -m evaluation.evaluate convnext
```

Read results in Model Performance. The downstream evaluation uses registered real phases. End-to-end synthetic phase validation remains separate. Grad-CAM uses the trained classifier.

## 9. Launch the website

PowerShell from the repository root

```powershell
.\start_app.bat
```

Linux, first activated terminal

```bash
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

Linux, second terminal at repository root

```bash
npm --prefix frontend run dev
```

Visit http://localhost:5173 and http://localhost:8000/docs. Both services are local. The UI uses Vite middleware for registered views, 3D and measurements. Do not publish these ports. No training or data acquisition runs on website startup.
