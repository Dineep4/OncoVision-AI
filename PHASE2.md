# MCT-LTDiag acquisition and GPU transfer

The release 3.1 manifest is dataset/manifest.json from https://dataverse.harvard.edu/api/datasets/:persistentId/?persistentId=doi:10.7910/DVN/S3RW15. The 520 entries include 517 TAR archives (180,122,245,120 bytes), two original CSVs (40,059 bytes together) and an optional notebook. Only the 180,122,285,179 required payload bytes are requested, excluding network overhead and retries. The repository records larger ingested TAB versions. No token was needed.

Both official CSVs are in dataset/metadata. IDs are unique in each table and match all archive stems. The patient type field supplies labels. Metadata is never inferred from filenames. Frozen release-specific strata use seed 42. Rows below give train, validation and test counts.

| Code | Train | Validation | Test | Total |
|---|---:|---:|---:|---:|
| HCC | 72 | 15 | 16 | 103 |
| ICC | 70 | 15 | 15 | 100 |
| CRLM | 72 | 16 | 15 | 103 |
| BCLM | 81 | 17 | 17 | 115 |
| HH | 67 | 14 | 15 | 96 |
| Total | 362 | 77 | 78 | 517 |

## Independent installation

From the project root with the virtual environment active, run the following once on a fresh system.

    python -m preprocessing.bootstrap
    python -u -m preprocessing.parallel

Bootstrap fetches only the pinned manifest and two source tables. The split is regenerated locally from sorted IDs, the frozen quotas and seed. A canonical SHA-256 digest checks exact membership and ordering across platforms. See [COLLEGE_GPU_SETUP.md](COLLEGE_GPU_SETUP.md) for monitoring, troubleshooting and GPU setup.

## Progress

Use phase2_status.bat or run these PowerShell commands from the project directory.

    .\.venv\Scripts\python -m preprocessing.report
    Get-Content dataset\parallel.log -Tail 10
    Get-Content dataset\parallel-errors.log -Tail 10
    Get-Content dataset\report.log -Tail 12

The worker runs independently of the website. Keep the laptop awake, plugged in and connected. No system power settings are changed. A sleeping computer suspends progress. A reboot ends both jobs. Progress and validated cases persist. To pause cleanly create an empty file named dataset/PAUSE. The scheduler stops new work, pauses transfers at chunk boundaries and finishes active preprocessing. Wait for stage paused and process exit before resuming. Rename that file before resuming. Never run two workers concurrently. To check active jobs use

    Get-CimInstance Win32_Process -Filter "Name='python.exe'" | Where-Object { $_.CommandLine -match 'preprocessing\.(cohort|parallel|report)' } | Select-Object ProcessId, ParentProcessId, CommandLine

An environment launcher and child can appear for one job. If the worker stopped, inspect any errors first. To resume a stopped job

    .\.venv\Scripts\python -u -m preprocessing.parallel

Restart a stopped monitor in another terminal with

    .\.venv\Scripts\python -u -m preprocessing.report --watch --hash

Use the cohort entry point for this release. The older preprocessing.prepare --extract command expects an unstratified split and will reject the frozen index. The optimized worker reuses existing complete markers and validated audits. It resumes partial HTTP downloads using Range, checks the returned byte offset and total, and compares the prefix if the server ignores Range. Provider MD5 is checked before a case enters the CPU queue. A six-file allowlist excludes DICOM. Each temporary TAR is removed only after publishing its verified record. DICOM bytes are part of the TAR transfer and never extracted. Disk reserve is 32 GiB. Five failed cases stop the run for review. Incomplete cases can be retried. Inspect dataset/interrupted and failed staging files before any manual cleanup.

## Adaptive scheduling

Install the pinned psutil dependency from requirements.txt on fresh installs. Both preprocessing.parallel and preprocessing.cohort --all use the same exclusive process lock. Only one coordinator assigns each ID. The live state in dataset/progress.json refreshes roughly every six seconds. Run phase2_status.bat for a snapshot. Logs from the original sequential worker remain in dataset/cohort*.log.

The worker allows four network transfers and two CPU jobs. The bounded queue plus active downloads normally holds at most six archives. Request starts are spaced by at least two seconds and rate-limit responses impose shared backoff. The rolling network estimate uses up to 120 seconds of incoming payload bytes. ETA also considers observed completions and can fluctuate sharply during startup, retries and long CPU jobs.

A second CPU job needs 5 GiB available RAM, below 72% memory usage and below 72% CPU. Below 1.25 GiB available, preprocessing admissions stop. Below 1.6 GiB or above 85% CPU, new transfers are limited to two or fewer. Existing jobs drain without being killed. Additional staging and scratch headroom is budgeted above the 32 GiB reserve. Disk pauses preserve partial files. For a deliberate pause, wait for the worker to exit before renaming PAUSE. Check the report monitor separately after resuming.

## Quality and limitations

dataset/verified holds header, source checksum and mask records. The local website reads only the available cases and their official codes. Refresh the dashboard and open CT Upload > Demo. Selecting a case can repeat CPU registration and cache a full reference volume in outputs/. Avoid opening hundreds of cases when storage is limited.

The common grid is the subject's RAS-reoriented NCCT. The existing SimpleITK mutual-information rigid registration maps each other phase to NCCT and reuses the PVP transform for both masks. Keep the original compressed NIfTI files. Review alignment manually, especially diaphragm motion, scan extent and small lesions. Automatic checks cannot establish anatomical accuracy. Investigate any tiny-lesions.log files. Nearest-neighbor downsampling has a one-pixel fallback for an otherwise lost component. Adjacent regions may merge.

The shared NPZ format stores one 256-square four-channel array x in NC/AP/PVP/DP order, binary tumor y and one label index. BBDM reads (0,1), (0,2) and (0,3) on demand. U-Net sees all slices. Both classifiers use positive slices only. The detector uses a PVP PNG and normalized boxes with empty negative files. Each audit checks all slice shapes, finiteness, ranges, PVP PNG agreement, annotations and IDs. No separate phase-pair copies are made. The raw liver mask and registration transform are retained. The training NPZ stores only the tumor mask.

## Transfer gate

Wait for dataset/processed/READY, dataset/processed/completion.txt and dataset/transfer.sha256. The monitor writes the last file only after hashing the completed processed tree. If the monitor stopped, run preprocessing.report --hash when complete. Do not alter samples after hashing.

Transfer project code, requirements, configs, vendor/BBDM at the inspected revision, dataset/processed, dataset/transfer.sha256 and dataset/splits to approved storage. Include the source metadata and raw cases only if authorized and needed. Exclude .venv, node_modules, outputs, logs and staging files. From the destination project root run

    python -m preprocessing.transfer

This verifies SHA-256 and regenerates the machine-specific YOLO path. Use the GPU guide for environment setup. Do not train before quality review.

## VQGAN compatibility

All three phase configurations use the official f4 latent model with a frozen VQModel, RGB-repeated windowed 256 inputs, 64-square latent map, z_channels 3, embedding dimension 3, 8192 codes, ch 128, multipliers 1/2/4, two residual blocks and no attention resolutions. The local adapter expects weights/vq-f4.ckpt with a weights-only-readable state_dict. Encoder, decoder, quantizer and pre/post quantization convolution keys and shapes must match. Do not substitute a KL autoencoder or f8 backbone. An actual checkpoint was not supplied. Use training.preflight bbdm_ap on the GPU system and verify CT reconstruction fidelity before using the bridge. No GPU packages are required by this acquisition process.