"""Check architecture construction only. Never starts a training loop."""
import argparse
import torch
from models.factory import build
from inference.runtime import manifest

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('name',choices=list(manifest))
    name=parser.parse_args().name
    print('CUDA',torch.cuda.is_available())
    if name=='yolov8':
        from ultralytics import YOLO
        net=YOLO('yolov8n.yaml').model
    else:
        net=build(name)
    print('Constructed',name,'parameters',sum(p.numel() for p in net.parameters()))