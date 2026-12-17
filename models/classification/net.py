from torchvision.models import resnet50,convnext_tiny
from torch import nn

def classifier(name):
    if name=='resnet50':
        net=resnet50(weights=None,num_classes=5)
        net.conv1=nn.Conv2d(4,64,7,2,3,bias=False)
    elif name=='convnext':
        net=convnext_tiny(weights=None,num_classes=5)
        net.features[0][0]=nn.Conv2d(4,96,4,4)
    else: raise ValueError(name)
    return net