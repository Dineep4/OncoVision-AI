# AI-Powered Synthetic Contrast CT for Explainable Tumor Detection

OncoVision AI is a local B.Tech research prototype. No diagnostic use. The working directory may contain local patient data. Keep it private.

## Start here

Follow [College GPU setup](COLLEGE_GPU_SETUP.md) for Windows or Linux, independent Dataverse acquisition, pinned BBDM, VQGAN, CUDA, testing and startup. This repository contains source only. Use Python 3.12 and Node 22.18 or compatible. Run commands from the repository root. No Git LFS or patient files are needed to clone.

## Windows

Double-click start_app.bat from the project folder when the servers are stopped. Open http://localhost:5173 in Chrome. FastAPI listens on http://localhost:8000 with OpenAPI at http://localhost:8000/docs. Use Ctrl+C in each launcher window to stop. The current virtual environment uses the bundled Python 3.12 installation on this laptop. Recreate it when moving machines. Node 22.18 and npm 10 were used.

Fresh installation from this directory in PowerShell

    py -3.12 -m venv .venv
    .\.venv\Scripts\python -m pip install -r requirements-lock.txt
    npm.cmd --prefix frontend ci
    .\start_app.bat

requirements.txt contains the CPU constraints. The lock captures this Windows environment. No training runs on startup. Do not copy node_modules or .venv between computers.

## Walkthrough

- The dashboard reopens the most recent validated reference study. New Analysis lets you choose another validated case, upload NCCT, or explicitly select the PHANTOM-01 fixture. Slice 29 of 57 shows its artificial focus. Change the slice, HU window, zoom and brightness. Reset restores the middle slice. Axial display uses RAS voxel ordering with increasing X to screen right and anterior at the top. Oblique acquisitions remain oblique. No diagnostic orientation guarantees.
- Detection shows component rectangles in displayed pixel coordinates from the upper left. Segmentation shows a binary mask and opacity-controlled overlay. Phantom contours are artificial. Dataset contours are derived from annotations. No confidence, label or heatmap is invented.
- New Analysis → Reference Analysis selects a local case. Open reference registers each contrast volume to the NCCT in physical space using SimpleITK rigid mutual information. PVP masks share its transform. All panels then index that common grid. Check breathing motion, coverage and boundaries visually. Registration can fail and cannot correct nonrigid deformation.
- New Analysis → AI Analysis accepts a de-identified 3D .nii or .nii.gz with a valid sform or qform. Expect HU after NIfTI scaling. Limits are 512 MiB expanded, 128 Mi voxels and 2048 per axis. The upload is reoriented losslessly by axis permutation and flips where needed. Slice access uses uncompressed NIfTI proxies. The NCCT remains available when weights are missing.
- Generate each synthetic phase on the current slice. Detection requires synthetic PVP. Segmentation and classification require all three synthetic phases plus NCCT. Select either classifier for Grad-CAM. Classification is a five-way forced choice for lesion-containing slices. There is no healthy class. Outputs are cached per slice. Upload again after replacing weights. Future synthetic outputs are windowed intensities mapped to the display range, without quantitative HU calibration.
- Reports downloads a single-slice PDF using the default WW 400, WL 50 and the selected classifier. It includes available phase images, findings, native measurements and optional reviewer notes. Model Performance refreshes checkpoint checks. Evaluation reads local JSON on page load or status refresh.

## OncoVision AI visualization

Use the existing Vite development server on localhost. The local /study middleware (frontend/studies.mjs) supplements /api without restarting FastAPI. It requires loopback access and the project output directory. A static copy of dist alone cannot serve the study index or volume tools. Vite preview also registers the middleware. Local records are drawn from outputs, and reference eligibility uses completed Phase 2 audits. New cases appear on the next minute refresh.

The viewer switches between registered phases and includes a comparison button. Reformatting uses the indexed CT volume, not model-generated 2D slices. Axial annotations are hidden in other planes. In the 3D workspace, choose a component or click a red surface, then adjust the linked CT slider and enable clipping. Capture for report stores the current view in browser memory. The report export uses local jsPDF with the default HU window and the captured rendering. The standalone FastAPI report is a simpler fallback and cannot access the browser snapshot.

Only a selected, validated reference with both aligned masks and a category can open reference 3D. Surface generation reads outputs/<study>/liver.nii and mask.nii from the existing PVP-to-NCCT alignment. Mesh positions use the full sform. The worker uses indexed Marching Cubes at the binary midpoint with averaged vertex normals. Connected regions are 26-connected components, not a clinical lesion count. The summary shows native mask measurements. Displayed measurements come from native masks. Registered slices and surfaces are for navigation only. Only one study can be reconstructed at a time. Low memory, very large grids and unsupported NIfTI headers defer or reject reconstruction. Derived mesh files in outputs/meshes are sensitive patient data.

A future volume prediction adapter must supply aligned 3D predicted_liver.nii and predicted_mask.nii plus a volume-analysis.json completion marker with complete set to true only after detection, segmentation and classification. The current slice-only AI pipeline does not produce this set. No reference masks are used for uploads.

## Cine and quantitative analytics

Cine works in axial view. Space starts or pauses playback, R reverses direction, L toggles looping and the left and right arrows step through slices. The speed control requests 1–30 slices per second. Effective speed depends on local decoding and network latency. A five-frame cache preloads up to two future frames. Each displayed frame waits for all available phases, slice-specific boxes and mask. Tumor only uses the aligned positive slice index, which can differ from native PVP numbering.

