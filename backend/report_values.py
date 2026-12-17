"""Read-only measurement fallback for direct PDF requests."""
import json
import subprocess
import sys
import threading

import psutil

_lock = threading.Lock()


def summary(folder, study):
    stats = {}
    if study['source'] == 'Dataset reference' or (folder/'volume-analysis.json').exists():
        try:
            ready = study['source'] == 'Dataset reference'
            if not ready:
                meta = json.loads((folder/'volume-analysis.json').read_text())
                ready = meta.get('complete') is True or meta.get('segmentationComplete') is True
            x, y, z = study['shape']
            if ready and psutil.virtual_memory().available > 1.5*1024**3 + x*y*z*16 and _lock.acquire(False):
                try:
                    raw = subprocess.check_output(
                        [sys.executable, '-B', '-m', 'backend.measurements', folder.name],
                        timeout=120, stderr=subprocess.DEVNULL)
                    stats = json.loads(raw)
                finally:
                    _lock.release()
        except (ValueError, OSError, subprocess.SubprocessError):
            pass
    for key, caption in [('liver','Liver volume'), ('tumor','Tumor volume'), ('diameter','Maximum tumor diameter')]:
        value = stats.get(key)
        formatted = 'Unavailable'
        if value is not None:
            formatted = f'{value:.1f} mm' if key == 'diameter' else f'{value:,.2f} mL'
        yield caption, formatted
