import struct
p='/tmp/kz/fake/fake.exe'; b=bytearray(open(p,'rb').read()); pe=struct.unpack_from('<I',b,0x3c)[0]; struct.pack_into('<I',b,pe+8,0x6b1afa62)
n=struct.unpack_from('<H',b,pe+6)[0]; opt=struct.unpack_from('<H',b,pe+20)[0]; o=pe+24+opt
for i in range(n):
    s=b[o+40*i:o+40*i+40]; print(s[:8].rstrip(b'\0').decode(),hex(struct.unpack_from('<I',s,12)[0]),hex(struct.unpack_from('<I',s,8)[0]))
open(p,'wb').write(b)
