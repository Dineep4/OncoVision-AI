from pathlib import Path
import shutil
from ultralytics import YOLO

def train(args,config):
    model=YOLO(args.resume or config['yolo_arch'])
    model.train(data='dataset/processed/data.yaml',imgsz=256,epochs=args.epochs,
                batch=args.batch,amp=args.amp,workers=config['workers'],device=0,
                project=str(Path('outputs/yolo').resolve()),name='tumor',
                resume=bool(args.resume),seed=config['seed'],pretrained=False)
    shutil.copyfile(model.trainer.best,'weights/yolov8.pt')