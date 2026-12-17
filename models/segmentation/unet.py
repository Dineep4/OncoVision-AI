import torch
from torch import nn

def block(i,o):
    return nn.Sequential(nn.Conv2d(i,o,3,padding=1),nn.BatchNorm2d(o),nn.ReLU(),
                         nn.Conv2d(o,o,3,padding=1),nn.BatchNorm2d(o),nn.ReLU())

class UNet(nn.Module):
    def __init__(self):
        super().__init__()
        self.down=nn.ModuleList(block(i,o) for i,o in [(4,32),(32,64),(64,128),(128,256)])
        self.pool=nn.MaxPool2d(2)
        self.middle=block(256,512)
        self.up=nn.ModuleList(nn.ConvTranspose2d(2*i,i,2,2) for i in (256,128,64,32))
        self.decode=nn.ModuleList(block(2*i,i) for i in (256,128,64,32))
        self.head=nn.Conv2d(32,1,1)
    def forward(self,x):
        skips=[]
        for b in self.down:
            skips.append(b(x))
            x=self.pool(skips[-1])
        x=self.middle(x)
        for up,b,skip in zip(self.up,self.decode,reversed(skips)):
            x=b(torch.cat([up(x),skip],1))
        return self.head(x)