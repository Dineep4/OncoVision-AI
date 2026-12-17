"""College-only CUDA forward/backward smoke check. No optimizer, data or saved weights."""
import argparse
import torch
from inference.runtime import manifest
from models.factory import build
from training.train import objective, phase_index


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("name", choices=list(manifest))
    name = parser.parse_args().name
    if not torch.cuda.is_available():
        raise SystemExit("CUDA required for the college smoke check")
    torch.manual_seed(42)
    x = torch.rand(1, 4, 256, 256, device="cuda")
    if name == "yolov8":
        from ultralytics import YOLO
        from ultralytics.cfg import get_cfg
        net = YOLO("yolov8n.yaml").model.cuda().train()
        net.args = get_cfg()
        batch = dict(img=x[:, :3], batch_idx=torch.zeros(1, device="cuda"),
                     cls=torch.zeros(1, 1, device="cuda"),
                     bboxes=torch.tensor([[.5, .5, .2, .2]], device="cuda"))
        loss = net(batch)[0].sum()
    else:
        net = build(name).cuda().train()
        index = phase_index(name) if name.startswith("bbdm_") else None
        loss = objective(net, x, (x[:, :1] > .8).float(),
                         torch.zeros(1, dtype=torch.long, device="cuda"), name, index)
    if not torch.isfinite(loss):
        raise ValueError("Nonfinite loss")
    loss.backward()
    grad = next((p.grad for p in net.parameters() if p.grad is not None), None)
    if grad is None or not torch.isfinite(grad).all():
        raise ValueError("Missing or invalid gradient")
    print(name, "CUDA forward and backward passed. No optimizer step.")


if __name__ == "__main__":
    main()
