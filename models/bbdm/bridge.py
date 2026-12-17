import sys, yaml, torch
from pathlib import Path
from argparse import Namespace as SimpleNamespace

def namespace(x):
    return SimpleNamespace(**{k:namespace(v) for k,v in x.items()}) if isinstance(x,dict) else x

def config(name):
    return namespace(yaml.full_load(Path(f'configs/{name}.yaml').read_text()))

def bridge(name):
    sys.path.insert(0,str(Path('vendor/BBDM').resolve()))
    from model.BrownianBridge.LatentBrownianBridgeModel import LatentBrownianBridgeModel
    cfg=config(name).model
    vq=cfg.VQGAN.params
    state=torch.load(vq.ckpt_path,map_location='cpu',weights_only=True)['state_dict']
    vq.ckpt_path=None
    net=LatentBrownianBridgeModel(cfg)
    missing,_=net.vqgan.load_state_dict(state,strict=False)
    if missing: raise ValueError('Incomplete VQ-f4 backbone: '+str(missing[:3]))
    return net