The local Vite middleware invokes backend.measurements in the existing virtual environment, one selected study at a time. No dataset writes are required. Low-memory conditions defer measurements. Native reference masks must agree with PVP shape, units and geometry. Future upload outputs require both predicted masks on the NCCT grid and a volume-analysis.json with segmentationComplete or complete true. Optional componentLabels maps one-based component numbers to lesion-specific class codes. Patient-level labels never serve as lesion labels.

Volumes count foreground voxels using the absolute spatial determinant converted to mm³. Slice area uses the cross product of in-plane affine columns. Components use 26-connectivity separately for each positive integer annotation value. A component need not represent a distinct tumor. Maximum diameter means the greatest Euclidean distance between native voxel centers within a component, then the maximum across components. This is not a contour-based clinical measurement. The algorithm reduces convex hulls per plane and compares candidate points in bounded blocks. Above 16,000 candidate points it defers diameter. All disconnected components are retained. Non-tumor volume is the estimated liver mask difference, not a tissue assessment. The ratio and subtraction are withheld if any tumor voxels fall outside the liver.

The fixed NCCT-to-PVP transform maps registered surface components back to native masks. Ambiguous matches do not receive component measurements. Display smoothing is capped at 0.35 mm and uses a separate vertex copy. Capture the desired 3D view before exporting from Reports. The report selects the aligned slice with the largest tumor area by default. Review notes stay in browser storage and can be exported in the PDF. The standalone FastAPI fallback PDF remains separate.

## Model Performance

Overview, Training Progress, Evaluation Metrics, Model Comparison and Checkpoints share one navigation entry. Refresh to read outputs/<model>.jsonl, the latest outputs/yolo/tumor*/results.csv and evaluation/results/<model>.json. No data is generated by visiting these tabs. Training duration is shown only when the logs contain elapsed time. Future classifier evaluations output per-class precision, recall, F1, support, one-vs-rest ROC and precision-recall coordinates, AUC and the confusion matrix. The BBDM evaluator saves a real and synthetic matched positive test slice in the evaluation JSON. These local derived results can contain sensitive imaging data.

Input comparisons require independently evaluated, matched test cohorts. In each applicable model's evaluation JSON, the optional inputs object has ncct, synthetic and real keys containing the same metric names as the model's top-level results. Do not populate one input condition from another. The current four-channel classifiers do not provide an NCCT-only baseline automatically. Existing results lacking new fields remain unavailable until a suitable evaluation is run.

## MCT-LTDiag

[Dataset](https://doi.org/10.7910/DVN/S3RW15) and [data descriptor](https://pmc.ncbi.nlm.nih.gov/articles/PMC12808687/). The publication describes 517 cases. The dashboard counts only locally verified folders. For the official cohort, run the bootstrap and parallel commands in the college guide. For separate manual imports only, use CT_DATA to inspect an existing folder.

    $env:CT_DATA='dataset/raw'
    .\.venv\Scripts\python -m preprocessing.prepare

Expected relative paths

    labels.csv
    patient_id/NIFTI/nc.nii.gz
    patient_id/NIFTI/art.nii.gz
    patient_id/NIFTI/pvp.nii.gz
    patient_id/NIFTI/delay.nii.gz
    patient_id/mask_pvp.nii.gz
    patient_id/liver_mask_pvp.nii.gz

All four phases are required for a reference case. Tumor mask and label are optional for viewing and required for training. The liver mask is optional and checked if present. Keep non-case folders elsewhere. Check actual archive names and metadata columns before mapping. Use UTF-8 CSV columns patient_id,label with one exact folder ID per row and one supported code. To map an existing CSV with reviewed code values, substitute the real header names below. The helper refuses to overwrite labels.csv. It skips rows outside the local subset.

    .\.venv\Scripts\python -m preprocessing.labels metadata.csv --id-column ID --label-column Diagnosis

HCC = hepatocellular carcinoma, ICC = intrahepatic cholangiocarcinoma, CRLM = colorectal liver metastasis, BCLM = breast cancer liver metastasis, HH = hepatic hemangioma (benign). Codes and IDs are checked for consistency. Clinical source correctness requires manual verification. No label is inferred from file order or a folder name. Mask values above zero are treated as tumor. Verify that convention before training. Full archive layout, units and label semantics have not been verified on real cases.

## Privacy and operations

Local single-user development only. No login, TLS, quotas or automatic retention policy. Use de-identified cases on a secured computer. Uploads, cached arrays, transforms, logs and generated artifacts stay on local disk and may persist after restart. Use a protected directory and review outputs/ before archiving or sharing. Never commit data, logs, PDF reports, checkpoints or the virtual environment. Do not expose the Vite or API ports to the public internet.

The additional /study endpoints only accept loopback connections. For a basic API-only Wi-Fi test, use an isolated project copy with no patient data, no CT_DATA and no private weights. Keep the backend on loopback. Run ipconfig, then from frontend run npm.cmd run dev -- --host YOUR_PRIVATE_IPV4 and open http://YOUR_PRIVATE_IPV4:5173 on the trusted device. The proxy also exposes API operations to reachable devices. Restrict firewall scope to the trusted device, avoid port forwarding and stop immediately after the demo.

## Verification

    .\.venv\Scripts\python -m pytest tests -q
    npm.cmd --prefix frontend test
    npm.cmd --prefix frontend run build
    .\.venv\Scripts\python tests/live.py

Use a fresh project-local --basetemp outputs/unique-test-directory if the Windows temp location is restricted. Pytest clears that directory on reuse. The live test expects both servers and writes a tiny artificial upload. Tests cover API separation, both upload formats, invalid input, windowing, bounds, phantom mask, PDF signature, missing checkpoints, a generated registration fixture, split and React controls. React tests use mocked API responses. See GPU_TRAINING_GUIDE.md for deferred experiments.